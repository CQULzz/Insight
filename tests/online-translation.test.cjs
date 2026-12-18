'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {PaperTranslations,parseAnswers}=require('../main/online-translation.cjs');
const {OpenAI}=require('../main/ai.cjs');
const {Store}=require('../main/store.cjs');
function make(t){
  const store=Object.create(Store.prototype);store.db=new DatabaseSync(':memory:');
  store.db.exec('CREATE TABLE settings(k TEXT PRIMARY KEY,value TEXT NOT NULL)');
  const calls=[],local=[];
  const svc={key:()=>true,prefs:()=>({model:'gpt-6.3-astra'}),respond:async opts=>{
    calls.push(opts);
    return JSON.stringify({translations:JSON.parse(opts.input).segments.map(({id,text})=>({id,zh:'在线译文 '+text}))});
  }};
  const engine={translate:async([s])=>{local.push(s);return ['离线译文 '+s];},close(){}};
  let connected=true;
  const mt=new PaperTranslations(store,svc,{engine,online:()=>connected});
  t.after(()=>{mt.close();store.db.close();});
  return {store,mt,svc,local,calls,setOnline:b=>{connected=b;}};
}
test('Online translation coalesces active and catalogue reads, persists separately, and skips repeat requests',async t=>{
  const {mt,store,calls,local}=make(t);
  const [a,b]=await Promise.all([mt.translate(['Robot path','Robot  path','Path cost']),mt.translate(['Robot\npath'],{background:true})]);
  assert.equal(calls.length,1);assert.equal(JSON.parse(calls[0].input).segments.length,2);assert(calls[0].translation&&calls[0].schema);
  assert(a.every(r=>r.source==='online'));assert.deepEqual(b[0],a[0]);
  assert.deepEqual((await mt.translate(['Robot path']))[0],a[0]);assert.equal(calls.length,1);
  assert.deepEqual(local,[]);assert.equal(store.db.prepare('select count(*) n from translation_cache').get().n,2);
  assert.deepEqual(store.db.prepare('select * from settings').all(),[]);
});
test('Offline translations survive reconnect and model changes until the reader explicitly requests an upgrade',async t=>{
  const {mt,store,svc,setOnline,calls,local}=make(t);const title=['Ground vehicle exploration'];
  setOnline(false);assert.equal((await mt.translate(title))[0].reason,'当前离线');
  setOnline(true);store.local('prefs',{translation:'local'});
  assert.equal((await mt.translate(title,{retry:true}))[0].source,'local');
  store.local('prefs',{translation:'auto'});svc.key=()=>false;
  assert.equal((await mt.translate(title))[0].source,'local');
  assert.equal((await mt.translate(title,{retry:true}))[0].reason,'未连接模型服务');
  svc.key=()=>true;mt.reset();assert.equal(mt.cached(title)[0].needsOnline,false);
  assert.equal((await mt.translate(title))[0].source,'local');
  assert.equal(local.length,1);assert.equal(calls.length,0);
  assert.equal((await mt.translate(title,{retry:true}))[0].source,'online');
  assert.equal(calls.length,1);setOnline(false);assert.equal(mt.cached(title)[0].source,'online');
  assert.equal((await mt.translate(title))[0].source,'online');assert.equal(calls.length,1);
});
test('Automatic fallback avoids an unsuccessful call for each segment and allows retry even before cooldown',async t=>{
  const {mt,svc,local}=make(t);const normal=svc.respond;let attempts=0;
  svc.respond=async()=>{attempts++;throw Error('连接已中断');};
  const result=await mt.translate(['Ground robots','Path cost']);
  assert(result.every(x=>x.source==='local'&&x.reason));assert.equal(local.length,2);
  await mt.translate(['Other text']);assert.equal(attempts,1);svc.respond=normal;
  assert.equal((await mt.translate(['Other text'],{retry:true}))[0].source,'online');
  svc.respond=async()=>{throw Error('额度不足');};
  assert.equal((await mt.translate(['Insufficient quota']))[0].reason,'在线额度受限');
  mt.reset();svc.respond=normal;
  assert.equal((await mt.translate(['Insufficient quota']))[0].source,'local');
  assert.equal((await mt.translate(['Insufficient quota'],{retry:true}))[0].source,'online');
});
test('Bad numbers, changed equations, corrupt IDs or English-only mistranslations never replace valid translations',async t=>{
  const response=rows=>JSON.stringify({translations:rows.map(([id,zh])=>({id,zh}))});
  const values=parseAnswers(response([[2,'前沿点 $x+1$'],[1,'下降 14.1％ 和 9.5%'],[0,'仅余 4%']]),
    ['Reduced by 14%','Decrease of 14.1% and 9.5%','Frontier $x-1$']);
  assert.deepEqual(values,['','下降 14.1％ 和 9.5%','']);
  assert.deepEqual(parseAnswers(response([[0,'结果为 3.5']]),['Result is -3.5']),['']);
  assert.deepEqual(parseAnswers(response([[0,'Same English']]),['Same English']),['']);
  assert.throws(()=>parseAnswers(response([[0,'甲'],[0,'乙']]),['A','B']));
  assert.throws(()=>parseAnswers(response([[-1,'甲']]),['A']));
  const {mt,svc}=make(t);
  svc.respond=async()=>response([[0,'无人车探索'],[1,'误差 8%']]);
  const got=await mt.translate(['UGV exploration','Error 9%']);
  assert.equal(got[0].source,'online');assert.equal(got[1].source,'local');assert.match(got[1].reason,/校验/);
  assert.equal(mt.cached(['Error 9%'])[0].needsOnline,false);
});
test('Timeout and switching to local-only cancel work without saving late online results',async t=>{
  const {mt,svc,store}=make(t);
  svc.respond=async({signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  mt.timeout=25;
  const awake=setTimeout(()=>{},3000);
  try{
    const [r]=await mt.translate(['Timeout']);assert.equal(r.source,'local');assert.match(r.reason,/超时/);
    mt.reset();const pending=mt.translate(['Secret paper']);store.local('prefs',{translation:'local'});mt.reset();
    assert.equal((await pending)[0].source,'local');assert.equal(mt.cached(['Secret paper'])[0].source,'local');
    assert.equal(mt.controllers.size,0);assert.equal(mt.inflight.size,0);
  }finally{clearTimeout(awake);}
});
test('Translation batches are bounded and never override the saved reasoning effort of GPT reading',async t=>{
  const {mt}=make(t);
  await assert.rejects(mt.translate(Array(13).fill('Text')),/批次/);
  await assert.rejects(mt.translate(Array(3).fill('a'.repeat(1800))),/批次/);
  await assert.rejects(mt.translate([{}]),/长度/);
  const sent=[];
  const client=new OpenAI(async(_url,opts)=>{sent.push(JSON.parse(opts.body));return Response.json({output_text:'中文'});},()=> 'test-only',()=> 'max');
  const options={input:'text',schema:{type:'object'},model:'gpt-6.3-astra'};
  await client.respond({...options,translation:true});await client.respond(options);
  assert.deepEqual(sent.map(b=>b.reasoning.effort),['low','max']);assert(sent.every(b=>!b.store));
  assert.deepEqual(sent.map(b=>b.text.format.name),['paper_translation','reading_notes']);
});

test('Private Chinese shelf headings use local inference or saved translations without sending the list to the model',async t=>{
  const {mt,calls,local}=make(t);
  const text='Private manuscript heading';
  const result=await mt.translate([text],{localOnly:true,background:true});
  assert.equal(result[0].source,'local');assert.deepEqual(local,[text]);assert.equal(calls.length,0);
  await mt.translate([text],{localOnly:true,background:true});
  assert.equal(calls.length,0);assert.equal(local.length,1);
  const publicHeading='Published demonstration';
  await mt.translate([publicHeading]);
  assert.equal(calls.length,1);
  assert.equal((await mt.translate([publicHeading],{localOnly:true}))[0].source,'online');
  assert.equal(calls.length,1);
});

test('Old saved segments survive the former size cap, offline restarts and failed manual upgrades',async t=>{
  const {mt,store,svc,setOnline,calls,local}=make(t);
  const online='Autonomous planning',offline='Autonomous mapping';
  const [saved]=await mt.translate([online]);
  setOnline(false);
  const [fallback]=await mt.translate([offline]);
  store.db.exec(`WITH RECURSIVE a(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM a WHERE i<30000)
    INSERT INTO translation_cache SELECT 'fixture'||i,'历史译文',9999999999999 FROM a`);
  setOnline(true);
  const restart=new PaperTranslations(store,svc,{engine:{translate:async()=>['新译文'],close(){}}});
  t.after(()=>restart.close());
  await restart.translate(['New heading']);
  await restart.translate(['New local fragment'],{localOnly:true});
  const initialCalls=calls.length;
  svc.key=()=>{throw Error('Cached data must not require model access');};
  const rows=await restart.translate([online,offline]);
  assert.equal(rows[0].zh,saved.zh);assert.equal(rows[1].zh,fallback.zh);
  assert.equal(calls.length,initialCalls);assert.equal(local.length,1);
  svc.key=()=>true;
  const respond=svc.respond;
  let attempts=0;
  svc.respond=async()=>{attempts++;throw Error('service unavailable');};
  const mixed=await restart.translate([online,offline],{retry:true});
  assert.equal(attempts,1);assert.equal(mixed[0].zh,saved.zh);
  assert.equal(mixed[1].zh,fallback.zh);assert.match(mixed[1].reason,/暂不可用/);
  restart.reset();
  assert.equal((await restart.translate([offline]))[0].zh,fallback.zh);
  assert.equal(attempts,1);
  svc.respond=respond;
  const upgraded=await restart.translate([online,offline],{retry:true});
  assert(upgraded.every(row=>row.source==='online'));
  assert.deepEqual(JSON.parse(calls.at(-1).input).segments,[{id:0,text:offline}]);
  assert.equal(calls.length,initialCalls+1);
});
