'use strict';
const {app,BrowserWindow,dialog,ipcMain,Menu,net,safeStorage,shell,clipboard,session,powerMonitor,screen}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const backupFiles=require('./backup.cjs');
const {pathToFileURL}=require('node:url');
const {Feed,day,localDay,sha,str,arxivId,paperId,pdfId,normalize,limitedBytes,excerpts}=require('./data.cjs');
const {Store,atomic,checkPdf,MAX_PDF}=require('./store.cjs');
const {ReadingAI,safeError}=require('./ai.cjs');
const {ModelService}=require('./model-service.cjs');
const {Published,doiUrl}=require('./published.cjs');
const {VenueLookup}=require('./venue.cjs');
const {PaperBriefs}=require('./paper-brief.cjs');
const {PaperTranslations}=require('./online-translation.cjs');
const {Secrets}=require('./secrets.cjs');
const {Sync}=require('./sync.cjs');
const {profileFor}=require('./profile.cjs');
const {CodexImport}=require('./codex.cjs');

app.setName('Insight');
if(!app.isPackaged&&process.env.INSIGHT_TEST_HOME)app.setPath('userData',path.resolve(process.env.INSIGHT_TEST_HOME));
else{
  const current=app.getPath('userData'),resolved=profileFor(app.getPath('appData'),current);
  if(current!==resolved)app.setPath('userData',resolved);
}
if(process.platform==='win32')app.setAppUserModelId('org.insight.reader');
const uiPath=path.join(__dirname,'../dist/index.html');
const pageUrl=pathToFileURL(uiPath).href;
const WIN_ICON=path.join(__dirname,'../dist/app.png');
let offline=false;
let win,store,feed,published,venues,translations,briefs,secrets,ai,sync,service,codex,closing=false,refreshTimer;
const root=()=>path.join(app.getPath('userData'),'Library');
const permittedLink={
  crossref:'https://www.crossref.org/',keys:'https://platform.openai.com/api-keys',billing:'https://platform.openai.com/settings/organization/billing/overview',
  githubDevice:'https://github.com/login/device',cloudHelp:'https://developers.cloudflare.com/d1/platform/limits/',r2Info:'https://developers.cloudflare.com/r2/pricing/',upstream:'https://arxiv.org/list/cs.RO/new'
};
function emit(name,value) {
  if(!closing && win&&!win.isDestroyed()&&!win.webContents.isDestroyed()) win.webContents.send('paperlight:'+name,value);
}
function state() {
  return {codexAuto:store.getLocal('codex:auto',false),lib:store.snapshot(),prefs:store.getLocal('prefs',{}),settings:ai.prefs(),security:service.state(),sync:sync.state(),
    ai:ai.status(),models:store.getLocal('models',[]),archiveError:store.archiveError||'',today:localDay()};
}
function update(changed=false) {
  if(closing)return;
  if(changed)sync?.plan();
  clearTimeout(refreshTimer);
  refreshTimer=setTimeout(()=>{if(!closing)emit('refresh',state());},35);
}
function securedCall(name,fn) {
  ipcMain.handle('paperlight:'+name,async(event,args)=>{
    if(!win||event.sender!==win.webContents||!event.senderFrame||event.senderFrame!==win.webContents.mainFrame||
      event.senderFrame.url.split('#')[0]!==pageUrl)return {ok:false,error:'未知窗口'};
    try{return {ok:true,value:await fn(args??{})};}
    catch(err){
      const message=err?.message||'';
      const display=/[\u3400-\u9fff]/.test(message)&&!(/sk-|agt_codex_|Bearer |https?:|node_modules|ENOENT|EACCES|EPERM/.test(message));
      return {ok:false,error:display?message.slice(0,250):'操作未能完成，请检查文件权限、网络或剩余空间。'};
    }
  });
}
function guardPaper(p) {
  if(!p||!paperId(p.id)||typeof p.title!=='string')throw new Error('当前文献信息不完整');
  return normalize(p,p.date);
}
const downloads=new Map();
function remotePdf(id){
  if(!downloads.has(id))downloads.set(id,downloadPdf(id).finally(()=>downloads.delete(id)));
  return downloads.get(id);
}
async function downloadPdf(id) {
  if(!arxivId(id))throw new Error('请在此设备上重新导入同一份 PDF，或在两台设备上启用原文同步。');
  try {
    const r=await net.fetch('https://arxiv.org/pdf/'+id,{credentials:'omit',signal:AbortSignal.timeout(65000)});
    if(!r.ok)throw new Error();
    const buf=await limitedBytes(r,MAX_PDF);
    checkPdf(buf);store.putFile(id,buf);
    return buf;
  }catch{throw new Error('未能获取 PDF。请检查网络，或在 arXiv 打开原文。');}
}
function readPDFFile(filename) {
  const stat=fs.statSync(filename);
  if(stat.size>MAX_PDF||!stat.isFile())throw new Error('仅支持 96 MB 以内的 PDF');
  const bytes=fs.readFileSync(filename);checkPdf(bytes);
  return {name:path.basename(filename),bytes:new Uint8Array(bytes)};
}
async function doBackup({pass,includePdf}) {
  const {canceled,filePath}=await dialog.showSaveDialog(win,{title:'导出加密资料库',defaultPath:'Insight-'+localDay()+'.plbackup',filters:[{name:'见微加密备份',extensions:['plbackup']}]});
  if(canceled)return false;
  return backupFiles.save(store,filePath,pass,includePdf===true);
}
async function loadBackup({pass}) {
  const {canceled,filePaths}=await dialog.showOpenDialog(win,{title:'合并加密备份',properties:['openFile'],filters:[{name:'见微加密备份',extensions:['plbackup']}]});
  if(canceled)return null;
  const result=await backupFiles.restore(store,filePaths[0],pass);
  update(true);return result;
}
async function applyNetwork(){
  // Chromium on Linux may miss proxy variables inherited by a desktop process.
  // Honour the configured HTTPS proxy and its exclusion list, leaving OS defaults intact otherwise.
  const target=process.env.https_proxy||process.env.HTTPS_PROXY||process.env.all_proxy||process.env.ALL_PROXY;
  if(!target)return;
  try {
    const proxy=new URL(target);
    if(!['http:','https:','socks5:','socks4:'].includes(proxy.protocol)||proxy.username||proxy.password)return;
    const exclusions=(process.env.no_proxy||process.env.NO_PROXY||'').split(',').map(s=>s.trim()).filter(Boolean);
    if(exclusions.includes('*'))return;
    await session.defaultSession.setProxy({mode:'fixed_servers',proxyRules:proxy.protocol+'//'+proxy.host,
      proxyBypassRules:[...exclusions,'localhost','127.0.0.1','[::1]'].join(';')});
  }catch{}
}
function withVenueHints(issue){
  // Deliver the local result in the same IPC response as the heading. Keep it
  // separate from paper records so it never enters sync, backups or prompts.
  const venueHints={};
  for(const p of issue.papers){
    const hit=venues.peek(p);
    if(hit.status!=='idle')venueHints[p.id]=hit;
  }
  return {...issue,venueHints};
}
// Resolve the current record in the main process. The renderer can supply an
// identifier, never a target URL or a title to send to a metadata provider.
async function venueInfo({id,date,cacheOnly,force}){
  if(!paperId(id))throw Error('文献编号无效');
  const saved=store.get('paper',id);
  const fromIssue=arxivId(id)&&day(date)&&feed.cached(date)?.papers.find(q=>q.id===id);
  const p=guardPaper(fromIssue||saved);
  const manual=force===true,online=!offline&&net.isOnline();
  if(!manual||!online||cacheOnly===true){
    const old=venues.peek(p);
    if(cacheOnly===true||!manual&&old.status!=='idle'&&!old.stale)return old;
    if(!online)return old.status==='idle'?{status:'offline'}:{...old,refreshFailed:manual};
    // A bare arXiv association from a private discussion stays local until
    // explicit lookup. Only public entries may trigger a background request.
    if(!manual&&(!arxivId(id)||!p.excerpt||!p.categories?.includes('cs.RO')))return old;
  }
  return venues.lookup(p,{force:manual});
}
function register() {
  const api={
    init:()=>({...state(),issue:withVenueHints(feed.initial()),published:published.initial(),dates:feed.dates,lastPaper:store.getLocal('lastPaper'),version:app.getVersion(),platform:process.platform}),
    calendar:({refresh})=>feed.calendar(refresh===true),
    publications:({refresh})=>published.read(refresh===true),
    venue:venueInfo,
    paperBrief:({paper,cacheOnly,manual,usePdf})=>briefs.get(guardPaper(paper),{cacheOnly,manual,usePdf}),
    briefTitles:({papers})=>{
      if(!Array.isArray(papers)||papers.length>150)throw Error('速览列表过长。');
      const titles={};
      for(const raw of papers){
        const p=guardPaper(raw),cached=briefs.cached(p);
        if(cached)titles[p.id]=cached.AI.tldr;
      }
      return titles;
    },
    translationCache:({texts})=>translations.cached(texts),
    translate:({texts,background,retry,localOnly})=>translations.translate(texts,{background:background===true,retry:retry===true,localOnly:localOnly===true}),
    excerpts:({text})=>excerpts(str(text,30000)),
    issue:async({date,refresh})=>{
      const r=await feed.issue(date,!!refresh);
      if(['live','cache'].includes(r.origin))store.local('lastDate',date);
      return withVenueHints(r);
    },
    visit:({paper})=>{update(store.browse(guardPaper(paper)));},
    star:({paper,value})=>{
      const p=store.touch(guardPaper(paper));store.write('star',p.id,value?{time:Date.now()}:null);update(true);
    },
    position:({id,page})=>{
      const result=store.setPosition(id,page);
      if(result)update(result==='saved');
    },
    watch:({term,enabled})=>{store.setWatch(term,!!enabled);update(true);},
    note:({paper,...params})=>{const note=store.saveNote(guardPaper(paper),params);update(true);return note;},
    editPaper:input=>{const paper=store.editPaper(input);update(true);return paper;},
    deleteNote:({id})=>{if(store.get('note',id)){store.write('note',id,null);update(true);}},
    prefs:input=>{
      const prefs=store.getLocal('prefs',{});
      for(const [k,choices] of Object.entries({listBrief:[true,false],autoBrief:[true,false],translation:['auto','local'],theme:['system','light','dark'],lang:['zh','en'],reading:['dual','zh','en'],discovery:['arxiv','published'],density:['comfortable','compact'],size:[15,16,17,18,19,20],assistant:[true,false],lastMode:['discover','library','journal'],readTab:['analysis','abstract']})){
        if(choices.includes(input[k]))prefs[k]=input[k];
      }
      if(input.reading==='zh')prefs.lang='zh';
      store.local('prefs',prefs);
      if(['auto','local'].includes(input.translation))translations.reset();
      if(input.autoBrief===false||input.reading==='en'||input.translation==='local')briefs.reset(true);
      update();
    },
    configure:async input=>{
      const before=ai.prefs();
      const result=await service.configure(input);
      if(input.apiKey||result.settings.provider!==before.provider||result.settings.model!==before.model){translations.reset();briefs.reset();}
      if(input.apiKey||input.provider!==undefined||input.autoDigest!==undefined||input.wait!==undefined)ai.catchup();
      update();return result;
    },
    clearApi:async()=>{await service.clear();translations.reset();briefs.reset();ai.catchup();update();},
    models:async()=>{const names=await service.models();update();return names;},
    ask:({paper,...params})=>ai.ask(guardPaper(paper),params),
    stop:({id})=>ai.stop(id),
    analyze:({paper})=>ai.analyze(guardPaper(paper)),
    summarize:({date,includeCodex})=>ai.summarize(date,true,includeCodex===true),
    codexScan:async({full,choose,reset,keyword})=>{
      let customRoot;
      if(choose===true){
        const result=await dialog.showOpenDialog(win,{title:'选择 Codex 历史目录（.codex）',properties:['openDirectory','showHiddenFiles']});
        if(result.canceled||!result.filePaths[0])return null;
        customRoot=result.filePaths[0];
        if(['sessions','archived_sessions'].includes(path.basename(customRoot)))customRoot=path.dirname(customRoot);
      }
      return codex.scan({customRoot,keyword,full:!!full,reset:!!reset});
    },
    codexImport:args=>codex.save(args),
    codexRefine:args=>codex.refine(args),
    codexCancel:()=>codex.cancel(),
    codexAuto:({enabled})=>{if(enabled===false){store.local('codex:auto',false);update();}},

    pdf:async({paper})=>{
      const p=guardPaper(paper);
      if(p.published&&!store.hasFile(p.id))throw Error('请先关联本机 PDF，或通过 DOI 访问出版页。');
      const bytes=store.hasFile(p.id)?store.file(p.id):await remotePdf(p.id);
      if(!store.get('paper',p.id))store.browse(p);
      update();return new Uint8Array(bytes);
    },
    pdfIndex:({id,count})=>{
      if(!paperId(id)||!Number.isInteger(count)||count<1||count>5000||!store.hasFile(id))return null;
      const pages=store.pages(id);
      return Array.isArray(pages)&&pages.length===count&&pages.every(s=>typeof s==='string'&&s.length<80000)?pages:null;
    },
    pdfText:({id,pages})=>{const ok=store.setPages(id,pages);update();return ok;},
    pick:async()=>{
      const result=await dialog.showOpenDialog(win,{title:'导入论文',properties:['openFile'],filters:[{name:'PDF 文献',extensions:['pdf']}]});
      return result.canceled?null:readPDFFile(result.filePaths[0]);
    },
    importPdf:({bytes,name,title,authors,year,doi,pages,summary,publication})=>{
      const buf=Buffer.from(bytes);checkPdf(buf);
      if(publication){
        const paper=store.attachPublished(guardPaper(publication),buf,{doi,pages,summary});
        update(true);return paper;
      }
      const id='pdf-'+sha(buf),existing=store.get('paper',id);
      const paper=existing||normalize({id,title:str(title,600)||str(name,600).replace(/\.pdf$/i,''),authors,year,doi,pages,summary,categories:[]},localDay());
      store.putFile(id,buf);store.visit(paper);update(true);return paper;
    },
    link:({action,id,doi})=>{
      let url=Object.hasOwn(permittedLink,action)?permittedLink[action]:null;
      if(action==='doi')url=doiUrl(doi);
      if(arxivId(id)&&['pdf','abs','html'].includes(action))url='https://arxiv.org/'+action+'/'+id;
      if(!url)throw new Error('链接不可用');
      return shell.openExternal(url);
    },
    exportLog:async({date})=>{
      if(!day(date))throw new Error('请选择日期');
      const {canceled,filePath}=await dialog.showSaveDialog(win,{title:'导出阅读日志',defaultPath:'见微-'+date+'.md',filters:[{name:'Markdown',extensions:['md']}]});
      if(canceled)return false;
      atomic(filePath,store.markdown(date));return true;
    },
    openJournal:async()=>{const err=await shell.openPath(store.journal);if(err)throw new Error('无法打开日志文件夹');},
    openLibrary:async()=>{const err=await shell.openPath(store.base);if(err)throw new Error('无法打开资料库文件夹');},
    backup:doBackup,restore:loadBackup,
    login:args=>sync.login(args.pass),cancelLogin:()=>sync.cancel(),logout:()=>sync.logout(),
    sync:()=>sync.run(),syncPdf:({enabled})=>sync.setPdf(enabled),online:({connected}={})=>{
      offline=connected===false;
      if(offline)briefs.reset();
      translations.reset();
      if(!offline){sync.plan(800);ai.retryPending();}
    },
    copy:({text})=>{if(typeof text==='string'&&text.length<3000000)clipboard.writeText(text);},
    hide:()=>win.minimize(),size:()=>win.isMaximized()?win.unmaximize():win.maximize(),
    maximized:()=>win.isMaximized(),close:()=>win.close()
  };
  for(const [name,fn]of Object.entries(api))securedCall(name,fn);
}
function createWindow() {
  const bounds=store.getLocal('bounds',{width:1500,height:960});
  const area=screen.getPrimaryDisplay().workAreaSize;
  win=new BrowserWindow({width:Math.min(bounds.width,area.width),height:Math.min(bounds.height,area.height),minWidth:380,minHeight:560,frame:false,show:false,
    backgroundColor:'#F7F8FB',title:'见微 · Insight',icon:WIN_ICON,autoHideMenuBar:true,
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,
      webSecurity:true,webviewTag:false,spellcheck:false,devTools:!app.isPackaged,backgroundThrottling:false}});
  Menu.setApplicationMenu(null);
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  win.webContents.on('will-attach-webview',e=>e.preventDefault());
  win.webContents.on('before-input-event',(e,input)=>{
    if(input.type==='keyDown'&&input.control&&!input.alt&&!input.shift&&!input.isComposing&&!input.isAutoRepeat&&['o','k','l',','].includes(input.key.toLowerCase())){
      emit('command',input.key.toLowerCase());e.preventDefault();
    }
  });
  win.once('ready-to-show',()=>{if(bounds.max)win.maximize();win.show();});
  for(const event of ['maximize','unmaximize'])win.on(event,()=>emit('maximized',win.isMaximized()));
  win.on('close',()=>{
    const {width,height}=win.getNormalBounds();
    store.local('bounds',{width,height,max:win.isMaximized()});
  });
  win.on('closed',()=>{win=null;});
  // Resolve only a date and an arXiv ID through the existing local issue route.
  const link=process.argv.find(arg=>arg.startsWith('--paper='))?.slice(8);
  const [date,id,extra]=(link||'').split('/');
  win.loadFile(uiPath,day(date)&&arxivId(id)&&extra===undefined?{hash:link}:{});
}
function forwardedFile(args){
  const file=args.slice(1).find(a=>/\.pdf$/i.test(a)&&!a.startsWith('-'));
  if(!file||!win)return;
  try{emit('fileOpen',readPDFFile(path.resolve(file)));}catch{emit('fileOpen',{error:'无法打开此 PDF 文件'});}
}
if(!app.requestSingleInstanceLock()){app.quit();}
else {
  app.on('second-instance',(_,argv)=>{
    if(!win)return;
    if(win.isMinimized())win.restore();
    win.focus();forwardedFile(argv);
  });
  app.whenReady().then(async()=>{
    store=new Store(root());secrets=new Secrets(store,safeStorage);await secrets.load();
    session.defaultSession.setPermissionRequestHandler((_,__,cb)=>cb(false));
    session.defaultSession.setPermissionCheckHandler(()=>false);
    await applyNetwork();
    const fetcher=(url,opts)=>net.fetch(url,opts);
    feed=new Feed(store,fetcher);
    published=new Published(store,fetcher);
    venues=new VenueLookup(store,fetcher);
    service=new ModelService(store,secrets,fetcher,()=>ai.prefs());
    sync=new Sync(store,secrets,fetcher,url=>shell.openExternal(url),()=>update(),()=>ai?.afterMerge());
    ai=new ReadingAI(store,service,{emit,change:()=>update(true),readBrief:p=>briefs.cached(p)});
    briefs=new PaperBriefs(store,service,{online:()=>!offline&&net.isOnline()});
    translations=new PaperTranslations(store,service,{online:()=>!offline&&net.isOnline()});
    codex=new CodexImport(store,service,{model:()=>ai.prefs().model,progress:value=>emit('codexProgress',value),
      change:(changed,allowAI)=>{if(changed&&allowAI)ai.catchup();update(changed);}});
    register();createWindow();
    win.webContents.once('did-finish-load',()=>setTimeout(()=>forwardedFile(process.argv),750));
    sync.restore();ai.catchup();
    powerMonitor.on('resume',()=>{offline=false;translations.reset();sync.run().catch(()=>{});ai.catchup();emit('network',{});});
  }).catch(e=>{
    dialog.showErrorBox('见微无法启动',safeError(e)+'\n请确认当前账户可以读写应用数据目录，或重新安装。');
    app.quit();
  });
  app.on('window-all-closed',()=>app.quit());
  app.on('will-quit',()=>{closing=true;clearTimeout(refreshTimer);codex?.cancel();sync?.shutdown();ai?.shutdown();translations?.close();briefs?.close();store?.close();});
}
