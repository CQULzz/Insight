'use strict';
const crypto=require('node:crypto');
const zlib=require('node:zlib');
const {promisify}=require('node:util');
const {setTimeout:delay}=require('node:timers/promises');
const {sha,pdfKeyFor,limitedBytes}=require('./data.cjs');
const {MAX_PDF}=require('./store.cjs');
const SERVICE=require('./service-url.cjs');
const LOCK='library.plkey';
const MAX_BATCH=8*1024*1024;
const CHUNK=384*1024;
const magic=Buffer.from('PL01');
const kdf=promisify(crypto.scrypt);
const HEX=/^[0-9a-f]{64}$/;
const message={
  sign_in:'登录已过期，请退出后使用 GitHub 重新登录。',
  denied:'你已取消 GitHub 授权，可以重新登录。',
  expired:'GitHub 设备验证码已过期，请重新登录。',
  owner:'该账号无权使用此个人同步服务，请在浏览器里切换 GitHub 账号。',
  oauth_setup:'服务尚未配置 GitHub 登录，请检查登录应用的公开 Client ID 和设备授权选项。',
  vault_changed:'云端加密库与本机记录不符，已暂停同步。',
  full:'全部云端分库已达到写入上限。本机更改会保留，扩容后自动补传。',
  quota:'云端读写额度暂时不足。新记录保存在本机，额度恢复后会自动重试。',
  github:'无法连接 GitHub 授权服务，请稍后重试。',
  r2_disabled:'云端未启用 R2，导入的 PDF 仅保存在本机。',
  large:'本次数据过大，已保留本机更改。',
  schema:'云端库尚未初始化，请检查同步服务。'
};
function syncError(err){
  return message[err?.code]||(err?.expose?err.message:'暂时无法连接同步服务。本机更改已保留，联网后会自动重试。');
}
function failure(msg){return Object.assign(new Error(msg),{expose:true});}
function validPass(pass){if(typeof pass!=='string'||pass.trim().length<8||pass.length>512)throw failure('同步口令需要 8 到 512 个字符。');}
async function derive(pass,salt) {
  validPass(pass);
  if(salt.length!==16)throw failure('加密库格式不正确');
  return kdf(pass.normalize('NFC'),salt,32,{N:131072,r:8,p:1,maxmem:256*1024*1024});
}
function seal(key,bytes,label) {
  const iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from('Paperlight/v1/'+label));
  const payload=Buffer.concat([cipher.update(bytes),cipher.final()]);
  return Buffer.concat([magic,iv,cipher.getAuthTag(),payload]);
}
function openBox(key,bytes,label) {
  if(bytes.length<32||!bytes.subarray(0,4).equals(magic))throw failure('无法识别加密文件版本。');
  try{
    const decipher=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(4,16));
    decipher.setAAD(Buffer.from('Paperlight/v1/'+label));
    decipher.setAuthTag(bytes.subarray(16,32));
    return Buffer.concat([decipher.update(bytes.subarray(32)),decipher.final()]);
  }catch{throw failure('同步口令不一致或文件损坏，未覆盖本地资料。');}
}
async function makeVault(pass) {
  const salt=crypto.randomBytes(16);
  const key=await derive(pass,salt);
  return {key,anchor:Buffer.concat([salt,seal(key,Buffer.from('paperlight-library'),LOCK)])};
}
async function unlock(pass,anchor) {
  const key=await derive(pass,anchor.subarray(0,16));
  if(openBox(key,anchor.subarray(16),LOCK).toString()!=='paperlight-library')throw failure('加密库校验失败');
  return key;
}

