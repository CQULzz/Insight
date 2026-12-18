'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {VenueLookup}=require('../main/venue.cjs');
const {sha}=require('../main/data.cjs');
const title='Planning for Autonomous Robot Exploration';
const id='2112.12345',doi='10.9876/robot.12';
const paper={id,title:'Private local title',summary:'Never send this text',authors:['Private Reader']};
const work=(values={})=>({type:'journal-article',DOI:doi,'container-title':['Robotics &amp; Navigation'],title:[title],
  published:{'date-parts':[[2022,11,21]]},author:[{given:'Li',family:'Zhang'},{given:'Dorothy',family:'Wu'}],...values});
const feed=(extra='',name=title)=>new Response('<feed><entry><id>http://arxiv.org/abs/'+id+'v2</id><title>'+name+'</title>'+
  '<author><name>Li Zhang</name></author><author><name>Dorothy Wu</name></author>'+extra+'</entry></feed>');
const response=message=>Response.json({status:'ok',message});
function dbFor(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());return db;
}
test('A known journal or conference renders without any network or user data changes',async t=>{
  const db=dbFor(t);let calls=0;
  const reader=new VenueLookup({db},async()=>{calls++;throw Error('Unexpected');});
  for(const pubType of ['journal','conference']){
    const p={id:'pub-'+sha(doi),published:true,pubType,venue:'Robot planning',doi,date:'2022-01-01'};
    assert.deepEqual(await reader.lookup(p,{cacheOnly:true}),{status:'found',kind:pubType,venue:'Robot planning',doi,source:'Crossref',year:'2022'});
  }
  assert.equal(calls,0);
  assert.equal(db.prepare('SELECT count(*) n FROM venue_cache').get().n,0);
});
test('arXiv ID lookup uses only the public API title and exact authors, coalesces requests and caches locally',async t=>{
  const db=dbFor(t),calls=[];
  const reader=new VenueLookup({db},async(url,options)=>{
    calls.push({url:new URL(url),options});
    return calls.length===1?feed():response({items:[work({title:['Unrelated paper']}),work()]});
  });
  assert.equal((await reader.lookup(paper,{cacheOnly:true})).status,'idle');
  const [a,b]=await Promise.all([reader.lookup(paper),reader.lookup({...paper,id:id+'v1'})]);
  assert.deepEqual(a,b);assert.deepEqual(a,{status:'found',venue:'Robotics & Navigation',year:'2022',kind:'journal',source:'Crossref',doi});
  assert.equal(calls.length,2);assert.equal(calls[0].url.href,'https://export.arxiv.org/api/query?id_list='+id);
  assert.equal(calls[1].url.origin,'https://api.crossref.org');assert.equal(calls[1].url.searchParams.get('query.title'),title);
  assert.doesNotMatch(JSON.stringify(calls),/Private|Never/);
  for(const c of calls){assert.equal(c.options.credentials,'omit');assert.equal(c.options.redirect,'error');assert.ok(c.options.signal);}
  let retries=0;
  const offline=new VenueLookup({db},async()=>{retries++;throw Error('offline');});
  assert.deepEqual(await offline.lookup(paper,{cacheOnly:true}),a);
  db.exec('UPDATE venue_cache SET created=1');
  assert.deepEqual(await offline.lookup(paper,{cacheOnly:true}),a);
  assert.deepEqual(offline.peek(paper),a);
  assert.deepEqual(await offline.lookup(paper),a);
  assert.equal(retries,0);
});
test('Local and imported discussions look up DOI only on request and never transmit local fields',async t=>{
  const db=dbFor(t),calls=[];
  const p={...paper,local:true,reference:true,id:'ref-'+sha('private'),doi,title};
  const reader=new VenueLookup({db},async url=>{calls.push(url);return response(work({type:'proceedings-article','container-title':['Autonomous Robots Conference']}));});
  assert.equal((await reader.lookup(p)).status,'idle');
  assert.equal((await reader.lookup({...p,doi:'https://wrong.invalid/'},{force:true})).status,'idle');
  assert.equal((await reader.lookup(p,{force:true})).kind,'conference');
  assert.equal((await reader.lookup(p,{cacheOnly:true})).kind,'conference');
  assert.equal((await reader.lookup({...p,title:'Different title'},{cacheOnly:true})).status,'idle');
  assert.deepEqual(calls,['https://api.crossref.org/works/'+encodeURIComponent(doi)]);
});
test('Reject unverified DOI, mismatched titles, ambiguous names, future dates and preprints',async t=>{
  const cases=[
    [work({title:['Autonomous Robot Exploration']})],
    [work({author:[{given:'Alice',family:'Zhang'}, {given:'Dorothy',family:'Wu'}]})],
    [work({author:[{given:'Leonard',family:'Zhang'},{given:'Dorothy',family:'Wu'}]})],
    [work({author:[]})],[work(),work({DOI:'10.9876/second'})],
    [work({type:'posted-content'})],[work({'container-title':['under review']})],
    [work({'published-online':{'date-parts':[[2100,1,1]]}})],[work({'update-to':[{}]})],
    [work({relation:{'is-preprint-of':[{}]}})],[work({DOI:'10.48550/arXiv.2112.12345'})]
  ];
  for(const items of cases){
    const reader=new VenueLookup({db:dbFor(t)},async url=>url.includes('export.arxiv.org')?feed():response({items}));
    assert.equal((await reader.lookup(paper)).status,'missing',JSON.stringify(items));
  }
  for(const bad of [{DOI:'10.9999/other'},{title:['Wrong DOI attached to imported document']}]){
    const reader=new VenueLookup({db:dbFor(t)},async()=>response(work(bad)));
    assert.equal((await reader.lookup({id:'pdf-'+sha('private'),local:true,title,doi},{force:true})).status,'missing');
  }
});
test('Author citation is distinct from Crossref evidence and never taken from an acceptance notice',async t=>{
  const pub='IEEE Robotics and Automation Letters, vol. 10, pp. 121-129, 2025';
  for(const ref of [pub,'Accepted in '+pub,'Submitted to '+pub,'Under review, '+pub,pub.replace('2025','2100'),'in press']){
    const reader=new VenueLookup({db:dbFor(t)},async url=>url.includes('export.arxiv.org')?
      feed('<arxiv:journal_ref>'+ref+'</arxiv:journal_ref>'):response({items:[]}));
    const r=await reader.lookup(paper);
    if(ref===pub)assert.deepEqual(r,{status:'found',source:'arXiv',kind:'journal',venue:'IEEE Robotics and Automation Letters',year:'2025',doi:''});
    else assert.equal(r.status,'missing');
  }
});
test('Reject malformed or mismatched arXiv responses, retry on request, and do not cache outages as absence',async t=>{
  for(const bad of ['<feed><entry><id>http://arxiv.org/abs/2012.00001</id></entry></feed>','<!DOCTYPE feed><feed/>','<html/>']){
    let calls=0;const reader=new VenueLookup({db:dbFor(t)},async()=>{calls++;return new Response(bad);});
    assert.equal((await reader.lookup(paper)).status,'error');assert.equal((await reader.lookup(paper)).status,'error');
    assert.equal((await reader.lookup(paper,{cacheOnly:true})).status,'idle');assert.equal(calls,1);
  }
  let calls=0;const reader=new VenueLookup({db:dbFor(t)},async()=>{calls++;return new Response(null,{status:429});});
  assert.equal((await reader.lookup(paper)).status,'error');
  assert.equal((await reader.lookup(paper,{force:true})).status,'error');assert.equal(calls,1);
});
test('arXiv DOI is authoritative for matching a published paper and the title is not sent to Crossref',async t=>{
  const calls=[];
  const reader=new VenueLookup({db:dbFor(t)},async url=>{
    calls.push(url);
    return calls.length===1?feed('<arxiv:doi>'+doi+'</arxiv:doi>'):response(work());
  });
  const r=await reader.lookup(paper);assert.equal(r.kind,'journal');assert.equal(r.doi,doi);
  assert.equal(calls[1],'https://api.crossref.org/works/'+encodeURIComponent(doi));
});
const fsdNotice='Comments: Updated to match the camera-ready version, added appendix and acknowledgement; accepted by AAAI-27';
function notice(value=fsdNotice,field='comment'){
  return '<arxiv:'+field+'>'+value+'</arxiv:'+field+'>';
}
const accepted={status:'accepted',source:'arXiv',kind:'conference',venue:'AAAI',year:'2027',doi:''};

