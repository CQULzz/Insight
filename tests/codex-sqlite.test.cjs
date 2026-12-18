'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {randomUUID,createHash}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {scanCodex}=require('../main/codex-scan.cjs');
const stamp=Date.parse('2026-09-10T11:23:09.140Z');
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'insight-sqlite-history-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const index=path.join(root,'state_5.sqlite'),history=path.join(root,'thread_history_1.sqlite');
  const state=new DatabaseSync(index),log=new DatabaseSync(history);
  state.exec(`CREATE TABLE threads(id TEXT PRIMARY KEY,source TEXT,agent_path TEXT,attached_thread_parent_id TEXT,
    rollout_path TEXT,model TEXT);
    CREATE TABLE unrelated_accounts(private_value TEXT);INSERT INTO unrelated_accounts VALUES('forbidden');`);
  log.exec(`CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT,status TEXT,first_user_item_id TEXT,final_agent_item_id TEXT,
    PRIMARY KEY(thread_id,turn_id));
    CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_id TEXT,item_type TEXT,created_at_ms INTEGER,item_json TEXT,
    PRIMARY KEY(thread_id,turn_id,item_id));`);
  const addThread=({id=randomUUID(),source='vscode',agent=null,parent=null,rollout='unused/rollout-detached.jsonl'}={})=>{
    state.prepare('INSERT INTO threads VALUES(?,?,?,?,?,?)').run(id,source,agent,parent,rollout,'gpt-synthetic');
    return id;
  };
  function addTurn(thread,{id=randomUUID(),status='completed',time=stamp,q='读一下这篇论文',a='论文的结论',phase='final_answer',
    userKind='userMessage',agentKind='agentMessage',metadata={}}={}){
    log.prepare('INSERT INTO thread_turns VALUES(?,?,?,?,?)').run(thread,id,status,'question','final');
    const insert=log.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?,?)');
    insert.run(thread,id,'question',userKind,time,JSON.stringify({type:userKind,content:[{type:'text',text:q},{type:'image',url:'never-read'}]}));
    insert.run(thread,id,'progress','agentMessage',time+1,JSON.stringify({type:'agentMessage',phase:'commentary',text:'intermediate output'}));
    insert.run(thread,id,'final',agentKind,time+2,JSON.stringify({type:agentKind,phase,text:a,metadata}));
    return id;
  }
  let closed=false;
  function close(){if(!closed){state.close();log.close();closed=true;}}
  t.after(close);
  return {root,index,history,state,log,addThread,addTurn,close};
}
function fingerprint(file){return createHash('sha256').update(fs.readFileSync(file)).digest('hex');}

