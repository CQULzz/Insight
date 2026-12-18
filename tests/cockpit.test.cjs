'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {randomBytes}=require('node:crypto');
const {fixture,sample}=require('./cloud-environment.cjs');
const {normalize}=require('../main/data.cjs');
const {Secrets}=require('../main/secrets.cjs');
const {ReadingAI,OpenAI,safeError}=require('../main/ai.cjs');
const {ModelService}=require('../main/model-service.cjs');
const {readCockpit,localRequest}=require('../main/cockpit.cjs');
const newKey=()=>['agt','codex',randomBytes(24).toString('hex')].join('_');
async function setup(t) {
  const tmp=fixture(),store=tmp.open('local'),secrets=new Secrets(store,{});
  const home=tmp.tmp,file=path.join(home,'.cockpit_tools','codex_local_access.json');
  fs.mkdirSync(path.dirname(file));
  const trace=[],direct=[],servers=[];
  const config={enabled:true,apiKey:newKey(),clientBaseUrlHost:'https://invalid.example',accountIds:['must-not-be-copied']};
  let failure=0;
  const createServer=async()=>{
    const s=http.createServer(async(req,res)=>{
      let raw='';for await(const b of req)raw+=b;
      const body=raw?JSON.parse(raw):null;
      trace.push({port:req.socket.localPort,path:req.url,auth:req.headers.authorization==='Bearer '+config.apiKey,body});
      res.setHeader('Content-Type','application/json');
      if(failure){
        res.statusCode=failure;
        if(failure===302)res.setHeader('Location','http://127.0.0.1:'+config.port+'/redirect-target');
        res.end(JSON.stringify({error:{message:'不要泄漏 '+config.apiKey}}));return;
      }
      if(req.url==='/v1/models'){
        res.end(JSON.stringify({data:['gpt-6.3-astra','gpt-image-2.5','gpt-6.2-sol'].map(id=>({id}))}));return;
      }
      const schema=body.text?.format?.schema;
      const answer=schema?JSON.stringify(Object.fromEntries(schema.required.map(k=>[k,'分段解读']))):'模拟回答';
      res.setHeader('Content-Type','text/event-stream');
      const write=event=>res.write('data: '+JSON.stringify(event)+'\r\n\r\n');
      write({type:'response.output_text.delta',delta:answer});
      write({type:'response.completed',response:{output_text:answer}});
      res.end('data: [DONE]\n\n');
    });
    await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));servers.push(s);
    return s.address().port;
  };
  config.port=await createServer();
  function write(){fs.writeFileSync(file,JSON.stringify({...config,apiKeys:[{key:config.apiKey,enabled:true}]}));}
  write();
  let reads=0;
  const fetcher=async(url,opt)=>{direct.push(url);assert(!opt.headers.Authorization.includes(config.apiKey));return Response.json({output_text:'直连'});};
  const service=new ModelService(store,secrets,fetcher,()=>ai.prefs(),()=>{reads++;return readCockpit(home);});
  const ai=new ReadingAI(store,service);
  t.after(()=>{ai.shutdown();for(const s of servers)s.close();tmp.done();});
  return {ai,config,store,service,secrets,direct,trace,home,file,write,createServer,reads:()=>reads,fail:n=>{failure=n;}};
}
test('Cockpit is opt-in, credentials never reach renderer or personal data, disconnect restores the independent direct key',async t=>{
  const f=await setup(t),{service,config,store,trace,direct}=f;
  const directKey=randomBytes(24).toString('hex');
  await service.configure({apiKey:directKey,model:'gpt-6.3-astra'});
  assert(service.state().hasOpenAI);assert.equal(f.reads(),0);
  const state=await service.configure({provider:'cockpit'});
  assert.deepEqual(state.models,['gpt-6.3-astra','gpt-6.2-sol']);assert.equal(state.security.cockpitPort,config.port);
  assert(state.security.hasKey&&state.security.hasOpenAI);
  assert.equal(trace.length,1);assert(trace[0].auth);assert.equal(trace[0].path,'/v1/models');
  for(const k of [directKey,config.apiKey,'must-not-be-copied']){
    assert(!JSON.stringify(state).includes(k));assert(!JSON.stringify(store.db.prepare('select * from settings').all()).includes(k));
  }
  assert.deepEqual(store.entries(),[]);assert.deepEqual(direct,[]);
  await service.clear();assert.equal(service.state().cockpitPort,null);assert(service.state().hasOpenAI);
  assert.equal(await service.respond({model:'gpt-6.3-astra',input:'测试'}),'直连');
  assert.deepEqual(direct,['https://api.openai.com/v1/responses']);
  await service.clear();assert(!service.state().hasKey);
});
test('Cockpit local Responses handles streaming, schema and daily summaries, and follows rotated keys and ports',async t=>{
  const {service,config,ai,store,createServer,trace,direct,write}=await setup(t);
  await service.configure({provider:'cockpit'});
  config.apiKey=newKey();config.port=await createServer();write();
  const p=normalize(sample(),'2026-12-16');
  const q=await ai.ask(p,{question:'测试'});assert.equal(q.answer,'模拟回答');assert.equal(q.status,'done');
  await ai.analyze(p);assert.equal(store.get('analysis',p.id).AI.result,'分段解读');
  await ai.summarize(q.day);assert.equal(store.get('digest',q.day).text,'模拟回答');
  assert.equal(trace.length,4);assert(trace.slice(1).every(r=>r.auth&&r.port===config.port&&r.path==='/v1/responses'&&
    r.body.model==='gpt-6.3-astra'&&r.body.reasoning.effort==='max'&&r.body.stream&&Array.isArray(r.body.input)&&!r.body.store));
  assert(trace[1].body.stream&&trace[2].body.text.format.strict);
  assert(!JSON.stringify(store.entries()).includes(config.apiKey));assert.deepEqual(direct,[]);
});
test('Failed probe never changes preferences, unavailable local service never switches to direct or follows redirects',async t=>{
  const {service,config,fail,trace,direct,ai,write}=await setup(t);
  await service.configure({apiKey:randomBytes(24).toString('hex')});fail(401);
  await assert.rejects(service.configure({provider:'cockpit',model:'gpt-6.2-sol'}),e=>/Cockpit/.test(e.message)&&!e.message.includes(config.apiKey));
  assert.equal(ai.prefs().provider,'openai');assert.equal(ai.prefs().model,'gpt-6.3-astra');
  fail(0);await service.configure({provider:'cockpit'});fail(302);
  await assert.rejects(service.respond({model:'gpt-6.3-astra',input:'测试'}),/Cockpit/);
  assert.equal(trace.length,3);
  config.enabled=false;write();
  assert(!service.state().hasKey);await assert.rejects(service.models(),/已停用/);
  assert.deepEqual(direct,[]);assert.equal(ai.prefs().provider,'cockpit');
  assert(!safeError(Error('错误 '+config.apiKey)).includes(config.apiKey));
});
test('Malformed configuration, disabled keys, injected hosts, paths and cross-provider credentials are rejected',async t=>{
  const {service,config,file,home,direct,trace}=await setup(t);
  for(const v of [null,{}, {...config,port:0},{...config,port:65536},{...config,port:'80@evil.test'},
    {...config,apiKeys:[{key:config.apiKey,enabled:false}]},{...config,apiKey:'wrong-secret-type'}]){
    fs.writeFileSync(file,JSON.stringify(v));assert.throws(()=>readCockpit(home));
  }
  fs.writeFileSync(file,'not-json');assert.throws(()=>readCockpit(home));
  fs.unlinkSync(file);assert.throws(()=>readCockpit(home));
  assert.throws(()=>localRequest(123,'http://example.com',{}));
  await assert.rejects(service.configure({provider:'cockpit',apiKey:'sample-key-synthetic'}));
  await assert.rejects(service.configure({provider:'openai',apiKey:config.apiKey}));
  await assert.rejects(service.configure({provider:'alternate',baseUrl:'http://example.com'}));
  const client=new OpenAI(()=>{throw Error('should never run');},()=>config.apiKey);
  await assert.rejects(client.models(),/Cockpit/);
  assert.deepEqual(trace,[]);assert.deepEqual(direct,[]);
});
