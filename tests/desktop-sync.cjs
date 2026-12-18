'use strict';
const {launch}=require('./launch.cjs');
const {environment,sample}=require('./cloud-environment.cjs');
const {normalize}=require('../main/data.cjs');
const assert=require('node:assert/strict');
const service=require('../main/service-url.cjs');
async function run(){
  const host=await environment(),devices=[];
  const local=(await host.mf.ready).origin;
  async function desktop(){
    const d=await launch({width:1440,height:960,offline:true});devices.push(d);
    await d.app.evaluate(({net,shell},{url,local})=>{
      globalThis.plOffline=false;
      const transport=net.fetch.bind(net);
      net.fetch=async(u,args)=>{
        if(globalThis.plOffline||!u.startsWith(url+'/'))throw Error('Offline for integration test');
        return transport(local+u.slice(url.length),args);
      };
      shell.openExternal=async url=>{if(url!=='https://github.com/login/device')throw Error('unexpected site');};
    },{url:service,local});
    await d.p.locator('.sync-button').click();
    await d.p.getByPlaceholder('首次使用请自设口令，至少 8 个字符').fill('one-time-test-pass');
    await d.p.getByPlaceholder('再次输入相同口令').fill('one-time-test-pass');
    await d.p.getByRole('button',{name:'使用 GitHub 登录'}).click();
    const code=d.p.locator('.device-login code');await code.waitFor({timeout:12000});assert.equal(await code.innerText(),'TEST-ONLY');
    await d.p.waitForSelector('.database',{timeout:18000});
    await d.p.waitForFunction(()=>!document.querySelector('.connected-card button').disabled,undefined,{timeout:15000});
    const data=await d.p.evaluate(()=>window.paperlight.init());assert.equal(data.sync.connected,true);assert.equal(data.sync.capacity.shards.length,2);
    assert.equal(data.sync.capacity.r2,false);
    return d;
  }
  try {
    const a=await desktop();
    await a.snap('sync-connected');
    await a.p.keyboard.press('Escape');
    const pa=normalize(sample(),'2026-12-16');
    await a.p.evaluate(async p=>{await window.paperlight.note({paper:p,text:'SEARCH-CROSS-HAWK-81'});await window.paperlight.sync();},pa);
    assert.equal((await a.p.evaluate(()=>window.paperlight.init())).sync.pending,0);
    await host.dbs[0].prepare('UPDATE pl_meta SET allocated=449999999 WHERE id=1').run();
    await a.app.evaluate(()=>{globalThis.plOffline=true;});
    await a.p.evaluate(async()=>{const api=window.paperlight;const x=await api.init(),n=Object.values(x.lib.note)[0];await api.note({paper:x.lib.paper[n.paper],id:n.id,text:'SEARCH-CROSS-ZEPHYR-29'});});
    await assert.rejects(a.p.evaluate(()=>window.paperlight.sync()));
    assert((await a.p.evaluate(()=>window.paperlight.init())).sync.pending>0);
    await a.app.evaluate(()=>{globalThis.plOffline=false;});
    await a.p.evaluate(()=>window.dispatchEvent(new Event('online')));
    await a.p.waitForFunction(async()=>{const s=(await window.paperlight.init()).sync;return !s.working&&s.pending===0&&s.capacity.active===1;},undefined,{timeout:18000});
    await a.p.locator('.sync-button').click();await a.p.waitForSelector('.database.writing');await a.snap('sync-last');
    const b=await desktop();
    await b.p.keyboard.press('Escape');await b.p.getByRole('button',{name:'文献库',exact:true}).click();
    await b.p.getByLabel('搜索文献').fill('CROSS-ZEPHYR-29');await b.p.waitForTimeout(350);
    assert.equal(await b.p.locator('.item').count(),1);assert.equal(await b.p.locator('.item.current').getAttribute('data-paper'),pa.id);
    await b.p.getByRole('button',{name:'展开论文助手',exact:true}).click();
    await b.p.getByRole('button',{name:'笔记 1'}).last().click().catch(()=>b.p.locator('.side-top nav button').last().click());
    await b.p.getByText('SEARCH-CROSS-ZEPHYR-29',{exact:true}).waitFor();
    console.log('PASS two isolated Electron desktops -> local workerd, offline writes, online event, automatic rollover, cross-shard note search and update');
    await host.dbs[1].prepare('UPDATE pl_meta SET allocated=449999999 WHERE id=1').run();
    await b.p.evaluate(async()=>{let api=window.paperlight,p=Object.values((await api.init()).lib.paper)[0];await api.star({paper:p,value:true});});
    await assert.rejects(b.p.evaluate(()=>window.paperlight.sync()));
    const st=(await b.p.evaluate(()=>window.paperlight.init())).sync;
    assert(st.capacity.full&&st.pending>0);
    await b.p.locator('.sync-button').click();await b.p.waitForSelector('.sync-warning');await b.snap('sync-full');
    await b.p.getByRole('button',{name:'退出登录'}).click();
    await b.p.getByText('使用 GitHub 登录',{exact:true}).waitFor();
    assert.equal((await b.p.evaluate(()=>window.paperlight.init())).sync.connected,false);
    assert.equal(Object.keys((await b.p.evaluate(()=>window.paperlight.init())).lib.note).length,1);
    assert.deepEqual([...a.errors,...b.errors],[]);
    console.log('PASS last-shard alert, pending data, signed out with library preserved');
  }catch(e){
    for(const [i,d] of devices.entries()){
      console.log('screen',i,(await d.p.locator('body').innerText()).slice(-520));await d.snap('sync-failure-'+i);
    }
    throw e;
  }finally{for(const d of devices.reverse())await d.app.close();await host.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
