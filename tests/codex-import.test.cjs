'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {CodexImport}=require('../main/codex.cjs');
const {fixture,environment}=require('./cloud-environment.cjs');
const {ReadingAI}=require('../main/ai.cjs');
const {reconcile}=require('../main/sync.cjs');
const {save,restore}=require('../main/backup.cjs');
const {localDay}=require('../main/data.cjs');
const base=new Date(2026,9,10,20,30).getTime();
const date=localDay(base);
const notes=[
  ['解读 arXiv:2403.01234 这篇论文的创新点？','作者选取了新的边界条件。'],
  ['帮我分析 DOI:10.1234/Codex-Original 的主要结果。','作者比较了两种实验。'],
  ['看看《未知环境中的自主探索》这篇论文。','作者验证了多车协作的探索效率。'],
  ['换个话题，现在讨论奇异函数','数值例子使用 EpsilonExample。']
];
function session(t,pairs=notes,client={key:()=>false}){
  const f=fixture();t.after(()=>f.done());
  const file=path.join(f.tmp,'sessions','rollout-original.jsonl');
  fs.mkdirSync(path.dirname(file));
  let at=base;
  function append(rows){
    for(const [question,answer] of rows){
      at+=60000;
      fs.appendFileSync(file,[['user',question],['assistant',answer]].map(([role,text])=>JSON.stringify({
        type:'response_item',timestamp:new Date(at).toISOString(),payload:{role,type:'message',phase:role==='assistant'?'final_answer':undefined,content:[{type:'text',text}]}
      })).join('\n')+'\n');
    }
  }
  append(pairs);
  const store=f.open(),imp=new CodexImport(store,client,{root:f.tmp,model:()=>'gpt-test'});
  t.after(()=>imp.cancel());
  return {store,imp,f,append,file};
}
test('Codex import is atomic, preserves unreviewed rows, journal dates and cross-device IDs',async t=>{
  const {imp,store,f,append}=session(t);
  const first=await imp.scan();
  assert.equal(first.items.length,3);assert.equal(store.entries().length,0);
  const [c,b,a]=first.items;
  assert.throws(()=>imp.save({items:[{id:a.id},{id:'invalid'}]}),/重新扫描/);
  assert.equal(store.entries().length,0);
  assert.equal(imp.save({items:[{id:a.id},{id:b.id}],auto:true}).added,2);
  assert.equal(store.get('qa',a.id).paper,'2403.01234');
  assert.equal(store.get('qa',a.id).time,base+60000);
  assert.match(store.get('qa',b.id).paper,/^ref-/);
  assert.equal(store.recentReplies('2403.01234').length,0);
  assert.equal((await imp.scan()).items[0].id,c.id);
  const more=imp.save({items:[{id:c.id,index:-1,title:'复核题名'}]});
  assert.equal(more.added,1);
  assert.equal(store.get('qa',c.id).title,'复核题名');
  const next=await imp.scan();
  assert.equal(next.duplicates,3);assert.equal(next.items.length,0);
  assert.equal((await imp.scan()).skipped,1);
  append([['请分析 arXiv:2512.11111 的方法','作者采用了变分计算。']]);
  assert.equal((await imp.scan()).autoAdded,1);
  const other=f.open();other.merge(store.entries());
  const again=new CodexImport(other,{}, {root:f.tmp});
  const same=await again.scan();assert.equal(same.items.length,0);assert.equal(same.duplicates,4);
  assert.equal(other.chatDay(date).length,4);assert(other.markdown(date).includes('复核题名'));
  assert.equal(other.getLocal('codex:auto'),null);
  assert(!JSON.stringify(other.entries()).includes(f.tmp));again.cancel();
});
test('Local keyword recovery can surface missed answers but never silently saves or sends them',async t=>{
  const {imp,store}=session(t);
  store.local('codex:auto',true);
  const r=await imp.scan({keyword:'epsilonexample'});assert.equal(r.items.length,1);assert.equal(r.items[0].confidence,'review');
  assert.equal(store.pending(),0);assert.equal(store.chatDay(date).length,0);
  await assert.rejects(imp.scan({keyword:' '}),/关键词/);
  assert.equal(imp.save({items:[{id:r.items[0].id,index:-1}]}).added,1);
  assert.match(store.chatDay(date)[0].title,/Codex 论文讨论/);
  await assert.rejects(imp.refine({ids:['no-such-id']}),/变化/);
  const promise=imp.scan({full:true});imp.cancel();await assert.rejects(promise,/停止/);
  assert.equal(store.chatDay(date).length,1);
});
test('Only selected, redacted excerpts reach GPT, and fabricated references cannot be linked',async t=>{
  const calls=[];
  const client={key:()=>true,async respond(args){
    calls.push(args);
    return JSON.stringify({matches:[{number:0,relevant:true,title:'Not mentioned in the history',doi:'10.9999/made-up',arxiv:'2309.12345'}]});
  }};
  const secret='sk-'+'z'.repeat(30);
  const {imp,store}=session(t,[['请解释这篇论文的方法，密钥='+secret+'。'+'例'.repeat(1100),'作者使用了很多样品。'+'答'.repeat(3000)],notes[1]],client);
  const r=await imp.scan();assert.equal(calls.length,0);assert.equal(r.items.length,2);
  const cx=r.items.find(x=>x.redacted);
  assert(cx);assert(!JSON.stringify(r).includes(secret));
  const result=await imp.refine({ids:[cx.id]});
  assert.equal(calls.length,1);assert.equal(calls[0].model,'gpt-test');
  const str=calls[0].input;assert(!str.includes(secret));assert(!str.includes('Codex-Original'));
  const [sent]=JSON.parse(str);assert(sent.question.length<=900&&sent.answer.length<=1200);
  assert.equal(result.items.find(x=>x.id===cx.id).papers.length,0);assert.equal(store.entries().length,0);
});
test('Summary and follow-up consent is per imported record, including after manual one-time summary',async t=>{
  const {imp,store}=session(t,[notes[0],['图 2 中这个峰为什么更高？','因为边界条件选择不同。']]);
  const {items}=await imp.scan();assert.equal(items.length,2);
  imp.save({items:[items[1]],allowAI:false});
  const calls=[];
  const ai=new ReadingAI(store,{key:()=>true,respond:async({input})=>{calls.push(JSON.stringify(input));return '答复';}});
  t.after(()=>ai.shutdown());
  ai.catchup();assert.equal(ai.status().scheduled.length,0);
  imp.save({items:[items[0]],allowAI:true});
  await ai.summarize(date,false);assert(!calls[0].includes('创新点'));assert(calls[0].includes('图 2'));
  await ai.summarize(date,true,true);assert(calls[1].includes('创新点'));
  assert(!ai.stale(date));assert.equal(store.recentReplies('2403.01234').length,1);
  await ai.ask(store.get('paper','2403.01234'),{question:'这些结果能推广吗？'});
  assert(!calls[2].includes('创新点'));assert(calls[2].includes('图 2'));
});
test('Imported references survive encrypted backup and an encrypted two-device sync',async t=>{
  const {imp,store,f}=session(t,[notes[1]]);
  const {items}=await imp.scan();imp.save({items});
  const file=path.join(f.tmp,'move.plbackup');
  await save(store,file,'codex-offline-test');const restored=f.open();
  await restore(restored,file,'codex-offline-test');
  assert.deepEqual(restored.chatDay(date),store.chatDay(date));
  const c=await environment();t.after(()=>c.close());
  const a=await c.actor(),b=await c.actor(),peer=f.open();
  await reconcile(store,a.cloud,a.link);await reconcile(peer,b.cloud,b.link);
  assert.equal(store.pending(),0);assert.deepEqual(peer.chatDay(date),store.chatDay(date));
  assert.equal(peer.get('paper',peer.chatDay(date)[0].paper).doi,'10.1234/codex-original');
  const result=await c.dbs[0].prepare('SELECT payload FROM pl_events').all();
  assert(!JSON.stringify(result).includes('Codex-Original'));
});
test('Resolve cached arXiv metadata and never replace a full paper with its previous stub',async t=>{
  const {imp,store}=session(t,notes.slice(0,1));
  const id='2403.01234',issueDate='2024-03-05';
  const [turn]=(await imp.scan()).items;
  const full={id,authors:['Demo Author'],title:'A Study of Ground Robots',summary:'We study robots.',categories:['cs.RO']};
  store.cache(issueDate,[full]);
  imp.save({items:[{id:turn.id}]});
  assert.equal(store.get('paper',id).summary,full.summary);
  assert.equal(store.get('paper',id).date,issueDate);
  assert.equal(store.touch({id,title:'arXiv:'+id,date,authors:[],categories:[]}).title,full.title);
  assert.deepEqual(store.get('paper',id).authors,full.authors);
});
