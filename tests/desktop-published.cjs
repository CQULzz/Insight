'use strict';
// Desktop smoke test. INSIGHT_FIXTURE=synthetic supplies isolated responses.
// Without it, the test fetches public arXiv/Crossref records. Both modes intercept
// external links and clipboard writes, and remove their isolated profiles on exit.
const {launch,tmp}=require('./launch.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {sha}=require('../main/data.cjs');
const {robotAtom}=require('./search-keyboard.cjs');
const synthetic=process.env.INSIGHT_FIXTURE==='synthetic';
async function fixtures(app){
  await app.evaluate(({net},xml)=>{
    net.fetch=async url=>{
      if(url==='https://rss.arxiv.org/atom/cs.RO')return new Response(xml);
      const u=new URL(url);
      if(u.origin+u.pathname!=='https://api.crossref.org/works')throw Error('Unmocked URL');
      const type=/^type:([^,]+)/.exec(u.searchParams.get('filter'))?.[1];
      const journal=type==='journal-article';
      if(!journal&&type!=='proceedings-article')throw Error('Invalid publication type');
      const paper={
        type,DOI:journal?'10.9876/journal.fixture':'10.9876/conference.fixture',
        title:[journal?'Unmanned Ground Vehicle Exploration in Unknown Environments':'Multi-robot autonomous exploration of unknown environments'],
        'container-title':[journal?'Synthetic Robotics Journal':'Synthetic Robotics Conference'],
        author:[{given:'Synthetic',family:'Author'}],published:{'date-parts':[[new Date().getFullYear()-1,3,11]]},
        abstract:journal?'<jats:p>We present an exploration algorithm for ground robots.</jats:p>':undefined
      };
      return Response.json({status:'ok',message:{items:[paper]}});
    };
  },robotAtom());
}

function samplePDF(doi){
  // A marked, one-page test attachment with selectable text. Never attribute
  // real content from an unrelated paper to the selected conference entry.
  const lines=['SYNTHETIC PDF - DESKTOP TEST ONLY','DOI: '+doi,'Abstract',
    'We propose a synthetic method to test local PDF indexing for mobile robots.',
    'Our simulated robot explores an unknown environment using a local map.',
    '1. Introduction','This file contains no experimental findings. It is only a software test.'];
  const text='BT /F1 12 Tf 55 730 Td 22 TL\n'+lines.map(s=>'('+s.replace(/[()\\]/g,'\\$&')+') Tj T*').join('\n')+'\nET\n';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+Buffer.byteLength(text)+' >>\nstream\n'+text+'endstream'];
  let out='%PDF-1.4\n';const offsets=[];
  for(const [i,obj] of objects.entries()){
    offsets.push(Buffer.byteLength(out));out+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';
  }
  const start=Buffer.byteLength(out);
  out+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n';
  for(const n of offsets)out+=String(n).padStart(10,'0')+' 00000 n \n';
  return Buffer.from(out+'trailer\n<< /Root 1 0 R /Size '+(objects.length+1)+' >>\nstartxref\n'+start+'\n%%EOF\n');
}
const state=p=>p.evaluate(()=>window.paperlight.init());
const click=(p,name)=>p.getByRole('button',{name,exact:true}).first().click();
const rows=p=>p.locator('.item').evaluateAll(items=>items.map(el=>el.dataset.paper));
const choose=(p,id)=>p.locator('[data-paper="'+id+'"] .item-title').click();
const waitFeed=(p,label)=>p.waitForFunction(name=>{
  const button=document.querySelector('[aria-label="'+name+'"]');return button&&!button.disabled;
},label,{timeout:55000});
async function citation(s,paper){
  const {p,app}=s;
  await p.getByLabel('复制 BibTeX',{exact:true}).click();
  await p.locator('.citation [aria-label="已复制"]').waitFor();
  const bib=await app.evaluate(()=>globalThis.pubTest.copied);
  const journal=paper.pubType==='journal';
  assert(bib.startsWith(journal?'@article{':'@inproceedings{'));
  for(const [key,value] of [['doi',paper.doi],[journal?'journal':'booktitle',paper.venue],['year',paper.year],['url','https://doi.org/'+paper.doi]]){
    assert(bib.includes(key+' = {'+value+'}'),key+' missing from BibTeX');
  }
  assert(!/archivePrefix|eprint = |arxiv\.org|pub-[a-f0-9]{64}/i.test(bib));
}
async function online(profile){
  const s=await launch({profile,width:1480,height:960,offline:synthetic});
  const {app,p,snap}=s;
  try{
    await app.evaluate(({shell,clipboard})=>{
      globalThis.pubTest={links:[],copied:''};
      shell.openExternal=async url=>{globalThis.pubTest.links.push(url);};
      clipboard.writeText=text=>{globalThis.pubTest.copied=text;};
    });
    // Keep the original venue, titles, authors and abstract visible for metadata checks.
    await p.evaluate(()=>window.paperlight.prefs({reading:'dual'}));
    await waitFeed(p,'获取最新一期');
    if(synthetic){
      await fixtures(app);await click(p,'获取最新一期');await waitFeed(p,'获取最新一期');
      await p.waitForSelector('.item');
    }
    const first=await state(p),preprints=first.issue.papers;
    if(synthetic)assert.equal(preprints.length,26);
    assert.deepEqual(await rows(p),preprints.map(r=>r.id));
    assert(preprints.every(p=>p.categories.includes('cs.RO')&&!p.categories.some(c=>c.startsWith('cond-mat'))));
    assert.deepEqual(first.lib.paper,{});assert.equal(first.sync.pending,0);
    if(preprints.length)await choose(p,preprints[0].id);
    await click(p,'论文来源');await click(p,'正式发表');await waitFeed(p,'刷新正式发表论文');
    const data=await state(p),all=data.published.papers;
    const journals=all.filter(x=>x.pubType==='journal'),conf=all.filter(x=>x.pubType==='conference');
    const j=journals.find(x=>x.summary),c=conf.find(x=>!x.summary);
    assert(j&&c,'Crossref must return both a journal abstract and a conference entry without one');
    assert.equal(new Set(all.map(x=>x.doi)).size,all.length);
    assert(all.every(x=>x.published&&x.venue&&x.id==='pub-'+sha(x.doi)&&['ground','explore','navigation'].includes(x.topic)));
    assert.deepEqual(await rows(p),all.map(x=>x.id));
    await click(p,'论文来源');
    assert.match(await p.locator('.shelf-source .source-link').innerText(),/已存本机.*Crossref/s);
    assert.equal(await p.locator('.date-row').count(),0);
    assert.equal(await p.evaluate(()=>location.hash),'');
    await click(p,'arXiv 预印本');await waitFeed(p,'获取最新一期');
    assert.equal(await p.locator('.pub-filters').count(),0);
    assert.deepEqual(await rows(p),(await state(p)).issue.papers.map(x=>x.id));
    await click(p,'论文来源');await click(p,'正式发表');await waitFeed(p,'刷新正式发表论文');
    await click(p,'发表类型');await p.locator('.pub-filters button').filter({hasText:'期刊'}).click();
    assert.deepEqual(await rows(p),journals.map(x=>x.id));
    await choose(p,j.id);await p.locator('.paper-content h1 .zh-line').waitFor({timeout:65000});
    assert.equal(await p.locator('.venue').innerText(),j.venue);
    assert.equal(await p.locator('.item.current .item-venue').innerText(),j.venue);
    await p.evaluate(()=>window.paperlight.prefs({reading:'zh'}));
    await p.locator('.byline-toggle[aria-expanded="false"]').waitFor();
    assert.equal(await p.locator('h1 + .venue-row .venue').innerText(),j.venue);
    assert.equal(await p.locator('.item.current .item-venue').innerText(),j.venue);
    assert.equal(await p.locator('.venue-kind').innerText(),'发表期刊');
    await s.snap('pub-zh');
    await p.evaluate(()=>window.paperlight.prefs({reading:'dual'}));
    await p.locator('.paper-content h1 .source-line').waitFor();
    assert.equal(await p.locator('.paper-content h1 .source-line').innerText(),j.title);
    assert.equal(await p.locator('.part,.lead-card').count(),0);
    await p.locator('.doi-link').click();await snap('pub-journal');await citation(s,j);
    await click(p,'原文摘要');await p.locator('.abstract-pairs .zh-line').first().waitFor({timeout:45000});
    assert((await p.locator('.abstract-pairs .source-line').count())>0);
    await snap('pub-abstract');
    await p.getByLabel('搜索文献').fill(j.doi);
    await p.waitForFunction(()=>document.querySelectorAll('.item').length===1);
    assert.deepEqual(await rows(p),[j.id]);
    await p.getByLabel('搜索文献').fill('');
    await p.waitForFunction(n=>document.querySelectorAll('.item').length===n,journals.length);
    await click(p,'发表类型');await p.locator('.pub-filters button').filter({hasText:'会议'}).click();
    assert.deepEqual(await rows(p),conf.map(x=>x.id));await choose(p,c.id);
    await p.locator('.paper-content h1 .zh-line').waitFor({timeout:45000});
    await p.getByText('出版方未提供摘要',{exact:true}).waitFor();
    assert.equal(await p.locator('.venue').innerText(),c.venue);
    assert.equal(await p.locator('.source-links').count(),0);assert.equal(await p.locator('.abstract-pairs').count(),0);
    await p.locator('.doi-link').click();
    await snap('pub-conference');await citation(s,c);
    await click(p,'结构化解读');await p.getByText('出版方未提供摘要',{exact:true}).waitFor();
    assert.equal(await p.locator('.part,.lead-card').count(),0);
    const rejected=await p.evaluate(async()=>{
      try{await window.paperlight.link({action:'doi',doi:'10.5555/../a'});return false;}catch{return true;}
    });
    assert(rejected);assert.deepEqual(await app.evaluate(()=>globalThis.pubTest.links),[j,c].map(p=>'https://doi.org/'+p.doi));
    assert.equal((await state(p)).sync.pending,0);assert.deepEqual((await state(p)).lib.paper,{});
    console.log('PASS source switching, DOI, BibTeX, abstract and type filters',synthetic?'synthetic':'live',
      {arxiv:preprints.length,journals:journals.length,conferences:conf.length,withAbstract:all.filter(x=>x.summary).length});
    await p.locator('.subject-list').getByText('关联 PDF').click();
    const pick=async doi=>{
      const filename=path.join(profile,'test-attachment.pdf'),bytes=samplePDF(doi);fs.writeFileSync(filename,bytes);
      await app.evaluate(({dialog},f)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[f]});},filename);
      await click(p,'选择本机 PDF');return bytes;
    };
    await pick('10.9999/not-the-paper');
    await p.locator('.toast').filter({hasText:'DOI 与这篇论文不一致'}).waitFor({timeout:18000});
    assert.deepEqual((await state(p)).lib.paper,{});
    const bytes=await pick(c.doi);
    await p.locator('.pdf-tools .ready').waitFor({timeout:25000});
    await p.locator('.textLayer span').first().waitFor({timeout:20000});
    const lib=(await state(p)).lib;
    assert.deepEqual(Object.keys(lib.paper),[c.id]);assert(lib.pdf[c.id]&&lib.extract[c.id]);
    assert.equal(lib.paper[c.id].pdfKey,'pdf-'+sha(bytes));assert.equal(lib.paper[c.id].pages,1);
    assert.equal(lib.paper[c.id].title,c.title);assert.equal(lib.paper[c.id].doi,c.doi);
    assert.match(lib.paper[c.id].summary,/synthetic method/);
    await click(p,'正文对照');await p.locator('.translated-page .zh-line').first().waitFor({timeout:60000});
    assert((await p.locator('.translated-page .source-line').count())>0);
    await click(p,'原文摘要');await p.locator('.abstract-pairs .source-line').first().waitFor();
    assert.match(await p.locator('.abstract-pairs').innerText(),/synthetic method/);
    await s.checkRenderer();
    console.log('PASS DOI conflict rejected, explicit association, PDF index, dual text and extracted abstract');
    return {id:c.id,ids:all.map(r=>r.id),updated:data.published.updated,profile};
  }catch(e){
    await snap('pub-failure');console.error((await p.locator('body').innerText()).slice(-1100));throw e;
  }finally{await app.close();}
}
async function offline({profile,id,ids,updated}){
  const s=await launch({profile,offline:true,width:1480,height:960});
  const {app,p,snap}=s;
  try{
    await waitFeed(p,'刷新正式发表论文');
    const data=await state(p);assert.equal(data.prefs.discovery,'published');
    assert.equal(data.published.updated,updated);assert.deepEqual(await rows(p),ids);
    assert.equal(data.published.origin,'cache');
    await click(p,'论文来源');assert.match(await p.locator('.shelf-source .source-link').innerText(),/本地缓存.*Crossref/s);
    await p.keyboard.press('Escape');
    assert.deepEqual(Object.keys(data.lib.paper),[id]);assert(data.lib.pdf[id]&&data.lib.extract[id]);
    await choose(p,id);await click(p,'PDF 原文');
    await p.locator('.pdf-tools .ready').waitFor({timeout:20000});await p.locator('.textLayer span').first().waitFor();
    await click(p,'文献库');assert.deepEqual(await rows(p),[id]);await click(p,'PDF 原文');
    await p.locator('.pdf-tools .ready').waitFor({timeout:20000});
    await click(p,'发现');await p.locator('.paper-content h1 .zh-line').waitFor({timeout:45000});
    await snap('pub-offline');await s.checkRenderer();
    console.log('PASS offline restart retains published feed, local translation, linked PDF and one personal record');
  }catch(e){await snap('pub-offline-failure');throw e;}finally{await app.close();}
}
async function run(){
  const profile=fs.mkdtempSync(path.join(tmp,'published-'));
  try{await offline(await online(profile));}finally{fs.rmSync(profile,{recursive:true,force:true});}
}
module.exports={samplePDF};
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1;});
