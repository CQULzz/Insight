'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,sample}=require('./cloud-environment.cjs');
const {normalize,localDay,day,sha,parseFeed,Feed}=require('../main/data.cjs');
const {ReadingAI,OpenAI,evidence,parseStream,context,validEffort}=require('../main/ai.cjs');
const {Secrets}=require('../main/secrets.cjs');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const paper=()=>normalize(sample(),'2026-12-16');
function storeFor(t){const db=fixture();t.after(()=>db.done());return db.open();}
const msg=text=>({type:'message',content:[{type:'output_text',text}]});
const qa=(p,day,text='answer')=>({id:randomUUID(),paper:p.id,day,title:p.title,time:Date.now(),question:'Q',answer:text,status:'done',model:'test'});
test('Astra defaults and saved choices apply to streamed questions, structured analysis and daily summaries',async t=>{
  const store=storeFor(t),p=paper(),trace=[];
  const client=new OpenAI(async(_url,opt)=>{
    const body=JSON.parse(opt.body);trace.push(body);
    const schema=body.text?.format.schema;
    return Response.json({output_text:schema?JSON.stringify(Object.fromEntries(schema.required.map(k=>[k,'测试内容']))):'模拟回答'});
  },()=> 'synthetic-key');
  const ai=new ReadingAI(store,client);t.after(()=>ai.shutdown());
  assert.equal(ai.prefs().model,'gpt-6.3-astra');assert.equal(ai.prefs().effort,'max');
  const q=await ai.ask(p,{question:'测试问题'});assert.equal(q.status,'done');
  await ai.analyze(p);await ai.summarize(q.day);
  assert.equal(trace.length,3);assert.equal(trace[0].stream,true);assert.equal(trace[1].text.format.strict,true);
  assert(trace.every(b=>b.model==='gpt-6.3-astra'&&b.reasoning.effort==='max'&&b.store===false));
  store.local('ai',{model:'gpt-5.2',summaryModel:'gpt-4.1-mini'});
  assert.equal(ai.prefs().effort,'max');assert.equal(ai.prefs().model,'gpt-5.2');
  await ai.ask(p,{question:'保留旧版偏好'});await ai.summarize(q.day);
  assert.deepEqual(trace.slice(-2).map(b=>b.model),['gpt-5.2','gpt-4.1-mini']);assert(trace.slice(-2).every(b=>!('reasoning' in b)));
});
test('Astra accepts documented effort choices only and never silently selects a fallback',async()=>{
  const model='gpt-6.3-astra',trace=[];let effort='max',deny=false;
  const client=new OpenAI(async(url,opt)=>{
    if(url.endsWith('/models'))return Response.json({data:['gpt-5-mini',model,'gpt-image-1',model,'o3'].map(id=>({id}))});
    trace.push(JSON.parse(opt.body));
    if(deny)return Response.json({error:{code:'model_not_found'}},{status:404});
    return Response.json({output_text:'示例'});
  },()=> 'synthetic-key',()=>effort);
  const names=await client.models();assert.equal(names[0],model);assert.equal(names.length,3);assert(!names.includes('gpt-image-1'));
  for(effort of ['low','medium','high','xhigh','max']){
    assert(validEffort(effort));await client.respond({model,input:'示例'});
    assert.deepEqual(trace.at(-1).reasoning,{effort});
  }
  await client.respond({model:model+'-2026-12-01',input:'示例'});assert.deepEqual(trace.at(-1).reasoning,{effort:'max'});
  for(effort of ['ultra','',5,{},null]){
    assert.equal(validEffort(effort),false);
    await assert.rejects(client.respond({model,input:'示例'}),/推理强度/);
  }
  assert.equal(trace.length,6);
  effort='max';deny=true;await assert.rejects(client.respond({model,input:'示例'}),/不会自动更换模型/);
  assert.equal(trace.length,7);assert.equal(trace.at(-1).model,model);
});
test('Published papers send DOI, venue and year instead of presenting an internal identifier as arXiv',t=>{
  const store=storeFor(t),doi='10.1234/test';
  const p=normalize({...sample(),id:'pub-'+sha(doi),doi,venue:'Example Conf',pubType:'conference'},'2024-02-01');
  const metadata=JSON.parse(context(store,p,'','',0,false).source).文献信息;
  assert.equal(metadata.DOI,p.doi);assert.equal(metadata.刊会名称,p.venue);assert.equal(metadata.年份,p.year);
  assert(!('arXiv编号' in metadata));assert.equal(JSON.parse(context(store,paper(),'','',0,false).source).文献信息.arXiv编号,paper().id);
});
test('OpenAI Responses API, split multibyte SSE, refusal, errors and safe handling of truncated output',async()=>{
  const data=['模型','输出：','中文 $x$'].map(delta=>({type:'response.output_text.delta',delta}));
  data.push({type:'response.completed',response:{output:[msg('模型输出：中文 $x$')]}});
  const bytes=Buffer.from(data.map(o=>'data: '+JSON.stringify(o)+'\r\n\r\n').join(''));
  let actual='';
  const source=new ReadableStream({start(controller){for(const b of bytes)controller.enqueue(Uint8Array.of(b));controller.close();}});
  assert.equal(await parseStream(source,t=>actual+=t),'模型输出：中文 $x$');assert.equal(actual,'模型输出：中文 $x$');
  await assert.rejects(parseStream([Buffer.from('data: {"type":"response.output_text.delta","delta":"a"}\n')],()=>{}),/中断/);
  await assert.rejects(parseStream([Buffer.from('data: {"type":"response.incomplete"}\n')],()=>{}),/限制/);
  const oa=new OpenAI(async(url,opt)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');assert.equal(opt.redirect,'error');
    assert.equal(JSON.parse(opt.body).store,false);
    return Response.json({error:{code:'invalid_api_key',message:'never echo a secret'}},{status:401});
  },()=> 'secret-placeholder');
  await assert.rejects(oa.respond({model:'test-model',input:'q'}),v=>v.message.includes('密钥无效')&&!v.message.includes('secret'));
});
test('Local PDF evidence stays bounded, includes indicated pages, no accidental cross-paper history',async t=>{
  const store=storeFor(t),p=paper();
  const ev=evidence(['abstract','long '.repeat(9400),'Frontier planning: lidar','extra'.repeat(3000)],'frontier lidar',3,1500);
  assert.match(ev,/第 3 页/);assert(ev.length<1900);
  const q=qa({...p,id:'2312.01234'},localDay(),'confidential-other-paper');
  store.write('qa',q.id,q);
  let sent;
  const ai=new ReadingAI(store,{key:()=>true,respond:async args=>{sent=args;args.onText('演示');return '演示答复';}});
  const reply=await ai.ask(p,{question:'请解释材料',quote:'test paragraph',page:3});
  assert.equal(reply.answer,'演示答复');assert.equal(reply.status,'done');
  assert(!JSON.stringify(sent.input).includes('confidential-other-paper'));
  assert.equal(store.chatDay(localDay()).length,2);assert(ai.status().scheduled.length===1);ai.shutdown();
});
test('Abort preserves streamed content and cancelled turn, reports the date of the original question',async t=>{
  const store=storeFor(t),p=paper();
  const ai=new ReadingAI(store,{key:()=>true,respond:({onText,signal})=>new Promise((_,reject)=>{onText('已收到部分');signal.addEventListener('abort',()=>reject(Error('abort')));})});
  const pending=ai.ask(p,{question:'中止？'});assert(store.chatDay(localDay())[0].question==='中止？');ai.stop(p.id);
  const turn=await pending;assert.equal(turn.status,'cancelled');assert.equal(turn.answer,'已收到部分');
  assert(store.markdown(turn.day).includes('已收到部分'));assert(!ai.stale(turn.day));ai.shutdown();
});
test('Previous date catch-up, per-day fingerprints, long summaries and no duplicate billing after catch-up',async t=>{
  const store=storeFor(t),p=paper(),prev=localDay(Date.now()-86400000);
  const q=qa(p,prev,'材料'.repeat(27000));store.write('qa',q.id,q);
  let calls=0;
  const ai=new ReadingAI(store,{key:()=>true,respond:async({input,model})=>{assert(!input.includes('今日保密'));assert.equal(model,'test-daily');calls++;return '小结 '+calls;}});
  store.local('ai',{model:'main',summaryModel:'test-daily',autoDigest:true,wait:1});
  ai.catchup();assert.deepEqual(ai.status().scheduled,[prev]);
  const today=qa(p,localDay(),'今日保密');store.write('qa',today.id,today);
  const digest=await ai.summarize(prev,false);assert.equal(calls,3);assert.equal(digest.count,1);
  assert.equal((await ai.summarize(prev,false)).text,digest.text);assert.equal(calls,3);
  assert(!ai.stale(prev));assert(ai.stale(localDay()));
  const text=fs.readFileSync(path.join(store.journal,prev+'.md'),'utf8');assert(text.includes(q.answer));assert(!text.includes('今日保密'));
  ai.shutdown();
});
test('Summary and structured interpretation preserve prior successful output on invalid data or network failure',async t=>{
  const store=storeFor(t),p=paper(),date=localDay(),q=qa(p,date);store.write('qa',q.id,q);
  let broken=false;
  const client={key:()=>true,respond:async({schema})=>{if(broken&&schema)return '{}';if(broken)throw Error('网络连接中断');return schema?JSON.stringify(Object.fromEntries(schema.required.map(k=>[k,'first']))):'已完成';}};
  const ai=new ReadingAI(store,client);await ai.analyze(p);await ai.summarize(date);
  broken=true;await assert.rejects(ai.analyze(p));await assert.rejects(ai.summarize(date));
  assert.equal(store.get('analysis',p.id).AI.method,'first');assert.equal(store.get('digest',date).text,'已完成');
  ai.shutdown();
});
test('Crash recovery marks incomplete turns and rebuilds local journal',t=>{
  const f=fixture();t.after(()=>f.done());const s=f.open('one'),p=paper(),date=localDay();
  const q=qa(p,date,'中间答案');q.status='streaming';s.write('qa',q.id,q);
  assert.equal(s.entries().some(r=>r.kind==='qa'),false);f.close(s);
  const r=f.open('one');assert.equal(r.get('qa',q.id).status,'interrupted');
  assert(fs.readFileSync(path.join(r.journal,date+'.md'),'utf8').includes('中间答案'));
});
test('Secure storage unavailable means memory-only credentials, never included in the export',async t=>{
  const store=storeFor(t),secrets=new Secrets(store,{isAsyncEncryptionAvailable:async()=>false});
  await secrets.load();await secrets.set('api','no-network-placeholder');await secrets.set('sync',{token:'secret-placeholder'});
  assert(!secrets.state().secure);assert(secrets.state().hasKey);
  assert.equal(store.getLocal('secret:api'),null);assert(!JSON.stringify(store.entries()).includes('placeholder'));
  assert.equal(new Secrets(store,{}).get('api'),undefined);
});
test('Fresh library has no bundled discovery, personal records or pending writes',async t=>{
  const store=storeFor(t),date='2026-12-16';
  const feed=new Feed(store,async()=>{throw Error('offline');});
  assert.deepEqual(feed.initial(),{date:localDay(),origin:'empty',papers:[]});
  assert.deepEqual(store.entries(),[]);assert.equal(store.pending(),0);
  assert.deepEqual(await feed.calendar(),{dates:[],live:false});
  assert.equal((await feed.issue(date)).origin,'missing');
  assert.throws(()=>parseFeed(JSON.stringify(sample())));
  assert.equal(day('2025-02-29'),false);assert.equal(day('2024-02-29'),true);
  assert.equal(store.pending(),0);
});
test('Only authenticated PDF identity is accepted, malformed merge rolls back completely',t=>{
  const s=storeFor(t),p=paper();
  assert.throws(()=>s.putFile('pdf-'+sha('other'),Buffer.from('%PDF-mismatch')));
  const q=qa(p,localDay()),stamp=s.tick();
  assert.throws(()=>s.merge([{kind:'qa',id:q.id,value:q,stamp},{kind:'secret',id:'api',value:null,stamp}]));
  assert.equal(s.get('qa',q.id),null);assert.throws(()=>s.location('../escape'));
});

