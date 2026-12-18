'use strict';
// Synthetic feed and publication metadata only. The closed proxy blocks startup
// traffic and restarts. The test never opens the user's library or a DOI page.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {launch,tmp}=require('./launch.cjs');
const {parseFeed}=require('../main/data.cjs');
const {samplePDF}=require('./desktop-published.cjs');

const profile=fs.mkdtempSync(path.join(tmp,'venue-desktop-'));
const date='2024-04-02';
const [journal,unmatched,failed]=['局部地图','候选路径','安全边界'].map((topic,i)=>({
  id:'2404.0000'+(3-i),title:'基于'+topic+'的无人车自主探索与未知环境建图方法'
}));
const doi='10.9876/synthetic.monitoring',venue='Synthetic Journal of Field Robotics';
const local={doi:'10.9876/vehicle.manual',title:'合成测试文献的私有题名',venue:'Synthetic Conference on Mobile Robotics'};
const xml='<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom"><updated>'+date+'T12:00:00Z</updated>'+
  [journal,unmatched,failed].map(p=>'<entry><id>oai:arXiv.org:'+p.id+'v1</id><title>'+p.title+'</title>'+
    '<author><name>Alice Yuan</name></author><summary>无人车在未知环境中自主探索。</summary>'+
    '<category term="cs.RO"/><arxiv:announce_type>new</arxiv:announce_type></entry>').join('')+'</feed>';
const choose=(p,id)=>p.locator('[data-paper="'+id+'"] .item-title').click();
const waitStatus=(p,status)=>p.locator('.paper-content h1 + .venue-row[data-status="'+status+'"]').waitFor({timeout:18000});
const state=p=>p.evaluate(()=>window.paperlight.init());
const trace=app=>app.evaluate(()=>globalThis.venueTest.calls);
const click=(p,name)=>p.getByRole('button',{name,exact:true}).first().click();

async function fixtures(app){
  await app.evaluate(({net,shell},{xml,journal,unmatched,failed,doi,venue,local})=>{
    const gate=Promise.withResolvers();
    const mock=globalThis.venueTest={calls:[],links:[],release:gate.resolve};
    shell.openExternal=async u=>{mock.links.push(u);};
    const item=(DOI,title,name,type)=>({DOI,title:[title],type,'container-title':[name],
      published:{'date-parts':[[2025,2,1]]},author:[{given:'Alice',family:'Yuan'}]});
    net.fetch=async(raw,opt={})=>{
      const u=new URL(raw),pathname=decodeURIComponent(u.pathname);
      if(raw==='https://rss.arxiv.org/atom/cs.RO')return new Response(xml);
      mock.calls.push({url:decodeURIComponent(u.href),body:opt.body||''});
      if(u.origin+pathname==='https://export.arxiv.org/api/query'){
        const id=u.searchParams.get('id_list');
        if(id===failed.id)throw Error('Simulated connection failure');
        const paper=id===journal.id?journal:id===unmatched.id?unmatched:null;
        if(!paper)throw Error('Unknown fixture ID');
        return new Response('<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">'+
          '<entry><id>https://arxiv.org/abs/'+id+'v1</id><title>'+paper.title+'</title><author><name>Alice Yuan</name></author>'+
          (id===journal.id?'<arxiv:doi>'+doi+'</arxiv:doi>':'<arxiv:comment>Accepted by the Synthetic Forum</arxiv:comment>')+'</entry></feed>');
      }
      if(u.origin==='https://api.crossref.org'){
        if(pathname==='/works/'+doi){
          mock.held=true;await gate.promise;
          return Response.json({status:'ok',message:item(doi,journal.title,venue,'journal-article')});
        }
        if(pathname==='/works'&&u.searchParams.get('query.title')===unmatched.title)
          return Response.json({status:'ok',message:{items:[item(doi,journal.title,venue,'journal-article')]}});
        if(pathname==='/works/'+local.doi)
          return Response.json({status:'ok',message:item(local.doi,local.title,local.venue,'proceedings-article')});
      }
      throw Error('Blocked unexpected network request');
    };
  },{xml,journal,unmatched,failed,doi,venue,local});
}