class Cloud {
  constructor(fetcher,token='',hash=''){
    this.fetch=fetcher;this.token=token;this.hash=hash;this.stop=new AbortController();
  }
  abort(){this.stop.abort();}
  async request(path,{data,raw,method,asBytes=false}={}){
    const binary=raw!==undefined;
    const headers={Accept:asBytes?'application/octet-stream':'application/json'};
    if(this.token)headers.Authorization='Bearer '+this.token;
    if(this.hash)headers['X-Paperlight-Vault']=this.hash;
    if(data||binary)headers['Content-Type']=binary?'application/octet-stream':'application/json';
    const r=await this.fetch(SERVICE+'/v1/'+path,{
      method:method||(data||binary?'POST':'GET'),headers,body:binary?new Uint8Array(raw):data?JSON.stringify(data):undefined,
      credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.any([this.stop.signal,AbortSignal.timeout(binary||asBytes?180000:40000)])
    });
    if(method==='HEAD'&&[200,404].includes(r.status))return r.status===200;
    if(!r.ok){
      const code=(await r.json().catch(()=>({})))?.error;
      throw Object.assign(new Error('sync'),{code:Object.hasOwn(message,code)?code:r.status===401?'sign_in':r.status===429?'quota':'offline'});
    }
    if(asBytes)return limitedBytes(r,MAX_PDF+32);
    const bytes=await limitedBytes(r,6*1024*1024);
    return JSON.parse(bytes.toString('utf8'));
  }
  async identify(openExternal,show) {
    const {device,code,expires,interval}=await this.request('auth/start',{data:{}});
    if(!device||!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(code))throw failure('GitHub 未返回有效的设备验证码。');
    const until=Date.now()+Math.min(900,Number(expires)||900)*1000;
    show({code,until});
    await openExternal('https://github.com/login/device').catch(()=>{}); // The dialog also provides a manual link.
    let seconds=Math.max(5,Number(interval)||5);
    while(Date.now()<until){
      await delay(seconds*1000+100,null,{signal:this.stop.signal});
      const result=await this.request('auth/check',{data:{device}});
      if(result.wait){if(result.slow)seconds+=5;continue;}
      if(!HEX.test(result.token)||!result.user?.name||!/^\d+$/.test(result.user?.id))throw failure('GitHub 身份验证未完成。');
      this.token=result.token;
      return result.user;
    }
    throw failure(message.expired);
  }
  status(){return this.request('status');}
  pull(shard,after){return this.request('events?shard='+shard+'&after='+after);}
  put(envelope){return this.request('events',{data:envelope});}
  pdfHas(name){return this.request('pdf/'+name,{method:'HEAD'});}
  pdfGet(name){return this.request('pdf/'+name,{asBytes:true});}
  pdfPut(name,raw){return this.request('pdf/'+name,{method:'PUT',raw});}
}
async function linkVault(cloud,pass,priorHash){
  validPass(pass);
  let {anchor}=await cloud.request('vault');
  if(!anchor){
    if(priorHash)throw failure('云端缺少原有加密库。已停止上传，请核对账号。');
    const fresh=await makeVault(pass);
    ({anchor}=await cloud.request('vault',{data:{anchor:fresh.anchor.toString('base64')}}));
  }
  if(typeof anchor!=='string'||anchor.length!==88)throw failure('云端加密校验文件无效');
  const hash=sha(anchor);
  if(priorHash&&hash!==priorHash)throw failure(message.vault_changed);
  const key=await unlock(pass,Buffer.from(anchor,'base64'));
  cloud.hash=hash;
  return {key,hash};
}
const mac=(key,label,content)=>crypto.createHmac('sha256',key).update(label).update(content).digest('hex');
const pdfName=(key,id)=>mac(key,'pdf/',id);
function packRecords(rows,key){
  const plain=Buffer.from(JSON.stringify(rows));
  if(plain.length>MAX_BATCH)throw failure(message.large);
  const zip=zlib.gzipSync(plain);
  const batch=mac(key,'records/',zip),parts=Math.ceil(zip.length/CHUNK);
  const packets=[];
  for(let i=0;i<parts;i++){
    const head=Buffer.alloc(36);
    Buffer.from(batch,'hex').copy(head);
    head.writeUInt16BE(i,32);head.writeUInt16BE(parts,34);
    const content=seal(key,zip.subarray(i*CHUNK,(i+1)*CHUNK),'parts/'+head.toString('hex'));
    const payload=Buffer.concat([head,content]).toString('base64');
    packets.push({uid:sha(payload),payload});
  }
  return {batch,packets,refs:rows.map(({kind,id,stamp})=>({kind,id,stamp})),next:0};
}
function packet(data,key){
  if(typeof data?.payload!=='string'||data.payload.length>590000||data.uid!==sha(data.payload))throw failure('云端数据包校验失败。');
  const blob=Buffer.from(data.payload,'base64');
  if(blob.length<68)throw failure('云端数据包不完整。');
  const batch=blob.subarray(0,32).toString('hex'),index=blob.readUInt16BE(32),total=blob.readUInt16BE(34);
  if(index>=total||total>23)throw failure('云端分段信息有误。');
  return {batch,index,total,content:openBox(key,blob.subarray(36),'parts/'+blob.subarray(0,36).toString('hex'))};
}
function ingest(store,event,key) {
  const {batch,index,total,content}=packet(event,key),name='d1:'+batch;
  if(store.known(name))return 0;
  const db=store.db;
  let bytes=content;
  if(total>1){
    db.prepare('INSERT OR REPLACE INTO pieces(batch,idx,body) VALUES(?,?,?)').run(batch,index,new Uint8Array(content));
    const chunks=db.prepare('SELECT idx,body FROM pieces WHERE batch=? ORDER BY idx').all(batch);
    if(chunks.length<total)return 0;
    if(chunks.length!==total||chunks.some((r,i)=>r.idx!==i))throw failure('分段记录不连续。');
    bytes=Buffer.concat(chunks.map(c=>c.body));
  }
  if(mac(key,'records/',bytes)!==batch)throw failure('加密记录不完整，已保留本机数据。');
  const rows=JSON.parse(zlib.gunzipSync(bytes,{maxOutputLength:MAX_BATCH}).toString('utf8'));
  const n=store.merge(rows,name);
  if(total>1)db.prepare('DELETE FROM pieces WHERE batch=?').run(batch);
  return n;
}
function firstBatch(store){
  const rows=[];let bytes=2;
  for(const row of store.dirtyRows()){
    const n=Buffer.byteLength(JSON.stringify(row))+1;
    if(rows.length&&(rows.length>=160||bytes+n>520000))break;
    rows.push(row);bytes+=n;
  }
  return rows;
}
async function reconcile(store,cloud,link,includePdf=false,active=()=>true,progress=()=>{}){
  const check=()=>{if(!active())throw failure('同步已停止');};
  let received=0,sent=0,files=0;
  const {key,hash}=link;
  const cursors=store.getLocal('cursor:'+hash,{});
  async function pull(){
    const state=await cloud.status();check();
    if(!state||!Array.isArray(state.shards)||!state.shards.length||state.shards.length>10)throw failure('云端分库配置错误。');
    if(Object.keys(cursors).some(k=>!state.shards[+k]))throw failure('同步服务缺少历史分库，已暂停写入。');
    store.local('capacity',state);progress();
    for(const s of state.shards){
      let after=cursors[s.index]||0;
      if(s.head<after)throw failure('发现云端回退，请检查数据库恢复状态后继续。');
      while(after<s.head){
        const {events}=await cloud.pull(s.index,after);check();
        if(!Array.isArray(events)||!events.length)throw failure('云端更新不完整，请稍后重新同步。');
        for(const ev of events){
          if(!Number.isSafeInteger(ev.seq)||ev.seq<=after)throw failure('云端记录次序有误。');
          received+=ingest(store,ev,key);
          after=ev.seq;
        }
        cursors[s.index]=after;store.local('cursor:'+hash,cursors);
      }
    }
    return state;
  }
  let capacity=await pull();
  const queue='outbox:'+hash;
  try{
    for(;;){
      check();
      let out=store.getLocal(queue);
      if(!out){
        const rows=firstBatch(store);
        if(!rows.length)break;
        out=packRecords(rows,key);
        // The exact encrypted bytes survive restarts. Losing a reply never creates
        // a second ciphertext for the same in-flight write.
        store.local(queue,out);
      }
      for(;out.next<out.packets.length;){
        const ev=out.packets[out.next];
        const ack=await cloud.put(ev);check();
        if(ack?.uid!==ev.uid||!Number.isSafeInteger(ack.seq)||ack.seq<1)throw failure('未收到可靠的云端回执。');
        out.next++;store.local(queue,out);
      }
      store.uploaded('d1:'+out.batch,out.refs,queue);
      sent+=out.refs.length;
    }
  }catch(e){
    if(e.code==='full'&&active()){
      const state=await cloud.status().catch(()=>null);
      if(state&&active())store.local('capacity',state);
    }
    throw e;
  }
  if(sent)capacity=await pull();
  if(includePdf){
    if(!capacity.r2)throw failure(message.r2_disabled);
    for(const id of new Set(Object.values(store.map('paper')).map(pdfKeyFor).filter(Boolean))){
      check();
      const name=pdfName(key,id);
      const cached=store.hasFile(id);
      if(cached&&store.known('pdf:'+name))continue;
      const remote=await cloud.pdfHas(name);check();
      if(!remote&&cached){
        await cloud.pdfPut(name,seal(key,store.file(id),'pdf/'+name));check();files++;
      }else if(remote&&!cached){
        const raw=await cloud.pdfGet(name);check();
        store.putFile(id,openBox(key,raw,'pdf/'+name));files++;
      }
      if(store.hasFile(id))store.remember('pdf:'+name);
    }
  }
  return {received,sent,files};
}
class Sync {
  constructor(store,secrets,fetcher,openExternal,notify,onMerge=()=>{}) {
    this.store=store;this.secrets=secrets;this.fetcher=fetcher;this.openExternal=openExternal;
    this.notify=notify;this.onMerge=onMerge;
    this.epoch=0;this.error='';this.running=false;this.connecting=false;this.code=null;
    this.interval=setInterval(()=>this.run().catch(()=>{}),5*60000);this.interval.unref();
  }
  state(){
    const account=this.store.getLocal('account');
    const capacity=this.store.getLocal('capacity');
    return {connected:!!this.link,connecting:this.connecting,working:this.running,user:this.link?.user?.name||'',
      previous:account?.name||'',last:this.store.getLocal('lastSync',0),error:this.error,challenge:this.code,capacity,
      includePdf:this.store.getLocal('syncPdf',false),pending:this.store.pending()};
  }
  restore(){
    const auth=this.secrets.get('sync');
    if(!auth?.token||!auth.key||!auth.user||this.link||auth.service!==SERVICE)return;
    const cloud=new Cloud(this.fetcher,auth.token,auth.hash);
    this.link={cloud,key:Buffer.from(auth.key,'base64'),hash:auth.hash,user:auth.user};
    this.run().catch(()=>{});
  }
  async login(pass) {
    if(this.connecting||this.running||this.link)throw failure('已有同步任务或已登录。');
    validPass(pass);
    const current=++this.epoch;this.error='';this.connecting=true;this.notify();
    const cloud=this.loginCloud=new Cloud(this.fetcher);
    try{
      const user=await cloud.identify(this.openExternal,code=>{this.code=code;this.notify();});
      this.code=null;this.notify();
      const prior=this.store.getLocal('account');
      if(prior&&prior.id!==user.id)throw failure('此资料库已关联另一账号。请使用 '+prior.name+' 登录。');
      if(current!==this.epoch)throw failure('已取消登录');
      const {key,hash}=await linkVault(cloud,pass,this.store.getLocal('anchorHash'));
      if(current!==this.epoch)throw failure('已取消登录');
      await this.secrets.set('sync',{service:SERVICE,token:cloud.token,user,key:key.toString('base64'),hash});
      if(current!==this.epoch){await this.secrets.set('sync',null);throw failure('已取消登录');}
      this.store.local('account',user);this.store.local('anchorHash',hash);
      this.link={cloud,user,key,hash};
    }catch(e){
      if(cloud.token&&!this.closed)this.revoke(cloud.token);
      this.error=current===this.epoch?syncError(e):'';
      throw new Error(this.error||'已取消登录');
    }finally{
      this.code=null;this.loginCloud=null;this.connecting=false;if(!this.closed)this.notify();
    }
    await this.run();
  }
  revoke(token){
    const remote=new Cloud(this.fetcher,token);
    return remote.request('logout',{data:{}}).then(()=>true).catch(()=>false);
  }
  cancel(){this.epoch++;this.loginCloud?.abort();}
  async logout(){
    this.cancel();clearTimeout(this.timer);
    const cloud=this.link?.cloud;
    this.link=null;cloud?.abort();this.error='';
    await this.secrets.set('sync',null);this.notify();
    if(!cloud)return true;
    return Promise.race([this.revoke(cloud.token),delay(3500,false,{ref:false})]);
  }
  setPdf(enabled) {
    if(enabled&&(!this.link||!this.store.getLocal('capacity')?.r2))throw failure(message.r2_disabled);
    this.store.local('syncPdf',!!enabled);this.notify();this.plan();
  }
  plan(ms=12000){
    if(!this.link||this.closed)return;
    if(this.timer&&ms>1500)return;
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>{this.timer=null;this.run().catch(()=>{});},ms);this.timer.unref();
  }
  async run(){
    if(!this.link||this.running||this.closed)return;
    const current=this.epoch;
    this.running=true;this.error='';clearTimeout(this.timer);this.timer=null;this.notify();
    try{
      const result=await reconcile(this.store,this.link.cloud,this.link,this.store.getLocal('syncPdf',false),()=>current===this.epoch&&!this.closed,()=>this.notify());
      if(current===this.epoch){
        this.store.local('lastSync',Date.now());
        if(result.received)this.onMerge();
      }
      return result;
    }catch(e){
      if(current===this.epoch)this.error=syncError(e);
      throw new Error(this.error||'同步已停止');
    }finally{
      this.running=false;if(!this.closed)this.notify();
    }
  }
  shutdown(){this.closed=true;this.cancel();this.link?.cloud.abort();clearTimeout(this.timer);clearInterval(this.interval);}
}
module.exports={Sync,Cloud,linkVault,reconcile,derive,seal,openBox,packRecords,packet,ingest,makeVault,unlock,syncError,pdfName};
