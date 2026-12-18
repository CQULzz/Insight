// Cross-build the two x86-64 distributions on Linux. Only the explicitly listed
// runtime directories are packaged. No build secrets, test profiles or cloud CLI files.
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {build as bundle} from 'esbuild';
import {createPackage,listPackage} from '@electron/asar';
import {flipFuses,FuseVersion,FuseV1Options as F} from '@electron/fuses';
const src=path.join(path.dirname(fileURLToPath(import.meta.url)),'..');
process.chdir(src);
const meta=JSON.parse(fs.readFileSync('package.json'));
const version=meta.version, runtime=meta.devDependencies.electron;
const cache=path.resolve(process.env.PL_TOOLS||path.join(os.homedir(),'.cache','insight-build-v1'));
const out=path.resolve(process.env.PL_OUT||'release');
const build=path.join(cache,'stage');
const target=process.argv[2]||'both';
if(!['both','ubuntu','windows'].includes(target))throw Error('Target must be ubuntu, windows or both.');
for(const dir of [build,out,path.join(cache,'electron-zips')])fs.mkdirSync(dir,{recursive:true});
const sh=(cmd,args,opts={})=>execFileSync(cmd,args,{stdio:'inherit',...opts});
const read=(cmd,args,opts={})=>execFileSync(cmd,args,{encoding:'utf8',...opts}).trim();
const reset=dir=>{if(!dir.startsWith(build+path.sep))throw Error('Unsafe build path');fs.rmSync(dir,{recursive:true,force:true});fs.mkdirSync(dir,{recursive:true});};
const copy=(a,b)=>fs.cpSync(a,b,{recursive:true});
const checks=JSON.parse(fs.readFileSync('node_modules/electron/checksums.json','utf8'));
const hash=async file=>{
  const h=createHash('sha256');
  for await(const b of fs.createReadStream(file))h.update(b);
  return h.digest('hex');
};
async function unpack(platform,dir){
  const file='electron-v'+runtime+'-'+platform+'-x64.zip',zip=path.join(cache,'electron-zips',file);
  if(!fs.existsSync(zip)){
    if(fs.existsSync(zip+'.part'))throw Error('Download still in progress: '+file);
    sh('curl',['--fail','--location','--retry','4','--output',zip+'.new','https://github.com/electron/electron/releases/download/v'+runtime+'/'+file]);
    fs.renameSync(zip+'.new',zip);
  }
  if(!checks[file]||await hash(zip)!==checks[file])throw Error('Electron checksum mismatch: '+file);
  console.log('Verified',file);
  fs.mkdirSync(dir,{recursive:true});
  sh('unzip',['-q',zip,'-d',dir]);
  fs.rmSync(path.join(dir,'resources/default_app.asar'),{force:true});
  for(const f of fs.readdirSync(path.join(dir,'locales')))if(!/^(?:en-US|zh-CN|zh-TW|zh-HK|en-GB)\.pak$/.test(f))fs.rmSync(path.join(dir,'locales',f));
  copy(archive,path.join(dir,'resources/app.asar'));
  const mt=path.join(cache,'mt-work','resources');
  for(const name of ['model','engine.cjs','NOTICES.txt',platform])copy(path.join(mt,name),path.join(dir,'resources/mt',name));
  copy(path.join(content,'THIRD-PARTY-NOTICES.txt'),path.join(dir,'THIRD-PARTY-NOTICES.txt'));
}
function notices(){
  const all=['Insight '+version,'Electron '+runtime+' • see LICENSE and LICENSES.chromium.html beside the executable.',
    'Robotics announcements and abstract excerpts from arXiv (cs.RO). Original authors retain their rights.',
    'Crossref supplies publication metadata. Local translation uses OPUS-MT and ONNX Runtime, see resources/mt/NOTICES.txt.',
    'No papers, user libraries, local chat logs or example data are bundled.'];
  const seen=new Set();
  function visit(pkg){
    if(seen.has(pkg))return;
    const base=path.join('node_modules',pkg);
    if(!fs.existsSync(base))return;
    seen.add(pkg);
    const info=JSON.parse(fs.readFileSync(path.join(base,'package.json')));
    all.push('\n\n'+pkg+' '+info.version+' • '+(info.license||'See terms below')+'\n');
    for(const f of fs.readdirSync(base).filter(f=>/^(?:LICENSE|OFL|NOTICE|COPYING)(?:[-.].*)?$/i.test(f))){
      if(fs.statSync(path.join(base,f)).isFile())all.push(fs.readFileSync(path.join(base,f),'utf8'));
    }
    if(pkg==='saxes')all.push(fs.readFileSync('assets/saxes-license.md','utf8'));
    if(pkg!=='pdfjs-dist')for(const dependency of Object.keys(info.dependencies||{}))visit(dependency);
  }
  for(const pkg of Object.keys(meta.dependencies))visit(pkg);
  for(const folder of ['cmaps','standard_fonts','wasm'])for(const f of fs.readdirSync('dist/'+folder))if(/license/i.test(f))
    all.push(folder+'/'+f+'\n'+fs.readFileSync('dist/'+folder+'/'+f,'utf8'));
  fs.writeFileSync(path.join(content,'THIRD-PARTY-NOTICES.txt'),all.join('\n'));
}
sh(process.execPath,['scripts/prepare-mt.mjs']);
const content=path.join(build,'application'),archive=path.join(build,'app.asar');
reset(content);
for(const folder of ['dist','main'])copy(folder,path.join(content,folder));
// Bundle the XML parser for both entry points. Keep the shared data module
// external so it can continue to resolve the packaged relative imports.
await bundle({entryPoints:['main/announcements.cjs','main/venue.cjs'],bundle:true,platform:'node',format:'cjs',
  external:['./data.cjs'],target:'node24',outExtension:{'.js':'.cjs'},outdir:path.join(content,'main')});
