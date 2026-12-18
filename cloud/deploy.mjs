// Operator tool. Reads the logged-in GitHub user and the names/IDs of D1 databases
// through the official CLIs. No credentials or personal files enter the upload tree.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {parseArgs} from 'node:util';
const {values:v}=parseArgs({options:{
  project:{type:'string'},client:{type:'string'},count:{type:'string',default:'2'},
  create:{type:'boolean'},extend:{type:'boolean'},deploy:{type:'boolean'},'without-login':{type:'boolean'},
  bucket:{type:'string'},'allow-r2':{type:'boolean'}
}});
const name=v.project,count=Number(v.count);
if(!/^paperlight-[a-z0-9-]{6,35}$/.test(name||'')||!Number.isInteger(count)||count<2||count>10)
  throw Error('指定 --project paperlight-你的项目名，并通过 --count 指定 2–10 个库。');
if(v.client&&!/^[a-zA-Z0-9_]{12,64}$/.test(v.client))throw Error('请检查 GitHub OAuth App 的公开 Client ID。');
if(!v.client&&!v['without-login'])throw Error('需要 --client 公开的 GitHub OAuth App Client ID。');
if(v.bucket&&(!v['allow-r2']||!/^[a-z0-9-]{3,63}$/.test(v.bucket)))throw Error('R2 默认关闭，必须单独确认并指定已有存储桶。');
if(v.extend&&v.create)throw Error('首次创建和后续扩容只能选择一种。');
if(!v.deploy){console.log('预览',name,count+' 个库',v.bucket?'包含已有 R2':'不含 R2','确认后加 --deploy 执行。');process.exit(0);}
const src=path.dirname(fileURLToPath(import.meta.url));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'paperlight-worker-'));
const bin=process.env.WRANGLER_BIN||'wrangler';
const exec=(cli,args)=>execFileSync(cli,args,{cwd:temp,encoding:'utf8',env:{...process.env,WRANGLER_SEND_METRICS:'false'},stdio:['ignore','pipe','pipe'],maxBuffer:8000000});
const wr=(...args)=>exec(bin,args);
try {
  const owner=exec('gh',['api','user','--jq','.id']).trim();
  if(!/^\d+$/.test(owner))throw Error('请先登录 GitHub CLI。');
  const view=()=>JSON.parse(wr('d1','list','--json'));
  let all=view();
  const projects=JSON.parse(wr('pages','project','list','--json'));
  const exists=projects.some(row=>row['Project Name']===name||row.name===name);
  const required=Array.from({length:count},(_,i)=>name+'-'+i);
  const has=s=>all.some(db=>db.name===s);
  const missing=required.filter(s=>!has(s));
  if(all.length+missing.length>10)throw Error('此操作将超出免费账号的数据库数量上限。');
  if(v.create){
    if(exists||missing.length!==required.length)throw Error('项目或数据库已存在，已停止创建。');
    wr('pages','project','create',name,'--production-branch','main','--compatibility-date','2026-12-01','--force');
  }else if(!exists||!has(required[0])||!has(required[1]))throw Error('未识别指定的见微项目和前两个数据库。');
  if(!v.create&&!v.extend&&missing.length)throw Error('有数据库尚未创建，扩容需加 --extend。');
  if(all.some(db=>db.name.startsWith(name+'-')&&/^\d+$/.test(db.name.slice(name.length+1))&&!required.includes(db.name)))
    throw Error('新配置会遗漏已有分库，已停止。');
  for(const n of missing){
    wr('d1','create',n,'--location','apac','--update-config','false');
    console.log('已创建',n);
  }
  if(missing.length)all=view();
  const dbs=required.map((n,i)=>({binding:'DB'+i,database_name:n,database_id:all.find(db=>db.name===n).uuid}));
  for(const db of dbs)wr('d1','execute',db.database_name,'--remote','--yes','--file',path.join(src,'schema.sql'));
  const config={name,compatibility_date:'2026-12-01',pages_build_output_dir:'./public',
    vars:{GITHUB_OWNER:owner,GITHUB_CLIENT_ID:v.client||'',SWITCH_BYTES:'450000000'},d1_databases:dbs,
    ...(v.bucket?{r2_buckets:[{binding:'PDFS',bucket_name:v.bucket}]}:{})};
  fs.mkdirSync(path.join(temp,'public'),{mode:0o700});
  fs.copyFileSync(path.join(src,'worker.mjs'),path.join(temp,'public','_worker.js'));
  fs.writeFileSync(path.join(temp,'wrangler.json'),JSON.stringify(config),{mode:0o600});
  wr('pages','deploy','public','--project-name',name,'--branch','main','--no-bundle');
  console.log('已部署 https://'+name+'.pages.dev，共 '+count+' 个 D1 库。GitHub 登录'+(v.client?'已配置。':'尚未配置。'));
}catch(e){
  const msg=String(e.stderr||e.message).replace(/\b[0-9a-f-]{20,}\b/gi,'[redacted]').replace(/[\w.+-]+@[\w.-]+/g,'[account]').slice(-1000);
  console.error(msg);
  process.exitCode=1;
}finally{fs.rmSync(temp,{recursive:true,force:true});}
