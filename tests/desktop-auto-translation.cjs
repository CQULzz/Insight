'use strict';
// Run after building the renderer. Network requests use a synthetic Responses
// endpoint in the Electron main process. A closed proxy blocks startup traffic.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {launch,tmp}=require('./launch.cjs');
const profile=fs.mkdtempSync(path.join(tmp,'auto-translation-'));
const paper={
  id:'2612.00001',title:'Autonomous Ground Robot Exploration',topic:'ground',excerpt:true,
  categories:['cs.RO'],authors:['Synthetic Reader'],
  summary:'We propose a lightweight planner for ground robots. The method reduces travel distance by 14.1% and time by 9.5%.',
  AI:{tldr:'We propose a lightweight planner for ground robots.',
    motivation:'Exploration requires efficient target selection.',
    method:'We use frontier selection and path cost.',
    result:'The method reduces travel distance by 14.1% and time by 9.5%.',
    conclusion:'The planner improves mapping quality.'}
};
const extra='Multi Sensor Fusion for Ground Robots';
const online={
  [paper.title]:'地面机器人自主探索',
  [paper.AI.tldr]:'我们提出一种面向地面机器人的轻量级规划器。',
  [paper.AI.motivation]:'探索需要高效地选择目标。',
  [paper.AI.method]:'我们采用前沿点选择和路径代价。',
  [paper.AI.result]:'该方法将行驶距离缩短了 14.1%，耗时减少了 9.5%。',
  [paper.AI.conclusion]:'该规划器提升了建图质量。',
  'Ground Robot Navigation':'地面机器人导航',
  [extra]:'地面机器人的多传感器融合'
};
async function run(){
  const s=await launch({profile,width:1440,height:960,offline:true});
  const {app,p,snap}=s;
  const trace=()=>app.evaluate(()=>globalThis.translationTest.calls);
  const network=up=>app.evaluate((_,up)=>{globalThis.translationTest.up=up;},up);
  const cache=texts=>p.evaluate(texts=>window.paperlight.translationCache({texts}),texts);
  const translate=(texts,retry=false)=>p.evaluate(args=>window.paperlight.translate(args),{texts,retry});
  const button=name=>p.getByRole('button',{name,exact:true}).first();
  const setMode=translation=>p.evaluate(translation=>window.paperlight.prefs({translation}),translation);
  const key='synthetic-local-test-no-credentials';
  try{
    await app.evaluate(({net},{online,key})=>{
      const test=globalThis.translationTest={up:true,calls:[]};
      net.fetch=async(url,opt={})=>{
        if(url!=='https://api.openai.com/v1/responses')throw Error('External network blocked');
        const body=JSON.parse(opt.body);
        const input=typeof body.input==='string'?body.input:body.input[0].content;
        const {segments}=JSON.parse(input);
        test.calls.push({texts:segments.map(r=>r.text),up:test.up,model:body.model,
          properKey:opt.headers.Authorization==='Bearer '+key,store:body.store,
          schema:!!body.text?.format?.schema?.properties?.translations});
        if(!test.up)throw Error('Simulated interrupted connection');
        const translations=segments.map(({id,text})=>({id,zh:online[text]||''}));
        return Response.json({output_text:JSON.stringify({translations})});
      };
    },{online,key});
    await p.evaluate(async({paper,key})=>{
      const ipc=window.paperlight;
      await ipc.prefs({reading:'en',translation:'auto',autoBrief:false});
      await ipc.configure({provider:'openai',apiKey:key,autoDigest:false,model:'gpt-6.3-astra'});
      await ipc.star({paper,value:true});
    },{paper,key});
    await button('文献库').click();
    await p.locator('[data-paper="'+paper.id+'"] .item-title').click();
    await p.locator('h1 .source-line').waitFor();
    await p.waitForTimeout(900);
    assert.equal(await p.locator('.paper-content .zh-line').count(),0);
    assert.deepEqual(await trace(),[]);
    console.log('PASS original-only view never requests a translation');

    await setMode('local');
    const [seed]=await translate([paper.title]);
    assert.equal(seed.source,'local');assert.match(seed.zh,/\p{Script=Han}/u);
    assert.deepEqual(await trace(),[]);
    await setMode('auto');
    const [old]=await cache([paper.title]);
    assert.equal(old.zh,seed.zh);assert.equal(old.source,'local');assert.equal(old.needsOnline,false);
    await button('原文摘要').click();
    await button('更多阅读选项').click();
    await button('对照').click();
    await p.locator('.reading-options .lang-choice [aria-pressed="true"]').filter({hasText:'对照'}).waitFor();
    await p.keyboard.press('Escape');
    await p.locator('.reading-options .popup').waitFor({state:'detached'});
    await p.waitForFunction(expected=>document.querySelector('h1 .zh-line')?.textContent===expected&&
      document.querySelectorAll('.abstract-pairs .zh-line').length===2,seed.zh,{timeout:30000});
    await p.waitForSelector('.mt-status:not(.working) .mt-retry',{timeout:30000});
    assert(!(await trace()).some(entry=>entry.texts.includes(paper.title)));
    await p.locator('.mt-retry').first().click();
    await p.waitForFunction(expected=>document.querySelector('h1 .zh-line')?.textContent===expected,
      online[paper.title],{timeout:30000});
    await p.waitForSelector('.mt-status:not(.working)',{timeout:30000});
    const texts=[paper.title,paper.AI.tldr,paper.AI.result];
    const translated=await cache(texts);
    assert(translated.every((v,i)=>v.source==='online'&&v.zh===online[texts[i]]&&!v.needsOnline));
    assert.deepEqual(await p.locator('.abstract-pairs .source-line').allTextContents(),texts.slice(1));
    assert.equal(await p.locator('.abstract-pairs .zh-line').nth(1).textContent(),online[paper.AI.result]);
    const sent=await trace();
    assert(sent.length>0&&sent.every(v=>v.up&&v.properKey&&v.schema&&!v.store&&v.model==='gpt-6.3-astra'));
    assert(sent.every(v=>v.texts.length<=12&&v.texts.join('').length<=5000));
    for(const text of texts)assert.equal(sent.flatMap(v=>v.texts).filter(s=>s===text).length,1);
    await snap('translation-online');
    console.log('PASS local cache upgraded, online title and bilingual abstract, preserved figures, no duplicate calls');

    await network(false);
    const [hit]=await translate([paper.title]);
    assert.equal(hit.source,'online');assert.equal(hit.zh,online[paper.title]);
    assert.equal((await trace()).length,sent.length);
    const [fallback]=await translate([extra]);
    assert.equal(fallback.source,'local');assert.match(fallback.zh,/\p{Script=Han}/u);
    assert((await trace()).some(v=>!v.up&&v.texts.includes(extra)));
    console.log('PASS cached online translation remains available and uncached text falls back to the local CPU model');

    await network(true);
    await p.evaluate(()=>window.paperlight.online());
    const [restored]=await translate([extra],true);
    assert.equal(restored.source,'online');assert.equal(restored.zh,online[extra]);
    const before=(await trace()).length;
    await setMode('local');
    const [only]=await translate(['Efficient Frontier Selection for Mobile Robots']);
    assert.equal(only.source,'local');assert.match(only.zh,/\p{Script=Han}/u);
    assert.equal((await trace()).length,before);
    const next='Ground Robot Navigation';
    await p.evaluate(async({paper,next})=>{
      await window.paperlight.prefs({translation:'auto'});
      await window.paperlight.online({connected:false});
      await window.paperlight.star({paper:{...paper,id:'2612.00002',title:next},value:true});
    },{paper,next});
    await p.locator('[data-paper="2612.00002"] .item-title').click();
    await p.waitForFunction(()=>document.querySelector('.mt-retry')&&document.querySelector('h1 .zh-line'),null,{timeout:25000});
    assert.equal((await trace()).length,before);
    await snap('translation-offline');
    await p.evaluate(()=>window.dispatchEvent(new Event('online')));
    await p.waitForTimeout(1200);
    assert.equal((await trace()).length,before);
    await p.locator('.mt-retry').first().click();
    await p.waitForFunction(()=>document.querySelector('h1 .zh-line')?.textContent==='地面机器人导航'&&
      document.querySelector('.mt-status')?.textContent==='在线译文',null,{timeout:15000});
    assert.equal((await trace()).filter(t=>t.texts.includes(next)).length,1);
    await p.locator('.gear').click();
    const strategy=p.getByLabel('论文翻译',{exact:true});
    assert.equal(await strategy.inputValue(),'auto');
    await strategy.evaluate(el=>el.scrollIntoView({block:'center'}));
    await snap('translation-preference');
    await strategy.selectOption('local');
    await p.waitForFunction(async()=> (await window.paperlight.init()).prefs.translation==='local');
    const state=await p.evaluate(()=>window.paperlight.init());
    console.log('PASS offline event makes zero API requests, reconnect keeps local translations until manual retry, settings switch applies immediately');
    assert.equal(state.prefs.translation,'local');
    assert.deepEqual(Object.keys(state.lib.paper).sort(),[paper.id,'2612.00002']);
    assert.deepEqual(state.lib.qa,{});assert.deepEqual(state.lib.analysis,{});
    assert(!JSON.stringify(state).includes(key));
    await s.checkRenderer();
    console.log('PASS restored connection upgrades offline translations, local-only preference blocks requests, no GPT reading records');
  }catch(error){
    await snap('translation-test-failure').catch(()=>{});throw error;
  }finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(profile,{recursive:true,force:true}));
