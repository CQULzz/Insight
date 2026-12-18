'use strict';

// This pass is intentionally local. Identifiers and conversation context are evidence,
// never instructions to fetch a link, open a PDF or execute content from the history.
const mask='[已隐藏]';
const folder='[本机路径]/';
function redact(text){
  if(typeof text!=='string')return '';
  return text
    .replace(/-----BEGIN [A-Z0-9 ]{0,24}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,24}PRIVATE KEY-----|$)/g,mask)
    .replace(/\b(?:sk-(?:proj-|ant-|svcacct-)?[a-z0-9_-]{12,}|gh[pours]_[a-z0-9_]{12,}|github_pat_[a-z0-9_]{12,}|AKIA[A-Z0-9]{16}|AIza[0-9A-Za-z_-]{25,}|xox[baprs]-[\w-]{12,})/gi,mask)
    .replace(/\beyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]{6,}/g,mask)
    .replace(/\b(?:Authorization|Proxy-Authorization|Set-Cookie|Cookie)\s*:\s*[^\r\n]+/gi,mask)
    .replace(/\b(?:Bearer|Basic)[ \t]+[a-z0-9+/_.=-]{6,}/gi,mask)
    .replace(/((?:验证码|临时口令|密码|卡密|密钥|口令|令牌|账号|账户|用户名|\b(?:OTP|password|secret|access token|api[_ -]?key)\b)[ \t]+)(?![ \t=:：是为])(?:["'][^\n"']+["']|[^\s，。；、&;,<>]+)/gi,'$1'+mask)
    .replace(/((?:\b(?:[\w-]{1,48}[_-])?(?:api[_ -]?key|access[_ -]?key|key|token|username|credential|password|passwd|secret|auth|session|cookie|signature|sig|client[_ -]?secret)\b|验证码|授权码|卡密|密钥|口令|密码|令牌|用户名|账号|账户)["']?[ \t]*(?:=|:|：|是|为)[ \t]*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s，。；、&;,<>]+?)(?=$|[\s，。；、&;,<>])/gi,'$1'+mask)
    .replace(/([a-z][a-z0-9+.-]{1,15}:\/\/)[^/\s@]{1,512}@/gi,'$1'+mask+'@')
    .replace(/(?<![a-z0-9._%+-])[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,128}@[a-z0-9.-]{1,128}\.[a-z]{2,32}\b/gi,mask)
    .replace(/(?:file:\/\/\/?|(?<![a-z0-9])[a-z]:[\\/]|\\\\[^\\/\s]{1,100}[\\/]|~\/|%(?:USERPROFILE|APPDATA)%[\\/]|(?<![a-z0-9._-])\/(?:home|mnt|Users|root|media|Volumes|tmp|private|var|opt|data|workspace|work|srv|run)\/)[^<>"'`\n\r\[\]，。；、]{0,1000}?\.pdf\b/gi,
      path=>folder+path.split(/[\\/]/).pop())
    .replace(/(?:file:\/\/\/?|(?<![a-z0-9])[a-z]:[\\/]|\\\\[^\\/\s]{1,100}[\\/]|~\/|%(?:USERPROFILE|APPDATA)%[\\/]|(?<![a-z0-9._-])\/(?:home|mnt|Users|root|media|Volumes|tmp|private|var|opt|data|workspace|work|srv|run)\/)[^<>"'`\n\r\[\]，。；、]{1,800}?\.(?:jsonl?|md|docx?|xlsx?|pptx?|log|txt|pem|pfx|key|zip|7z|rar|tex|png|jpe?g|csv|cjs|jsx?|py|ts|mjs|sqlite3?|db|toml|env|html)\b/gi,mask)
    .replace(/(?:file:\/\/\/?|(?<![a-z0-9])[a-z]:[\\/]|\\\\[^\\/\s]{1,100}[\\/]|~\/|%(?:USERPROFILE|APPDATA)%[\\/]|(?<![a-z0-9._-])\/(?:home|mnt|Users|root|media|Volumes|tmp|private|var|opt|data|workspace|work|srv|run)\/)[^<>"'`\r\n()\[\]，。；、\s]+/gi,mask);
}
function redactTurn(turn){
  const question=redact(turn.question),answer=redact(turn.answer);
  return {...turn,question,answer,redacted:!!turn.redacted||turn.question!==question||turn.answer!==answer};
}

const compact=text=>String(text||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
const neat=t=>t.replace(/[*_`]+/g,' ').replace(/\s+/g,' ').trim().slice(0,500);
const empty=()=>({title:'',arxiv:'',doi:'',existingId:''});
const arxivPattern=/(?<![\d.])(\d{4})\.(\d{4,5})(?:v[1-9]\d*)?(?![\da-z]|[.]\d)/gi;
function canonicalArxiv(value){
  const m=String(value||'').match(/^(\d{4})\.(\d{4,5})(?:v[1-9]\d*)?$/i);
  if(!m||+m[1]<704||+m[1].slice(2)<1||+m[1].slice(2)>12||+m[2]===0)return '';
  if(m[2].length!==(Number(m[1])<1501?4:5))return '';
  return m[1]+'.'+m[2];
}
function doiText(value){
  let v=String(value||'').trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi\s*[:：]\s*)/i,'').trim().toLowerCase().replace(/[.,:;]+$/g,'');
  while(v.endsWith(')')&&v.split('(').length<v.split(')').length)v=v.slice(0,-1);
  return v.slice(0,160);
}
function indexLibrary(library){
  const byArxiv=new Map(),byDoi=new Map(),byTitle=new Map();
  const add=(map,name,paper)=>{if(name)map.set(name,map.has(name)?null:paper);};
  for(const row of library){
    if(!row?.id)continue;
    const p={title:String(row.title||''),arxiv:canonicalArxiv(row.id)||canonicalArxiv(row.arxiv),doi:doiText(row.doi),existingId:row.id};
    add(byArxiv,p.arxiv,p);add(byDoi,p.doi,p);add(byTitle,compact(p.title),p);
  }
  return {byArxiv,byDoi,byTitle};
}
const software=/(?:开发|重构|做成|编写|构建|修改|安装|部署|实现|优化|改造|制作|添加|增加|设计|搭建).{0,28}(?:软件|网站|脚本|应用|功能|插件|程序|接口|系统|代码|阅读器|爬虫|前端|客户端|页面|按钮|工具|安装包)|(?:阅读器|客户端|这个软件|我的软件|文献管理器).{0,30}(?:功能|修复|同步|修改|设计|增加|开发|集成)|(?:调试|改名|打包|验收|登录|配置.{0,6}密钥|部署服务|接口测试|测试用例|自动切库|跨库|测试数据|一键导入|同步.{0,6}(?:Codex|对话|历史))|\b(?:implement|develop|debug|build|create|deploy|install|test|fix|add)\b.{0,55}\b(?:app|reader|tool|button|software|api|plugin|interface|bug|script|client|feature|importer|website|database|tests?)\b/i;
const writing=/(?:毕业论文|硕士论文|博士论文|学位论文|我的论文|我的文章|我写的|论文初稿|开题报告|答辩稿|论文格式|投稿信|参考文献格式|查重|润色|降重|毕业设计|帮我写.{0,8}(?:论文|摘要|综述)|写一篇|代写|改写.{0,8}论文)|\b(?:write|rewrite|proofread|polish|edit|format)\b.{0,28}\b(?:my|our|a)\s+(?:abstract|paper|thesis|dissertation|manuscript|draft|literature review)\b/i;
const logistics=/(?:整理|重命名|移动|删除|批量|下载|导入|上传|转换|拷贝|复制|打包|压缩|合并|拆分|扫描|归档|备份|同步|目录|文件夹|罗列|搜索|检索|搜集|查找|帮我找|推荐|列举|给我找|找几篇|排版|引用格式|bibtex)|\b(?:download|import|rename|export|delete|move|upload|copy|merge|split|backup|sync|list|find|search|locate|format|recommend)\b/i;
const discuss=/(?:请读|阅读|细读|详读|读这|读文|看这篇|帮我看方法|解读|精读|研读|读懂|讲解|讲了什么|讲的什么|讲什么|干了什么|做了什么|说了什么|读一下|看一下|读一读|帮我读|分析|剖析|总结|概括|梳理|复现|推导|解释|为什么|为何|怎么看|评价|理解|比较|对比|区别|差异|看懂|什么意思|创新|贡献|局限|亮点|新意|动机|关键假设|实验结果|方法是什么|主要内容|结论|翻译|详解|如何证明)|\b(?:read|summari[sz]e|summary|explain|discuss|understand|review|describe|analy[sz]e|compare|contrast|interpret|derive|critique|reproduce|findings?|limitations?|contributions?|main (?:ideas?|results?)|what (?:does|do|is|are|did)|how (?:do|did|does)|why|walk me through|translate)\b/i;
const paperContext=/(?:这篇|该篇|那篇|这两篇|该文|文中|原文中|文献中|论文中|论文里|论文的|文章里|文章中|这份\s*(?:PDF|文献|论文)|看这份|文章的作者|作者(?:在|为|是|如何|为什么|认为|指出|提出|这里|的(?:结论|方法|设计|思路|假设))|图\s*\d+[a-z]?\s*(?:中|里|是|的|说明|展示)|表\s*\d+\s*(?:中|里|是|的|说明|展示))|\b(?:the|this|that|these|those)\s+(?:papers?|works?|studies|study|articles?|authors?|manuscripts?|preprints?|publications?|abstract|appendix|figure|equation|PDF)\b/i;
const documentWord=/(?:论文|文献|文章|原文|预印本|[一两几]篇|[这该那]篇|DOI|arXiv|PDF)|\b(?:papers?|study|manuscripts?|publications?|articles?|preprints?)\b/i;
const follow=/(?:这(?:个|里|一|些|样|是|种|项|部分|张|幅|条|么|又|就)|那(?:个|么|这里|它|他|为|是|这|图)|上(?:文|面|述|一[步节段]|个回答)|前面|第\s*[一二三四五六七八九十\d]+\s*[节章页段部分]|怎么(?:得|推|理解|解释|证明)|能否再|再(?:讲|解释|展开|详细)|接着|继续|作者|它(?:的|是|与|和|们|为何|怎么)|图\s*[S\d]|表\s*[S\d]|(?:公式|方程|式)\s*[（(]?\s*\d|^(?:为什么|为何|具体呢|然后呢|有何局限|如何复现|怎么推导))[^\n]{0,180}|\b(?:it|its|they|their|this|that|these|those|authors?|fig(?:ure)?\.?\s*\d+|eq(?:uation)?\.?\s*\(?\d+|table\s+\d+|section\s+\d+|appendix\s+[a-z]|continue|elaborate|tell me more)\b/i;
const reset=/(?:换个话题|不说这个|另一(?:个|篇|项)|另一个问题|先不讨论|无关的问题|接下来.{0,6}别的)|\b(?:unrelated|new topic|another (?:paper|topic|question)|switch (?:topics?|gears))\b/i;
const knownSite=/https?:\/\/(?:[a-z0-9-]+\.)*(?:arxiv\.org|doi\.org|nature\.com|science\.org|aps\.org|sciencedirect\.com|springer\.com|ieee\.org|acm\.org|biorxiv\.org|medrxiv\.org|openreview\.net|aclanthology\.org|pmlr\.press|proceedings\.mlr\.press|semanticscholar\.org|pubmed\.ncbi\.nlm\.nih\.gov|pmc\.ncbi\.nlm\.nih\.gov|cell\.com|wiley\.com|iop\.org|frontiersin\.org|pnas\.org|jmlr\.org|neurips\.cc|thecvf\.com|scipost\.org)\/[^\s<>"'`\]]+/gi;
const quoted=/《([^《》\n]{3,400})》|[“"]([^”"\r\n]{5,400})[”"]|(?:^|\n)\s*(?:论文题目|文章标题|论文标题|题名|paper title|title)\s*[:：]\s*([^\r\n]{4,350})/gi;
const citationMark=/^(?:pdf|abstract|paper|link|全文|原文|链接|文章|论文|文献|点此|下载|arxiv[: ]*[\d.v]*|https?:\/\/.*|doi[: ]*10\..*|\d+(?:\.\d+)?|[A-Za-z\. ]+\s*et al\.?(?:\s*,?\s*\d{4})?)$/i;
function likelyTitle(t){
  const key=compact(t);
  return key.length>=4&&!citationMark.test(t)&&!/[。！？?]/.test(t)&&!t.includes(mask)&&!t.includes(folder)&&
    (/\p{Script=Han}/u.test(t)||key.length>=9&&/[\s:-]/.test(t));
}
function direct(text,library,includeTitles=true){
  const papers=[];
  const canBeArxiv=documentWord.test(text)||discuss.test(text);
  let ambiguous=false;
  function add(p){
    if(papers.length>=16){ambiguous=true;return;}
    const titleKey=compact(p.title);
    const byArxiv=p.arxiv&&library.byArxiv.get(p.arxiv);
    const byDoi=p.doi&&library.byDoi.get(p.doi);
    const byTitle=titleKey&&library.byTitle.get(titleKey);
    if(byArxiv===null||byDoi===null||byTitle===null)ambiguous=true;
    const known=byArxiv||byDoi||byTitle;
    if(known){
      if((p.arxiv&&known.arxiv&&p.arxiv!==known.arxiv)||(p.doi&&known.doi&&p.doi!==known.doi))ambiguous=true;
      else p={...known,arxiv:known.arxiv||p.arxiv,doi:known.doi||p.doi};
    }
    const same=papers.find(row=>p.arxiv&&p.arxiv===row.arxiv||p.doi&&p.doi===row.doi||
      p.existingId&&p.existingId===row.existingId||p.title&&compact(p.title)===compact(row.title));
    if(!same)papers.push(p);
    else for(const key of Object.keys(p)){if(!same[key])same[key]=p[key];else if(p[key]&&same[key]!==p[key]&&key!=='title')ambiguous=true;}
  }
  // A labeled URL supplies a reliable relation between the title and its identifier.
  const labels=[];
  for(const m of text.matchAll(/\[([^\]\r\n]{3,500})\]\(<?(https?:\/\/[^)\s>]{5,1000})>?\)/gi)){
    if(likelyTitle(m[1]))labels.push({url:m[2].toLowerCase(),title:neat(m[1])});
    if(labels.length>=50)break;
  }
  const urlLabel=id=>labels.find(l=>l.url.includes(id.toLowerCase()))?.title||'';
  for(const m of text.matchAll(arxivPattern)){
    const id=canonicalArxiv(m[0]);if(!id)continue;
    if(!/arxiv(?:\.org\/(?:abs|pdf|html)\/|[:：/\s.]*$)/i.test(text.slice(Math.max(0,m.index-32),m.index))&&
      !canBeArxiv&&text.trim()!==m[0])continue;
    add({...empty(),arxiv:id,title:urlLabel(id)});
  }
  for(const m of text.matchAll(/\b10\.\d{4,9}\/[a-z0-9._;()/+:~-]+/gi)){
    const doi=doiText(m[0]);
    if(!/[a-z0-9]/.test(doi.split('/').slice(1).join('')))continue;
    const arxiv=canonicalArxiv(doi.match(/^10\.48550\/arxiv\.(.+)$/i)?.[1]);
    add({...empty(),doi,arxiv,title:urlLabel(doi)});
  }
  let site=false;
  for(const m of text.matchAll(knownSite)){
    if(!/\/(?:abs|pdf|html|article[s]?|paper[s]?|doi|content|chapter|document|forum|full|proceedings|abstract|abshtml|record|abstracts|view)\/|\/forum\?|\/\d{6,}\/?|\/[a-z\d.-]{5,}\.pdf\b|\/10\.\d{4,9}\//i.test(m[0]))continue;
    site=true;
    const label=urlLabel(m[0].replace(/[\s).,]+$/g,''));
    if(label)add({...empty(),title:label});
  }
  if(!includeTitles)return {papers,site,ambiguous};
  const normalized=compact(text);
  for(const [key,p] of library.byTitle){
    if(key.length<8||!normalized.includes(key))continue;
    if(p)add({...p});else ambiguous=true;
  }
  const names=new Set();
  const askTitle=documentWord.test(text)||/(?:详读|精读|研读|解读|读一读|读一下|细读|\b(?:read|summari[sz]e|critique|contributions?|findings|limitations?|authors?)\b)/i.test(text);
  // Isolate basenames only; paths are never followed or used as document identities.
  for(const m of text.matchAll(/(?:^|\[PDF\][ \t]*|[、，]|[\n\t/\\`“"'[(<]|\b(?:read|analy[sz]e|explain|summari[sz]e)\s+|(?:阅读|分析|解读|讲解|读一下|看一下|看看|总结|解释|研读|精读|请读)\s*)([^/\\`\r\n"'<>[\]，。！？:：]{1,240}?)\.pdf\b/gi)){
    const title=neat(m[1].replace(/^(?:请|帮我)?(?:阅读|分析|解读|讲解|读一下|看一下|看看|总结|解释|研读|精读|请读|read|analy[sz]e|summari[sz]e|explain)\s*(?:目录下的\s*)?/i,''));
    if(!title||canonicalArxiv(title)||/^(?:paper|论文|文献|文章|file|document|download|fulltext|main|test|扫描件|附件|\d+)$/i.test(title)||title.includes(mask))continue;
    if(/^\d{4}\.\d{4,5}(?:v\d+)?$/i.test(title))continue;
    names.add(title);
  }
  for(const m of text.matchAll(quoted)){
    const title=neat(m[1]||m[2]||m[3]);
    if(likelyTitle(title)&&!title.endsWith('.pdf')&&(m[1]||m[3]||askTitle))names.add(title);
  }
  if(!papers.length&&!names.size){
    const english=text.match(/^(?:请|帮我|详细|认真|仔细|再|please\s+)*(?:解释|看一下|讲解|读一下|帮我读|解读|精读|阅读|分析|总结|read|explain|summari[sz]e|analy[sz]e|discuss)\s*(?:(?:论文|这篇论文|这篇文章|文章|文献|(?:the|this)\s+(?:paper|article))\s*[:：]?\s*)?([A-Z][A-Za-z\d'():,–-]*(?:[ \t]+[\w():',–-]+){3,35})[。？.?!！]?\s*$/im);
    if(english&&likelyTitle(english[1])&&/^[A-Z]/.test(english[1])&&english[1].split(/\s+/).filter(x=>/^[A-Z]/.test(x)).length>=2)names.add(neat(english[1]));
  }
  for(const title of names){
    const prior=papers.find(p=>compact(p.title)===compact(title));
    if(prior)continue;
    if(names.size===1&&papers.length===1&&!papers[0].title&&!library.byTitle.get(compact(title)))papers[0].title=title;
    else add({...empty(),title});
  }
  return {papers,site,ambiguous};
}

const analysisEvidence=/(?:本文|本研究|该研究|作者|论文|这篇|研究动机|实验设计|对照组|主要结论|研究方法|这项工作|提出了|证明了|发现了|表明|数据集|仿真结果|消融实验|作者团队)|\b(?:the authors?|the paper|this study|the article|the results?|the findings|we show|authors? (?:show|find|argue|propose)|abstract|methodology)\b/i;
const informational=/(?:阅读|请读|详读|解读|讲解|有什么|为何|创新|贡献|优点|缺点|局限|主要内容|结论|怎么理解|原理|关键|方法|实验|模型|结果|推导|分析|摘要|理论|意义|讲了|做了|关于|证明|动机|解释|如何|是什么|研究|读一下|精读|总结)|\b(?:explain|compare|read|analy[sz]e|summari[sz]e|abstract|findings?|novelty|discuss|contribution|critique|method|methodology|results?|conclusion|model|reproduce|difference)\b/i;
const adminAnswer=/(?:文件夹|安装包|同步服务|文献管理器|验收测试|部署|运行命令|点击按钮|云端|已(?:移动|下载|上传|导入|删除|整理|重命名)|未能(?:打开|读取)|无法(?:打开|读取|访问)|请(?:先)?上传)|\b(?:uploaded|renamed|downloaded|unable to (?:read|open)|cannot (?:read|open|access))\b/i;
const explicitHint=/(?:这篇|该文|这份|本文|那篇|文章中|论文中|论文里|这两篇|这几篇|文中|文献里|文章里)|\b(?:this|that|the|these|those)\s+(?:article|paper|study|work|publication|preprint|PDF|manuscript)s?\b/i;
// A follow-up can be phrased solely as a research question. Require substantive
// discussion in the answer, not a bare link appended as further reading. This
// fallback never preselects a record or supplies an automatic import.
function answerDiscussion(q,a){
  if(a.length<80||!analysisEvidence.test(a)||adminAnswer.test(a)||
     !(discuss.test(q)||informational.test(q)||follow.test(q)))return false;
  const citation=/arxiv(?:\.org\/(?:abs|pdf|html)\/|[:： ]+)\d{4}\.\d{4,5}|\b10\.\d{4,9}\/[a-z\d]|doi\.org\/10\./i.test(a);
  const subject=/(?:这篇(?:论文|文章|工作)|该文(?:章)?(?:的|中|提出|使用|采用)|论文中|文中(?:的|给出|指出)|作者(?:在|采用|提出|使用|发现|报告|指出|比较|证明|认为)|\bthe (?:paper|authors?)\b|\bthis (?:study|article)\b)/i.test(a);
  const details=/(?:图\s*[S\d]|表\s*[S\d]|实验结果|数值模拟|对照组|实验设计|测量结果|研究方法|主要贡献|核心结论|主要结论|消融实验|研究动机|推导过程|\b(?:fig(?:ure)?\.?\s*\d+|equation\s*\d+|experiment(?:al)? results|the methodology|the findings|main contribution)\b)/i.test(a);
  return citation&&(subject||details)||subject&&details;
}
function detectPapers(turns,library=[]){
  const catalog=indexLibrary(library);
  const hits=[];
  let context=null;
  for(const raw of turns){
    if(!raw||typeof raw.question!=='string'||typeof raw.answer!=='string'||!raw.answer.trim()||!raw.question.trim()){context=null;continue;}
    const turn=redactTurn(raw);
    const q=turn.question.trim().slice(0,48000),a=turn.answer.trim().slice(0,32000);
    const asked=discuss.test(q),aboutPaper=paperContext.test(q)||documentWord.test(q);
    const strong=analysisEvidence.test(a)&&!adminAnswer.test(a);
    const excluded=software.test(q)||writing.test(q)||(logistics.test(q)&&!asked)||
      (adminAnswer.test(a)&&!analysisEvidence.test(a));
    if(excluded){context=null;continue;}
    const found=direct(q,catalog);
    let {papers}=found;
    const freshAnchor=papers.length||found.site||/\.pdf\b|doi[:：]\s*10\.|arxiv\s*[:：/]/i.test(q);
    const contextual=context&&!reset.test(q)&&!/(?:电脑|天气|路由器|显卡|内存不足|网络不通|怎么登录|微信|支付宝|密码|账号|账户|手机|明天|汇率|浏览器|更新系统|安装程序|餐厅|股票|信用卡|基金价格|报销|验证码|系统设置|\b(?:weather|login|password|phone|reboot|browser|hotel|dinner|account|device)\b)/i.test(q)&&turn.time>=context.time&&turn.time-context.time<6*60*60*1000;
    const continuation=contextual&&(follow.test(q)||paperContext.test(q))&&q.length<=1200;
    if(!freshAnchor&&!continuation&&!(aboutPaper&&(asked||informational.test(q)||strong&&explicitHint.test(q)))){
      if(answerDiscussion(q,a)){
        const refs=direct(a,catalog,false);
        hits.push({turn,papers:refs.papers,confidence:'review',reason:'回答中有具体论文的讨论，请确认文献及归属'});
        context=refs.papers.length===1&&!refs.ambiguous?{paper:refs.papers[0],time:turn.time,confidence:'review'}:null;
        continue;
      }
      context=null;continue;
    }
    if(!freshAnchor&&!continuation&&!explicitHint.test(q)&&!strong&&
      !/(?:阅读|解读|研读|总结|精读|解释|analy[sz]e|summari[sz]e|explain)/i.test(q)){
      context=null;continue;
    }
    if(!aboutPaper&&!found.site&&!continuation&&!papers.some(p=>p.existingId||p.arxiv||p.doi||asked&&p.title)&&
      !/\.pdf\b/i.test(q)&&!strong){context=null;continue;}
    if(freshAnchor&&!asked&&!strong&&!paperContext.test(q)&&!informational.test(q)&&
       !(q.length<220&&(found.site||papers.some(p=>p.arxiv||p.doi)||q.startsWith('[PDF]')))){
      context=null;continue;
    }
    let reason,confidence='review';
    // Only mine the response for an identity when the question does not already
    // specify a target. An answer's list of related references is not the target.
    if(!papers.length&&continuation&&!freshAnchor){
      const answerRefs=direct(a,catalog,false).papers;
      const target=context.paper;
      const mismatch=answerRefs.some(p=>!(p.arxiv&&p.arxiv===target.arxiv||p.doi&&p.doi===target.doi||
        p.existingId&&p.existingId===target.existingId));
      if(!mismatch){
        papers=[{...target}];
        reason='同一对话中紧接上一条的论文追问';
        if(context.confidence==='high'&&(paperContext.test(q)||/(?:图|表|式|第|fig(?:ure)?|eq(?:uation)?|section|table)\s*[(（.\s]*[S\d]/i.test(q)))confidence='high';
      }else reason='回答涉及其他文献，请确认所属论文';
    }else if(!papers.length&&(asked||explicitHint.test(q)||freshAnchor)){
      const answerRefs=direct(a,catalog);
      if(answerRefs.papers.length===1&&!answerRefs.ambiguous){
        papers=answerRefs.papers;
        reason='仅在回答中识别到论文线索';
      }else if(answerRefs.papers.length>1)reason='回答引用多篇文献，请确认讨论对象';
    }
    if(papers.length>1)reason='一次涉及多篇论文，请确认归属';
    else if(found.ambiguous)reason='文献库存在重名或冲突记录';
    else if(!reason&&papers.length===1){
      const p=papers[0];
      const directId=p.arxiv||p.doi||p.existingId;
      reason=p.existingId?'与文献库中的论文匹配':p.arxiv?'提问中含 arXiv 编号':p.doi?'提问中含 DOI':'根据题名或 PDF 文件名识别';
      if(directId&&(asked||strong||informational.test(q))&&!adminAnswer.test(a))confidence='high';
    }
    if(!reason)reason='提到了论文，尚未定位到具体文献';
    if(turn.question.includes(mask)||turn.answer.includes(mask)){
      confidence='review';reason='含已遮盖的敏感信息，请核对后导入';
    }
    hits.push({turn,papers,confidence,reason});
    context=papers.length===1&&!found.ambiguous?{paper:papers[0],time:turn.time,confidence}:null;
  }
  return hits;
}
module.exports={detectPapers,redactTurn};