async function exercise(){
  assert.deepEqual(parseFeed(xml).papers.map(r=>r.id),[journal.id,unmatched.id,failed.id]);
  const s=await launch({profile,offline:true,width:1500,height:960});
  const {p,app}=s;
  try{
    await p.waitForFunction(()=>!document.querySelector('[aria-label="获取最新一期"]')?.disabled);
    await fixtures(app);
    await click(p,'获取最新一期');
    await p.locator('.paper-content h1').filter({hasText:journal.title}).waitFor();
    await choose(p,journal.id);
    await app.evaluate(async()=>{
      const end=Date.now()+12000;
      while(!globalThis.venueTest.held){
        if(Date.now()>end)throw Error('Expected an automatic DOI lookup');
        await new Promise(resolve=>setTimeout(resolve,40));
      }
    });
    await choose(p,unmatched.id);
    await p.locator('.paper-content h1').filter({hasText:unmatched.title}).waitFor();
    await p.evaluate(()=>{
      window.venueLeak=false;
      window.venueObserver=new MutationObserver(()=>{if(document.querySelector('.paper-content .venue'))window.venueLeak=true;});
      window.venueObserver.observe(document.body,{subtree:true,childList:true,characterData:true});
    });
    await app.evaluate(()=>globalThis.venueTest.release());
    await waitStatus(p,'missing');
    assert.equal(await p.evaluate(()=>{window.venueObserver.disconnect();return window.venueLeak;}),false);
    assert.equal(await p.locator('.doi-link,.venue').count(),0);
    assert(!(await p.locator('.venue-row').innerText()).includes('Synthetic Forum'));
    await s.snap('venue-missing');
    await choose(p,journal.id);await waitStatus(p,'found');
    assert.equal(await p.locator('.venue').innerText(),venue);
    assert.match(await p.locator('.venue-row').innerText(),/期刊/);
    assert.match(await p.locator('.venue-row').innerText(),/2025/);
    assert.equal(await p.locator('.byline-toggle').getAttribute('aria-expanded'),'false');
    assert.equal(await p.locator('h1 .source-line,.lead-art').count(),0);
    await p.locator('.doi-link').click();
    assert.deepEqual(await app.evaluate(()=>globalThis.venueTest.links),['https://doi.org/'+doi]);
    await s.snap('venue-journal');
    await s.size(390,740);
    if(await p.locator('.item.current .item-title').isVisible())await choose(p,journal.id);
    await waitStatus(p,'found');
    assert.equal(await p.locator('.venue-info .doi-link svg').isVisible(),false);
    assert.equal(await p.locator('.venue-row').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await s.size(1500,960);
    if(!await p.locator('.library-pane').isVisible())await click(p,'显示文献列表');
    await click(p,'原文摘要');await waitStatus(p,'found');
    assert.equal(await p.locator('.venue').innerText(),venue);
    assert.equal((await trace(app)).filter(r=>r.url.endsWith('/'+doi)).length,1);
    await click(p,'结构化解读');
    await choose(p,failed.id);await waitStatus(p,'error');
    assert.equal(await p.locator('.venue').count(),0);
    const before=await state(p);
    assert.deepEqual(before.lib.paper,{});assert.equal(before.sync.pending,0);
    console.log('PASS Chinese cover, DOI link, delayed results isolated, no false match for comments or similar papers, network error, no library or sync writes');

    const pdf=await p.evaluate(arg=>window.paperlight.importPdf(arg),{
      bytes:[...samplePDF(local.doi)],name:'fixture.pdf',title:local.title,doi:local.doi,authors:['Alice Yuan'],pages:1,summary:'仅保存在本机的测试摘要。'
    });
    await p.waitForFunction(async id=>!!(await window.paperlight.init()).lib.paper[id],pdf.id);
    await click(p,'文献库');await choose(p,pdf.id);await click(p,'结构化解读');
    await waitStatus(p,'idle');await p.waitForTimeout(1000);
    assert(!(await trace(app)).some(t=>t.url.includes(local.doi)));
    await click(p,'查询发表信息');await waitStatus(p,'found');
    assert.equal(await p.locator('.venue').innerText(),local.venue);
    assert.match(await p.locator('.venue-row').innerText(),/会议/);
    const calls=await trace(app);
    assert.equal(calls.filter(r=>r.url.endsWith('/'+local.doi)).length,1);
    assert(!JSON.stringify(calls).includes(local.title));
    assert(!JSON.stringify(calls).includes(pdf.summary));
    await s.checkRenderer();
    console.log('PASS local PDF venue lookup requires an explicit click and sends only its DOI, conference displayed separately');
  }catch(e){
    console.error(await p.locator('.venue-row').allInnerTexts(),await trace(app).catch(()=>[]));
    await s.snap('venue-failure').catch(()=>{});throw e;
  }finally{await app.close();}
}
async function restart(){
  const s=await launch({profile,offline:true,width:1500,height:960,args:['--paper='+date+'/'+journal.id]});
  try{
    await s.p.evaluate(()=>window.dispatchEvent(new Event('offline')));
    await waitStatus(s.p,'found');
    assert.equal(await s.p.locator('.venue').innerText(),venue);
    assert(!(await state(s.p)).lib.paper[journal.id]);
    await s.checkRenderer();
    console.log('PASS offline restart displays the cached venue without saving the preprint');
  }finally{await s.app.close();}
}
exercise().then(restart).catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(profile,{recursive:true,force:true}));
