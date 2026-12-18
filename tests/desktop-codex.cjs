'use strict';
// Exercises the real Electron bridge, worker thread, SQLite and renderer. No
// personal rollout files or live AI requests are involved.
const {launch,tmp}=require('./launch.cjs');
const {localDay}=require('../main/data.cjs');
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');

const base=new Date(2026,9,21,11,20).getTime();
const day=localDay(base);
const question='请精读 [Frontier Planning for Ground Vehicles](https://arxiv.org/abs/2403.01234v3)。';
const answer='这是一段模拟的论文讨论。可以从前沿点选择、建图覆盖率和路径代价三个方面理解实验。';
const other='讲讲《未知环境中的多车探索》这篇论文。';
const extra='请分析 DOI:10.1234/transport-test 这篇论文中的实验方法。';
const toLine=(type,payload,n=0)=>JSON.stringify({timestamp:new Date(base+n*60000).toISOString(),type,payload})+'\n';
function pair(question,answer,n){
  const event=(role,text,phase)=>toLine('response_item',{type:'message',role,phase,status:'completed',
    content:[{type:role==='user'?'input_text':'output_text',text}]},n);
  return toLine('turn_context',{turn_id:'synthetic-'+n,model:'gpt-example'},n)+event('user',question)+
    event('assistant','仅用于测试的进度，不应被导入','commentary')+
    toLine('response_item',{type:'function_call_output',output:'工具原文禁止传递'},n)+event('assistant',answer,'final_answer');
}
async function run(){
  const folder=fs.mkdtempSync(path.join(tmp,'isolated-codex-')),home=path.join(folder,'codex'),profile=path.join(folder,'profile');
  const log=path.join(home,'sessions','2026','10','21','rollout-reader.jsonl');
  const archived=path.join(home,'archived_sessions','rollout-theory.jsonl');
  const journal=path.join(profile,'Library','Journal',day+'.md');
  const old=process.env.CODEX_HOME;
  process.env.CODEX_HOME=home;
  let s,p;
  const by=name=>p.getByRole('button',{name,exact:true});
  const click=name=>by(name).click();
  const state=()=>p.evaluate(()=>window.paperlight.init());
  const begin=async()=>{
    s=await launch({profile,width:1440,height:960,offline:true});
    p=s.p;
    assert.equal(await s.app.evaluate(()=>process.env.CODEX_HOME),home);
    await s.app.evaluate(({net})=>{
      globalThis.codexRequests=[];
      net.fetch=async(url,opt={})=>{
        if(url!=='https://api.openai.com/v1/responses')throw Error('External traffic blocked');
        const body=JSON.parse(opt.body),fragments=JSON.parse(body.input);
        globalThis.codexRequests.push({fragments,model:body.model,store:body.store});
        return Response.json({output_text:JSON.stringify({matches:fragments.map(({number})=>({
          number,relevant:true,title:'Frontier Planning for Ground Vehicles',arxiv:'2403.01234',doi:''
        }))})});
      };
    });
    await click('阅读日志');
  };
  const close=async()=>{
    if(!s)return;
    const current=s;s=null;
    try{await current.checkRenderer();}finally{await current.app.close();}
  };
  try{
    fs.mkdirSync(path.dirname(log),{recursive:true});fs.mkdirSync(path.dirname(archived),{recursive:true});
    fs.mkdirSync(profile);
    const current=toLine('session_meta',{id:'synthetic-reader'})+pair('如何在 Ubuntu 安装浏览器？','无关的普通问答。',0)+pair(question,answer,1);
    const archivedText=toLine('session_meta',{id:'synthetic-theory'})+pair(other,'这是另一篇论文的讨论，仅用来验证未勾选的内容不会发送。',3);
    fs.writeFileSync(log,current);fs.writeFileSync(archived,archivedText);
    await begin();
    assert.equal(Object.keys((await state()).lib.qa).length,0);
    await click('同步 Codex');await p.waitForSelector('.cx-row');
    assert.equal(await p.locator('.cx-row').count(),2);
    assert.equal(await p.locator('.cx-row.checked').count(),1);
    assert(await by('GPT 辅助识别').isDisabled());
    await p.locator('.cx-row.checked .cx-brief>button').click();
    assert((await p.locator('.cx-verbatim').innerText()).includes(answer));
    assert(!/进度|禁止传递|普通问答/.test(await p.locator('.cx-modal').innerText()));
    await s.snap('codex-review');
    await p.locator('.cx-row.checked .cx-brief>button').click();
    await s.size(390,844);
    await by('导入选中').waitFor();
    const layout=await p.evaluate(()=>{
      const box=document.querySelector('.cx-modal'),r=box.querySelector('.cx-submit .primary').getBoundingClientRect();
      return [box.scrollWidth<=box.clientWidth,r.bottom<=innerHeight,r.right<=innerWidth];
    });
    assert.deepEqual(layout,[true,true,true]);
    await s.snap('codex-small');
    await click('取消');assert.equal(Object.keys((await state()).lib.qa).length,0);
    await s.size(1440,960);
    await p.evaluate(()=>window.paperlight.configure({apiKey:'synthetic-codex-no-access',model:'gpt-5-mini',autoDigest:true}));
    await click('同步 Codex');await p.waitForSelector('.cx-row.checked');
    const calls=()=>s.app.evaluate(()=>globalThis.codexRequests);
    assert.deepEqual(await calls(),[]);
    p.once('dialog',d=>d.accept());
    await click('GPT 辅助识别');
    await p.waitForFunction(()=>!document.querySelector('.cx-modal .cx-submit .primary')?.disabled&&
      !!document.querySelector('.cx-modal .cx-submit .primary'));
    const seen=await calls();assert.equal(seen.length,1);assert.equal(seen[0].model,'gpt-5-mini');assert.equal(seen[0].store,false);
    assert.deepEqual(seen[0].fragments,[{number:0,question,answer}]);
    console.log('PASS isolated active and archived rollouts, preview, narrow view, cancel, mock GPT receives only selected excerpts');
    await p.locator('.cx-row:not(.checked) .cx-brief input').check();
    await p.getByLabel('下次点击时自动导入明确匹配的问答',{exact:false}).check();
    assert(!(await p.getByLabel('将导入的问答用于自动总结和后续追问',{exact:false}).isChecked()));
    await click('导入选中');await click('查看阅读日志');
    await p.waitForFunction(()=>document.querySelectorAll('.record').length===2);
    const data=await state(),qa=Object.values(data.lib.qa);
    assert.equal(qa.length,2);assert.equal(Object.keys(data.lib.paper).length,2);
    assert(qa.every(q=>q.day===day&&q.source==='codex'&&!q.allowAI&&q.status==='done'));
    assert(qa.some(q=>q.question===question&&q.answer===answer&&q.paper==='2403.01234'&&q.time===base+60000));
    assert(qa.some(q=>q.question===other&&q.paper.startsWith('ref-')));
    assert(data.codexAuto);assert(!data.ai.scheduled.includes(day));
    assert.equal(await p.locator('.cx-private').count(),2);
    const md=fs.readFileSync(journal,'utf8');assert(md.includes(question)&&md.includes(answer)&&md.includes(other));assert(!md.includes('禁止传递'));
    await s.snap('codex-journal');
    p.once('dialog',d=>d.dismiss());await click('立即生成');
    assert.equal((await calls()).length,1);
    await p.locator('.record').filter({hasText:question}).locator('.journal-link').click();
    await p.waitForSelector('.turn');assert.equal(await p.locator('.turn .question p').first().innerText(),question);
    assert((await p.locator('.turn .answer').first().innerText()).includes(answer));
    assert(await p.locator('.library-pane').isHidden());
    assert.equal(await p.locator('.turn .ai-sign b').first().innerText(),'导入的 Codex 对话');
    await s.snap('codex-sidebar');
    await click('收起侧栏');
    await p.locator('.library-pane').waitFor();
    assert.equal(await p.locator('.item.current').getAttribute('data-paper'),'2403.01234');
    await click('展开论文助手');
    assert.equal(await p.locator('.turn .question p').first().innerText(),question);
    await click('阅读日志');await click('同步 Codex');await p.getByText('暂无新的论文问答',{exact:true}).waitFor();
    await click('完整重扫');await p.getByText('暂无新的论文问答',{exact:true}).waitFor();
    await click('按关键词补查');
    const search=p.getByLabel('补查关键词');
    await search.fill('器');assert(await by('开始补查').isDisabled());
    await search.fill('普通问答');await click('开始补查');
    await p.waitForSelector('.cx-row');assert.equal(await p.locator('.cx-row').count(),1);
    assert.equal(await p.locator('.cx-row.checked').count(),0);
    assert((await p.locator('.cx-row').innerText()).includes('Ubuntu'));
    assert.deepEqual(await calls(),seen);
    await click('返回全部候选');await p.getByText('暂无新的论文问答',{exact:true}).waitFor();
    console.log('PASS local keyword recovery, no preselection or automatic write, no network, return to normal full scan');
    await click('关闭');assert.equal(Object.keys((await state()).lib.qa).length,2);
    assert.equal(fs.readFileSync(log,'utf8'),current);assert.equal(fs.readFileSync(archived,'utf8'),archivedText);
    await p.evaluate(()=>window.paperlight.clearApi());
    await close();
    console.log('PASS manual association, local-only AI setting, journal, Markdown, sidebar, rejected summary, duplicate scans and unchanged source files');
    const appended=pair(extra,'作者比较了两组实验数据，并对测量误差进行估计。',8);
    fs.appendFileSync(log,appended);
    await begin();
    assert.equal(Object.keys((await state()).lib.qa).length,2);
    await click('同步 Codex');await p.getByText('已自动归档 1 条问答',{exact:true}).waitFor();
    await click('查看阅读日志');
    await p.waitForFunction(()=>document.querySelectorAll('.record').length===3);
    const more=Object.values((await state()).lib.qa);
    assert.equal(more.length,3);assert(more.some(q=>q.question===extra&&!q.allowAI));
    assert(fs.readFileSync(journal,'utf8').includes(extra));
    await click('同步 Codex');await click('关闭自动导入');
    await p.getByText('已启用明确匹配时自动导入',{exact:true}).waitFor({state:'detached'});
    assert.equal((await state()).codexAuto,false);
    await click('关闭');assert.deepEqual(await calls(),[]);
    assert.equal(fs.readFileSync(log,'utf8'),current+appended);
    console.log('PASS restart, no import at launch, on-click automatic append of one DOI discussion, no extra GPT traffic, setting disabled');
  }finally{
    try{await close();}
    finally{
      if(old===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=old;
      fs.rmSync(folder,{recursive:true,force:true});
    }
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
