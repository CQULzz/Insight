'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {fixture,environment}=require('./cloud-environment.cjs');
const {Published,parsePublished,doiUrl}=require('../main/published.cjs');
const {sha,normalize,localDay,pubId,paperId}=require('../main/data.cjs');
const {validateRecord}=require('../main/store.cjs');
const {save,restore}=require('../main/backup.cjs');
const {reconcile,pdfName}=require('../main/sync.cjs');
const year=Number(localDay().slice(0,4))-1;
const parts=(...n)=>({'date-parts':[n]});
const journal=(overrides={})=>({
  title:['Unmanned Ground Vehicle Exploration in Unknown Environments'],DOI:'10.9876/Robot.21',
  type:'journal-article','container-title':['Robotics &amp;amp; Sensing'],
  author:[{given:'First',family:'Author'},{name:'Exploration Lab'},{}],
  abstract:'<jats:title>Abstract</jats:title><jats:p>We propose a <jats:italic>UGV</jats:italic> exploration method. Results show success in 99&#37; of cases.</jats:p>',
  publisher:'Test Press',page:'21-33',volume:'14',issue:'2',published:parts(year,3,12),...overrides
});
const conference=(overrides={})=>journal({
  type:'proceedings-article',DOI:'10.9876/conf.9',title:['Multi-robot autonomous exploration of unknown environments'],
  'container-title':['Conference on Autonomous Robotics'],published:parts(year,4),abstract:undefined,...overrides
});
const response=items=>Response.json({status:'ok',message:{items}});
const files=[1,2].map(i=>Buffer.from('%PDF-1.5\nSynthetic paper attachment '+i+'\n%%EOF'));
function local(t){
  const f=fixture();t.after(()=>f.done());return f;
}

test('Official journal and conference data preserve venue, dates, DOI and real excerpts, without fabricating missing abstracts',()=>{
  const published=parsePublished([conference(),journal(),journal({DOI:'10.9876/Nav',title:['Mobile robot navigation in unknown environments'],abstract:'',published:parts(year)})]);
  assert.deepEqual(published.map(p=>p.topic),['ground','explore','navigation']);
  const [a,b,c]=published;
  assert.equal(a.id,'pub-'+sha('10.9876/robot.21'));assert(pubId(a.id)&&paperId(a.id));
  assert.equal(a.pubType,'journal');assert.equal(a.source,'期刊论文');assert.equal(a.venue,'Robotics & Sensing');
  assert.equal(a.published,true);assert.equal(a.local,false);assert.equal(a.page,'21-33');assert.equal(a.year,String(year));
  assert.equal(a.publisher,'Test Press');assert.equal(a.volume,'14');assert.equal(a.issue,'2');
  assert.equal(a.summary,'We propose a UGV exploration method. Results show success in 99% of cases.');
  assert.deepEqual(a.authors,['First Author','Exploration Lab']);assert(a.summary.includes(a.AI.method));assert(a.AI.result.includes('99%'));
  assert.equal(b.source,'会议论文');assert.equal(b.datePrecision,'month');assert.equal(b.date,year+'-04-01');
  assert.equal(b.summary,'');assert(Object.values(b.AI).every(s=>s===''));
  assert.equal(c.datePrecision,'year');assert.equal(c.date,year+'-01-01');
  assert.deepEqual(normalize(a,a.date),a);
});

test('Reject metadata for unrelated subjects, non-published records, bad DOI, corrections, future dates and duplicates',()=>{
  const invalid=[
    {type:'posted-content'},{type:'book-chapter'},{'container-title':[]},{DOI:'javascript:bad'},{DOI:'10.123/a'},
    {subject:['Condensed Matter Physics']},{title:['Autonomous robot exploration of unknown soft objects']},
    {title:['Exploration of condensed matter in an unknown environment by a mobile robot']},
    {title:['Unmanned ground vehicle exploration: Corrigendum']},{title:['Web navigation with autonomous agents']},
    {relation:{'is-preprint-of':[{}]}},{'update-to':[{}]},{published:parts(year+5,12,31)},
    {published:parts(year,2,30)},{published:parts(year,0,1)},{published:undefined},{published:parts('2026')},
    {title:['A study of mobile robots']},{type:'__proto__'}
  ];
  for(const bad of invalid)assert.deepEqual(parsePublished([journal(bad)]),[],JSON.stringify(bad));
  const records=parsePublished([journal(),journal({DOI:'10.9876/ROBOT.21',title:['Autonomous exploration of a mobile robot']}),
    conference({title:['Unmanned ground VEHICLE: Exploration in unknown environments.']})]);
  assert.equal(records.length,1);
  assert.equal(parsePublished([journal({'published-online':parts(year,10,1),published:parts(year+2)})])[0].date,year+'-10-01');
  assert.equal(doiUrl('https://doi.org/10.1234/ABC.9'),'https://doi.org/10.1234/abc.9');
  for(const value of ['10.1234/../a','10.1234/x?x=1','10.1234/a b','10.1234/%2e%2e','https://other.invalid/10.1234/a','10.1234/a#fragment','10.1234/a\nb',{}])
    assert.equal(doiUrl(value),'');
  assert.throws(()=>normalize({...records[0],doi:'10.1234/other'},records[0].date),/编号/);
});

