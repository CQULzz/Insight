// Module Worker. The same module runs in Workers or Pages advanced mode.
// Clients have no D1 credentials and cannot select the shard used by a write.
const encoder=new TextEncoder();
const common={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"};
const json=(obj,status=200)=>Response.json(obj,{status,headers:common});
const fail=(status,code)=>{throw Object.assign(new Error(code),{status,code});};
const HEX=/^[a-f0-9]{64}$/;
const binary=/^[A-Za-z0-9+/]+={0,2}$/;
const MAX_WIRE=590000;
const MAX_PDF=96*1024*1024+32;
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const digest=async data=>hex(await crypto.subtle.digest('SHA-256',encoder.encode(data)));
const blocked=()=>fail(401,'sign_in');
const vaultMismatch=()=>fail(409,'vault_changed');
const quotaError=e=>/daily.*(?:limit|exceeded)|exceeded.*(?:read|write).*limit|D1_ERROR.*quota|daily row|too many (?:requests|writes)|read or write quota/i.test(e?.message||'');
const fullError=e=>/SQLITE_FULL|database or disk is full|exceeded (?:its |the )?maximum database size|D1_ERROR.*database.*size limit/i.test(e?.message||'');
function shards(env){
  const list=[];
  for(let i=0;i<10;i++){
    if(!env['DB'+i])continue;
    if(list.length!==i)fail(503,'configuration');
    list.push(env['DB'+i]);
  }
  if(!list.length)fail(503,'configuration');
  return list;
}
function allowed(env,user) {
  return /^\d+$/.test(String(user))&&String(env.GITHUB_OWNER||'').split(',').map(x=>x.trim()).includes(String(user));
}
async function input(req,limit=4096){
  if(!req.headers.get('Content-Type')?.includes('application/json'))fail(415,'type');
  if(+req.headers.get('Content-Length')>limit)fail(413,'large');
  if(!req.body)fail(400,'body');
  const reader=req.body.getReader(),parts=[];
  let n=0;
  for(;;){
    const {value,done}=await reader.read();if(done)break;
    n+=value.byteLength;
    if(n>limit){await reader.cancel();fail(413,'large');}
    parts.push(value);
  }
  let data;
  try{data=JSON.parse(await new Blob(parts).text());}catch{fail(400,'body');}
  if(!data||typeof data!=='object'||Array.isArray(data))fail(400,'body');
  return data;
}
async function github(url,params,credential) {
  const headers={'Accept':'application/json','User-Agent':'Insight-Desktop/1.0'};
  if(credential)headers.Authorization='Bearer '+credential;
  const r=await fetch(url,{method:params?'POST':'GET',headers,body:params?new URLSearchParams(params):undefined,redirect:'manual'});
  const data=await r.json().catch(()=>null);
  if(params&&['device_flow_disabled','incorrect_client_credentials','unsupported_grant_type'].includes(data?.error))fail(503,'oauth_setup');
  // Providers may return OAuth errors with HTTP 200 or 400. Only known device
  // responses can continue through the normal polling state machine.
  if(params?.device_code&&['authorization_pending','slow_down','access_denied','expired_token','incorrect_device_code'].includes(data?.error))
    return {error:data.error};
  if(!r.ok||!data||data.error)fail(r.status===429?429:502,'github');
  return data;
}
// The GitHub access token only exists for one Worker invocation. A short-scope device
// session is issued instead. A stolen D1 snapshot exposes no usable session tokens.
async function auth(req,env,path) {
  const client_id=env.GITHUB_CLIENT_ID;
  if(!client_id||!env.GITHUB_OWNER)fail(503,'oauth_setup');
  if(path==='/v1/auth/start'){
    const data=await github('https://github.com/login/device/code',{client_id,scope:''});
    if(!data.device_code||!data.user_code||data.verification_uri!=='https://github.com/login/device')fail(503,'oauth_setup');
    return json({device:data.device_code,code:data.user_code,interval:Math.max(5,+data.interval||5),expires:Math.min(900,+data.expires_in||900)});
  }
  const {device}=await input(req);
  if(typeof device!=='string'||!/^[a-z0-9._-]{20,256}$/i.test(device))fail(400,'device');
  const data=await github('https://github.com/login/oauth/access_token',{client_id,device_code:device,grant_type:'urn:ietf:params:oauth:grant-type:device_code'});
  if(data.error==='slow_down'||data.error==='authorization_pending')return json({wait:true,slow:data.error==='slow_down'});
  if(data.error==='access_denied')fail(403,'denied');
  if(data.error==='expired_token'||data.error==='incorrect_device_code')fail(401,'expired');
  if(!data.access_token)fail(502,'github');
  const u=await github('https://api.github.com/user',null,data.access_token);
  const owner=String(u.id);
  if(!u.login||!allowed(env,owner))fail(403,'owner');
  const token=hex(crypto.getRandomValues(new Uint8Array(32))),expires=Date.now()+90*86400000;
  const db=env.DB0;
  await db.batch([
    db.prepare('DELETE FROM pl_sessions WHERE expires < ?').bind(Date.now()),
    db.prepare('INSERT INTO pl_sessions(hash,owner,login,expires) VALUES(?,?,?,?)').bind(await digest(token),owner,String(u.login),expires)
  ]);
  return json({token,user:{id:owner,name:String(u.login)},expires});
}
async function session(req,env) {
  const token=(req.headers.get('Authorization')||'').match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  if(!token)blocked();
  const hash=await digest(token);
  const row=await env.DB0.prepare('SELECT s.owner,s.expires,v.anchor FROM pl_sessions s LEFT JOIN pl_vaults v ON s.owner=v.owner WHERE s.hash=?').bind(hash).first();
  if(!row||row.expires<=Date.now()||!allowed(env,row.owner))blocked();
  return {...row,hash};
}
function threshold(env){
  const n=Number(env.SWITCH_BYTES||450000000);
  if(!Number.isSafeInteger(n)||n<40960||n>480000000)fail(503,'configuration');
  return n;
}
async function shardInfo(db,index,limit) {
  const result=await db.prepare('SELECT closed,allocated,COALESCE((SELECT MAX(seq) FROM pl_events),0) AS head FROM pl_meta WHERE id=1').all();
  const state=result.results?.[0];
  if(!state)fail(503,'schema');
  const physical=Number(result.meta?.size_after)||0;
  const used=Math.max(state.allocated,physical);
  return {index,used,physical,head:state.head,closed:!!state.closed||used>=limit};
}
async function status(dbs,env) {
  const limit=threshold(env);
  const list=await Promise.all(dbs.map((db,i)=>shardInfo(db,i,limit)));
  const active=list.findIndex(s=>!s.closed);
  return {limit,shards:list,active,full:active===-1,last:active===list.length-1,r2:!!env.PDFS};
}
// All competing writers visit every preceding shard, in the same order. The only
// transition is open -> sealed. The insert, trigger accounting, seal and final UID
// lookup share one D1 transaction. A retry crossing the boundary finds its original
// UID before it can enter the next shard, even after a lost HTTP acknowledgement.
async function append(dbs,env,owner,uid,payload) {
  const limit=threshold(env);
  const bytes=payload.length+256;
  if(bytes+32768>limit)fail(413,'large');
  for(const [index,db] of dbs.entries()){
    const pre=await db.prepare('SELECT closed,allocated,(SELECT seq FROM pl_events WHERE owner=? AND uid=?) AS seq FROM pl_meta WHERE id=1')
      .bind(owner,uid).all();
    const current=pre.results[0];
    if(!current)fail(503,'schema');
    if(current.seq)return {shard:index,seq:current.seq,uid,replay:true};
    if(current.closed)continue;
    const physical=Number(pre.meta?.size_after)||0;
    let result;
    try {
      result=await db.batch([
        db.prepare('UPDATE pl_meta SET allocated=? WHERE id=1 AND allocated<? AND closed=0').bind(physical,physical),
        db.prepare('INSERT OR IGNORE INTO pl_events(owner,uid,payload) SELECT ?,?,? FROM pl_meta WHERE id=1 AND closed=0 AND allocated+?<=?').bind(owner,uid,payload,bytes,limit),
        db.prepare('UPDATE pl_meta SET closed=1 WHERE id=1 AND closed=0 AND (allocated>=? OR (allocated+?>? AND NOT EXISTS(SELECT 1 FROM pl_events WHERE owner=? AND uid=?)))').bind(limit,bytes,limit,owner,uid),
        db.prepare('SELECT closed,(SELECT seq FROM pl_events WHERE owner=? AND uid=?) AS seq FROM pl_meta WHERE id=1').bind(owner,uid)
      ]);
    }catch(e){
      if(quotaError(e)||!fullError(e))throw e;
      // A hard SQLITE_FULL is not a daily operations quota. Seal the shard before
      // advancing. If sealing itself fails, no later shard is allowed to take the write.
      await db.prepare('UPDATE pl_meta SET closed=1 WHERE id=1 AND closed=0').run();
      const prior=await db.prepare('SELECT seq FROM pl_events WHERE owner=? AND uid=?').bind(owner,uid).first();
      if(prior)return {shard:index,seq:prior.seq,uid,replay:true};
      continue;
    }
    const state=result[3].results[0];
    if(state?.seq)return {shard:index,seq:state.seq,uid,replay:!result[1].meta?.changes};
    if(!state?.closed)fail(503,'retry');
  }
  fail(507,'full');
}
async function pdf(req,env,owner,key){
  if(!env.PDFS)fail(409,'r2_disabled');
  if(!HEX.test(key))fail(400,'key');
  const name='paperlight/'+owner+'/'+key;
  if(req.method==='HEAD')return new Response(null,{headers:common,status:(await env.PDFS.head(name))?200:404});
  if(req.method==='PUT'){
    const size=Number(req.headers.get('Content-Length')||0);
    if(!req.body||size<32||size>MAX_PDF)fail(413,'large');
    await env.PDFS.put(name,req.body,{onlyIf:{etagDoesNotMatch:'*'}});
    return json({ok:true});
  }
  if(req.method==='GET'){
    const file=await env.PDFS.get(name);
    if(!file)fail(404,'missing');
    if(file.size>MAX_PDF)fail(413,'large');
    return new Response(file.body,{headers:{...common,'Content-Length':String(file.size),'Content-Type':'application/octet-stream'}});
  }
  fail(405,'method');
}
async function handler(req,env){
  const url=new URL(req.url),path=url.pathname,method=req.method;
  if(method==='GET'&&(path==='/'||path==='/callback'))return new Response('见微 · Insight\n个人文献同步服务。请在桌面应用内使用 GitHub 登录。\n此站点不提供公开文献目录。',{headers:{...common,'Content-Type':'text/plain; charset=utf-8'}});
  const dbs=shards(env);
  if(method==='GET'&&path==='/v1/health')return json({service:'insight',version:1,login:!!(env.GITHUB_CLIENT_ID&&env.GITHUB_OWNER)});
  if(method==='POST'&&['/v1/auth/start','/v1/auth/check'].includes(path))return auth(req,env,path);
  const me=await session(req,env);
  const owner=me.owner;
  if(path==='/v1/logout'&&method==='POST'){
    await env.DB0.prepare('DELETE FROM pl_sessions WHERE hash=?').bind(me.hash).run();
    return json({ok:true});
  }
  if(path==='/v1/vault'&&method==='GET')return json({anchor:me.anchor||null});
  if(path==='/v1/vault'&&method==='POST'){
    const {anchor}=await input(req);
    if(typeof anchor!=='string'||!binary.test(anchor)||anchor.length!==88)fail(400,'anchor');
    const result=await env.DB0.batch([
      env.DB0.prepare('INSERT OR IGNORE INTO pl_vaults(owner,anchor) VALUES(?,?)').bind(owner,anchor),
      env.DB0.prepare('SELECT anchor FROM pl_vaults WHERE owner=?').bind(owner)
    ]);
    return json({anchor:result[1].results[0].anchor});
  }
  if(!me.anchor||req.headers.get('X-Paperlight-Vault')!==await digest(me.anchor))vaultMismatch();
  if(path==='/v1/status'&&method==='GET')return json(await status(dbs,env));
  if(path==='/v1/events'&&method==='POST'){
    const {uid,payload}=await input(req,MAX_WIRE+220);
    if(typeof uid!=='string'||!HEX.test(uid)||typeof payload!=='string'||payload.length>MAX_WIRE||payload.length<44||
      !binary.test(payload)||await digest(payload)!==uid)fail(400,'packet');
    return json(await append(dbs,env,owner,uid,payload));
  }
  if(path==='/v1/events'&&method==='GET'){
    const shard=Number(url.searchParams.get('shard')),after=Number(url.searchParams.get('after'));
    if(!Number.isSafeInteger(shard)||!dbs[shard]||!Number.isSafeInteger(after)||after<0)fail(400,'cursor');
    const result=await dbs[shard].prepare('SELECT seq,uid,payload FROM pl_events WHERE seq>? AND owner=? ORDER BY seq LIMIT 8').bind(after,owner).all();
    return json({events:result.results});
  }
  if(path.startsWith('/v1/pdf/'))return pdf(req,env,owner,path.slice(8));
  fail(404,'missing');
}
export default {
  async fetch(req,env){
    try{return await handler(req,env);}
    catch(e){
      if(typeof e?.code==='string'&&Number.isInteger(e.status))return json({error:e.code},e.status);
      if(quotaError(e))return json({error:'quota'},429);
      return json({error:'unavailable'},503);
    }
  }
};
