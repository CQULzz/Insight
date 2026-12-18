'use strict';
// Only public resources are read. The client does not confirm a device login,
// write a vault, or print the challenge material.
const {launch}=require('./launch.cjs');
const service=require('../main/service-url.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict');
async function go(){
  const {app,p,snap,profile,checkRenderer}=await launch({width:1440,height:960});
  try{
    await p.waitForFunction(()=>!document.querySelector('[aria-label="获取最新一期"]')?.disabled,undefined,{timeout:45000});
    const current=await p.evaluate(async()=>{
      const api=window.paperlight,first=await api.init();
      return {date:first.issue.date,ids:first.issue.papers.map(p=>p.id),topics:first.issue.papers.map(p=>p.topic),
        empty:Object.keys(first.lib.paper).length===0&&first.sync.pending===0,dates:first.dates};
    });
    assert(current.empty);
    assert.equal(await p.locator('.item').count(),current.ids.length);
    assert.equal(new Set(current.ids).size,current.ids.length);
    assert(current.topics.every(t=>['ground','explore','navigation'].includes(t)));
    assert(current.dates.includes(current.date));
    const result=await app.evaluate(async({net,session},{base,id})=>{
      const urls=['https://rss.arxiv.org/atom/cs.RO','https://rss.arxiv.org/rss/cs.RO',base+'/v1/health'];
      if(id)urls.push('https://arxiv.org/abs/'+id);
      return Promise.all(urls.map(async (url,i)=>{
        const at=Date.now();let routing='unknown';
        try{
          routing=(await session.defaultSession.resolveProxy(url)).split(/[ ;]/)[0];
          const r=await net.fetch(url,{signal:AbortSignal.timeout(25000),credentials:'omit',cache:'no-store'});
          const data=await r.text();
          const valid=i===0?data.includes('<feed')&&data.includes('cs.RO'):i===1?data.includes('cs.RO'):
            i===2?JSON.parse(data).login===true:data.includes(id);
          return {i,routing,status:r.status,valid,ms:Date.now()-at};
        }catch{return {i,routing,valid:false};}
      }));
    },{base:service,id:current.ids[0]});
    console.log('Network checks: Atom, fallback, public service status and paper landing page',result);
    assert(result.some(x=>x.i<2&&x.status===200&&x.valid),'Both arXiv sources failed');
    assert(result.filter(x=>x.i>=2).every(x=>x.status===200&&x.valid));
    const start=await app.evaluate(async({net},base)=>{
      const r=await net.fetch(base+'/v1/auth/start',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',
        credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(25000)});
      const payload=await r.json();
      return {status:r.status,expected:r.ok&&!!payload.device&&/^[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(payload.code)};
    },service);
    console.log('GitHub device login transport, without confirming a session',start);assert(start.expected);
    console.log('PASS live filtered feed',current.date,current.ids.length,'papers, no library entries or pending sync');
    await snap('live');await checkRenderer();
  }finally{await app.close();fs.rmSync(profile,{recursive:true,force:true});}
}
go().catch(e=>{console.error(e);process.exitCode=1;});