test('FSD-VLN announcement is an acceptance, not publication, with a durable snapshot across restarts',async t=>{
  const db=dbFor(t),calls=[];
  const p={id:'2607.08359',title:'FSD-VLN: Fast-Slow Dual-System Modeling for Aerial Long-Horizon Vision-Language Navigation'};
  const reader=new VenueLookup({db},async url=>{
    calls.push(url);
    if(url.includes('export.arxiv.org'))return new Response(
      '<feed><entry><id>http://arxiv.org/abs/'+p.id+'v2</id><title>'+p.title+'</title>'+
      '<author><name>Xueke Zhu</name></author>'+notice()+'</entry></feed>');
    return response({items:[]});
  });
  const hash=sha('venue:1:'+JSON.stringify(['arxiv',p.id]));
  db.prepare('INSERT INTO venue_cache VALUES (?,?,?)').run(hash,'{"status":"missing"}',Date.now());
  assert.deepEqual(reader.peek(p),{status:'missing',stale:true});
  assert.equal(calls.length,0);
  assert.deepEqual(await reader.lookup(p),accepted);
  assert.equal(calls.length,2);
  db.exec('UPDATE venue_cache SET created=1');
  const restart=new VenueLookup({db},async url=>{calls.push(url);throw Error('No network');});
  assert.deepEqual(restart.peek(p),accepted);
  assert.deepEqual(await restart.lookup({...p,id:p.id+'v2'}),accepted);
  assert.equal(calls.length,2);
  assert.deepEqual(await restart.lookup(p,{force:true}),{...accepted,refreshFailed:true});
  assert.equal(calls.length,3);
  assert.deepEqual(restart.peek(p),accepted);
});
test('Current negative results are durable; a manual lookup can promote them to acceptance or publication',async t=>{
  const db=dbFor(t);let calls=0;
  const open=(extra,items=[])=>new VenueLookup({db},async url=>{
    calls++;
    return url.includes('export.arxiv.org')?feed(extra):response({items});
  });
  const r=open('');
  const insert=db.prepare('INSERT INTO venue_cache VALUES (?,?,?)');
  for(let i=0;i<4001;i++)insert.run(sha('previous'+i),'{"status":"missing","checkedAcceptance":true}',1);
  assert.deepEqual(await r.lookup(paper),{status:'missing'});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM venue_cache').get().n,4002);
  db.exec('UPDATE venue_cache SET created=1');
  const restart=open(notice());
  assert.deepEqual(restart.peek(paper),{status:'missing'});
  assert.deepEqual(await restart.lookup(paper),{status:'missing'});
  assert.equal(calls,2);
  assert.deepEqual(await restart.lookup(paper,{force:true}),accepted);
  assert.equal(calls,4);
  const found=await open(notice(),[work()]).lookup(paper,{force:true});
  assert.equal(found.status,'found');assert.equal(found.doi,doi);assert.equal(calls,6);
  for(const extra of ['',notice()]){
    assert.deepEqual(await open(extra).lookup(paper,{force:true}),{...found,refreshFailed:true});
    assert.deepEqual(open('').peek(paper),found);
  }
  const outage=new VenueLookup({db},async url=>{
    if(url.includes('export.arxiv.org'))return feed(notice());
    throw Error('Crossref timeout');
  });
  assert.deepEqual(await outage.lookup(paper,{force:true}),{...found,refreshFailed:true});
  assert.deepEqual(outage.peek(paper),found);
});
test('Explicit journal and conference acceptance notices are recognized only in author metadata',async t=>{
  for(const [source,venue,year,kind] of [
    [notice('Accepted by RA-L; Code: https://example.invalid/FUEL'),'RA-L','','journal'],
    [notice('Accepted for publication in IEEE Robotics and Automation Letters','journal_ref'),'IEEE Robotics and Automation Letters','','journal'],
    [notice('This work has been accepted at the 2026 IEEE/RSJ IROS.'),'IROS','2026','conference'],
    [notice("Accepted to CoRL'25 (Oral)"),'CoRL','2025','conference'],
    [notice('Accepted at ICRA 2026','journal_ref'),'ICRA','2026','conference']
  ]){
    const reader=new VenueLookup({db:dbFor(t)},async url=>url.includes('export.arxiv.org')?feed(source):response({items:[]}));
    assert.deepEqual(await reader.lookup(paper),{...accepted,venue,year,kind},source);
  }
  for(const text of [
    'Submitted to AAAI-27','Not accepted by AAAI-27','If accepted by AAAI-27','May be accepted by AAAI-27',
    'Conditionally accepted by AAAI-27','Accepted by AAAI-27; later withdrawn','Accepted by AAAI-27 workshop',
    'Accepted by the Synthetic Forum','An earlier version of this paper was accepted by AAAI-27',
    'Related work accepted by AAAI-27','References: accepted by AAAI-27','Accepted by AAAI-27; accepted at ICRA 2027',
    'Accepted by AAAI-2099','Accepted by AAAI-27?','Under review for AAAI-27','This paper cites an article accepted by AAAI-27'
  ]){
    const reader=new VenueLookup({db:dbFor(t)},async url=>url.includes('export.arxiv.org')?
      feed('<summary>Accepted by AAAI-27</summary>'+notice(text)):response({items:[]}));
    assert.deepEqual(await reader.lookup(paper),{status:'missing'},text);
  }
});
test('Public evidence outranks acceptance, and an author notice is usable even if Crossref is down',async t=>{
  const ral=notice('Accepted by RA-L; Code: https://example.invalid/FUEL');
  const reader=new VenueLookup({db:dbFor(t)},async url=>url.includes('export.arxiv.org')?feed(ral):response({items:[work()]}));
  assert.equal((await reader.lookup(paper)).status,'found');
  const cited=new VenueLookup({db:dbFor(t)},async url=>url.includes('export.arxiv.org')?
    feed(ral+notice('IEEE Robotics and Automation Letters, vol. 10, pp. 121-129, 2025','journal_ref')):response({items:[]}));
  assert.equal((await cited.lookup(paper)).status,'found');
  const fallback=new VenueLookup({db:dbFor(t)},async url=>{
    if(url.includes('export.arxiv.org'))return feed(notice());
    throw Error('Timeout');
  });
  assert.deepEqual(await fallback.lookup(paper),accepted);
  assert.deepEqual(fallback.peek(paper),accepted);
});
