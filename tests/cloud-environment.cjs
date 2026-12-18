'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {Miniflare,convertV4MiniflareOptions}=require('miniflare');
const {Store}=require('../main/store.cjs');
const {Cloud,linkVault}=require('../main/sync.cjs');
const {sha}=require('../main/data.cjs');
const {Response:MFResponse}=require('miniflare');
// Unit tests never depend on the user library or a bundled public feed.
const sample=(i=1)=>({
  id:'2612.'+String(i).padStart(5,'0'),title:'Synthetic transport experiment '+i,
  authors:['Example Reader'],categories:['cs.RO'],summary:'Synthetic abstract for offline tests.',
  AI:{tldr:'测试速览',motivation:'测试动机',method:'测试方法',result:'测试结果',conclusion:'测试结论'}
});
function fixture(){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'paperlight-db-'));
  const all=new Set();
  return {
    tmp,
    open(name=crypto.randomUUID()){
      const store=new Store(path.join(tmp,name));all.add(store);return store;
    },
    close(s){s.close();all.delete(s);},
    done(){for(const s of all)s.close();fs.rmSync(tmp,{recursive:true,force:true});}
  };
}
async function environment({r2=false,limit=450000000,n=2}={}){
  let loginId=101,authError;const trace=[];
  const mf=new Miniflare(convertV4MiniflareOptions({cf:false,workers:[{name:"paperlight",
    scriptPath:path.resolve(__dirname,'../cloud/worker.mjs'),modules:true,compatibilityDate:'2026-12-01',
    d1Databases:Array.from({length:n},(_,i)=>'DB'+i),r2Buckets:r2?['PDFS']:[],
    bindings:{GITHUB_OWNER:'101',GITHUB_CLIENT_ID:'test-public-client',SWITCH_BYTES:String(limit)},
    outboundService:async request=>{
      const url=new URL(request.url);
      const params=new URLSearchParams(await request.text());
      trace.push({host:url.hostname,path:url.pathname,requestedScopes:params.get('scope')});
      const response=(data,status=200)=>new MFResponse(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
      if(authError&&url.hostname==='github.com')return response({error:authError.error},authError.status);
      if(url.href==='https://github.com/login/device/code')return response({device_code:'a'.repeat(40),user_code:'TEST-ONLY',verification_uri:'https://github.com/login/device',interval:5,expires_in:900});
      if(url.href==='https://github.com/login/oauth/access_token'&&params.get('device_code')==='a'.repeat(40))return response({access_token:'mock-scope-public-only'});
      if(url.href==='https://api.github.com/user'&&request.headers.get('Authorization')==='Bearer mock-scope-public-only')return response({id:loginId,login:'Test Reader'});
      throw Error('unexpected remote request');
    }}]}));
  const dbs=[];
  try{
    // D1 exec splits input by line. Keep each statement (including the trigger) whole.
    const sql=fs.readFileSync(path.resolve(__dirname,'../cloud/schema.sql'),'utf8').replace(/^--.*$/mg,'');
    const queries=sql.trim().split(/;\s*\n(?=CREATE |INSERT )/g).map(s=>s.trim().replace(/;$/,''));
    for(let i=0;i<n;i++){
      const db=await mf.getD1Database('DB'+i,'paperlight');
      await db.batch(queries.map(sql=>db.prepare(sql)));
      dbs.push(db);
    }
  }catch(e){await mf.dispose();throw e;}
  const fetcher=(url,ops={})=>mf.dispatchFetch(url,ops);
  const actor=async(pass='test-sync-pass')=>{
    const token=crypto.randomBytes(32).toString('hex');
    await dbs[0].prepare('INSERT INTO pl_sessions VALUES(?,?,?,?)').bind(sha(token),'101','Test Reader',Date.now()+1800000).run();
    const cloud=new Cloud(fetcher,token);
    const link=await linkVault(cloud,pass);
    return {cloud,link};
  };
  return {mf,dbs,fetcher,actor,trace,setLoginId:id=>{loginId=id;},setAuthError:(error,status)=>{authError={error,status};},close:()=>mf.dispose()};
}
module.exports={fixture,environment,sample};
