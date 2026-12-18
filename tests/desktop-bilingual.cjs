'use strict';
const {launch,tmp}=require('./launch.cjs');
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const pdf=process.env.PL_TEST_PDF||path.join(tmp,'test-research.pdf');
const profile=fs.mkdtempSync(path.join(tmp,'dual-check-'));
async function run(){
  if(process.env.INSIGHT_PAPER_FIXTURE){
    const {Store}=require('../main/store.cjs');
    const {normalize}=require('../main/data.cjs');
    const raw=JSON.parse(fs.readFileSync(process.env.INSIGHT_PAPER_FIXTURE,'utf8'));
    const store=new Store(path.join(profile,'Library'));
    try{
      const paper=normalize(raw,raw.date);
      store.local('discoverySource','robotics:1');store.cache(paper.date,[paper]);
    }finally{store.close();}
  }
  let s=await launch({profile,width:1440,height:980,offline:!!process.env.INSIGHT_PAPER_FIXTURE});
  let id;
  try{
    const {p,snap,app}=s;
    app.process().stderr.on('data',data=>{const msg=data.toString();if(/Marian|error|fatal|memory|mt-worker/i.test(msg))console.log(msg.slice(0,180));});
    const state=()=>p.evaluate(()=>window.paperlight.init());
    const button=name=>p.getByRole('button',{name,exact:true}).first();
    await p.waitForSelector('.item',{timeout:50000});
    const language=async name=>{
      await button('更多阅读选项').click();
      await p.locator('.reading-options .lang-choice').getByRole('button',{name,exact:true}).click();
      await p.locator('.reading-options .lang-choice [aria-pressed="true"]').filter({hasText:name}).waitFor();
      await p.keyboard.press('Escape');
      await p.locator('.reading-options .popup').waitFor({state:'detached'});
    };
    await language('对照');
    const base=await state();
    assert.equal(base.settings.model,'gpt-6.3-astra');assert.equal(base.settings.effort,'max');
    const paper=base.issue.papers.find(x=>x.id==='2611.09561')||base.issue.papers.find(x=>x.AI.method&&x.AI.motivation&&x.AI.result&&x.AI.conclusion)||base.issue.papers[0];
    id=paper.id;
    await p.locator('[data-paper="'+id+'"] .item-title').click();
    await app.evaluate(({net})=>{
      globalThis.plApiCalls=0;
      net.fetch=async url=>{if(url.includes('openai.com'))globalThis.plApiCalls++;throw Error('Network disabled');};
    });
    await p.waitForSelector('.mt-status:not(.working)',{timeout:140000});
    assert.equal(await p.locator('.part,.lead-card').count(),0);
    assert(await p.locator('h1 .zh-line').count());
    assert.equal((await state()).sync.pending,0);assert.deepEqual((await state()).lib.paper,{});
    await snap('dual-home');
    await button('原文摘要').click();
    await p.waitForSelector('.abstract-pairs .zh-line',{timeout:90000});
    await p.waitForSelector('.mt-status:not(.working)',{timeout:180000});
    if(await p.locator('.mt-error').count())throw new Error('Local inference failed: '+await p.locator('.mt-error').getAttribute('title'));
    const zh=await p.locator('.abstract-pairs .zh-line').allTextContents();
    assert(zh.some(t=>/\p{Script=Han}/u.test(t)));
    if(id==='2611.09561')assert(zh.join(' ').includes('14.1%')&&zh.join(' ').includes('9.5%'));
    const raw=await p.locator('.abstract-pairs .source-line').allTextContents();
    const compact=s=>s.replace(/\s+/g,'');
    if(!/\$|\\\(|\\\[/.test(paper.summary))assert.equal(compact(raw.join(' ')),compact(paper.summary));
    await p.locator('.abstract h2').evaluate(el=>el.scrollIntoView({block:'start'}));await snap('dual-abstract');
    await language('中文');await p.waitForSelector('.abstract-pairs .has-zh .source-line',{state:'detached'});
    await p.waitForSelector('.abstract-pairs .zh-line');await snap('zh-abstract');
    await language('原文');await p.waitForSelector('.abstract-pairs .source-line');
    assert.equal(await p.locator('.abstract-pairs .zh-line').count(),0);
    await language('对照');await p.waitForSelector('.abstract-pairs .zh-line');
    assert.equal((await state()).sync.pending,0);
    await button('结构化解读').click();
    await button('GPT 精读').click();
    await p.waitForSelector('input[placeholder="输入模型编号"]');
    assert.equal(await p.getByPlaceholder('输入模型编号').inputValue(),'gpt-6.3-astra');
    assert.equal(await p.getByLabel('推理强度',{exact:true}).inputValue(),'max');
    await snap('dual-model');await p.keyboard.press('Escape');
    assert.deepEqual((await state()).lib.paper,{});assert.equal(await app.evaluate(()=>globalThis.plApiCalls),0);
    console.log('PASS translation with all networking disabled, numeric evidence, original abstract, no fake summary and GPT opt-in');
    await s.checkRenderer();
  }catch(e){await s.snap('dual-failure');throw e;}finally{await s.app.close();}
  s=await launch({profile,width:1440,height:980,offline:true});
  try{
    const {app,p,snap}=s;
    const button=name=>p.getByRole('button',{name,exact:true}).first();
    await p.locator('[data-paper="'+id+'"] .item-title').click();
    await button('原文摘要').click();
    await p.waitForSelector('.abstract-pairs .zh-line');
    await p.waitForSelector('.mt-status:not(.working)',{timeout:6500});
    console.log('PASS offline restart with cached bilingual abstract');
    await app.evaluate(({dialog},pdf)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[pdf]});},pdf);
    await button('导入 PDF').click();
    await p.waitForSelector('.pdf-tools .ready',{timeout:70000});
    await p.getByLabel('当前页').fill('3');await p.getByLabel('当前页').press('Enter');
    await button('正文对照').click();
    await p.locator('.translated-page .lang-choice [aria-pressed="true"]').filter({hasText:'对照'}).waitFor();
    await p.waitForSelector('.translated-page [data-page="3"] .zh-line',{timeout:90000});
    await p.locator('.translated-page .zh-line').nth(3).waitFor({timeout:120000});
    await snap('dual-body');
    const pairs=await p.locator('.translated-page .pair.has-zh').count();assert(pairs>=4);
    const sample=await p.locator('.translated-page .pair.has-zh').first().innerText();console.log('PDF bilingual',sample.slice(0,350));
    await button('中文').click();
    await p.locator('.translated-page .lang-choice [aria-pressed="true"]').filter({hasText:'中文'}).waitFor();
    assert.equal(await p.locator('.translated-page .source-line[lang="en"]').count(),0);
    await button('下一页').click();await p.waitForSelector('.translated-page [data-page="4"]');
    assert.equal(await p.locator('.translated-page .lang-choice [aria-pressed="true"]').innerText(),'中文');
    assert.equal(await p.locator('.translated-page .source-line[lang="en"]').count(),0);
    await button('上一页').click();await p.waitForSelector('.translated-page [data-page="3"] .zh-line');
    await button('返回 PDF').click();await p.waitForSelector('.pdf-scroll [data-page="3"] canvas');
    assert.equal(await p.getByLabel('当前页').inputValue(),'3');
    await s.checkRenderer();console.log('PASS local PDF, current page rendering, next/previous and return to original PDF');
  }catch(e){await s.snap('dual-pdf-failure');throw e;}finally{await s.app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(profile,{recursive:true,force:true}));
