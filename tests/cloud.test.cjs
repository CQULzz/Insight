'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {fixture,environment,sample}=require('./cloud-environment.cjs');
const {Cloud,packRecords,reconcile,linkVault,makeVault,ingest,pdfName,openBox,seal}=require('../main/sync.cjs');
const {normalize,sha,localDay}=require('../main/data.cjs');
const {validateRecord}=require('../main/store.cjs');
const paper=()=>normalize(sample(),'2026-12-16');
const wrapper=(a,modify)=>new Cloud((url,o)=>modify(url,o,a.cloud.fetch),a.cloud.token,a.link.hash);
function local(t){const f=fixture();t.after(()=>f.done());return f;}
async function system(t,opts){const c=await environment(opts);t.after(()=>c.close());return c;}
test('Device verification uses no repository scope, rejects another account, expires on logout',async t=>{
  const {fetcher,trace,setLoginId}=await system(t);
  const actor=new Cloud(fetcher);
  await assert.rejects(actor.status(),{code:'sign_in'});
  const prompt=await actor.request('auth/start',{data:{}});
  assert.equal(prompt.code,'TEST-ONLY');
  setLoginId(102);await assert.rejects(actor.request('auth/check',{data:{device:prompt.device}}),{code:'owner'});
  setLoginId(101);const a=await actor.request('auth/check',{data:{device:prompt.device}});
  assert.equal(trace[0].requestedScopes,'');assert.equal(trace[0].host,'github.com');
  assert.equal(a.user.id,'101');assert.equal(a.token.length,64);assert(!JSON.stringify(a).includes('mock-scope'));
  actor.token=a.token;assert.equal((await actor.request('vault')).anchor,null);
  await actor.request('logout',{data:{}});await assert.rejects(actor.request('vault'),{code:'sign_in'});
});
test('GitHub device errors distinguish setup, cancellation, slow polling, expiration and outages',async t=>{
  const {fetcher,setAuthError}=await system(t);
  const actor=new Cloud(fetcher);
  const check=()=>actor.request('auth/check',{data:{device:'a'.repeat(40)}});
  for(const status of [200,400]){
    for(const error of ['device_flow_disabled','incorrect_client_credentials']){
      setAuthError(error,status);
      await assert.rejects(actor.request('auth/start',{data:{}}),{code:'oauth_setup'});
      await assert.rejects(check(),{code:'oauth_setup'});
    }
    for(const [error,code] of [['access_denied','denied'],['expired_token','expired'],['incorrect_device_code','expired'],['unknown','github']]){
      setAuthError(error,status);
      await assert.rejects(check(),{code});
    }
    for(const error of ['authorization_pending','slow_down']){
      setAuthError(error,status);
      assert.deepEqual(await check(),{wait:true,slow:error==='slow_down'});
    }
  }
  setAuthError('upstream_error',502);
  await assert.rejects(check(),{code:'github'});
});
test('Simultaneous vault creation accepts a single passphrase, rejects tampering and switched vaults',async t=>{
  const c=await system(t),f=local(t);
  const x=await Promise.allSettled([c.actor('passphrase-A'),c.actor('passphrase-B')]);
  assert.equal(x.filter(r=>r.status==='fulfilled').length,1);
  const a=x.find(r=>r.status==='fulfilled').value;
  const s=f.open();s.visit(paper());
  await assert.rejects(linkVault(a.cloud,'wrong password'),/口令/);
  const data=packRecords(s.entries(),a.link.key).packets[0];
  const bad=Buffer.from(data.payload,'base64');bad[bad.length-1]^=2;
  const payload=bad.toString('base64');
  assert.throws(()=>ingest(s,{uid:sha(payload),payload},a.link.key),/口令|损坏/);
  await assert.rejects(a.cloud.put({...data,payload}),{code:'offline'});
  a.cloud.hash='0'.repeat(64);await assert.rejects(a.cloud.status(),{code:'vault_changed'});
});
test('Atomic concurrent rollover and deduplication, update old records, search after restoration, final shard at capacity',async t=>{
  const c=await system(t),f=local(t),a=await c.actor(),b=await c.actor();
  const left=f.open('left'),right=f.open('right'),fresh=f.open('fresh');
  const p=paper(),note=left.saveNote(p,{text:'correlation-length-SHARD0'});
  await reconcile(left,a.cloud,a.link);
  await reconcile(right,b.cloud,b.link);assert.equal(right.get('note',note.id).text,note.text);
  await c.dbs[0].prepare('UPDATE pl_meta SET allocated=449998100 WHERE id=1').run();
  const packets=[];
  for(let i=0;i<12;i++){
    const item=left.saveNote(p,{text:'remote-unique-'+i});
    packets.push(packRecords([left.row('note',item.id)],a.link.key).packets[0]);
  }
  const replies=await Promise.all([...packets,...packets].map((v,i)=>[a,b][i%2].cloud.put(v)));
  assert.equal(new Set(replies.map(x=>x.shard+'/'+x.seq)).size,12);
  const status=await a.cloud.status();
  assert(status.shards[0].closed);assert(status.last);assert.equal(status.active,1);assert.equal(status.shards.reduce((n,x)=>n+x.head,0),13);
  right.saveNote(p,{id:note.id,text:'correlation-length-SHARD1'});
  await reconcile(right,b.cloud,b.link);await reconcile(fresh,a.cloud,a.link);
  assert.equal(fresh.get('note',note.id).text,'correlation-length-SHARD1');
  assert.equal(Object.keys(fresh.map('note')).length,13);
  assert.equal(Object.values(fresh.map('note')).filter(n=>n.text.includes('correlation-length')).length,1);
  right.write('note',note.id,null);await reconcile(right,b.cloud,b.link);await reconcile(fresh,a.cloud,a.link);
  assert.equal(fresh.get('note',note.id),null);
  await c.dbs[1].prepare('UPDATE pl_meta SET allocated=449999999 WHERE id=1').run();
  const waiting=fresh.saveNote(p,{text:'retained even if full'});
  await assert.rejects(reconcile(fresh,a.cloud,a.link),{code:'full'});
  assert.equal(fresh.getLocal('capacity').full,true);assert.equal(fresh.pending(),1);
  f.close(fresh);const r=f.open('fresh');assert.equal(r.get('note',waiting.id).text,waiting.text);assert.equal(r.pending(),1);
});
test('Lost acknowledgement, restart, simultaneous edit, offline queue and quota do not lose or duplicate changes',async t=>{
  const c=await system(t),f=local(t),a=await c.actor(),p=paper();
  const s=f.open('retry');
  const q=s.saveNote(p,{text:'queued for remote'});
  const dead=wrapper(a,async()=>{throw Error('offline');});
  await assert.rejects(reconcile(s,dead,a.link));assert(s.pending()>0);
  const quota=wrapper(a,async(u,o,send)=>o.method==='POST'?Response.json({error:'quota'},{status:429}):send(u,o));
  await assert.rejects(reconcile(s,quota,a.link),{code:'quota'});assert.equal((await a.cloud.status()).active,0);
  const loss=wrapper(a,async(u,o,send)=>{
    const r=await send(u,o);if(o.method==='POST')throw Error('reply lost');return r;
  });
  await assert.rejects(reconcile(s,loss,a.link));assert(s.pending()>0);
  assert.equal((await a.cloud.status()).shards[0].head,1);
  f.close(s);const again=f.open('retry');
  again.saveNote(p,{id:q.id,text:'offline edit after transmission'});
  await reconcile(again,a.cloud,a.link);assert.equal(again.pending(),0);
  assert.equal((await a.cloud.status()).shards[0].head,2);
  const newDevice=f.open();await reconcile(newDevice,a.cloud,a.link);
  assert.equal(newDevice.get('note',q.id).text,'offline edit after transmission');
  assert.equal((await reconcile(newDevice,a.cloud,a.link)).received,0);
});
test('Large encrypted answer spans packets and survives partial downloads',async t=>{
  const f=local(t),s=f.open(),r=f.open('r'),p=paper(),id=crypto.randomUUID();
  s.write('qa',id,{id,paper:p.id,title:p.title,day:localDay(),time:Date.now(),model:'gpt-test',scope:'test',question:'test',answer:crypto.randomBytes(810000).toString('base64'),status:'done'});
  const row=s.row('qa',id);assert(validateRecord(row));
  const key=crypto.randomBytes(32),out=packRecords([row],key);assert(out.packets.length>=3);
  assert(out.packets.every(packet=>packet.payload.length<590000));
  ingest(r,out.packets[0],key);f.close(r);const r2=f.open('r');
  for(const p of out.packets.slice(1).reverse())ingest(r2,p,key);
  assert.equal(r2.get('qa',id).answer,row.value.answer);assert.equal(ingest(r2,out.packets[0],key),0);
});
test('R2 is opt-in, only encrypted local PDFs transfer and arXiv cache stays local',async t=>{
  const c=await system(t,{r2:true}),a=await c.actor(),f=local(t);
  const s=f.open(),b=f.open(),file=Buffer.from('%PDF-1.5\nSynthetic local PDF document, never exported in cleartext.\n%%EOF');
  const id='pdf-'+sha(file),p=normalize({id,title:'local',authors:[],pages:1,categories:[]},localDay());
  s.putFile(id,file);s.visit(p);s.visit(paper());s.putFile(paper().id,file);
  await reconcile(s,a.cloud,a.link,false);
  const k=pdfName(a.link.key,id);
  assert.equal(await a.cloud.pdfHas(k),false);await reconcile(s,a.cloud,a.link,true);
  assert.equal(await a.cloud.pdfHas(k),true);assert.equal(await a.cloud.pdfHas(pdfName(a.link.key,paper().id)),false);
  assert(!(await a.cloud.pdfGet(k)).includes(file));
  await reconcile(b,a.cloud,a.link,false);assert(!b.hasFile(id));await reconcile(b,a.cloud,a.link,true);
  assert(b.file(id).equals(file));assert(!b.hasFile(paper().id));
});

