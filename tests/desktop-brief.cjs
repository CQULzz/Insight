'use strict';
// Exercise the production IPC, renderer and SQLite cache in an isolated profile.
// The synthetic model is the only Responses endpoint reachable in this test.
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {launch,tmp}=require('./launch.cjs');
const {Store}=require('../main/store.cjs');
const {excerpts,normalize}=require('../main/data.cjs');
const day='2026-12-17';
function fixture(id,title,summary){
  return normalize({id,title,summary,topic:'ground',excerpt:true,AI:excerpts(summary),
    categories:['cs.RO'],authors:['Synthetic Reader']},day);
}
const first=fixture('2612.00001','地面机器人未知环境探索',
  'Existing planners revisit mapped corridors. We propose ranking frontiers by travel cost and expected coverage. Experiments show shorter routes in simulation. These findings suggest a benefit for indoor exploration.');
const second=fixture('2612.00002','无人车动态障碍物避让',
  'Moving obstacles make navigation difficult. We propose predicting pedestrian trajectories to update the local route. Results show fewer stops in simulation. Future work will test real streets.');
const brief={
  tldr:'同时考虑绕行代价和可探索面积，有助于机器人减少重复走过同一条走廊。',
  motivation:'机器人在已经建图的走廊里往返，会拖慢对未知区域的探索。',
  method:'规划器用路程成本和预期新增覆盖范围给候选前沿点排序，决定下一步去哪里。',
  result:'仿真中的探索路线缩短了，摘要未说明具体缩短幅度。',
  conclusion:'室内探索可能受益于这种取舍，效果能否扩展到真实环境还有待验证。'
};
const alternative={
  tldr:'无人车利用行人的运动趋势及时调整路线，在仿真中减少了停车。',
  motivation:'行人的位置随时变化，局部规划需要跟上这种变化。',
  method:'系统估计行人接下来会走到哪里，再据此更新无人车的局部路径。',
  result:'仿真测试中车辆停车次数减少，摘要没有给出具体次数。',
  conclusion:'预测对动态避障有帮助，真实街道上的表现仍需验证。'
};
const deep={...brief,tldr:'精读发现，前沿点评分将赶路成本和获取新地图信息的收益放在一起权衡。'};
const model='gpt-6.3-astra',key='synthetic-brief-placeholder';
const click=(p,name)=>p.getByRole('button',{name,exact:true}).first().click();
const choose=(p,paper)=>p.locator('[data-paper="'+paper.id+'"] .item-title').click();
const state=p=>p.evaluate(()=>window.paperlight.init());
const prefs=(p,patch)=>p.evaluate(input=>window.paperlight.prefs(input),patch);
const cache=(p,paper)=>p.evaluate(paper=>window.paperlight.paperBrief({paper,cacheOnly:true}),paper);
async function assertSummary(p,expected){
  await p.locator('.lead-card p').filter({hasText:expected.tldr}).waitFor({timeout:12000});
  assert.equal(await p.locator('.lead-card p').innerText(),expected.tldr);
  assert.equal(await p.locator('.lead-label strong').innerText(),'一句话读懂');
  assert.deepEqual(await p.locator('.part-index').allTextContents(),['01','02','03','04']);
  assert.deepEqual(await p.locator('.part .markdown').allInnerTexts(),Object.values(expected).slice(1));
  assert.equal(await p.locator('.part .source-line,.lead-card .source-line,.part .zh-line,.lead-card .zh-line').count(),0);
  const text=await p.locator('.analysis').innerText();
  for(const paper of [first,second])for(const sentence of Object.values(paper.AI))if(sentence)assert(!text.includes(sentence));
}
async function previewOnly(p){
  const d=await state(p);
  for(const k of ['paper','analysis','qa','digest'])assert.deepEqual(d.lib[k],{});
  assert.equal(d.sync.pending,0);
  assert(!JSON.stringify(d).includes(key));
}
async function online(profile){
  const s=await launch({profile,width:1440,height:980,offline:true});
  const {app,p,snap}=s;
  const calls=()=>app.evaluate(()=>globalThis.briefTest.calls);
  try{
    await app.evaluate(({net},{first,second,brief,alternative,deep,key})=>{
      const test=globalThis.briefTest={calls:[],failOnce:true};
      net.fetch=async(url,opt={})=>{
        if(url!=='https://api.openai.com/v1/responses')throw Error('External network blocked');
        const body=JSON.parse(opt.body),format=body.text?.format,input=JSON.stringify(body.input);
        const paper=[first,second].find(p=>input.includes(p.title)&&input.includes(p.summary));
        test.calls.push({schema:format?.name,strict:format?.strict,model:body.model,effort:body.reasoning?.effort,
          store:body.store,authorized:opt.headers.Authorization==='Bearer '+key,paper:paper?.id});
        if(!paper||!['paper_brief','reading_notes'].includes(format?.name))throw Error('Unexpected request');
        if(paper.id===second.id&&test.failOnce){
          test.failOnce=false;
          return Response.json({output_text:JSON.stringify({tldr:second.AI.tldr})});
        }
        const result=format.name==='reading_notes'?deep:paper.id===first.id?brief:alternative;
        return Response.json({output_text:JSON.stringify(result)});
      };
    },{first,second,brief,alternative,deep,key});
    await choose(p,first);
    await p.locator('.no-analysis:not(.summary-progress)').waitFor();
    assert.equal(await p.locator('.lead-card,.part').count(),0);
    assert(!(await p.locator('.paper-content').innerText()).includes(first.AI.tldr));
    await click(p,'GPT 精读');
    const toggle=p.getByRole('switch',{name:'打开论文时自动总结'});
    assert.equal(await toggle.getAttribute('aria-checked'),'true');
    await p.keyboard.press('Escape');
    await click(p,'更多阅读选项');
    await click(p,'原文');
    await p.locator('.lang-choice [aria-pressed="true"]').filter({hasText:'原文'}).waitFor();
    await p.keyboard.press('Escape');
    await p.locator('.reading-options .popup').waitFor({state:'detached'});
    await click(p,'原文摘要');
    await p.locator('.abstract-pairs .source-line').first().waitFor();
    assert.equal((await p.locator('.abstract-pairs .source-line').allTextContents()).join(' '),first.summary);
    await p.evaluate(({key,model})=>window.paperlight.configure({provider:'openai',apiKey:key,model,effort:'max',autoDigest:false}),{key,model});
    await click(p,'结构化解读');
    await p.waitForTimeout(1050);
    assert.deepEqual(await calls(),[]);
    await prefs(p,{reading:'dual',translation:'local'});
    await p.waitForTimeout(1050);
    assert.deepEqual(await calls(),[]);
    await prefs(p,{translation:'auto',autoBrief:false});
    await p.waitForTimeout(1050);
    assert.deepEqual(await calls(),[]);
    await p.locator('.gear').click();
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    await toggle.click();
    await p.waitForFunction(async()=>(await window.paperlight.init()).prefs.autoBrief===true);
    await p.keyboard.press('Escape');
    await assertSummary(p,brief);
    await previewOnly(p);
    assert.deepEqual((await cache(p,first)).AI,brief);
    assert.deepEqual(await calls(),[{schema:'paper_brief',strict:true,model,effort:'low',store:false,authorized:true,paper:first.id}]);
    assert.equal(await p.locator('.item-brief').count(),0,'the default catalogue should not repeat the reader summary');
    await click(p,'排序与显示');
    await click(p,'显示 AI 速览');
    await p.locator('.item.current .item-brief').filter({hasText:brief.tldr}).waitFor();
    assert.equal(await p.locator('.item-brief').count(),1);
    await snap('brief-auto');
    await prefs(p,{density:'compact'});
    await p.locator('.item-brief').waitFor({state:'detached'});
    await prefs(p,{density:'comfortable'});
    await p.locator('.item.current .item-brief').filter({hasText:brief.tldr}).waitFor();
    assert.equal((await calls()).length,1);
    console.log('PASS no excerpts as analysis, opt-out and language controls, automatic Chinese summary without saving a paper');

    await choose(p,second);
    await p.locator('.summary-error').waitFor();
    assert.equal(await p.locator('.part,.lead-card').count(),0);
    assert.equal(await cache(p,second),null);
    await p.waitForTimeout(1000);
    assert.equal((await calls()).length,2);
    await snap('brief-error');
    await click(p,'重试 AI 总结');
    await assertSummary(p,alternative);
    await choose(p,first);
    await assertSummary(p,brief);
    await p.waitForTimeout(1000);
    assert.deepEqual((await calls()).map(c=>c.paper),[first.id,second.id,second.id]);
    await previewOnly(p);
    console.log('PASS rejected incomplete model output, no source fallback or retry loop, explicit retry and per-paper cache');

    await click(p,'GPT 精读');
    await assertSummary(p,deep);
    const d=await state(p);
    assert.deepEqual(Object.keys(d.lib.paper),[first.id]);
    assert.deepEqual(d.lib.analysis[first.id].AI,deep);
    assert.deepEqual(d.lib.qa,{});
    const trace=await calls();assert.equal(trace.length,4);
    assert.deepEqual(trace.at(-1),{schema:'reading_notes',strict:true,model,effort:'max',store:false,authorized:true,paper:first.id});
    await p.evaluate(()=>window.paperlight.clearApi());
    await s.checkRenderer();
    console.log('PASS explicit GPT deep read uses selected effort and saves to the library');
  }catch(error){
    await snap('brief-failure').catch(()=>{});throw error;
  }finally{await app.close();}
}
async function restart(profile){
  const s=await launch({profile,width:1440,height:980,offline:true});
  const {app,p}=s;
  try{
    await app.evaluate(({net})=>{
      globalThis.briefRequests=0;
      net.fetch=async url=>{if(url.includes('openai.com'))globalThis.briefRequests++;throw Error('Offline restart');};
    });
    await p.evaluate(()=>window.paperlight.online({connected:false}));
    assert.equal((await state(p)).security.hasKey,false);
    await choose(p,second);await assertSummary(p,alternative);
    await choose(p,first);await assertSummary(p,deep);
    assert.equal(await app.evaluate(()=>globalThis.briefRequests),0);
    assert.deepEqual(Object.keys((await state(p)).lib.paper),[first.id]);
    await s.snap('brief-restart');await s.checkRenderer();
    console.log('PASS offline restart without key shows cached preview and prefers previously saved GPT deep read');
  }finally{await app.close();}
}
async function run(){
  const profile=fs.mkdtempSync(path.join(tmp,'brief-check-'));
  try{
    const store=new Store(path.join(profile,'Library'));
    try{
      store.local('discoverySource','robotics:1');
      store.cache(day,[first,second]);
    }
    finally{store.close();}
    await online(profile);await restart(profile);
  }finally{fs.rmSync(profile,{recursive:true,force:true});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