test('Refresh only contacts Crossref with date and type bounds, coalesces clicks, preserves offline cache and never writes to the library',async t=>{
  const f=local(t),a=f.open('a'),calls=[];
  const feed=new Published(a,async(input,options)=>{
    const url=new URL(input),filter=url.searchParams.get('filter');
    calls.push({url,options});
    return response([filter.startsWith('type:journal-article')?journal():conference()]);
  });
  assert.deepEqual(feed.initial(),{papers:[],updated:0,origin:'empty'});
  const [first,second]=await Promise.all([feed.refresh(),feed.refresh()]);
  assert.deepEqual(first,second);assert.equal(first.origin,'live');assert.equal(first.papers.length,2);
  assert.equal(calls.length,2);assert.equal(a.pending(),0);assert.deepEqual(a.entries(),[]);assert.deepEqual(a.cached(localDay()),null);
  for(const {url,options} of calls){
    assert.equal(url.origin+url.pathname,'https://api.crossref.org/works');
    assert(url.searchParams.get('filter').includes('from-pub-date:'+(year-1)+'-01-01,until-pub-date:'+localDay()));
    assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');assert(options.signal);
  }
  f.close(a);
  const b=f.open('a');
  let rateCalls=0;
  const rate=new Published(b,async()=>{rateCalls++;return new Response('',{status:429});});
  assert.equal(rate.initial().origin,'cache');assert.deepEqual(rate.initial().papers,first.papers);
  const cached=await rate.refresh();assert.equal(rateCalls,1);assert.equal(cached.origin,'cache');assert.match(cached.error,/频繁/);
  assert.equal(cached.updated,first.updated);assert.deepEqual(cached.papers,first.papers);
  const partial=await new Published(b,async url=>url.includes('journal-article')?
    response([journal({DOI:'10.1234/new'})]):Promise.reject(Error('offline'))).refresh();
  assert.equal(partial.origin,'live');assert.match(partial.error,/会议/);assert.equal(partial.papers.length,2);
  assert.equal(partial.papers[0].doi,'10.1234/new');assert.equal(partial.papers[1].doi,first.papers[1].doi);
  const failed=await new Published(b,async()=>response([journal({type:'posted-content'})])).refresh();
  assert.equal(failed.origin,'cache');assert.deepEqual(failed.papers,partial.papers);assert.equal(b.pending(),0);
});

test('Preview remains local, attachment is explicit and keeps DOI identity, including on merge and PDF replacement',t=>{
  const f=local(t),s=f.open('desktop'),p=parsePublished([conference()])[0];
  assert.equal(s.browse(p),false);assert.equal(s.setPosition(p.id,2),'local');assert.equal(s.pending(),0);
  assert.deepEqual(s.map('paper'),{});assert.deepEqual(s.entries(),[]);
  assert.throws(()=>s.attachPublished(p,files[0],{pages:2,doi:'10.9876/other'}),/不一致/);
  assert.throws(()=>s.attachPublished(p,Buffer.from('not PDF'),{pages:2}),/有效 PDF/);
  assert.equal(s.pending(),0);
  const attached=s.attachPublished(p,files[0],{pages:2,doi:p.doi.toUpperCase(),summary:'We propose an exploration algorithm.'});
  assert.equal(attached.id,p.id);assert.equal(attached.pdfKey,'pdf-'+sha(files[0]));assert.equal(attached.pages,2);
  assert.equal(s.snapshot().pdf[p.id],true);assert.equal(s.get('position',p.id).page,2);assert.equal(s.file(p.id).equals(files[0]),true);
  assert(s.setPages(p.id,['First page with synthetic text for checking.', 'Second page']));
  assert.equal(s.snapshot().extract[p.id],true);assert.equal(s.pages(p.id).length,2);
  assert.equal(s.browse(p),true);assert.deepEqual(s.get('paper',p.id),attached);assert.equal(s.get('paper',p.id).AI.method,attached.summary);
  const copy=f.open(),row=s.row('paper',p.id);
  assert(validateRecord(row));assert(!validateRecord({...row,value:{...row.value,doi:'10.9876/wrong'}}));
  assert(!validateRecord({...row,value:{...row.value,pdfKey:'../bad'}}));
  copy.merge(s.entries(),'first');assert.deepEqual(copy.get('paper',p.id),attached);assert(!copy.hasFile(p.id));
  copy.putFile(attached.pdfKey,files[0]);assert(copy.file(p.id).equals(files[0]));
  const replaced=s.attachPublished(p,files[1],{pages:4});
  assert.equal(replaced.pages,4);assert.equal(s.snapshot().extract[p.id],undefined);assert.deepEqual(s.pages(p.id),[]);
  assert(s.file(p.id).equals(files[1]));assert.equal(Object.keys(s.map('paper')).length,1);
});

