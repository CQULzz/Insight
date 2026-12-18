'use strict';
const { _electron:electron }=require('playwright-core');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const tmp=process.env.PL_TOOLS||path.join(os.tmpdir(),'paperlight-check');
const root=path.resolve(__dirname,'..');
const dir=process.env.PL_SHOTS||path.join(tmp,'shots');
fs.mkdirSync(dir,{recursive:true});
async function launch(options={}){
  const profile=options.profile||fs.mkdtempSync(path.join(tmp,'profile-'));
  const cachedRuntime=path.join(tmp,'linux','electron');
  const executablePath=process.env.PL_BIN||(fs.existsSync(cachedRuntime)?cachedRuntime:require('electron'));
  const electronApp=await electron.launch({
    executablePath,
    args:[...(!process.env.PL_BIN?[root]:[]),'--disable-gpu','--disable-dev-shm-usage','--password-store=basic','--lang=zh-CN','--user-data-dir='+profile,...(options.args||[])],
    env:{...process.env,INSIGHT_TEST_HOME:profile,XDG_CONFIG_HOME:profile,XDG_CACHE_HOME:path.join(profile,'cache'),
      ...(options.offline?{https_proxy:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',no_proxy:'localhost',NO_PROXY:'localhost'}:{})},timeout:25000
  });
  const errors=[];
  await electronApp.evaluate(({BrowserWindow})=>{
    globalThis.plRendererFailures=[];
    for(const window of BrowserWindow.getAllWindows()){
      window.webContents.on('preload-error',()=>globalThis.plRendererFailures.push('preload error'));
      window.webContents.on('render-process-gone',(_,info)=>globalThis.plRendererFailures.push(info.reason));
    }
  });
  const p=await electronApp.firstWindow({timeout:22000});
  p.setDefaultTimeout(7000);
  p.on('pageerror',e=>{errors.push(e.toString());console.error('PAGE ERROR',e.message);});
  p.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error('CONSOLE ERROR',m.text().slice(0,250));}});
  const size=async(w,h)=>{await electronApp.evaluate(({BrowserWindow},[w,h])=>BrowserWindow.getAllWindows()[0].setContentSize(w,h),[w,h]);await p.waitForTimeout(180);};
  const snap=async(name)=>{await p.evaluate(()=>document.fonts.ready);await p.mouse.move(2,2);await p.waitForTimeout(210);await p.screenshot({timeout:30000,path:path.join(dir,name+'.png')});};
  try{
    await p.waitForSelector('.workspace',{timeout:14000});
    await size(options.width||1480,options.height||940);
  }catch(e){console.error(await p.locator('body').innerText().catch(()=>''));await snap('broken');await electronApp.close();throw e;}
  const checkRenderer=async()=>{
    const failures=await electronApp.evaluate(()=>globalThis.plRendererFailures);
    if(failures.length||errors.length)throw Error('Renderer errors: '+[...failures,...errors].join(', '));
  };
  return {app:electronApp,p,profile,errors,size,snap,checkRenderer};
}
module.exports={launch,tmp,dir,root};
if(require.main===module)(async()=>{
  const s=await launch();
  try {
    console.log('READY',await s.p.title(),await s.p.locator('.item').count(),await s.p.locator('.paper-content h1').innerText());
    await s.snap('home');
    console.log(await s.p.locator('.list-foot').innerText(),s.errors);
  }finally{await s.app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