test('Journal recovery repairs the interrupted day only and retrieves the last six complete answers per paper',t=>{
  const f=fixture();t.after(()=>f.done());const s=f.open('log'),p=paper();
  const older='2026-12-10',today='2026-12-11';
  for(let i=0;i<9;i++){
    const q=qa(p,i?today:older,'reply '+i);q.time=1000+i;
    s.write('qa',q.id,q);
  }
  s.archive(older);s.archive(today);
  const first=path.join(s.journal,older+'.md'),last=path.join(s.journal,today+'.md');
  const oldDate=new Date('2026-01-01T00:00Z');
  fs.utimesSync(first,oldDate,oldDate);
  const late=qa(p,today,'pending archive');late.time=1040;
  s.write('qa',late.id,late);
  assert(s.getLocal('journal-dirty:'+today));
  assert(!fs.readFileSync(last,'utf8').includes(late.answer));f.close(s);
  const r=f.open('log');
  assert.deepEqual(r.days(),[today,older]);
  assert.equal(r.chatDay(today).length,9);assert.equal(r.chatDay(older).length,1);
  assert.deepEqual(r.recentReplies(p.id).map(q=>q.answer),['reply 4','reply 5','reply 6','reply 7','reply 8','pending archive']);
  assert.equal(r.getLocal('journal-dirty:'+today),null);
  assert(fs.readFileSync(last,'utf8').includes(late.answer));
  assert.equal(fs.statSync(first).mtimeMs,oldDate.getTime());
});
