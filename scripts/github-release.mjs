// Publish only the three verified desktop packages and their checksum file.
// Local verification is the default. An interrupted draft can be resumed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const repo='CQULzz/Insight';
const {values:opts}=parseArgs({options:{publish:{type:'boolean'},notes:{type:'string'},dir:{type:'string'}}});
const dir=path.resolve(opts.dir||process.env.PL_OUT||path.join(root,'release'));
const {version}=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('版本号格式无效');
const tag='v'+version;
const names=['Windows-x64-Setup.exe','Windows-x64-Portable.zip','Ubuntu-amd64.deb'].map(s=>'Insight-'+version+'-'+s);
const run=(cmd,args)=>execFileSync(cmd,args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','inherit'],maxBuffer:8*1024*1024}).trim();
const git=(...args)=>run('git',args);
const gh=(...args)=>run('gh',args);
const api=(suffix,...args)=>JSON.parse(gh('api','repos/'+repo+suffix,...args));

async function inspect(file){
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||!stat.size)throw Error('安装包缺失、为空或是链接，请检查 '+path.basename(file));
  const hash=createHash('sha256');
  for await(const bytes of fs.createReadStream(file))hash.update(bytes);
  return {file,name:path.basename(file),size:stat.size,digest:'sha256:'+hash.digest('hex')};
}

function missing(release,files){
  const expected=new Map(files.map(f=>[f.name,f]));
  for(const a of release.assets){
    const f=expected.get(a.name);
    if(!f||a.state!=='uploaded'||f.size!==a.size||f.digest!==a.digest)
      throw Error('远端附件不完整、重复或校验不符，已停止发布。请检查 '+a.name);
    expected.delete(a.name);
  }
  return [...expected.values()];
}

function publish(files){
  const commit=git('rev-parse',tag+'^{commit}');
  const refs=git('ls-remote','https://github.com/'+repo+'.git','refs/tags/'+tag,'refs/tags/'+tag+'^{}').split('\n');
  if(!refs.some(line=>line.startsWith(commit+'\t')))throw Error('本机和远端版本标签不一致');
  if(git('ls-files','--others','--exclude-standard','--','assets','cloud','main','ui')||
    git('diff','--name-only',commit,'--','assets','cloud','main','ui','package.json','package-lock.json','scripts/build.mjs','scripts/package.mjs','scripts/installer.nsi','scripts/prepare-mt.mjs','scripts/windows-resources.mjs'))
    throw Error('当前应用源码与发版标签不一致');
  let release=api('/releases?per_page=100').find(r=>r.tag_name===tag);
  if(!release){
    if(!opts.notes)throw Error('新建发行版需要 --notes 指定公开的更新说明');
    const notes=path.resolve(opts.notes);
    if(!fs.lstatSync(notes).isFile()||!fs.readFileSync(notes,'utf8').trim())throw Error('更新说明无效');
    gh('release','create',tag,'-R',repo,'--draft','--target',commit,'--title','见微 Insight '+version,'--notes-file',notes);
    release=api('/releases?per_page=100').find(r=>r.tag_name===tag);
  }
  if(!release)throw Error('未找到对应版本的草稿');
  const todo=missing(release,files);
  if(todo.length&&!release.draft)throw Error('已发布的版本缺少附件，未修改该版本');
  for(const file of todo){
    console.log('正在上传',file.name);
    gh('release','upload',tag,'-R',repo,file.file);
  }
  const url='/releases/'+release.id;
  release=api(url);
  if(release.tag_name!==tag||missing(release,files).length)throw Error('远端标签或附件未通过校验，保留草稿');
  if(release.draft)release=api(url,'-X','PATCH','-F','draft=false');
  if(release.draft||release.tag_name!==tag||missing(release,files).length)throw Error('请复核线上发布状态');
  console.log('已核对 GitHub 版本和全部附件',release.html_url);
}

const temp=fs.mkdtempSync(path.join(os.tmpdir(),'insight-release-'));
try{
  const files=[];
  for(const name of names)files.push(await inspect(path.join(dir,name)));
  const sums=files.map(f=>f.digest.slice(7)+'  '+f.name+'\n').join('');
  const check=path.join(temp,'SHA256SUMS.txt');
  fs.writeFileSync(check,sums,{mode:0o600});
  files.push(await inspect(check));
  process.stdout.write(sums);
  if(opts.publish)publish(files);
  else console.log('已完成本机校验。公开发布需加 --publish。');
}finally{fs.rmSync(temp,{recursive:true,force:true});}