const runtimeMeta=Object.fromEntries(['name','productName','version','main','description','author'].map(k=>[k,meta[k]]));
fs.writeFileSync(path.join(content,'package.json'),JSON.stringify(runtimeMeta,null,2));
notices();
await createPackage(content,archive);
if(listPackage(archive).some(f=>/\.env|\.sqlite|\.pem|\.plbackup|\.pdf$|\.jsonl$|node_modules|\.log$|wrangler/i.test(f)))throw Error('Unexpected file in release');
async function harden(exe,win){
  await flipFuses(exe,{
    version:FuseVersion.V1,[F.RunAsNode]:false,[F.EnableNodeOptionsEnvironmentVariable]:false,
    [F.EnableNodeCliInspectArguments]:false,[F.OnlyLoadAppFromAsar]:true,[F.EnableEmbeddedAsarIntegrityValidation]:win
  });
}
const sizeKB=dir=>parseInt(read('du',['-sk',dir]));
const listed=[];
if(target!=='windows'){
  const stage=path.join(build,'deb'),dir=path.join(stage,'opt/insight');
  reset(stage);
  await unpack('linux',dir);
  const exe=path.join(dir,'insight');
  fs.renameSync(path.join(dir,'electron'),exe);
  await harden(exe,false);
  for(const x of ['insight','chrome_crashpad_handler'])fs.chmodSync(path.join(dir,x),0o755);
  fs.chmodSync(path.join(dir,'chrome-sandbox'),0o4755);
  for(const d of ['DEBIAN','usr/bin','usr/share/applications','usr/share/icons/hicolor/512x512/apps','usr/share/doc/insight'])fs.mkdirSync(path.join(stage,d),{recursive:true});
  fs.symlinkSync('/opt/insight/insight',path.join(stage,'usr/bin/insight'));
  copy('dist/app.png',path.join(stage,'usr/share/icons/hicolor/512x512/apps/insight.png'));
  copy(path.join(dir,'THIRD-PARTY-NOTICES.txt'),path.join(stage,'usr/share/doc/insight/copyright'));
  fs.writeFileSync(path.join(stage,'usr/share/applications/insight.desktop'),[
    '[Desktop Entry]','Name=Insight','Name[zh_CN]=见微 Insight','Comment=Read papers, annotate PDFs and keep a research journal',
    'Comment[zh_CN]=阅读论文、摘录笔记和保存问答日志','Exec=/opt/insight/insight %f','TryExec=/opt/insight/insight','Type=Application',
    'Icon=insight','Terminal=false','StartupWMClass=insight','Categories=Office;Viewer;','MimeType=application/pdf;','StartupNotify=true',''
  ].join('\n'));
  fs.writeFileSync(path.join(stage,'DEBIAN/control'),[
    'Package: insight','Version: '+version,'Architecture: amd64','Section: education','Priority: optional','Maintainer: Insight <insight@localhost>',
    'Installed-Size: '+sizeKB(stage),
    'Depends: libc6 (>= 2.35), libgtk-3-0 | libgtk-3-0t64, libnss3, libxss1, libasound2 | libasound2t64, libatk-bridge2.0-0 | libatk-bridge2.0-0t64, libdrm2, libgbm1, libxkbcommon0, libx11-xcb1, libxfixes3, libxcomposite1, libxdamage1, libxrandr2, libxtst6, libnotify4, xdg-utils',
    'Recommends: gnome-keyring, fonts-noto-cjk','Description: Insight desktop reader for scientific papers',
    ' Local-first PDF reader with annotations, GPT conversations, daily journals and optional encrypted synchronization.',''
  ].join('\n'));
  const deb=path.join(out,'Insight-'+version+'-Ubuntu-amd64.deb');
  sh('dpkg-deb',['--root-owner-group','-Zzstd','-z3','--build',stage,deb]);
  listed.push(deb);
}
if(target!=='ubuntu'){
  const stage=path.join(build,'win'),dir=path.join(stage,'Insight');
  reset(stage);await unpack('win32',dir);
  const exe=path.join(dir,'Insight.exe'),ico=path.join(src,'dist/app.ico');
  fs.renameSync(path.join(dir,'electron.exe'),exe);
  sh(process.execPath,['scripts/windows-resources.mjs',exe,ico,archive,version]);
  await harden(exe,true);
  const list=[];
  function enumerate(dir,prefix=''){
    for(const name of fs.readdirSync(dir)){
      const full=path.join(dir,name),rel=prefix+name;
      if(!/^[\w. -]+$/.test(name))throw Error('Unexpected file in Windows distribution');
      if(fs.statSync(full).isDirectory()){enumerate(full,rel+'\\');list.push('RMDir "$INSTDIR\\'+rel+'"');}
      else list.push('Delete "$INSTDIR\\'+rel+'"');
    }
  }
  enumerate(dir);
  const filelist=path.join(stage,'uninstall-files.nsh');
  fs.writeFileSync(filelist,list.join('\n')+'\n');
  const setup=path.join(out,'Insight-'+version+'-Windows-x64-Setup.exe');
  sh('makensis',['-V2','-INPUTCHARSET','UTF8','-DVERSION='+version,'-DOUTPUT='+setup,'-DAPPDIR='+dir,'-DAPPICON='+ico,
    '-DSIZE_KB='+sizeKB(dir),'-DFILELIST='+filelist,path.join(src,'scripts/installer.nsi')]);
  listed.push(setup);
  if(process.env.PL_PORTABLE==='1'){
    const zip=path.join(out,'Insight-'+version+'-Windows-x64-Portable.zip');
    fs.rmSync(zip,{force:true});
    sh('7z',['a','-tzip','-mx=3','-mmt=2','-bso0',zip,'Insight'],{cwd:stage});listed.push(zip);
  }
}
for(const file of listed)console.log(await hash(file),path.basename(file),Math.round(fs.statSync(file).size/1048576)+' MiB');
