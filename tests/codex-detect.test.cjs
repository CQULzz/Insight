'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {detectPapers,redactTurn}=require('../main/codex-detect.cjs');
const ask=(question,answer='作者根据实验数据提出了不同解释。',i=0)=>({
  question,answer,id:'turn-'+i,time:1700000000000+i*1000,model:'test-model'
});
test('Recognize arXiv links, versions, DOI punctuation and labeled links, without treating references as extra targets',()=>{
  const refs=detectPapers([
    ask('请精读 [Frontier Planning for Ground Vehicles](https://arxiv.org/abs/2403.01234v3)。','另见 arXiv:2202.12345 和 10.1234/Other.'),
    ask('Explain this paper https://dx.doi.org/10.1234/Sample(1990).','The authors discuss their findings.'),
    ask('阅读 DOI:10.48550/arXiv.2303.01234v2','本文提出了一个方法。'),
    ask('What were the key results of arXiv:1204.0101?')
  ]);
  assert.equal(refs.length,4);
  assert.deepEqual(refs[0].papers,[{title:'Frontier Planning for Ground Vehicles',arxiv:'2403.01234',doi:'',existingId:''}]);
  assert.equal(refs[1].papers[0].doi,'10.1234/sample(1990)');
  assert.equal(refs[2].papers.length,1);assert.equal(refs[2].papers[0].arxiv,'2303.01234');
  assert.equal(refs[3].papers[0].arxiv,'1204.0101');
  assert(refs.every(r=>r.confidence==='high'));
  for(const id of ['2300.12345','2313.12345','2102.1234','1204.12345','0703.0123','2302.00000','2201.00003v0']){
    const [r]=detectPapers([ask('讲讲 arXiv:'+id+' 这篇论文的结论')]);
    assert(!r.papers.some(p=>p.arxiv));assert.equal(r.confidence,'review');
  }
});
test('Match an existing record by title, DOI, or versionless identity without mutating the library',()=>{
  const library=Object.freeze([
    Object.freeze({id:'pdf-'+'b'.repeat(64),title:'Exploration with Mobile Robots',doi:'10.1234/ex.1'}),
    Object.freeze({id:'2207.07123v2',title:'Charge Transport in Thin Films'})
  ]);
  const out=detectPapers([
    ask('讲解论文《Exploration with Mobile Robots》'),
    ask('What are the main results in 10.1234/EX.1?'),
    ask('解读 https://arxiv.org/pdf/2207.07123v1.pdf')
  ],library);
  assert.deepEqual(out.map(x=>x.papers[0].existingId),[library[0].id,library[0].id,library[1].id]);
  assert.equal(out[2].papers[0].title,library[1].title);
  assert(out.every(x=>x.confidence==='high'&&x.papers.length===1));
  const clash=detectPapers([ask('请解读这篇论文《Exploration with Mobile Robots》')],[...library,{...library[0],id:'another-doc'}]);
  assert.equal(clash[0].confidence,'review');
  assert.equal(clash[0].papers[0].existingId,'');
});
test('Follow-ups stay in the same reading context and stop on conflicting references, time gaps and topic switches',()=>{
  const out=detectPapers([
    ask('请讲解 arXiv:2303.12345','文中说明，作者使用数值方法。',0),
    ask('图 2 中的横坐标是什么？','是行驶距离。',1),
    ask('为什么？','见文中图表。',2),
    ask('换个话题，怎么安装网页浏览器？','使用软件中心。',3),
    ask('继续。','好的。',4),
    ask('请分析 10.1234/mat-1','作者做了实验。',5),
    ask('解释一下图 3。','这里其实是 arXiv:2503.01234。',6),
    ask('详读 arXiv:2306.02356','作者提出了一个新模型。',7),
    ask('再详细讲讲。','好的。',50000)
  ]);
  assert.deepEqual(out.map(x=>x.turn.id),['turn-0','turn-1','turn-2','turn-5','turn-6','turn-7']);
  assert.deepEqual(out.slice(0,3).map(x=>x.papers[0].arxiv),Array(3).fill('2303.12345'));
  assert.equal(out[4].confidence,'review');assert.equal(out[4].papers.length,0);
});
test('Keep unnamed articles and ambiguous discussions for review with no fabricated references',()=>{
  const out=detectPapers([
    ask('这篇论文的主要结论是什么？','这个体系是绝缘态。'),
    ask('请比较 arXiv:2308.01234 和 10.1234/xyz 这两篇文献。'),
    ask('解读这个论文 https://www.nature.com/articles/s41586-01234', '主要贡献是高质量对照。'),
    ask('看一下这篇论文','结果可见 arXiv:2304.01234。'),
    ask('讲讲《未知环境中的多车探索》这篇论文。'),
    ask('Read Attention Is All You Need.','They replaced the recurrence.'),
    ask('[PDF] Novel Material.pdf、New Method.pdf\n两篇文章分别有哪些新意？')
  ]);
  assert.equal(out.length,7);assert(out.every(x=>x.confidence==='review'));
  assert.deepEqual(out[0].papers,[]);assert.equal(out[1].papers.length,2);assert.deepEqual(out[2].papers,[]);
  assert.equal(out[3].papers[0].arxiv,'2304.01234');
  assert.equal(out[4].papers[0].title,'未知环境中的多车探索');
  assert.equal(out[5].papers[0].title,'Attention Is All You Need');
  assert.deepEqual(out[6].papers.map(x=>x.title),['Novel Material','New Method']);
});
test('Exclude app development, file operations, writing and generic questions even if the answer has citations',()=>{
  const turns=['实现一个 arXiv 论文阅读器，自动下载论文，支持结构化解读。','帮我写论文的一段摘要。','批量导入这些文件 /tmp/papers/2409.01234.pdf。','帮我重命名论文 PDF 文件。','给我找几篇主动探索方面的文献。','压缩 E:\\Paper\\Test.pdf。','怎么登录？先检查配置密钥。','设计文献管理器的 GitHub 同步功能。',
    'Build a paper reader with Q&A features.','Write my paper on robotics.','Rename this PDF and move it to the folder.','总结一下这个月的收支。','如何求矩阵的逆？','前沿点是什么意思？'];
  for(const q of turns)assert.deepEqual(detectPapers([ask(q,'研究背景可参考这篇论文 arXiv:2304.12345。')]),[],q);
});
test('Redact secrets and local path components, retain the PDF basename and requested scientific identifiers',()=>{
  const sensitive='obscure-demo-value';
  const turn=Object.freeze(ask('分析 “C:\\Users\\Alice Smith\\Desktop\\Notes\\Model Dynamics (2007).pdf” 和 /home/local-user/papers/Wave solution.pdf。我的密码 = '+sensitive+'；账号 me@private.invalid',
    ['见 https://doi.org/10.1234/abcdef 。','Authorization: Bearer '+sensitive,'token='+sensitive,'https://example.org/test?signature='+sensitive,
      'api key : "'+sensitive+'"','验证码 143943',['-----BEGIN','PRIVATE KEY-----'].join(' '),sensitive,['-----END','PRIVATE KEY-----'].join(' '),
      'ghp_'+'a'.repeat(22),'sk-proj-'+'X'.repeat(23)].join('\n')));
  const r=redactTurn(turn);
  assert(r.redacted);assert(!JSON.stringify(r).includes(sensitive));
  assert(!/private\.invalid|local-user|Alice Smith|143943|ghp_|sk-proj-|BEGIN PRIVATE/.test(JSON.stringify(r)));
  assert.match(r.question,/Model Dynamics \(2007\).pdf/);assert.match(r.answer,/10.1234\/abcdef/);
  assert.equal(redactTurn(r).question,r.question);
  assert.equal(redactTurn(r).answer,r.answer);
  assert.equal(detectPapers([turn])[0].confidence,'review');
  const plain=ask('请阅读 https://arxiv.org/pdf/2503.12345v1.pdf');
  assert.deepEqual(redactTurn(plain),{...plain,redacted:false});
});
test('Substantive paper discussion in the response alone can be reviewed, while general answers with links stay out',()=>{
  const answer='这里需要区分极限条件和实验条件。作者在图 2 中比较了模拟结果和对照组。边界条件会影响观测的相速度，因此结论只在文中给出的范围内成立。这篇论文的预印本为 https://arxiv.org/abs/2403.01234。';
  const q='这是为什么？';
  const [r]=detectPapers([ask(q,answer)]);
  assert.equal(r.confidence,'review');
  assert.equal(r.papers[0].arxiv,'2403.01234');
  assert.deepEqual(detectPapers([ask(q,'这是一段基础概念的介绍。'.repeat(10)+'相关资料可参考 arXiv:2403.01234。')]),[]);
  assert.deepEqual(detectPapers([ask('请帮我写论文的一段摘要。',answer)]),[]);
  assert.deepEqual(detectPapers([ask('帮我开发一个阅读器软件。',answer)]),[]);
});