test('SQLite uses only indexed top-level completed turns, exact item pointers and final responses',async t=>{
  const f=fixture(t);
  const id=f.addThread(),second=f.addThread({source:'cli'}),third=f.addThread({source:'exec'});
  f.addTurn(id,{time:stamp+5000,q:'进一步解释。',a:'第二次回答'});
  f.addTurn(id,{q:'# Files mentioned by the user:\n\n## A Study.pdf: /private/A Study.pdf\n\n## My request:\n请阅读这篇。'});
  f.addTurn(second,{q:'第二篇',phase:null});f.addTurn(third,{q:'第三篇',phase:'finalAnswer'});
  f.addTurn(id,{status:'inProgress'});f.addTurn(id,{status:'failed'});f.addTurn(id,{status:'cancelled'});
  f.addTurn(id,{phase:'commentary'});f.addTurn(id,{metadata:{compaction_output:true}});
  f.addTurn(id,{q:'# AGENTS.md instructions hidden'});f.addTurn(id,{q:'<environment_context>internal</environment_context>'});
  f.addTurn(id,{q:'Tool output from a command'});f.addTurn(id,{userKind:'tool'});f.addTurn(id,{agentKind:'reasoning'});
  for(const params of [{parent:id},{agent:'agent'},{source:'internal'}])f.addTurn(f.addThread(params));
  f.addTurn(randomUUID()); // A history entry missing from the allowed state index.
  f.close();
  const original=[f.index,f.history].map(fingerprint),progress=[];
  const scan=await scanCodex({root:f.root,onProgress:p=>progress.push(p)});
  assert.equal(scan.files,3);assert.equal(scan.failed,0);assert.equal(scan.sqliteThreads,3);assert.equal(scan.sqliteTurns,4);
  assert.deepEqual(progress.map(p=>p.done),[0,1,2,3]);
  assert.deepEqual([f.index,f.history].map(fingerprint),original);
  const main=scan.sessions.find(s=>s.turns.length===2);
  assert.deepEqual(main.turns.map(q=>q.question),['[PDF] A Study.pdf\n请阅读这篇。','进一步解释。']);
  assert.equal(main.turns[0].time,stamp);assert.equal(main.turns[0].model,'gpt-synthetic');
  for(const marker of ['forbidden','/private/','intermediate output','never-read',f.root,id])assert(!JSON.stringify(scan).includes(marker));
});
test('SQLite per-thread checkpoints skip unchanged data and detect same-length edits without modifying source',async t=>{
  const f=fixture(t),thread=f.addThread();
  const turn=f.addTurn(thread,{a:'原始回答'});
  const a=await scanCodex({root:f.root}),previous=Object.fromEntries(a.sessions.map(s=>[s.key,s.signature]));
  const b=await scanCodex({root:f.root,previous});
  assert.equal(b.skipped,1);assert.equal(b.sqliteSkipped,1);assert.equal(b.sessions.length,0);
  f.log.prepare("UPDATE thread_items SET item_json=? WHERE thread_id=? AND turn_id=? AND item_id='final'")
    .run(JSON.stringify({type:'agentMessage',phase:'final_answer',text:'更新回答'}),thread,turn);
  f.addTurn(thread,{q:'后续问题',time:stamp+2000});
  const c=await scanCodex({root:f.root,previous});
  assert.equal(c.sqliteTurns,2);assert.equal(c.sessions[0].turns[0].answer,'更新回答');
  assert.equal(c.sessions[0].turns[0].id,a.sessions[0].turns[0].id);
  assert.notEqual(c.sessions[0].signature,a.sessions[0].signature);
});
test('JSONL takes priority even after archival or renaming. A turn keeps its ID with millisecond clock skew',async t=>{
  const f=fixture(t),thread=f.addThread({rollout:'C:\\outside\\rollout-original.jsonl'}),turn=f.addTurn(thread);
  f.close();
  const first=await scanCodex({root:f.root});
  const archive=path.join(f.root,'archived_sessions');fs.mkdirSync(archive);
  const log=path.join(archive,'rollout-renamed.jsonl');
  const ts=new Date(stamp+7).toISOString();
  const entry=(type,payload)=>JSON.stringify({type,payload,timestamp:ts});
  fs.writeFileSync(log,[entry('session_meta',{id:thread}),entry('event_msg',{type:'task_started',turn_id:turn}),
    entry('response_item',{type:'message',role:'user',content:[{type:'input_text',text:'读一下这篇论文'}]}),
    entry('response_item',{type:'message',role:'assistant',phase:'final_answer',content:[{type:'output_text',text:'来自 JSONL'}]})].join('\n'));
  const second=await scanCodex({root:f.root});
  assert.equal(second.sqliteTurns,0);assert.equal(second.sessions.length,1);
  assert.equal(second.sessions[0].turns[0].answer,'来自 JSONL');
  assert.equal(second.sessions[0].turns[0].id,first.sessions[0].turns[0].id);
  const previous=Object.fromEntries(second.sessions.map(s=>[s.key,s.signature]));
  const third=await scanCodex({root:f.root,previous});
  assert.equal(third.skipped,1);assert.equal(third.sqliteTurns,0);assert.equal(third.sessions.length,0);
});
test('SQLite declines unknown schemas, views and symbolic links without leaking errors or disabling JSONL',async t=>{
  const f=fixture(t),id=f.addThread();f.addTurn(id);
  f.state.exec('DROP TABLE threads; CREATE VIEW threads AS SELECT private_value AS id FROM unrelated_accounts;');
  f.close();
  const archive=path.join(f.root,'archived_sessions');fs.mkdirSync(archive);
  fs.writeFileSync(path.join(archive,'rollout-ok.jsonl'),JSON.stringify({type:'session_meta',payload:{id:'jsonl'}}));
  const r=await scanCodex({root:f.root});
  assert.equal(r.sqliteFailed,1);assert.equal(r.sessions.length,1);assert(!JSON.stringify(r).includes('forbidden'));
  if(process.platform!=='win32'){
    fs.renameSync(f.index,f.index+'.original');fs.symlinkSync(f.index+'.original',f.index);
    const other=await scanCodex({root:f.root});
    assert.equal(other.sqliteFailed,1);assert.equal(other.sqliteTurns,0);
  }
});
test('SQLite missing or unsupported versions are isolated, cancellation releases read-only connections',async t=>{
  const f=fixture(t);f.addTurn(f.addThread());f.close();
  const ac=new AbortController();
  await assert.rejects(scanCodex({root:f.root,signal:ac.signal,onProgress:({done})=>{if(done)ac.abort();}}),{name:'AbortError'});
  fs.renameSync(f.history,path.join(f.root,'thread_history_other.sqlite'));
  const r=await scanCodex({root:f.root});
  assert.equal(r.files,0);assert.equal(r.sqliteThreads,0);
});