test('Encrypted backups deduplicate a published attachment and a standalone PDF with the same content',async t=>{
  const f=local(t),s=f.open(),p=parsePublished([journal()])[0];
  const attached=s.attachPublished(p,files[0],{pages:5,summary:'Less complete metadata.'});
  assert.equal(attached.summary,p.summary);
  const pass='synthetic-vault-password',name=path.join(f.tmp,'local.plbackup');
  assert.equal((await save(s,name,pass,true)).files,1);
  const copy=f.open();assert.equal((await restore(copy,name,pass)).files,1);
  assert.deepEqual(copy.get('paper',p.id),attached);assert(copy.file(p.id).equals(files[0]));
  s.visit(normalize({id:attached.pdfKey,title:'Local copy',pages:5},localDay()));
  assert.equal((await save(s,name,pass,true)).files,1);
  const dual=f.open();assert.equal((await restore(dual,name,pass)).files,1);
  assert(dual.file(p.id).equals(files[0]));assert(dual.file(attached.pdfKey).equals(files[0]));
  assert.equal((await save(s,name,pass,false)).files,0);
  const metadata=f.open();assert.equal((await restore(metadata,name,pass)).files,0);
  assert.equal(metadata.get('paper',p.id).pdfKey,attached.pdfKey);assert(!metadata.hasFile(p.id));
});

test('Opt-in R2 uses an encrypted content hash for published PDFs and leaves previews private',async t=>{
  const c=await environment({r2:true});t.after(()=>c.close());
  const a=await c.actor(),f=local(t),s=f.open(),other=f.open(),[p,preview]=parsePublished([journal(),conference()]);
  s.browse(preview);
  const attached=s.attachPublished(p,files[0],{pages:4});
  const name=pdfName(a.link.key,attached.pdfKey);
  await reconcile(s,a.cloud,a.link,false);assert.equal(await a.cloud.pdfHas(name),false);
  await reconcile(other,a.cloud,a.link,false);assert.equal(other.get('paper',preview.id),null);assert(!other.hasFile(p.id));
  assert.equal((await reconcile(s,a.cloud,a.link,true)).files,1);
  assert(!(await a.cloud.pdfGet(name)).includes(files[0]));
  assert.equal((await reconcile(other,a.cloud,a.link,true)).files,1);
  assert(other.file(p.id).equals(files[0]));assert.equal(other.snapshot().pdf[p.id],true);
  assert.equal((await reconcile(other,a.cloud,a.link,true)).files,0);
});

test('Publication discovery opens the last local result across restarts and only fetches again on request',async t=>{
  const f=local(t),s=f.open('cached-crossref');
  let calls=0;
  const get=async url=>{calls++;return response([url.includes('journal-article')?journal():conference()]);};
  const feed=new Published(s,get),first=await feed.read();
  assert.equal(first.origin,'live');assert.equal(calls,2);
  s.local('published:1',{papers:first.papers,updated:1});
  assert.deepEqual((await feed.read()).papers,first.papers);assert.equal(calls,2);
  f.close(s);
  const reopened=f.open('cached-crossref'),next=new Published(reopened,get);
  assert.deepEqual(await next.read(),{papers:first.papers,origin:'cache',updated:1});assert.equal(calls,2);
  const result=await next.read(true);assert.equal(result.origin,'live');assert.equal(calls,4);
  assert.equal((await next.read()).origin,'cache');assert.equal(calls,4);
  const offline=new Published(reopened,async()=>{calls++;return new Response('',{status:429});});
  const failed=await offline.read(true);assert.equal(failed.origin,'cache');assert.match(failed.error,/频繁/);
  assert.deepEqual((await offline.read()).papers,result.papers);
  assert.equal(calls,5);assert.equal(reopened.pending(),0);
});
test('A completed Crossref search with no matches is saved, a failed first search is retryable',async t=>{
  const f=local(t),s=f.open('empty-crossref');
  let calls=0;
  const feed=new Published(s,async()=>++calls===1?new Response('',{status:429}):response([]));
  const failed=await feed.read();assert.match(failed.error,/频繁/);assert.equal(feed.initial().origin,'empty');
  const empty=await feed.read();assert.equal(empty.origin,'live');assert.equal(calls,3);
  f.close(s);
  const saved=new Published(f.open('empty-crossref'),async()=>{calls++;throw Error('offline');});
  assert.deepEqual(await saved.read(),{...empty,origin:'cache'});assert.equal(calls,3);
});
