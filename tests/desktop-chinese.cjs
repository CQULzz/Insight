'use strict';
// Start empty and hold all model responses until after the first paint.
// This keeps both the pre-translation and cached render paths observable.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {launch,tmp}=require('./launch.cjs');
const {parseFeed}=require('../main/data.cjs');
const profile=fs.mkdtempSync(path.join(tmp,'zh-reader-'));
const day='2026-12-17',author='Synthetic Author',title='Frontier Selection for Autonomous Ground Robot Exploration';
const text=['A ground robot explores a previously unknown building.','We rank frontiers by expected coverage and travel cost.'];
const zh=['地面机器人自主探索中的前沿点选择','地面机器人在一栋未知的建筑内进行探索。','我们根据预期覆盖范围和行驶代价对前沿点进行排序。'];
const dict=Object.fromEntries([title,...text].map((s,i)=>[s,zh[i]]));
const xml=`<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
 <updated>${day}T08:00:00Z</updated><entry><id>oai:arXiv.org:2612.00001v1</id>
 <title>${title}</title><summary>${text.join(' ')}</summary><category term="cs.RO"/>
 <author><name>${author}</name></author><arxiv:announce_type>new</arxiv:announce_type></entry></feed>`;
const click=(p,name)=>p.getByRole('button',{name,exact:true}).first().click();
const state=p=>p.evaluate(()=>window.paperlight.init());
async function language(p,name){
  await click(p,'更多阅读选项');
  await p.locator('.reading-options .lang-choice').getByRole('button',{name,exact:true}).click();
  await p.locator('.lang-choice [aria-pressed="true"]').filter({hasText:name}).waitFor();
  await p.keyboard.press('Escape');
  await p.locator('.reading-options .popup').waitFor({state:'detached'});
}
async function onlyChinese(p,translated){
  await click(p,'更多阅读选项');
  assert.equal(await p.locator('.reading-options .lang-choice [aria-pressed="true"]').innerText(),'中文');
  await p.keyboard.press('Escape');
  await p.locator('.reading-options .popup').waitFor({state:'detached'});
  assert.equal(await p.locator('.item-english,h1 .source-line,.abstract-pairs .source-line').count(),0);
  const visible=await p.locator('.paper-list,.paper-content').allInnerTexts();
  for(const original of [title,author,...text])assert(!visible.join('\n').includes(original),'unexpected source text: '+original);
  if(translated){
    await p.locator('.paper-content h1').filter({hasText:zh[0]}).waitFor();
    await p.locator('.item-title').filter({hasText:zh[0]}).waitFor();
    await p.locator('.abstract-pairs').filter({hasText:zh[2]}).waitFor();
    assert.deepEqual(await p.locator('.abstract-pairs .zh-line').allTextContents(),zh.slice(1));
  }
}
async function initial(){
  assert.equal(parseFeed(xml).papers.length,1);
  const s=await launch({profile,offline:true,width:1440,height:960}),{app,p}=s;
  try{
    await p.waitForFunction(()=>!document.querySelector('[aria-label="获取最新一期"]')?.disabled);
    assert.deepEqual((await state(p)).issue.papers,[]);
    await app.evaluate(({net},{xml,dict})=>{
      const gate=Promise.withResolvers();
      globalThis.zhTest={gate,calls:[]};
      net.fetch=async(url,options)=>{
        if(url==='https://rss.arxiv.org/atom/cs.RO')return new Response(xml,{headers:{'Content-Type':'application/atom+xml'}});
        if(url!=='https://api.openai.com/v1/responses')throw Error('Blocked network request');
        const body=JSON.parse(options.body);
        if(body.text?.format?.name!=='paper_translation')throw Error('Unexpected model call');
        const {segments}=JSON.parse(body.input);
        globalThis.zhTest.calls.push(...segments.map(s=>s.text));
        await gate.promise;
        const translations=segments.map(s=>({id:s.id,zh:dict[s.text]}));
        return Response.json({output_text:JSON.stringify({translations})});
      };
    },{xml,dict});
    await p.evaluate(async()=>{
      await window.paperlight.prefs({autoBrief:false});
      await window.paperlight.configure({provider:'openai',apiKey:'synthetic-language-test-only',autoDigest:false});
    });
    await p.waitForFunction(()=>!document.querySelector('[aria-label="获取最新一期"]')?.disabled);
    // Observe every DOM commit, including the first (empty cache) frame.
    await p.evaluate(originals=>{
      window.zhLeaks=[];
      window.zhObserver=new MutationObserver(()=>{
        const visible=[...document.querySelectorAll('.paper-list,.paper-content')].map(el=>el.innerText).join('\n');
        for(const original of originals)if(visible.includes(original))window.zhLeaks.push(original);
      });
      window.zhObserver.observe(document.body,{childList:true,characterData:true,subtree:true});
    },[title,author,...text]);
    await click(p,'获取最新一期');
    await p.locator('.paper-content h1').waitFor({state:'attached'});
    await p.locator('.item-title').waitFor({state:'attached'});
    await onlyChinese(p,false);
    await click(p,'原文摘要');
    await p.locator('.abstract-pairs').waitFor({state:'attached'});
    await p.waitForFunction(()=>document.querySelector('.mt-status.working'));
    await onlyChinese(p,false);
    await s.snap('chinese-loading');
    await app.evaluate(async()=>{
      const expiry=Date.now()+6000;
      while(globalThis.zhTest.calls.length<3){
        if(Date.now()>expiry)throw Error('Expected synthetic title and abstract requests');
        await new Promise(resolve=>setTimeout(resolve,50));
      }
    });
    await app.evaluate(()=>globalThis.zhTest.gate.resolve());
    await onlyChinese(p,true);
    assert.deepEqual(await p.evaluate(()=>{window.zhObserver.disconnect();return window.zhLeaks;}),[]);
    assert.deepEqual((await app.evaluate(()=>globalThis.zhTest.calls)).sort(),[title,...text].sort());
    await s.snap('chinese-abstract');
    console.log('PASS Chinese default, no flash of source title, authors or abstract before or after translation');

    const details=p.locator('.byline-toggle');
    assert.equal(await details.getAttribute('aria-expanded'),'false');
    await details.click();await p.locator('.authors').filter({hasText:author}).waitFor();
    await details.click();await onlyChinese(p,true);
    await language(p,'对照');
    await p.locator('h1 .source-line').filter({hasText:title}).waitFor();
    await p.locator('.authors').filter({hasText:author}).waitFor();
    assert.deepEqual(await p.locator('.abstract-pairs .source-line').allTextContents(),text);
    assert.deepEqual(await p.locator('.abstract-pairs .zh-line').allTextContents(),zh.slice(1));
    await language(p,'原文');
    assert.equal(await p.locator('.paper-content .zh-line').count(),0);
    assert.equal(await p.locator('.paper-content h1').innerText(),title);
    assert.deepEqual(await p.locator('.abstract-pairs .source-line').allTextContents(),text);
    await language(p,'中文');await onlyChinese(p,true);
    const d=await state(p);assert.equal(d.prefs.reading,'zh');
    assert.deepEqual(d.lib.paper,{});assert.equal(d.sync.pending,0);
    assert.equal(d.issue.papers[0].title,title);assert.deepEqual(d.issue.papers[0].authors,[author]);
    assert.equal(d.issue.papers[0].summary,text.join(' '));
    await p.evaluate(()=>window.paperlight.clearApi());
    await s.checkRenderer();
    console.log('PASS explicit bilingual and original controls preserve the source, returning to Chinese hides it again');
  }catch(e){await s.snap('chinese-failure').catch(()=>{});throw e;}
  finally{await s.app.close();}
}
async function restart(){
  const s=await launch({profile,offline:true,width:1440,height:960}),{p}=s;
  try{
    const d=await state(p);
    assert.equal(d.prefs.reading,'zh');assert.equal(d.security.hasKey,false);
    await click(p,'原文摘要');await onlyChinese(p,true);
    await s.checkRenderer();
    console.log('PASS persisted Chinese selection and cached translations across an offline restart');
  }finally{await s.app.close();}
}
initial().then(restart).catch(e=>{console.error(e);process.exitCode=1;})
  .finally(()=>fs.rmSync(profile,{recursive:true,force:true}));
