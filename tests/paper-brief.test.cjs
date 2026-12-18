'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Store}=require('../main/store.cjs');
const {ModelService}=require('../main/model-service.cjs');
const {PaperBriefs,keyFor}=require('../main/paper-brief.cjs');
const {AI_FIELDS}=require('../main/data.cjs');

const paper={id:'2612.00001',title:'无人车的前沿点选择',
  summary:'We rank frontier points by coverage and path cost. Our simulated robot revisited fewer corridors.',
  authors:['Private Author'],AI:{tldr:'Legacy extract'},note:'Private annotation'};
const second={...paper,id:'2612.00002',title:'无人车局部导航'};
const AI={tldr:'兼顾新增地图面积和行驶距离，能让无人车少走重复的路。',
  motivation:'反复穿越已经建图的走廊会浪费探索时间。',
  method:'给各候选前沿点的覆盖收益与路径代价打分，据此安排探索次序。',
  result:'仿真中车辆更少返回走过的走廊，摘要没有报告具体降幅。',
  conclusion:'这一取舍有助于减少重复行驶，实际环境中的效果还需核实。'};
const answer=JSON.stringify(AI);
function setup(t){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'insight-brief-'));
  const f={base,calls:[],online:true,hasKey:true,model:'gpt-6.3-astra'};
  f.service={key:()=>f.hasKey,prefs:()=>({model:f.model}),respond:async args=>{
    f.calls.push(args);
    return f.reply?f.reply(args):answer;
  }};
  f.open=()=>{
    f.store=new Store(base);
    f.briefs=new PaperBriefs(f.store,f.service,{online:()=>f.online});
  };
  f.close=()=>{f.briefs.close();f.store.close();};
  f.open();
  t.after(()=>{f.close();fs.rmSync(base,{recursive:true,force:true});});
  return f;
}
function addPages(store,id,pages){
  store.putFile(id,Buffer.from('%PDF-1.4\nSynthetic unit test fixture, no real PDF.\n%%EOF'));
  assert(store.setPages(id,pages));
}
test('Briefs coalesce requests, send only title and abstract, and never create library or sync records',async t=>{
  const f=setup(t),{briefs,store,calls}=f;
  addPages(store,paper.id,['Not included: unrelated private pages from an indexed local copy.']);
  assert.equal(await briefs.get(paper,{cacheOnly:true}),null);
  assert.equal(calls.length,0);
  const [a,b,c]=await Promise.all([briefs.get(paper),briefs.get({...paper}),briefs.get(paper,{manual:true})]);
  assert.deepEqual(a,b);assert.deepEqual(a,c);assert.deepEqual(a.AI,AI);
  assert.equal(a.model,f.model);assert.equal(a.scope,'论文摘要');assert(Number.isFinite(a.time));
  assert.deepEqual(await briefs.get(paper),a);
  assert.equal(calls.length,1);
  assert.deepEqual(JSON.parse(calls[0].input),{题名:paper.title,摘要:paper.summary});
  assert.equal(calls[0].brief,true);assert.equal(calls[0].schema.additionalProperties,false);
  assert.deepEqual(calls[0].schema.required,AI_FIELDS);
  assert.deepEqual(store.entries(),[]);assert.deepEqual([...store.dirtyRows()],[]);assert.equal(store.pending(),0);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM paper_briefs').get().n,1);
});
test('Revised abstracts and titles do not reuse stale results, and a disk cache survives offline restart without a key',async t=>{
  const f=setup(t),a=await f.briefs.get(paper);
  const revision={...paper,summary:paper.summary+' Hardware trials are pending.'};
  const renamed={...paper,title:'地面车如何选择探索目标'};
  assert.equal(await f.briefs.get(revision,{cacheOnly:true}),null);
  assert.equal(await f.briefs.get(renamed,{cacheOnly:true}),null);
  f.model='gpt-5-mini';
  const updated={...AI,conclusion:'作者计划继续进行硬件测试，目前只能判断仿真效果。'};
  f.reply=()=>JSON.stringify(updated);
  const b=await f.briefs.get(revision);
  assert.deepEqual(b.AI,updated);assert.equal(b.model,f.model);
  assert.deepEqual(JSON.parse(f.calls[1].input),{题名:paper.title,摘要:revision.summary});
  f.close();f.online=false;f.hasKey=false;f.open();
  assert.deepEqual(await f.briefs.get(paper),a);assert.deepEqual(await f.briefs.get(revision),b);
  assert.equal(await f.briefs.get(renamed,{cacheOnly:true}),null);
  await assert.rejects(f.briefs.get(renamed),/离线/);
  f.online=true;await assert.rejects(f.briefs.get(renamed),/连接|配置/);
  assert.equal(f.calls.length,2);assert.equal(f.store.pending(),0);
});
test('Automatic opt-out, original-language and local-only preferences suppress generation but leave existing briefs readable',async t=>{
  const {briefs,store,calls}=setup(t);
  for(const prefs of [{autoBrief:false},{reading:'en'},{translation:'local'}]){
    store.local('prefs',prefs);
    await assert.rejects(briefs.get(paper),/暂停/);
    assert.equal(await briefs.get(paper,{cacheOnly:true}),null);
  }
  assert.equal(calls.length,0);
  store.local('prefs',{autoBrief:false});
  const manual=await briefs.get(paper,{manual:true});
  assert.deepEqual(manual.AI,AI);
  store.local('prefs',{translation:'local'});
  assert.deepEqual(await briefs.get(paper),manual);
  assert.equal(calls.length,1);
});
test('No abstract means no automatic PDF upload. Explicit PDF generation sends bounded, page-labelled passages only',async t=>{
  const {briefs,store,calls}=setup(t),p={...paper,summary:''};
  await assert.rejects(briefs.get(p,{manual:true,usePdf:true}),/没有可提取/);
  addPages(store,p.id,['Abstract: synthetic exploration method.','Results from synthetic planning trials. '.repeat(1200)]);
  for(const options of [{},{manual:true},{usePdf:true},{manual:1,usePdf:true}]){
    await assert.rejects(briefs.get(p,options),/暂无摘要/);
  }
  assert.equal(calls.length,0);
  const result=await briefs.get(p,{manual:true,usePdf:true});
  assert.equal(result.scope,'PDF 相关段落');assert.deepEqual(result.AI,AI);
  const input=JSON.parse(calls[0].input),text=input['PDF 相关段落'];
  assert.deepEqual(Object.keys(input).sort(),['PDF 相关段落','题名'].sort());assert.equal(input.题名,p.title);
  assert.match(text,/\[第 1 页\]/);assert.match(text,/\[第 2 页\]/);
  assert(text.length<18500);assert(!text.includes(p.note));
  assert.equal(await briefs.get(paper,{cacheOnly:true}),null);
  assert.notEqual(keyFor({...p,pdfKey:'pdf-a'}),keyFor({...p,pdfKey:'pdf-b'}));
  assert.deepEqual(await briefs.get(p),result);assert.equal(calls.length,1);
});
test('Invalid, duplicated or copied text never becomes a summary and can be retried without poisoning the cache',async t=>{
  const f=setup(t),p={...paper,summary:'机器人在已探索走廊中反复通行。'+paper.summary};
  const variations=[null,{}, {...AI,result:''},{...AI,result:42},{...AI,method:paper.summary},
    {...AI,tldr:p.title},{...AI,result:'机器人在已探索走廊中 反复通行。'},
    {...AI,method:'未识别到对应原句，请查阅原文。'},{...AI,result:AI.method+' '},
    {...AI,tldr:'测'.repeat(321)},{...AI,conclusion:'试'.repeat(1501)}];
  for(const text of ['{invalid',...variations.map(v=>JSON.stringify(v))]){
    f.reply=()=>text;
    await assert.rejects(f.briefs.get(p),/完整的中文总结/);
    assert.equal(f.briefs.inflight.size,0);assert.equal(f.briefs.cached(p),null);
  }
  f.reply=()=>answer;
  assert.deepEqual((await f.briefs.get(p)).AI,AI);
  f.store.db.prepare('UPDATE paper_briefs SET body=? WHERE hash=?').run('{bad cache',keyFor(p));
  assert.equal(f.briefs.cached(p),null);
  assert.deepEqual((await f.briefs.get(p)).AI,AI);
});
test('Cancellation discards late results even if a provider ignores abort and a replacement request is already active',async t=>{
  const f=setup(t),pending=[];
  f.reply=()=>{const work=Promise.withResolvers();pending.push(work);return work.promise;};
  const original=f.briefs.get(paper);
  const manual=f.briefs.get(second,{manual:true});
  f.briefs.reset(true);
  assert(f.calls[0].signal.aborted);assert(!f.calls[1].signal.aborted);
  const replacement=f.briefs.get(paper);
  pending[0].resolve(answer);await assert.rejects(original,/已停止/);
  assert.equal(f.briefs.cached(paper),null);
  const joined=f.briefs.get(paper);assert.equal(f.calls.length,3);
  pending[1].resolve(answer);pending[2].resolve(answer);
  assert.deepEqual((await manual).AI,AI);assert.deepEqual(await joined,await replacement);
  assert.equal(f.briefs.inflight.size,0);
  const third={...paper,id:'2612.00003'},last=f.briefs.get(third,{manual:true});
  f.briefs.close();assert(f.calls.at(-1).signal.aborted);
  pending[3].resolve(answer);await assert.rejects(last,/已停止/);
  assert.equal(f.briefs.cached(third),null);await assert.rejects(f.briefs.get(paper),/关闭/);
});
test('A timeout and service errors leave no failed entry or provider details in the UI or cache',async t=>{
  const f=setup(t);
  f.briefs.timeout=25;
  f.reply=({signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  const awake=setTimeout(()=>{},2000);
  try{await assert.rejects(f.briefs.get(paper),/超时/);}finally{clearTimeout(awake);}
  for(const [reason,expected] of [['密钥失效',/模型设置/],['额度不足',/额度/],['provider failure',/网络和模型服务/]]){
    f.reply=()=>{throw Error(reason+' hidden-provider-detail');};
    await assert.rejects(f.briefs.get(paper),e=>expected.test(e.message)&&!e.message.includes('hidden-provider-detail'));
    assert.equal(f.briefs.cached(paper),null);assert.equal(f.briefs.inflight.size,0);
  }
});
test('Responses uses the selected model and strict brief schema without changing GPT deep-read effort',async t=>{
  const f=setup(t),sent=[],prefs={provider:'openai',model:'gpt-6.3-astra',effort:'max'};
  const client=new ModelService(f.store,{get:()=> 'synthetic-test-placeholder'},async(_url,options)=>{
    sent.push(JSON.parse(options.body));return Response.json({output_text:answer});
  },()=>prefs);
  f.briefs.service=client;
  await f.briefs.get(paper);
  await client.respond({model:prefs.model,input:'synthetic deep read',schema:{type:'object'}});
  prefs.model='gpt-5-mini';
  const res=await f.briefs.get(second);
  assert.equal(res.model,prefs.model);
  assert.deepEqual(sent.map(b=>b.model),['gpt-6.3-astra','gpt-6.3-astra','gpt-5-mini']);
  assert.deepEqual(sent.map(b=>b.reasoning?.effort),['low','max',undefined]);
  assert.deepEqual(sent.map(b=>b.text.format.name),['paper_brief','reading_notes','paper_brief']);
  assert(sent.every(b=>b.store===false&&b.text.format.strict===true));
  assert.equal(prefs.effort,'max');assert.equal(client.pending,0);
});

test('Follow-up questions can refer to the current summary without passing legacy snippets or PDF-only material',async t=>{
  const {context}=require('../main/ai.cjs');
  const {briefs,store}=setup(t);
  await briefs.get(paper);
  const fromCache=context(store,paper,'为什么？','',0,false,p=>briefs.cached(p));
  assert.deepEqual(JSON.parse(fromCache.source).文献信息.结构化解读,AI);
  assert(!fromCache.source.includes('Legacy extract'));
  const revised=context(store,{...paper,summary:paper.summary+' Revised.'},'','',0,false,p=>briefs.cached(p));
  assert.equal(JSON.parse(revised.source).文献信息.结构化解读,undefined);
  const withoutAbstract={...paper,summary:''};
  assert.throws(()=>context(store,withoutAbstract,'','',0,false,()=>{throw Error('unexpected cache read');}),/尚无可读文字/);
});

test('Previously generated summaries remain on disk beyond the former 3000-entry cap',async t=>{
  const f=setup(t),saved=await f.briefs.get(paper);
  f.store.db.exec(`WITH RECURSIVE a(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM a WHERE i<3000)
    INSERT INTO paper_briefs SELECT 'fixture'||i,'{}',9999999999999 FROM a`);
  await f.briefs.get(second);
  f.close();f.online=false;f.hasKey=false;f.open();
  assert.deepEqual(await f.briefs.get(paper),saved);
  assert.equal(f.calls.length,2);
});
