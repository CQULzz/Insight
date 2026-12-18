'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {Store}=require('../main/store.cjs'),{normalize,sha}=require('../main/data.cjs');
const {launch,tmp}=require('./launch.cjs');
const profile=fs.mkdtempSync(path.join(tmp,'brief-scope-'));
const day='2026-12-16';
const publication=n=>normalize({title:n===1?'在城市中自主导航':'在仓库中自主建图',pubType:n===1?'journal':'conference',
  venue:'合成测试刊会',doi:'10.5555/synthetic.'+n,id:'pub-'+sha('10.5555/synthetic.'+n),
  summary:n===1?'This synthetic navigation study uses landmarks to find a route.':'',topic:'navigation'},day);
const [a,b]=[1,2].map(publication);
const answer={tldr:'机器人可以借助地标选择行驶路线。',motivation:'自主导航需要明确下一步的方向。',
  method:'规划器利用地标辅助选路。',result:'给出的材料没有报告实验数据。',conclusion:'地标对导航的实际帮助还要结合正文评估。'};
const second={...answer,tldr:'机器人通过识别货架来绘制仓库地图。',method:'用货架位置构建地图。'};
async function run(){
  const store=new Store(path.join(profile,'Library'));
  try{
    store.touch(a);
    store.attachPublished(b,Buffer.from('%PDF-1.4\nSynthetic test attachment\n%%EOF'),{pages:1});
    store.setPages(b.id,['A synthetic experiment builds a map by observing shelves inside a warehouse.']);
    store.saveNote(a,{text:'private note never included'});
  }finally{store.close();}
  const s=await launch({profile,width:1440,height:960,offline:true});
  const {p,app}=s;
  const calls=()=>app.evaluate(()=>globalThis.scopeTest.calls);
  const choose=paper=>p.locator('[data-paper="'+paper.id+'"] .item-title').click();
  try{
    await app.evaluate(({net},{answer,second})=>{
      const mock=globalThis.scopeTest={calls:[]};
      net.fetch=async (url,opt)=>{
        if(!url.endsWith('/v1/responses'))throw Error('Network blocked');
        const body=JSON.parse(opt.body);
        mock.calls.push({name:body.text?.format?.name,input:JSON.parse(body.input)});
        if(mock.calls.length===1)await new Promise(resolve=>{mock.resolve=resolve;});
        return Response.json({output_text:JSON.stringify(mock.calls.length===1?answer:second)});
      };
    },{answer,second});
    await p.evaluate(()=>window.paperlight.configure({apiKey:'synthetic-fake-placeholder',autoDigest:false}));
    await p.getByRole('button',{name:'文献库',exact:true}).click();
    await p.waitForTimeout(1150);assert.deepEqual(await calls(),[]);
    await choose(a);
    await p.locator('.summary-progress').filter({hasText:'正在根据论文摘要'}).waitFor();
    await choose(b);await p.getByRole('button',{name:'根据 PDF 总结',exact:true}).waitFor();
    await app.evaluate(()=>globalThis.scopeTest.resolve());
    await p.waitForTimeout(1100);
    assert.equal(await p.locator('.lead-card,.part').count(),0);
    assert.deepEqual(await calls(),[{name:'paper_brief',input:{题名:a.title,摘要:a.summary}}]);
    await p.getByRole('button',{name:'根据 PDF 总结',exact:true}).click();
    await p.locator('.lead-card p').filter({hasText:second.tldr}).waitFor();
    const trace=await calls();
    assert.equal(trace.length,2);assert.equal(trace[1].name,'paper_brief');
    assert.equal(trace[1].input.题名,b.title);assert.match(trace[1].input['PDF 相关段落'],/\[第 1 页\][\s\S]*shelves/u);
    assert(!JSON.stringify(trace).includes('private note'));
    await choose(a);await p.locator('.lead-card p').filter({hasText:answer.tldr}).waitFor();
    assert.equal((await calls()).length,2);
    const state=await p.evaluate(()=>window.paperlight.init());
    assert.deepEqual(state.lib.analysis,{});assert.deepEqual(state.lib.qa,{});
    await s.checkRenderer();
    console.log('PASS synthetic journal and conference, no passive upload, late response isolation, explicit PDF only, cache per paper');
  }finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(profile,{recursive:true,force:true}));
