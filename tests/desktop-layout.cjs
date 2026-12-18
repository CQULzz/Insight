'use strict';
// Real desktop and SQLite, no credentials, online inference or production profiles.
// A public issue snapshot can optionally replace the entirely synthetic fixture.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Store}=require('../main/store.cjs');
const {PaperBriefs,keyFor}=require('../main/paper-brief.cjs');
const {normalize,localDay,sha}=require('../main/data.cjs');
const {launch,tmp}=require('./launch.cjs');
const profile=fs.mkdtempSync(path.join(tmp,'layout-check-'));
const sampleBrief={tldr:'先估算飞行代价，再选择探索目标，可以避免低估绕行的成本。',motivation:'直线距离无法反映障碍物造成的绕行。',
  method:'先筛出少量候选点，再规划路径并按实际代价排序。',result:'模拟测试中的飞行距离缩短了 12.5%，地图细节保持不变。',conclusion:'该结果仅用于界面回归测试，其他环境仍需验证。'};
const fixture=process.env.INSIGHT_LAYOUT_FIXTURE?JSON.parse(fs.readFileSync(process.env.INSIGHT_LAYOUT_FIXTURE,'utf8')):null;
const day=fixture?.day||'2026-12-17';
const papers=fixture?.papers||Array.from({length:15},(_,idx)=>normalize({
  id:'2612.'+String(idx+1).padStart(5,'0'),title:idx?'地面机器人地图构建与安全导航测试 '+idx:'仓库环境中的无人机探索测试',
  categories:['cs.RO'],summary:'无人机比较候选点的可行路径长度。',authors:['示例作者'],topic:idx?'ground':'explore',excerpt:true
},day));
const first=papers[0];
function seed(){
  const store=new Store(path.join(profile,'Library'));
  store.local('discoverySource','robotics:1');store.cache(day,papers);
  store.local('ai',{autoDigest:false});
  store.db.exec('CREATE TABLE IF NOT EXISTS translation_cache (hash TEXT PRIMARY KEY, zh TEXT NOT NULL, created INTEGER NOT NULL)');
  const briefs=new PaperBriefs(store,{});
  for(const p of papers){
    const title=fixture?.titles?.[p.id],brief=fixture?.briefs?.[p.id]||(!fixture&&p===first?{AI:sampleBrief,scope:'论文摘要',model:'fixture',time:Date.now()}:null);
    if(title)store.db.prepare('INSERT OR REPLACE INTO translation_cache VALUES(?,?,?)').run(sha('en-zh:online:1\0'+p.title.trim().normalize('NFC').replace(/\s+/gu,' ')),title,Date.now());
    if(brief)store.db.prepare('INSERT OR REPLACE INTO paper_briefs VALUES(?,?,?)').run(keyFor(p),JSON.stringify(brief),Date.now());
  }
  const id=randomUUID();
  store.touch(first);
  store.write('qa',id,{id,paper:first.id,title:first.title,day:localDay(),time:Date.now(),question:'这个方法能用在无人车探索上吗？',
    answer:'可以借鉴**按可行路径给候选点排序**的思路。无人车同样要绕开障碍物，直线距离也会低估行驶里程。\n\n#### 换成无人车，要改哪一步？\n\n保留候选点筛选，把飞行路径代价换成车辆行驶代价。规划时要考虑车身宽度、最小转弯半径和地面可通行性。\n\n> 例如，货架间的缝隙能让无人机穿过，却容不下车身。对车来说，沿着通道直行到下一个探索点可能更快。\n\n论文只验证了无人机。文中的里程降幅不能直接套用到无人车上，还需要用车辆实测。',
    status:'done',model:'界面测试',scope:'摘要与解读'});
  briefs.close();store.close();
}
async function run(){
  seed();
  const s=await launch({profile,width:1500,height:960,offline:true,args:['--paper='+day+'/'+first.id]});
  const {p,size,snap,app}=s;
  p.setDefaultTimeout(12000);
  const click=name=>p.getByRole('button',{name,exact:true}).first().click();
  const state=async()=>p.evaluate(()=>[...document.querySelectorAll('.library-pane,.reader,.side-panel')].filter(e=>e.offsetWidth>0).map(e=>e.classList[0]));
  const getWidth=()=>p.locator('.part .markdown').first().evaluate(e=>Math.round(e.getBoundingClientRect().width));
  const scroll=()=>p.locator('.article-scroll').evaluate(el=>el.scrollTop);
  try{
    await p.locator('.lead-card p').waitFor();
    assert.equal(await p.locator('.lead-card img,.lead-card>svg,.lead-card .lead-art').count(),0);
    assert.equal(await p.locator('.lead-card p').evaluate(el=>el.clientWidth>el.parentElement.clientWidth*.9),true);
    await p.locator('.paper-content h1 + .venue-row').waitFor();
    await p.locator('.part').last().waitFor();
    // Titles that are below the fold are translated lazily.
    await p.waitForFunction(()=>[...document.querySelectorAll('.item-title')].every(el=>
      el.getBoundingClientRect().top>=document.querySelector('.paper-list').getBoundingClientRect().bottom-2||!el.textContent.includes('正在翻译')),undefined,{timeout:80000});
    assert.deepEqual(await state(),['library-pane','reader']);
    assert.equal(await p.locator('.item-brief,.item-english,.item-authors,.source-line').count(),0);
    assert.equal(await p.locator('.result-figure').count()>=1,true);
    assert.equal(await p.locator('.part').count(),4);
    assert.equal(await p.locator('.reader-bar .read-tabs').count(),1);
    const width=await getWidth();assert.equal(width,842);
    assert.equal(await p.locator('.part-index').allInnerTexts().then(a=>a.join(' ')),'01 02 03 04');
    await snap('read');
    await click('展开论文助手');
    await p.locator('.turn .answer .markdown').waitFor();
    assert.deepEqual(await state(),['reader','side-panel']);assert.equal(await getWidth(),width);
    assert.equal(await p.locator('.turn .markdown blockquote').count(),1);
    await snap('ask');
    await p.getByLabel('向论文提问').fill('这是一条未发送的临时问题');
    await click('收起侧栏');assert.deepEqual(await state(),['library-pane','reader']);
    await click('收起文献列表');assert.deepEqual(await state(),['reader']);
    assert.equal(await getWidth(),width);await snap('focus');
    await click('展开论文助手');assert.equal(await p.getByLabel('向论文提问').inputValue(),'这是一条未发送的临时问题');
    await click('收起侧栏');assert.deepEqual(await state(),['reader']);
    await p.keyboard.press('Escape');assert.deepEqual(await state(),['library-pane','reader']);
    await size(1500,720);
    await p.locator('.article-scroll').evaluate(el=>el.scrollTop=78);
    const y=await scroll();assert(y>0);
    await click('展开论文助手');assert.equal(await scroll(),y);
    await click('收起侧栏');assert.equal(await scroll(),y);
    await p.locator('.article-scroll').evaluate(el=>el.scrollTop=0);
    const windows=[1500,1366,1170,1024,940,861,860,680,390,380];
    for(const w of windows){
      await size(w,w===1500?960:660);
      if(w<=860)await p.locator('.item.current .item-title').click();
      assert(await p.locator('.reader').isVisible());
      const check=async()=>{
        const over=await p.evaluate(()=>{
          const rows=['.reader-bar','.reader-bar>.btn','.window-keys button','.side-top','.paper-content','.side-top button','.composer','.lead-card','.venue-row','.venue-info','.doi-link','.read-tabs button','.side-panel .send','.article-scroll .analysis-list','.reading-options .popup'];
          return [...document.querySelectorAll(rows.join(','))].filter(e=>e.offsetWidth).flatMap(n=>{
            const r=n.getBoundingClientRect(),right=n.closest('.reader-bar,.side-top')&&innerWidth>860?document.querySelector('.window-keys').getBoundingClientRect().left:innerWidth;
            return r.left<-.1||r.right>innerWidth+.1||n.matches('button')&&r.right>right+.1||n.scrollWidth>n.clientWidth+2&&!n.matches('.window-keys button')?[n.className+' '+[r.left,r.right,n.scrollWidth-n.clientWidth,right].join(',')]:[];
          });
        });
        assert.deepEqual(over,[],'overlap '+w+': '+over.join(' '));
      };
      await check();
      await click('更多阅读选项');await check();await p.keyboard.press('Escape');
      if(w===1366)await snap('laptop-zh');
      if(w===390)await snap('phone-zh');
      await click('展开论文助手');await check();
      assert.equal(await p.locator('.library-pane').isVisible(),false);
      await click('收起侧栏');
      if(w<=860)await click('显示文献列表');
    }
    await size(1500,960);await p.keyboard.press('t');
    await p.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
    await snap('night');
    await click('展开论文助手');
    await size(390,760);await click('收起侧栏');assert.deepEqual(await state(),['reader']);
    await p.keyboard.press('Control+k');await p.waitForFunction(()=>document.activeElement.getAttribute('aria-label')==='搜索文献');
    assert.deepEqual(await state(),['library-pane']);
    await s.checkRenderer();
    console.log('PASS browse, focus, assistant, real scroll position and draft preserved. Width',width,'px. Light, dark, menus and navigation at',windows.join(', '));
  }catch(e){await snap('layout-failed');throw e;}
  finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(profile,{recursive:true,force:true}));
