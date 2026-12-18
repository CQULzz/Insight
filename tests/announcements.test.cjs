'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,sample}=require('./cloud-environment.cjs');
const {announcements}=require('../main/announcements.cjs');
const {Feed,parseFeed,excerpts,normalize}=require('../main/data.cjs');

// Synthetic arXiv announcement documents. Feed tests replace the transport so
// neither an API key nor the network or a live user profile is used.
const date='2026-12-17',label='Thu, 17 Dec 2026 00:00:00 -0500';
const title='Frontier-based UGV exploration in unknown terrain';
const sentences=['Mapping unknown terrain remains challenging.','We present a new exploration planner.',
  'Experiments show a 7.5% increase in coverage.','We conclude that the proposed planner is effective.'];
const summary=sentences.join(' ');
const ns='xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns:dc="http://purl.org/dc/elements/1.1/"';
function atom(rows,day=date){
  return '<feed xmlns="http://www.w3.org/2005/Atom" '+ns+'><updated>'+day+'T05:00:00Z</updated>'+rows.join('')+'</feed>';
}
function entry(n,opts={}){
  const id='2612.'+String(n).padStart(5,'0'),version=opts.version||1,kind=opts.kind||'new';
  return '<entry><id>'+(opts.id||'oai:arXiv.org:'+id+'v'+version)+'</id><title>'+(opts.title??title)+'</title>'+
    '<link href="https://untrusted.invalid/not-a-paper"/><summary>arXiv:'+id+'v'+version+' Announce Type: '+kind+
    '\nAbstract: '+(opts.summary??summary)+'</summary>'+
    (opts.categories||['cs.RO']).map(term=>'<category term="'+term+'"/>').join('')+
    (opts.date===null?'':'<published>'+(opts.date||date)+'T00:00:00-05:00</published>')+
    '<arxiv:announce_type>'+kind+'</arxiv:announce_type><dc:creator>A. Tester, B. Reader</dc:creator></entry>';
}
function rss(){
  return '<rss version="2.0" '+ns+'><channel><pubDate>'+label+'</pubDate>'+
    '<item><title><![CDATA['+title+']]></title><description><![CDATA[arXiv:2612.00001v1 Announce Type: new\nAbstract: '+
    summary+']]></description><guid isPermaLink="false">oai:arXiv.org:2612.00001v1</guid><category>cs.RO</category>'+
    '<pubDate>'+label+'</pubDate><arxiv:announce_type>new</arxiv:announce_type>'+
    '<dc:creator>A. Tester, B. Reader</dc:creator></item></channel></rss>';
}
function temporary(t){
  const f=fixture();
  t.after(()=>f.done());
  return f;
}
test('RSS and Atom announcements normalize XML, authors, announcement day and versionless identity the same way',()=>{
  const xml=atom([entry(1)]);
  const expected={date,rows:[{id:'2612.00001',title,summary,date,authors:['A. Tester','B. Reader'],categories:['cs.RO'],announcement:'new'}]};
  assert.deepEqual(announcements(xml),expected);
  assert.deepEqual(announcements(rss()),expected);
  assert.deepEqual(parseFeed(xml),parseFeed(rss()));
  const escaped=atom([entry(2,{title:'Robot Navigation &amp; Planning',id:'https://arxiv.org/abs/2612.00002v3',
    summary:'A &lt; B   and\n C &gt; D.',date:null})]).replace('<dc:creator>A. Tester, B. Reader</dc:creator>',
    '<author><name>A. Tester</name></author><author><name>B. Reader</name></author>');
  const record=announcements(escaped);
  assert.equal(record.date,date);
  assert.equal(record.rows[0].id,'2612.00002');
  assert.equal(record.rows[0].title,'Robot Navigation & Planning');
  assert.equal(record.rows[0].summary,'A < B and C > D.');
  assert.deepEqual(record.rows[0].authors,expected.rows[0].authors);
  assert.equal(parseFeed(rss().replace('<pubDate>'+label+'</pubDate><arxiv:announce_type>', '<arxiv:announce_type>')).date,date);
});
test('Malformed XML, entities, malformed identifiers and invalid announcement dates cannot populate a feed',()=>{
  for(const dtd of ['<!DOCTYPE feed SYSTEM "https://untrusted.invalid/doc.dtd">',
    '<!DOCTYPE feed [<!ENTITY payload "synthetic">]>']){
    assert.throws(()=>announcements(dtd+atom([entry(1)])),/XML/);
  }
  for(const body of ['<feed><entry>',atom([]),atom([entry(1,{kind:'withdrawn'})]),atom([entry(1,{categories:['cs.AI']})]),
    atom([entry(1,{id:'https://untrusted.invalid/abs/2612.00001'})]),atom([entry(1,{title:''})]),atom([entry(1,{summary:''})]),
    atom([entry(1,{date:'2026-02-29'})],'2026-02-29'),atom([entry(1,{date:null})],'invalid'),
    '<feed>'+'<deep>'.repeat(21)+entry(1)+'</deep>'.repeat(21)+'</feed>']){
    assert.throws(()=>parseFeed(body));
  }
});
test('Only robotics exploration or navigation appears, with priority, cross-list validation and deduplication',()=>{
  const plain='We study this task using a synthetic benchmark.';
  const xml=atom([
    entry(1,{title:'Visual Navigation for a Mobile Robot',summary:plain,kind:'cross',categories:['cs.CV','cs.RO']}),
    entry(2,{title:'UAV Exploration in Unknown Environments',summary:plain,kind:'replace-cross'}),
    entry(3,{kind:'new'}),entry(3,{kind:'replace',version:2}),
    entry(4,{categories:['cs.RO','cond-mat.mes-hall']}),entry(5,{categories:['cond-mat.supr-con','cs.RO']}),
    entry(6,{categories:['cs.CV']}),entry(7,{title:'Robotic manipulation for tabletop tasks',summary:plain}),
    entry(8,{title:'Unrelated superconducting states',summary:plain}),entry(9,{date:'2026-12-16'}),
    entry(10,{kind:'replace'}),entry(11,{id:'../../outside'})
  ]);
  const {date:day,papers}=parseFeed(xml);
  assert.equal(day,date);
  assert.deepEqual(papers.map(r=>[r.id,r.topic,r.announcement]),[
    ['2612.00003','ground','new'],['2612.00010','ground','replace'],
    ['2612.00002','explore','replace-cross'],['2612.00001','navigation','cross']
  ]);
  for(const p of papers){
    assert.equal(p.date,date);assert.equal(p.source,'arXiv');assert.equal(p.excerpt,true);
    assert(p.reason);assert.deepEqual(normalize(p,p.date),p);
  }
});
test('Structured excerpts contain only complete original sentences and do not invent missing evidence',()=>{
  const [motivation,method,result,conclusion]=sentences;
  assert.deepEqual(excerpts(summary),{motivation,method,result,conclusion,tldr:method});
  const [p]=parseFeed(atom([entry(1)])).papers;
  assert.equal(p.summary,summary);
  assert.deepEqual(p.AI,excerpts(p.summary));
  for(const excerpt of Object.values(p.AI))assert(sentences.includes(excerpt));
  const one=excerpts(method);
  assert.deepEqual(one,{tldr:method,method,motivation:'',result:'',conclusion:''});
  assert.deepEqual(excerpts(''),{tldr:'',method:'',motivation:'',result:'',conclusion:''});
});
test('One-time upgrade clears old issue caches but preserves personal library data and unsynced marks across restart',async t=>{
  const f=temporary(t),s=f.open('migrate'),oldDate='2026-12-16',personal=normalize(sample(),oldDate);
  s.cache(oldDate,[personal]);s.local('dates',[oldDate]);s.local('lastDate',oldDate);
  s.visit(personal);s.setWatch('manual',true);s.saveNote(personal,{text:'keep this synthetic note'});
  const before=s.entries(),pending=s.pending();
  const feed=new Feed(s,async()=>new Response(atom([entry(2)])));
  assert.deepEqual(feed.dates,[]);assert.equal(feed.initial().origin,'empty');
  assert.equal(s.cached(oldDate),null);assert.equal(s.getLocal('lastDate'),null);assert.equal(s.getLocal('dates'),null);
  assert.deepEqual(s.entries(),before);assert.equal(s.pending(),pending);
  assert.deepEqual(await feed.calendar(),{dates:[date],live:true});
  assert.equal((await feed.issue(date)).origin,'live');
  s.local('lastDate',date);f.close(s);
  const reopened=f.open('migrate');
  const offline=new Feed(reopened,async()=>{throw Error('network disabled');});
  assert.deepEqual(offline.dates,[date]);
  assert.equal(offline.initial().origin,'cache');assert.equal(offline.initial().papers[0].id,'2612.00002');
  assert.deepEqual(await offline.calendar(),{dates:[date],live:false});
  assert.equal((await offline.issue(date,true)).origin,'cache');
  assert.equal((await offline.issue(oldDate)).origin,'missing');
  await assert.rejects(offline.issue('2026-02-29'),/日期/);
  assert.deepEqual(reopened.entries(),before);assert.equal(reopened.pending(),pending);
});
test('Fallback uses only official Atom and RSS endpoints, coalesces concurrent refreshes and respects HTTP 429',async t=>{
  const s=temporary(t).open(),calls=[];
  let limited=false;
  const feed=new Feed(s,async(url,opts)=>{
    calls.push({url,credentials:opts.credentials,redirect:opts.redirect,cache:opts.cache});
    if(limited)return new Response('',{status:429});
    return new Response(url.includes('/atom/')?'<!DOCTYPE feed>'+atom([entry(1)]):rss());
  });
  const calendars=await Promise.all([feed.calendar(),feed.calendar(),feed.calendar()]);
  for(const item of calendars)assert.deepEqual(item,{dates:[date],live:true});
  assert.deepEqual(calls,['atom','rss'].map(type=>({url:'https://rss.arxiv.org/'+type+'/cs.RO',
    credentials:'omit',redirect:'error',cache:'no-store'})));
  assert.equal((await feed.issue(date,true)).origin,'live');assert.equal(calls.length,2);
  limited=true;
  assert.deepEqual(await feed.calendar(true),{dates:[date],live:false});
  assert.equal(calls.length,3);
  assert.equal(feed.initial().origin,'cache');assert.equal(feed.initial().papers.length,1);
  assert.equal(s.pending(),0);assert.deepEqual(s.entries(),[]);
});
test('Valid announcements with no matches stay empty after restart, while older issues remain available offline',async t=>{
  const f=temporary(t),s=f.open('days'),previous='2026-12-16';
  let xml=atom([entry(1,{date:previous})],previous);
  const feed=new Feed(s,async()=>new Response(xml));
  assert.deepEqual(await feed.calendar(),{dates:[previous],live:true});
  xml=atom([entry(3,{title:'Efficient Robot Grasping',summary:'Learning a tactile gripper policy.'})]);
  assert.deepEqual(await feed.calendar(true),{dates:[date,previous],live:true});
  assert.deepEqual(await feed.issue(date),{date,origin:'live',papers:[]});
  assert.equal((await feed.issue(previous)).papers.length,1);
  f.close(s);
  const offline=new Feed(f.open('days'),async()=>{throw Error('offline');});
  assert.deepEqual(offline.initial(),{date,origin:'cache',papers:[]});
  assert.equal((await offline.issue(previous)).origin,'cache');
  assert.equal((await offline.issue('1999-01-01')).origin,'missing');
});
test('An older program cannot put a retired feed back in offline discovery or date links',async t=>{
  const s=temporary(t).open('downgrade');
  const feed=new Feed(s,async()=>{throw Error('offline');});
  const xml=atom([entry(1,{date:'2026-12-16'}),entry(2),entry(3,{categories:['cs.RO','cond-mat']})]);
  const valid=parseFeed(xml);
  assert.deepEqual(valid.papers.map(p=>p.id),['2612.00002']);
  s.cache(date,valid.papers);
  const old={...valid.papers[0],categories:['cs.RO','cond-mat.mtrl-sci']};
  s.cache(date,[old]);s.local('lastDate',date);
  assert.equal(feed.initial().origin,'empty');
  assert.equal(s.cached(date),null);
  s.cache(date,[{id:old.id,title:old.title,categories:['cs.RO']}]);
  assert.equal((await feed.issue(date)).origin,'missing');
  assert.equal(s.cached(date),null);assert.equal(s.pending(),0);
});
test('Saved dates, empty days and the selected historical issue are read locally until a manual refresh',async t=>{
  const f=temporary(t),s=f.open('cached-days'),prev='2026-12-16';
  let calls=0,xml=atom([entry(1,{date:prev})],prev);
  const request=async()=>{calls++;return new Response(xml);};
  const feed=new Feed(s,request);
  assert.deepEqual(await feed.calendar(),{dates:[prev],live:true});
  xml=atom([entry(3,{title:'Efficient Robot Grasping',summary:'Learning a tactile gripper policy.'})]);
  assert.deepEqual(await feed.calendar(),{dates:[prev],live:false});assert.equal(calls,1);
  assert.deepEqual(await feed.calendar(true),{dates:[date,prev],live:true});assert.equal(calls,2);
  s.local('lastDate',prev);f.close(s);
  const reopened=f.open('cached-days'),saved=new Feed(reopened,request);
  assert.equal(saved.initial().date,prev);
  assert.deepEqual(await saved.issue(date),{date,papers:[],origin:'cache'});
  assert.deepEqual(await saved.calendar(),{dates:[date,prev],live:false});
  assert.equal((await saved.issue(prev)).papers[0].id,'2612.00001');
  assert.equal((await saved.issue('2000-01-01')).origin,'missing');
  reopened.local('lastDate',date);
  assert.deepEqual(saved.initial(),{date,papers:[],origin:'cache'});
  await saved.calendar();assert.equal(calls,2);
  const unavailable=new Feed(reopened,async()=>{calls++;return new Response('',{status:429});});
  assert.deepEqual(await unavailable.calendar(true),{dates:[date,prev],live:false});
  assert.equal((await unavailable.issue(prev)).papers[0].id,'2612.00001');
  assert.equal(calls,3);assert.equal(reopened.pending(),0);
});
