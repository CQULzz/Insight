'use strict';
// Synthesized title/author edge cases belong exclusively to this temporary
// profile. No demonstration records are shipped or sent to any web service.
const {launch,tmp}=require('./launch.cjs');
const {Store}=require('../main/store.cjs');
const {Feed}=require('../main/data.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');

function robotAtom(date='2026-10-21'){
  const stamp=date+'T05:00:00Z';
  function entry(i,title,summary,categories=['cs.RO']){
    const id='2610.'+String(i+1).padStart(5,'0');
    const authors=i===0?['Ana Muñoz','René Martin',...Array.from({length:11},(_,j)=>'Test Author'+j)]:['Nina Test','Robin Example'];
    return '<entry><id>oai:arXiv.org:'+id+'v1</id><title>'+title+'</title><updated>'+stamp+'</updated>'+
      '<link href="https://arxiv.org/abs/'+id+'"/><summary>arXiv:'+id+'v1 Announce Type: new \nAbstract: '+summary+'</summary>'+
      categories.map(c=>'<category term="'+c+'"/>').join('')+'<published>'+date+'T00:00:00-05:00</published><arxiv:announce_type>new</arxiv:announce_type>'+
      '<dc:creator>'+authors.join(', ')+'</dc:creator></entry>';
  }
  const groups=[
    ['Frontier-Based Autonomous Exploration for Unmanned Ground Vehicles','We study autonomous exploration of unknown environments by a wheeled ground robot. We propose a frontier-based exploration algorithm. We evaluate mapping coverage in previously unseen terrain. Results show more efficient coverage.'],
    ['Multi-Robot Autonomous Exploration of Unknown Environments','We investigate exploration of unknown environments by mobile robots. We propose a distributed exploration method. Experiments show efficient coverage. We discuss its limitations.'],
    ['Vision-and-Language Navigation for Mobile Robots','We study visual navigation for mobile robots. We introduce a goal-directed robot navigation policy. Experiments show improved navigation success. We discuss robot navigation in indoor environments.']
  ];
  const articles=Array.from({length:26},(_,i)=>entry(i,groups[i%3][0]+' '+(i===0?'with $L_2$ Cost ':'')+'in Test Scene '+(i+1),groups[i%3][1]));
  articles.push(entry(26,'Learning to Grasp Objects with a Robot Arm','We present a method for grasping and manipulation using a robot arm.'));
  // Even an apparent topic match must never leak a condensed-matter cross-listing.
  articles.push(entry(27,...groups[0],['cs.RO','cond-mat.mtrl-sci']));
  return '<?xml version="1.0" encoding="UTF-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns:dc="http://purl.org/dc/elements/1.1/">'+
    '<id>http://rss.arxiv.org/atom/cs.RO</id><title>cs.RO updates on arXiv.org</title><updated>'+stamp+'</updated>'+articles.join('')+'</feed>';
}
async function exercise(){
  const profile=fs.mkdtempSync(path.join(tmp,'keyboard-'));
  try{await withProfile(profile);}finally{fs.rmSync(profile,{recursive:true,force:true});}
}
async function withProfile(profile){
  const store=new Store(path.join(profile,'Library'));
  try{
    // This test checks unmodified formulae and author spellings.
    store.local('prefs',{reading:'dual'});
    const previous='2026-10-20';
    store.cache(previous,[{id:'2610.00030',title:'Old feed example',categories:['cond-mat.str-el']}]);
    store.local('lastDate',previous);store.local('dates',[previous]);
    const feed=new Feed(store,async url=>{
      assert.equal(url,'https://rss.arxiv.org/atom/cs.RO');
      return new Response(robotAtom(),{headers:{'Content-Type':'application/atom+xml'}});
    });
    assert.equal(store.cached(previous),null);
    assert.equal(feed.initial().origin,'empty');
    const calendar=await feed.calendar();
    assert(calendar.live);
    const issue=await feed.issue(calendar.dates[0]);
    assert.equal(issue.papers.length,26);
    assert(issue.papers.every(p=>p.categories.includes('cs.RO')&&!p.categories.some(c=>c.startsWith('cond-mat'))));
    assert.equal(new Set(issue.papers.map(p=>p.topic)).size,3);
  }finally{store.close();}
  const s=await launch({profile,offline:true,width:1440,height:960});
  const {p}=s;
  try{
    await p.waitForFunction(()=>!document.querySelector('[aria-label="获取最新一期"]')?.disabled);
    const ids=await p.locator('.item').evaluateAll(items=>items.map(x=>x.dataset.paper));
    assert.equal(ids.length,26);assert.equal(new Set(ids).size,26);
    assert.deepEqual(await p.locator('.item .topic').allTextContents(),[
      ...Array(9).fill('无人车探索'),...Array(9).fill('机器人探索'),...Array(8).fill('机器人导航')
    ]);
    const formula=p.locator('.item').filter({has:p.locator('.item-title .katex')});
    assert.equal(await formula.count(),1);
    assert(!(await formula.locator('.item-title').innerText()).includes('$'));
    await formula.locator('.item-title').click();
    assert((await p.locator('.authors').innerText()).includes('Muñoz'));
    await p.locator('.authors button').click();
    assert((await p.locator('.authors').innerText()).includes('Test Author10'));
    // A hidden list remains mounted. Search must restore its visibility and focus.
    const click=name=>p.getByRole('button',{name,exact:true}).first().click();
    await click('收起文献列表');
    assert(!(await p.locator('.library-pane').isVisible()));
    await p.keyboard.press('/');
    await p.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='搜索文献');
    assert(await p.locator('.library-pane').isVisible());
    await p.keyboard.press('Escape');
    await click('展开论文助手');
    assert(await p.locator('.side-panel').isVisible());
    await p.keyboard.press('Control+k');
    await p.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='搜索文献');
    assert(!(await p.locator('.side-panel').isVisible()));
    assert.equal(await p.locator('.item.current').getAttribute('data-paper'),await formula.getAttribute('data-paper'));
    await p.keyboard.press('Escape');
    const results=[];
    for(const id of ids.slice(1)){
      await p.keyboard.press('/');const search=p.getByLabel('搜索文献');
      await search.fill(id);
      await p.waitForFunction(i=>document.querySelectorAll('.item').length===1&&document.querySelector('.item')?.dataset.paper===i,id);
      await p.keyboard.press('Escape');await p.keyboard.press('Enter');
      try{await p.waitForFunction(i=>location.hash.endsWith('/'+i),id,{timeout:1300});}
      catch{results.push(await p.evaluate(i=>({i,hash:location.hash,selected:document.querySelector('.item.current')?.dataset.paper,focus:document.activeElement.tagName}),id));}
    }
    const state=await p.evaluate(()=>window.paperlight.init());
    assert.deepEqual(state.lib.paper,{});assert.equal(state.sync.pending,0);
    await s.checkRenderer();
    console.log('PASS rendered formulas and 13 authors, searched 25 distinct targets with no personal records or uploads. Failures:',results.length,results.slice(0,5));
    assert.deepEqual(results,[]);
  }finally{await s.app.close();}
}
module.exports={robotAtom};
if(require.main===module)exercise().catch(e=>{console.error(e);process.exitCode=1;});