test('A third binding unlocks the retained outbox and keeps both pre-existing shards readable',async t=>{
  const c=await system(t,{n:3}),f=local(t),a=await c.actor(),p=paper();
  const worker=(await import('../cloud/worker.mjs')).default;
  const env={DB0:c.dbs[0],DB1:c.dbs[1],GITHUB_OWNER:'101'};
  const remote=new Cloud((url,options)=>worker.fetch(new Request(url,options),env),a.cloud.token,a.link.hash);
  const s=f.open('migrate');
  const n1=s.saveNote(p,{text:'oldest record'});
  await reconcile(s,remote,a.link);
  await c.dbs[0].prepare('UPDATE pl_meta SET allocated=449999999 WHERE id=1').run();
  const n2=s.saveNote(p,{text:'second record'});
  await reconcile(s,remote,a.link);
  await c.dbs[1].prepare('UPDATE pl_meta SET allocated=449999999 WHERE id=1').run();
  const n3=s.saveNote(p,{text:'saved while full'});
  await assert.rejects(reconcile(s,remote,a.link),{code:'full'});
  assert.equal(s.pending(),1);
  const original=s.getLocal('outbox:'+a.link.hash).packets[0].uid;
  f.close(s);
  env.DB2=c.dbs[2];
  const reopened=f.open('migrate');
  await reconcile(reopened,remote,a.link);
  assert.equal(reopened.pending(),0);
  const saved=await c.dbs[2].prepare('SELECT uid FROM pl_events ORDER BY seq LIMIT 1').first();
  assert.equal(saved.uid,original);
  const st=await remote.status();
  assert.equal(st.active,2);assert.equal(st.last,true);assert.equal(st.full,false);
  const other=f.open();
  await reconcile(other,remote,a.link);
  assert.deepEqual([n1,n2,n3].map(n=>other.get('note',n.id)?.text),['oldest record','second record','saved while full']);
  delete env.DB2;
  other.saveNote(p,{text:'hold until configuration fixed'});
  await assert.rejects(reconcile(other,remote,a.link),/缺少历史分库/);
  assert.equal(other.pending(),1);
});
