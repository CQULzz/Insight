'use strict';
const {launch,tmp}=require('./launch.cjs');
const assert=require('node:assert/strict');
const {samplePDF}=require('./desktop-published.cjs');
const {robotAtom}=require('./search-keyboard.cjs');
const synthetic=process.env.INSIGHT_FIXTURE==='synthetic';
const syntheticPdf=samplePDF('10.9876/sample.offline');
const click=(p,name)=>p.getByRole('button',{name,exact:true}).first().click();
async function seed(s){
  // Exercise the real download, PDF viewer and indexing code against local responses.
  await s.app.evaluate(({net},{xml,pdf})=>{
    net.fetch=async url=>{
      if(url==='https://rss.arxiv.org/atom/cs.RO')return new Response(xml);
      if(/^https:\/\/arxiv\.org\/pdf\/2610\.\d{5}$/.test(url))
        return new Response(Buffer.from(pdf,'base64'),{headers:{'Content-Type':'application/pdf'}});
      throw Error('Test blocked external network request');
    };
  },{xml:robotAtom(),pdf:syntheticPdf.toString('base64')});
}
const fs=require('node:fs'),path=require('node:path');
async function exercise(profile){
  let s=await launch({profile,offline:true,width:1440,height:960});
  const ready=p=>p.waitForFunction(()=>!document.querySelector('[aria-label="获取最新一期"]')?.disabled,undefined,{timeout:45000});
  const state=()=>s.p.evaluate(()=>window.paperlight.init());
  const emptyLibrary=async()=>{
    const initial=await state();
    assert.deepEqual(initial.lib.paper,{});
    assert.equal(initial.sync.pending,0);
  };
  try{
    await ready(s.p);
    const empty=await state();
    assert.equal(empty.issue.origin,'empty');assert.equal(empty.issue.papers.length,0);
    assert.equal(await s.p.locator('.item').count(),0);
    for(const kind of ['paper','watch','note','qa','digest','star','analysis','visit','position'])assert.deepEqual(empty.lib[kind],{});
    assert.equal(empty.sync.pending,0);
    await s.p.getByText('尚无本地缓存',{exact:true}).waitFor();
    await s.snap('offline-empty');await s.checkRenderer();
    console.log('PASS fresh offline startup has no bundled sample, tracked terms, private records or pending uploads');
  }finally{await s.app.close();}
  s=await launch({profile,width:1440,height:960,offline:synthetic});
  let day,ids;
  try{
    await ready(s.p);
    if(synthetic){
      await seed(s);await click(s.p,'获取最新一期');await ready(s.p);await s.p.waitForSelector('.item');
    }
    const {issue}=await state();
    day=issue.date;ids=issue.papers.map(x=>x.id);
    assert(ids.length>0,'No live robot papers available for PDF test');
    assert(issue.papers.every(p=>['ground','explore','navigation'].includes(p.topic)));
    assert.equal(await s.p.locator('.item').count(),ids.length);
    await emptyLibrary();await s.checkRenderer();
    console.log('PASS downloaded filtered robotics feed into isolated cache',day,ids.length);
  }finally{await s.app.close();}
  s=await launch({profile,offline:true,width:1440,height:960});
  const id=ids[0];
  try {
    const p=s.p;
    await ready(p);
    assert.equal((await state()).issue.origin,'cache');
    assert.deepEqual(await p.locator('.item').evaluateAll(items=>items.map(x=>x.dataset.paper)),ids);
    await click(p,'论文来源');assert((await p.locator('.shelf-source .source-link').innerText()).includes('本地缓存'));
    await p.keyboard.press('Escape');
    await p.keyboard.press('/');const search=p.getByLabel('搜索文献');
    await search.fill(id);
    await p.waitForFunction(()=>document.querySelectorAll('.item').length===1);
    await p.keyboard.press('Escape');await p.keyboard.press('Enter');
    await p.waitForFunction(hash=>location.hash===hash,'#'+day+'/'+id);
    await s.snap('offline');
    await p.keyboard.press('Control+l');
    await p.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='向论文提问');
    await p.keyboard.press('Escape');
    if(await p.locator('.side-panel').isVisible())await click(p,'收起侧栏');
    await p.keyboard.press('o');await p.getByText('无法打开原文',{exact:true}).waitFor({timeout:25000});
    await p.getByRole('button',{name:'结构化解读',exact:true}).click();await p.locator('.no-analysis:not(.summary-progress)').waitFor();
    assert.equal(await p.locator('.part,.lead-card,.item-brief').count(),0);
    assert.equal(await p.locator('.analysis-preview span').count(),4);
    await emptyLibrary();
    await click(p,'筛选研究领域');await click(p,'关注词');
    const input=p.locator('.add-watch input');
    await input.fill('frontier');await input.press('Enter');
    const del=p.getByRole('button',{name:'移除 frontier',exact:true});
    await del.waitFor();assert.equal(await p.locator('.watch-terms>div').count(),1);
    await del.click();await del.waitFor({state:'detached'});
    assert.equal(await p.locator('.watch-terms>div').count(),0);
    await p.keyboard.press('Escape');
    await s.checkRenderer();
    console.log('PASS offline cache, slash, Enter, Ctrl+L, Escape, O, watchlist and failed download recovery without adding a paper');
  }catch(e){await s.snap('offline-failed');throw e;}finally{await s.app.close();}
  s=await launch({profile,width:1440,height:960,offline:synthetic});
  let pages,selected;
  try{
    const p=s.p;
    await ready(p);
    if(synthetic)await seed(s);
    const pending=(await state()).sync.pending;
    // A newly announced item can precede availability of its PDF. Try up to
    // three matching entries rather than pinning an unrelated test article.
    for(const candidate of ids.slice(0,3)){
      await p.evaluate(hash=>{location.hash=hash;},'#'+day+'/'+candidate);
      await p.waitForSelector('[data-paper="'+candidate+'"].current',{timeout:26000});
      await p.keyboard.press('o');
      await p.locator('.pdf-page canvas').first().or(p.getByText('无法打开原文',{exact:true})).first().waitFor({timeout:80000});
      if(await p.getByText('无法打开原文',{exact:true}).isVisible())continue;
      await p.waitForSelector('.pdf-tools .ready',{timeout:40000});
      const file=path.join(profile,'Library','PDF',candidate+'.pdf');
      if(synthetic)assert.deepEqual(fs.readFileSync(file),syntheticPdf);
      else assert(fs.statSync(file).size>1000);
      pages=await p.locator('.pdf-page').count();selected=candidate;break;
    }
    assert(pages>0&&selected,'No readable PDF for the current public robotics issue');
    const before=await state();
    assert.deepEqual(before.lib.paper,{});assert.equal(before.sync.pending,pending);
    assert(before.lib.extract[selected]);
    await p.keyboard.press('s');await p.waitForSelector('.reader-bar .saved');
    const after=await state();
    assert.deepEqual(Object.keys(after.lib.paper),[selected]);assert(after.lib.star[selected]);
    await s.checkRenderer();
    console.log('PASS PDF rendered and indexed without adding to library until S',synthetic?'synthetic':'live',selected,pages,'pages');
  }finally{await s.app.close();}
  // Prohibit a second full text extraction. The stored index must suffice.
  const db=new (require('node:sqlite').DatabaseSync)(path.join(profile,'Library/library.sqlite'));
  db.exec("CREATE TRIGGER block_reindex BEFORE INSERT ON extracts BEGIN SELECT RAISE(ABORT,'unexpected reindex'); END;");
  db.close();
  s=await launch({profile,offline:true,width:1440,height:960});
  try{
    const p=s.p;
    await p.getByRole('button',{name:'文献库',exact:true}).click();
    await p.getByRole('button',{name:'收藏',exact:true}).click();
    await p.waitForSelector('[data-paper="'+selected+'"].current');
    await p.keyboard.press('o');await p.waitForSelector('.pdf-page canvas',{timeout:15000});
    await p.waitForSelector('.pdf-tools .ready',{timeout:30000});
    assert.equal(await p.locator('.pdf-page').count(),pages);
    await p.waitForSelector('.pdf-tools .ready',{timeout:12000});
    await s.snap('cached-pdf');await s.checkRenderer();
    console.log('PASS offline restart with one saved paper, cached pages and no repeat indexing',pages);
  }finally{await s.app.close();}
}
const profile=fs.mkdtempSync(path.join(tmp,'profile-'));
exercise(profile).catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(profile,{recursive:true,force:true}));
