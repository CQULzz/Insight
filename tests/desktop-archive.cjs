'use strict';
// Both catalogues and all metadata responses are synthetic. Any unexpected
// request during the cache-only phase is counted, rejected and fails the test.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {launch,tmp}=require('./launch.cjs');
const {Store}=require('../main/store.cjs');
const {Feed}=require('../main/data.cjs');
const {parsePublished}=require('../main/published.cjs');
const profile=fs.mkdtempSync(path.join(tmp,'archive-desktop-'));
const papers=['局部地图','候选路径'].map((t,i)=>({id:'2404.0000'+(2-i),title:'基于'+t+'的无人车自主探索与未知环境建图方法'}));
const [accepted,missing]=papers;
const click=(p,name)=>p.getByRole('button',{name,exact:true}).first().click();
const choose=(p,id)=>p.locator('[data-paper="'+id+'"] .item-title').click();
const status=(p,value)=>p.locator('.venue-row[data-status="'+value+'"]').waitFor({timeout:10000});
const calls=app=>app.evaluate(()=>globalThis.archiveTest.calls);
const state=p=>p.evaluate(()=>window.paperlight.init());
async function seed(){
  const store=new Store(path.join(profile,'Library'));
  try{
    store.local('prefs',{discovery:'published',translation:'local',autoBrief:false});
    const xml='<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom"><updated>2024-04-02T12:00:00Z</updated>'+
      papers.map(p=>'<entry><id>oai:arXiv.org:'+p.id+'v1</id><title>'+p.title+'</title><author><name>Alice Yuan</name></author>'+
      '<summary>无人车在未知环境中自主探索。</summary><category term="cs.RO"/><arxiv:announce_type>new</arxiv:announce_type></entry>').join('')+'</feed>';
    const feed=new Feed(store,async()=>new Response(xml));
    await feed.calendar();assert.deepEqual(feed.initial().papers.map(p=>p.id),papers.map(p=>p.id));
    const pub=parsePublished([{type:'journal-article',DOI:'10.9876/archive.fixture',
      title:['Unmanned Ground Vehicle Exploration in Unknown Environments'],'container-title':['Synthetic Robotics Journal'],
      published:{'date-parts':[[2024,3,11]]}}]);
    assert.equal(pub.length,1);store.local('published:1',{papers:pub,updated:1});
  }finally{store.close();}
}
async function mock(app,block){
  await app.evaluate(({net,shell},{papers,block})=>{
    const test=globalThis.archiveTest={calls:[],links:[],block};
    shell.openExternal=async url=>{test.links.push(url);};
    net.fetch=async url=>{
      const u=new URL(url);
      test.calls.push(u.href);
      if(test.block)throw Error('Simulated offline transport');
      if(u.origin+u.pathname==='https://export.arxiv.org/api/query'){
        const paper=papers.find(p=>p.id===u.searchParams.get('id_list'));
        if(!paper)throw Error('Unexpected ID');
        const comment=paper===papers[0]?'Updated final manuscript; accepted by AAAI-27':'Submitted to AAAI-27';
        return new Response('<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">'+
          '<entry><id>https://arxiv.org/abs/'+paper.id+'v2</id><title>'+paper.title+'</title><author><name>Alice Yuan</name></author>'+
          '<arxiv:comment>'+comment+'</arxiv:comment></entry></feed>');
      }
      if(u.origin+u.pathname==='https://api.crossref.org/works'&&papers.some(p=>p.title===u.searchParams.get('query.title')))
        return Response.json({status:'ok',message:{items:[]}});
      throw Error('Unmocked request');
    };
  },{papers,block});
}
async function switchTo(p,label){
  await click(p,'论文来源');await click(p,label);
  await p.locator(label==='正式发表'?'.item-venue':'[data-paper="'+accepted.id+'"]').first().waitFor();
}
async function archive(p){
  await click(p,'论文来源');await click(p,'保存本期发表信息');
  await p.locator('.toast').filter({hasText:'本期 2 篇的发表查询结果已存本机'}).waitFor({timeout:14000});
  await p.keyboard.press('Escape');
}
async function verify(p){
  await status(p,'accepted');
  assert.equal(await p.locator('.venue-kind').innerText(),'会议已录用');
  assert.equal(await p.locator('.venue').innerText(),'AAAI 2027');
  assert.match(await p.locator('.venue-row').innerText(),/作者标注/);
}
async function run(restart){
  const s=await launch({profile,offline:true,width:1500,height:960});
  const {app,p}=s;
  try{
    await mock(app,restart);
    if(!restart){
      await switchTo(p,'arXiv 预印本');await verify(p);
      await p.locator('.doi-link').click();
      assert.deepEqual(await app.evaluate(()=>globalThis.archiveTest.links),['https://arxiv.org/abs/'+accepted.id]);
      assert.equal((await calls(app)).length,2);
      await archive(p);
      const trace=await calls(app);
      assert.equal(trace.length,4);
      assert.deepEqual(trace.filter(u=>u.includes('id_list')).map(u=>new URL(u).searchParams.get('id_list')),papers.map(p=>p.id));
      await app.evaluate(()=>{globalThis.archiveTest.block=true;globalThis.archiveTest.calls=[];});
      console.log('PASS accepted status, author link, bulk lookup only fetched the one missing record');
    }else{
      // Reload with the network spy already attached, including init effects.
      await p.reload();await verify(p);
    }
    const before=await state(p);
    assert.equal(before.issue.venueHints[accepted.id].status,'accepted');
    assert.equal(before.issue.venueHints[missing.id].status,'missing');
    assert.deepEqual(before.lib.paper,{});assert.equal(before.sync.pending,0);
    await archive(p);await choose(p,missing.id);await status(p,'missing');
    await choose(p,accepted.id);await verify(p);
    await click(p,'原文摘要');await verify(p);await click(p,'结构化解读');
    await p.evaluate(()=>{window.dispatchEvent(new Event('offline'));window.dispatchEvent(new Event('online'));});
    await app.evaluate(({powerMonitor})=>{powerMonitor.emit('resume');});
    await click(p,'发现');await click(p,'发现');await switchTo(p,'正式发表');
    await switchTo(p,'arXiv 预印本');await verify(p);
    await p.waitForTimeout(950);assert.deepEqual(await calls(app),[]);
    console.log('PASS zero requests on repeat archive, paper and tab changes, reconnect, resume and both sources',restart?'after restart':'in session');
    if(!restart){
      await click(p,'重新查询发表信息');
      await p.getByText('未能更新，已保留本机记录',{exact:true}).waitFor({timeout:10000});
      await verify(p);
      assert.deepEqual(await calls(app),['https://export.arxiv.org/api/query?id_list='+accepted.id]);
      assert.deepEqual((await state(p)).issue.venueHints,before.issue.venueHints);
      console.log('PASS failed manual refresh keeps displayed and persisted author record');
    }
    await s.checkRenderer();
  }catch(e){console.error((await p.locator('body').innerText()).slice(0,1000),await calls(app));throw e;}
  finally{await app.close();}
}
seed().then(()=>run(false)).then(()=>run(true)).catch(e=>{console.error(e);process.exitCode=1;})
  .finally(()=>fs.rmSync(profile,{recursive:true,force:true}));
