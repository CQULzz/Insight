import React,{useState,useEffect,useRef,useMemo,useCallback} from 'react';
import {ArrowDown,ArrowLeft,ArrowRight,ArrowUp,ArrowUpRight,BookOpen,BookText,BookMarked,Bookmark,Braces,ChartNoAxesCombined,Check,ChevronDown,ChevronLeft,ChevronRight,Clipboard,Copy as CopyIcon,Drama,Ellipsis,ExternalLink,FileSearch,FileText,FlaskConical,Highlighter,Info,Lightbulb,Link,Menu,MessageSquareText,NotebookPen,Orbit as OrbitIcon,PanelLeftOpen,PanelLeftClose,PanelRightOpen,PenLine,Quote,RefreshCw,Search,Share2,Sparkles,TextSelect,Type,WholeWord,X,Target,Route,ChartSpline,Telescope,ScanText,ClipboardCopy} from 'lucide-react';
import {Rich,Markdown,ipc,lower,Button,Empty,fields,Star,Tag,Wave,Busy,Copy,Option,Popover,section,formatDay,weekday,dayNow,timeString,watchHits} from './common.jsx';
import {MetadataDialog} from './metadata.jsx';
import {SidePanel} from './sidebar.jsx';
import {Language,Pair,Status,TranslationSession,useTranslations,sentences,chineseText} from './bilingual.jsx';
import {PDFView,importFile} from './pdf.jsx';
import {PanelLeft,MessageCircleMore} from 'lucide-react';
import {createPortal} from 'react-dom';
import {BookOpenText} from 'lucide-react';
import {useVenue} from './venue.jsx';
import './article.css';

export function references(p) {
  const names=p.authors.map(a=>{
    const parts=a.trim().split(/\s+/);
    let surname=parts.pop();
    while(parts.length>1&&/^(de|del|van|von|der|la|da|di|dos|du|den|le)$/i.test(parts.at(-1)))surname=parts.pop()+' '+surname;
    const init=parts.map(part=>part.split('-').filter(Boolean).map(word=>[...word][0]+'.').join('-')).join(' ');
    return {surname,first:parts.join(' '),short:[init,surname].filter(Boolean).join(' ')};
  });
  const authors=names.length>15?names[0].short+' et al.':names.length>2?names.slice(0,-1).map(n=>n.short).join(', ')+', and '+names.at(-1).short:names.map(n=>n.short).join(' and ');
  const source=p.published?[p.venue,p.volume,p.issue&&'('+p.issue+')',p.page,p.year,'doi:'+p.doi].filter(Boolean).join(', '):p.local?[p.year,p.doi&&'doi:'+p.doi].filter(Boolean).join(', '):'arXiv:'+p.id;
  const aps=[authors,p.title.replaceAll('$',''),source].filter(Boolean).join(', ')+'.';
  const key=(names[0]?.surname||'Paper').normalize('NFD').replace(/[^\p{L}]/gu,'')+(p.year||'')+(p.title.match(/[A-Za-z]{4,}/)?.[0]||'paper').toLowerCase();
  const values={title:p.title,author:names.map(n=>[n.surname,n.first].filter(Boolean).join(', ')).join(' and '),year:p.year,doi:p.doi};
  if(p.published)Object.assign(values,{[p.pubType==='journal'?'journal':'booktitle']:p.venue,publisher:p.publisher,volume:p.volume,number:p.issue,pages:p.page,url:'https://doi.org/'+p.doi});
  else if(!p.local)Object.assign(values,{eprint:p.id,archivePrefix:'arXiv',primaryClass:p.categories[0],url:'https://arxiv.org/abs/'+p.id});
  return {aps,bib:`@${p.published?(p.pubType==='journal'?'article':'inproceedings'):'misc'}{${key},\n`+Object.entries(values).filter(([k,v])=>!!v).map(([k,v])=>`  ${k} = {${v}}`).join(',\n')+'\n}'};
}
function Citation({p,chinese}) {
  const {aps,bib}=references(p);
  return <section className="citation">
    <div><h4><Quote size={14}/>引用文献</h4><span className="spacer"/><Copy text={aps} label="复制 APS 引用">{chinese?'复制引文':'APS'}</Copy><Copy text={bib} label="复制 BibTeX">{chinese?'复制条目':'BibTeX'}</Copy></div>
    {!chinese&&<p>{aps}</p>}
  </section>;
}
const visuals=[Target,Route,ChartSpline,Telescope];
const sections=fields.map(([key,label],i)=>[key,key==='conclusion'?'结论与局限':label,visuals[i]]);

// Style percentages in simple prose without changing saved data, Markdown,
// equations, page references, or the text copied by the reader.
function ResultText({text,jump}) {
  if(!/[%％]/.test(text)||/[\n\r`*_[\]$~<>#\\|&]/.test(text)||/^(?:\s*[-+]\s|\d+[.)]\s)/.test(text))
    return <Markdown text={text} jump={jump}/>;
  return <div className="markdown"><p>{text.split(/([+−-]?\d+(?:[.,]\d+)?[ \u00a0]?[%％])/u).map((chunk,i)=>
    i%2?<strong className="result-figure" key={i}>{chunk}</strong>:chunk)}</p></div>;
}

// A small renderer mirror avoids a loading flash when revisiting a paper.
// Match the disk cache identity so editing the abstract cannot revive old text.
const recentBriefs=new Map();
function PaperSummary({p,data,goPdf,settings,toast,edit,chinese}) {
  const {reading,previewOnly,route,canSummarize,rememberBrief}=React.useContext(TranslationSession);
  const [visible,setVisible]=useState(!document.hidden);
  const briefKey=useMemo(()=>JSON.stringify([p.id,p.title,p.summary||'',p.summary?'':p.pdfKey||'']),[p.id,p.title,p.summary,p.pdfKey]);
  const [brief,setBrief]=useState(()=>recentBriefs.get(briefKey)),[checking,setChecking]=useState(!brief);
  const [pending,setPending]=useState(false),[failure,setFailure]=useState(null);
  const inFlight=useRef(false);
  const saved=data.lib.analysis[p.id],active=data.ai.active.includes(p.id);
  const hasAbstract=!!p.summary?.trim(),hasPdf=!!data.lib.extract[p.id],ready=hasAbstract||hasPdf;
  const current=saved||brief,ai=current?.AI;
  const configured=data.security.hasKey,connected=navigator.onLine;
  const error=failure?.route===route?failure.message:'';
  const auto=hasAbstract&&configured&&connected&&reading&&!previewOnly&&visible&&canSummarize!==false&&
    data.prefs.translation!=='local'&&data.prefs.autoBrief!==false&&data.prefs.reading!=='en';
  const deep=active&&!pending&&!Object.values(data.lib.qa).some(q=>q.paper===p.id&&q.status==='streaming');
  const cost=data.settings.provider==='cockpit'?'将经 Cockpit 转发给模型，消耗额度。':'将发送给所选模型，按 API 用量计费。';
  const source=hasAbstract?'论文摘要':'PDF 相关段落';

  function showBrief(result){
    setBrief(result);
    if(result?.AI?.tldr){
      recentBriefs.set(briefKey,result);
      if(recentBriefs.size>100)recentBriefs.delete(recentBriefs.keys().next().value);
      rememberBrief(p,result);
    }
  }
  useEffect(()=>{
    const changed=()=>setVisible(!document.hidden);
    document.addEventListener('visibilitychange',changed);
    return()=>document.removeEventListener('visibilitychange',changed);
  },[]);
  // Only look up previously generated summaries here. Opening a cached paper
  // never requires model access, including in original-language mode.
  useEffect(()=>{
    if(saved||brief)return;
    let disposed=false;
    setChecking(true);
    ipc.paperBrief({paper:p,cacheOnly:true}).then(result=>{
      if(!disposed)showBrief(result);
    }).catch(e=>{
      if(!disposed)setFailure({route,message:e.message});
    }).finally(()=>{if(!disposed)setChecking(false);});
    return()=>{disposed=true;};
  },[route,!!saved,!!brief]);

  async function summarize(manual) {
    if(!configured){settings('ai');return;}
    if(inFlight.current||active||!ready||(!manual&&(!auto||document.hidden||!navigator.onLine)))return;
    inFlight.current=true;
    setPending(true);setFailure(null);
    try {
      const args=manual?{paper:p,manual:true,...(!hasAbstract&&hasPdf?{usePdf:true}:{})}:{paper:p};
      const result=await ipc.paperBrief(args);
      if(!result?.AI?.tldr)throw new Error('模型没有返回完整的总结，请重试。');
      showBrief(result);
    }catch(e){setFailure({route,message:e.message});}
    finally{inFlight.current=false;setPending(false);}
  }
  useEffect(()=>{
    if(!auto||current||checking||pending||active||error)return;
    const timer=setTimeout(()=>summarize(false),700);
    return()=>clearTimeout(timer);
  },[auto,!!current,checking,pending,active,error,route]);

  async function generate() {
    if(!configured){settings('ai');return;}
    if(inFlight.current||active)return;
    inFlight.current=true;
    try{await ipc.analyze({paper:p});toast('GPT 精读已保存到文献库');}
    catch(e){toast(e.message);}
    finally{inFlight.current=false;}
  }
  const waiting=pending||(!error&&auto&&!active);
  const action=!configured?'连接模型服务':error?'重试 AI 总结':hasAbstract?'生成 AI 总结':'根据 PDF 总结';
  const explanation=ready?(hasPdf&&hasAbstract?'论文相关段落与摘要':source)+cost+'精读完成后保存到文献库。':'需要先补充摘要或打开带文字层的 PDF。';
  return <>
    {ai?.tldr&&<div className="lead-card">
      <div className="lead-label"><Sparkles size={16} fill="currentColor"/><strong>一句话读懂</strong></div>
      <p><Rich text={ai.tldr}/></p>
    </div>}
    <section className="analysis" aria-label="结构化解读">
      {deep&&<div className="analyzing"><Busy text="GPT 正在精读这篇论文…"/><button onClick={()=>ipc.stop({id:p.id})}>停止</button></div>}
      {ai?<div className="analysis-list">
        {sections.map(([key,label],index)=><section className="part" key={key}>
          <h3><span className="part-index" aria-hidden="true">{String(index+1).padStart(2,'0')}</span>{label}</h3>
          {key==='result'&&ai[key]?<ResultText text={ai[key]} jump={goPdf}/>:<Markdown text={ai[key]||'未提供此项解读。'} jump={goPdf}/>}
        </section>)}
      </div>:deep||checking?null:waiting?<div className="no-analysis summary-progress" role="status">
        <Busy text={pending?'正在根据'+source+'生成中文总结…':'正在准备 AI 总结…'}/>
        <p>{source}{cost}</p>
      </div>:p.published&&!ready?<MissingPublication/>:<div className="no-analysis" aria-live="polite">
        <div className="analysis-preview">{sections.map(([key,name,Icon])=><span key={key}><Icon size={16}/>{name}</span>)}</div>
        {ready?<><h3>{error?'AI 总结暂时不可用':!connected?'离线时没有可用的 AI 总结':!configured?'连接模型后即可生成中文总结':'用 AI 总结这篇论文'}</h3>
          {error&&<p className="summary-error" role="alert">{error}</p>}
          <p>{!connected?'联网后可生成总结。已保存的总结可以离线阅读。':source+cost}</p>
          <button className="primary" disabled={active||(!connected&&configured)} onClick={()=>summarize(true)}><Sparkles size={15}/>{action}</button></>
        :<><h3>{p.reference?'已收录 Codex 论文讨论':'需要论文摘要或可提取的正文'}</h3>
          <p>{p.reference?'在右侧论文助手查看原问答。补充论文摘要后，就能生成结构化解读。':'请先打开 PDF 提取文字。扫描件需要先进行 OCR。'}</p>
          <button className="primary" onClick={p.reference?edit:()=>goPdf()}>{p.reference?'补充论文信息':'查看 PDF 原文'}</button></>}
      </div>}
      <div className="analysis-heading">
        {current&&<small title={current.model}>{saved?'已精读 · ':''}基于{current.scope||source}生成{!chinese&&' · '+current.model}</small>}
        <div className="spacer"/>
        {!saved&&ready&&<div className="summary-action">
          <span>{data.settings.provider==='cockpit'?'消耗模型额度':'按用量计费'} · 保存到文献库</span>
          <button className="text-link" title={explanation} aria-label="GPT 精读" disabled={active||pending} onClick={generate}>
            <BookOpenText size={16}/>{hasPdf?'结合正文精读':'摘要精读'}<ChevronRight size={15}/>
          </button>
        </div>}
        <Popover label="解读选项" icon={Ellipsis} className="right-align up">{close=><>
          <Option disabled={!ready||active||pending} onClick={()=>{close();generate();}}><RefreshCw size={14}/>{saved?'重新生成解读':'用我的 GPT 解读'}</Option>
          <p className="pop-note">{explanation}</p></>}</Popover>
      </div>
    </section>
  </>;
}

function PublicationInfo({p,result,refresh,edit}){
  const {status,venue,kind,doi,year,source,updating,refreshFailed}=result;
  const local=p.local||p.reference,accepted=status==='accepted';
  const retry=!p.published&&['found','accepted','error','missing','offline'].includes(status)&&<>
    <button className={'lookup-retry'+(updating?' rotate':'')} aria-label="重新查询发表信息" disabled={updating}
      title={local?'用 DOI 重新查询 Crossref':'联网更新这篇论文的发表信息'} onClick={refresh}><RefreshCw size={14}/></button>
    {refreshFailed&&<span role="status">未能更新，已保留本机记录</span>}
  </>;
  if(status==='found'||accepted){
    const authorMarked=source==='arXiv';
    const label=kind==='conference'?(accepted?'会议已录用':'发表会议'):(accepted?'期刊已录用':'发表期刊');
    const name=accepted&&year?venue+' '+year:venue;
    const title=accepted?'查看作者在 arXiv 中的录用声明':doi?'访问出版页 · DOI '+doi:'查看作者在 arXiv 中的出版引用';
    return <div className="venue-row confirmed" aria-label="发表信息" data-status={status}>
      <span className="venue-kind">{label}</span>
      <div className="venue-info">
        {doi||authorMarked?<button className="doi-link" title={title}
          onClick={()=>ipc.link(doi?{action:'doi',doi}:{action:'abs',id:p.id.replace(/v\d+$/,'')})}>
          <span className="venue">{name}</span><ArrowUpRight size={15}/>
        </button>:<span className="venue">{name}</span>}
        {!p.published&&!accepted&&year&&<span className="venue-year">{year} 年发表</span>}
        {authorMarked&&<span title={accepted?'作者已在预印本中声明录用，尚未核实正式出版记录':'作者在预印本中填写的出版引用，尚未经出版方独立核实'}>作者标注</span>}
        {retry}
      </div>
    </div>;
  }
  const message={missing:'暂未查到录用或发表记录',error:'发表信息查询失败',loading:'正在查询发表信息…',
    offline:'本机暂无发表信息，联网后可查询',unavailable:local?(p.doi?'请核对 DOI':'缺少 DOI'):'暂无发表信息'}[status];
  return <div className="venue-row" data-status={status} aria-label="发表信息">
    <span className="venue-kind">{local?'发表信息':'预印本'}</span>
    <div className="venue-info">
      {message&&<span role="status">{message}</span>}
      {status==='unavailable'&&local&&<button className="text-link" onClick={edit}>{p.doi?'编辑 DOI':'补充 DOI'}</button>}
      {status==='idle'&&<button className="text-link" onClick={refresh}>查询发表信息</button>}
      {status==='idle'&&local&&<span>仅发送 DOI 至 Crossref</span>}
      {retry}
    </div>
  </div>;
}

function PaperContent({p,data,tab,goPdf,terms,settings,toast,edit}) {
  const [expanded,setExpanded]=useState(false);
  const [showDetails,setShowDetails]=useState(false);
  const mode=data.prefs.reading||'zh',chinese=mode==='zh';
  const details=!chinese||showDetails;
  const {result,refresh}=useVenue(p,data.issue.venueHints?.[p.id]);
  const doi=result.doi||p.doi;
  const hasDetails=p.authors.length>0||p.categories.length>0||p.venue||doi;
  useEffect(()=>{setShowDetails(false);},[mode,tab,p.id]);
  const abstract=useMemo(()=>sentences(p.summary),[p.summary]);
  // A local Codex discussion may have an arXiv identifier even though its title
  // was taken from a private conversation, not a public catalogue entry.
  const privateTitle=!p.summary?.trim()&&(p.reference||Object.values(data.lib.qa).some(q=>
    q.paper===p.id&&q.source==='codex'&&q.allowAI!==true));
  const mt=useTranslations([p.title,...(tab==='abstract'?abstract:[])],{enabled:mode!=='en',localOnly:privateTitle});
  const pair=(text,title=false)=><Pair {...{text,mode,mt,terms,title}}/>;
  const translatedTitle=chinese&&chineseText(p.title,mt.dict[p.title]);
  const longTitle=translatedTitle&&Array.from(translatedTitle).length>28;
  const listed=!chinese&&p.authors.length>6&&!expanded?p.authors.slice(0,5):p.authors;
  const date=p.datePrecision==='year'?p.year+' 年':p.datePrecision==='month'?p.year+' 年 '+Number(p.date.slice(5,7))+' 月':formatDay(p.date);
  const showTranslation=mt.pending||mt.error||(mt.local>0&&mt.online&&mt.configured);
  return <div className="article-scroll scroll" key={tab}>
    <div className="paper-content" style={{'--reading-size':(data.prefs.size||16)+'px'}}>
      <h1 className={longTitle?'long-title':undefined}>{pair(p.title,true)}</h1>
      <PublicationInfo {...{p,result,refresh,edit}}/>
      <div className="publication">
        <Tag p={p}/>
        {chinese&&hasDetails&&<><span className="divider"/>
          <button className="byline-toggle" aria-expanded={showDetails} onClick={()=>setShowDetails(v=>!v)}>
            {showDetails?'收起作者与出处':p.authors.length?p.authors.length+' 位作者':'作者与出处'}<ChevronDown size={14}/>
          </button>
        </>}
        {date&&<><span className="divider"/><span>{date}{p.published?'发表':p.local?'导入':p.announcement?.startsWith('replace')?'修订公告':p.announcement?'公告':''}</span></>}
        <span className="divider"/>
        {p.published?<div className="subject-list attach-publication"><button className="text-link" onClick={()=>goPdf()}>{data.lib.pdf[p.id]?'查看已关联 PDF':'关联 PDF'}</button></div>:p.reference?<span>历史问答</span>:p.local?<span>{p.pages} 页</span>:<button title={'在 arXiv 查看 '+p.id} onClick={()=>ipc.link({action:'abs',id:p.id})}>{chinese?'查看出处':'arXiv:'+p.id}<ArrowUpRight size={14}/></button>}
        {showTranslation&&<Status mt={mt}/>}
      </div>
      {details&&p.authors.length>0&&<p className="authors"><Rich text={listed.join(', ')} terms={terms}/>{!chinese&&p.authors.length>6&&
        <button className="text-link" onClick={()=>setExpanded(!expanded)}>{expanded?'收起':'等 '+p.authors.length+' 人'}<ChevronDown size={13} style={{transform:expanded?'rotate(180deg)':'none'}}/></button>}</p>}
      <div className="subject-list">{details&&p.categories.map(c=><span key={c} className={p.categories[0]===c?'main-cat':''}>{c}</span>)}
        {details&&chinese&&!p.local&&!p.published&&!p.reference&&<span>arXiv:{p.id}</span>}
        {details&&doi&&<span>doi:{doi}</span>}
      </div>
      {tab==='abstract'?<section className="abstract"><h2>{chinese?'中文摘要':<>原文摘要 <i>Abstract</i></>}</h2>
        {p.summary?<div className="abstract-pairs">{abstract.map((s,i)=><p key={i}>{pair(s)}</p>)}</div>:p.published?<MissingPublication/>:<Empty icon={FileText} title="未能自动定位摘要" action={<button className="primary" onClick={p.reference?edit:()=>goPdf()}>{p.reference?'补充摘要':'查看 PDF 原文'}</button>}>{p.reference?'可以补充书目信息，或在侧栏查看已归档的问答。':'可在 PDF 中选中摘要，直接向助手提问。'}</Empty>}
      </section>:<PaperSummary key={JSON.stringify([p.id,p.title,p.summary,p.pdfKey])} {...{p,data,goPdf,settings,toast,edit,chinese}}/>}
      <Citation p={p} chinese={chinese}/>
      {!p.local&&!p.published&&!p.reference&&<div className="source-links"><button onClick={()=>ipc.link({action:'abs',id:p.id})}>{chinese?'预印本页面':'arXiv'} <ExternalLink size={13}/></button>
        <button onClick={()=>ipc.link({action:'html',id:p.id})}>{chinese?'网页全文':'HTML'} <ExternalLink size={13}/></button><button onClick={()=>ipc.link({action:'pdf',id:p.id})}>{chinese?'原版文件':'PDF'} <ExternalLink size={13}/></button></div>}
      <div className="article-foot">
        <p className="disclaimer">{tab==='abstract'?'译文仅供参考，引用前请核对论文原文。':'模型总结可能有误，引用前请核对论文原文。'}</p>
        {!showTranslation&&<Status mt={mt}/>}
      </div>
    </div>
  </div>;
}

function MissingPublication(){
  return <Empty icon={FileText} title="出版方未提供摘要">点标题下的刊会名称可访问出版页，也可以关联本机 PDF 后阅读正文并生成解读。</Empty>;
}
function Attach({p,toast}){
  const [busy,wait]=useState(false);
  async function attach(){
    wait(true);
    try{
      const file=await ipc.pick();
      if(file){await importFile(file,p);toast('已关联 PDF 并加入文献库');}
    }catch(e){toast(e.message);}finally{wait(false);}
  }
  return <Empty title="关联这篇论文的 PDF" icon={FileText} action={<div className="actions">
    <button className="outline" onClick={()=>ipc.link({action:'doi',doi:p.doi})}>访问出版页 <ArrowUpRight size={14}/></button>
    <button className="primary" disabled={busy} onClick={attach}>{busy?'正在读取…':'选择本机 PDF'}</button></div>}>
    出版页可能需要机构权限。选择已有的 PDF 后，论文会加入文献库，原文默认只保存在本机。</Empty>;
}
export function Reader({p,data,toast,settings,list,move,doStar,collapse,toggleList,side,toggleSide,queries,openLog,initialTab,initialPage,initialSide,drafts,setDrafts,readerRef}) {
  const [tab,setTab]=useState(p.reference&&initialTab==='pdf'?'analysis':initialTab||(p.local?(data.lib.pdf[p.id]?'pdf':'analysis'):data.prefs.readTab||'analysis'));
  const [page,setPage]=useState(initialPage||data.lib.position[p.id]?.page||1),[showPdf,setShowPdf]=useState(tab==='pdf');
  const [go,setGo]=useState(null),[sideTab,setSideTab]=useState(initialSide||'ask');
  const [quote,setQuote]=useState(null),[selection,setSelection]=useState(null);
  const [editing,setEditing]=useState(false);
  const body=useRef(null),pop=useRef(null);
  const index=list.findIndex(x=>x.id===p.id);
  const terms=[...queries,...watchHits(p,Object.values(data.lib.watch).map(w=>w.term))];
  function goPdf(n){
    if(p.reference){toast('这是一条 Codex 文献记录，尚未附加原文。');return;}
    setShowPdf(true);setTab('pdf');
    if(Number.isInteger(n)&&n>0){setGo({page:n,at:Date.now()});setPage(n);}
  }
  function changeTab(key) {
    setSelection(null);
    if(key==='pdf')goPdf();else{setTab(key);if(!p.local)ipc.prefs({readTab:key});}
  }
  useEffect(()=>{
    if(!readerRef)return;
    readerRef.current={showTab:changeTab,goPdf,showSide:key=>{setSideTab(key);toggleSide(true);},get tab(){return tab;}};
  });
  useEffect(()=>{
    const f=e=>{
      if(pop.current?.contains(e.target))return;
      if(!body.current?.contains(e.target)||e.target.closest('button,input,select,a')){setSelection(null);return;}
      const sel=window.getSelection(),text=sel?.toString()?.trim();
      if(!text||!sel.rangeCount||!body.current.contains(sel.anchorNode)||!body.current.contains(sel.focusNode)){setSelection(null);return;}
      const rect=sel.getRangeAt(0).getBoundingClientRect();
      const from=sel.anchorNode.nodeType===1?sel.anchorNode:sel.anchorNode.parentElement;
      setSelection({text:text.slice(0,10000),page:Number(from.closest('[data-page]')?.dataset.page)||0,
        top:Math.max(65,Math.min(innerHeight-55,rect.top-44)),left:Math.max(12,Math.min(innerWidth-245,rect.x+rect.width/2-111))});
    };
    const down=e=>{if(!pop.current?.contains(e.target))setSelection(null);};
    const clear=()=>setSelection(null);
    window.addEventListener('mouseup',f);window.addEventListener('mousedown',down);
    window.addEventListener('scroll',clear,true);
    return()=>{window.removeEventListener('mouseup',f);window.removeEventListener('mousedown',down);window.removeEventListener('scroll',clear,true);};
  },[]);
  function select(which){
    if(!selection)return;
    if(which==='copy'){ipc.copy({text:selection.text});toast('已复制选段');}
    else{setQuote({text:selection.text,page:selection.page});setSideTab(which);toggleSide(true);}
    window.getSelection()?.removeAllRanges();setSelection(null);
  }
  return <>
    <section className="reader">
      <div className="reader-bar">
        <Button icon={PanelLeft} label={collapse?'显示文献列表':'收起文献列表'} onClick={toggleList} aria-expanded={!collapse}/>
        <span className="tool-divider"/>
        <div className="read-tabs" role="group" aria-label="阅读内容">
          {[['analysis','结构化解读','结构化解读'],['abstract','摘要','原文摘要'],['pdf','原文','PDF 原文']].filter(([key])=>key!=='pdf'||!p.reference).map(([key,title,label])=>
            <button key={key} className={tab===key?'on':''} aria-label={label} title={label} aria-pressed={tab===key} onClick={()=>changeTab(key)}>{title}{key==='pdf'&&data.lib.pdf[p.id]&&<i className="cached" title="已缓存到本机"/>}</button>)}
        </div>
        <span className="spacer"/>
        <Star p={p} lib={data.lib} doStar={doStar}/>
        <Popover label="更多阅读选项" icon={Ellipsis} className="right-align reading-options">{close=><>
          <div className="pager">
            <Button icon={ChevronLeft} label="上一篇 (K)" disabled={index<=0} onClick={()=>{close();move(-1);}}/>
            <span>第 {index<0?'—':index+1} 篇　共 {list.length} 篇</span>
            <Button icon={ChevronRight} label="下一篇 (J)" disabled={index<0||index===list.length-1} onClick={()=>{close();move(1);}}/>
          </div>
          <hr/>
          {tab!=='pdf'&&<div className="lang-setting">语言<Language value={data.prefs.reading} change={reading=>ipc.prefs({reading})}/></div>}
          <div className="font-adjust">字号<span className="spacer"/>
            <button aria-label="减小字号" disabled={data.prefs.size<=15} onClick={()=>ipc.prefs({size:data.prefs.size-1})}>小</button>
            <span>{data.prefs.size}</span>
            <button aria-label="增大字号" disabled={data.prefs.size>=20} onClick={()=>ipc.prefs({size:data.prefs.size+1})}>大</button>
          </div>
          <hr/>
          {p.local&&<Option onClick={()=>{setEditing(true);close();}}><PenLine size={15}/>编辑文献信息</Option>}
          {[['aps','复制引文'],['bib','复制 BibTeX']].map(([key,name])=>
            <Option key={key} onClick={()=>{ipc.copy({text:references(p)[key]});toast(name+'成功');close();}}><ClipboardCopy size={15}/>{name}</Option>)}
          {p.published&&<Option onClick={()=>{ipc.link({action:'doi',doi:p.doi});close();}}><ArrowUpRight size={15}/>访问出版页</Option>}
          {!p.local&&!p.published&&<><hr/>{[['abs','预印本页面'],['pdf','浏览器打开 PDF'],['html','网页全文']].map(([key,name])=><Option key={key} onClick={()=>{ipc.link({action:key,id:p.id});close();}}><ArrowUpRight size={15}/>{name}</Option>)}</>}
        </>}</Popover>
        {!side&&<Button icon={MessageCircleMore} className="open-assistant" label="展开论文助手" onClick={()=>toggleSide(true)}><span>论文助手</span></Button>}
      </div>
      <div className="reading-body" ref={body}>
        {p.local&&!p.reference&&!data.lib.pdf[p.id]&&tab!=='pdf'&&<p className="file-needed">这台设备还没有原文。重新导入同一份 PDF 即可关联现有记录。</p>}
        {tab!=='pdf'&&<PaperContent {...{p,data,tab,goPdf,terms,settings,toast}} edit={()=>setEditing(true)}/>}
        {showPdf&&(p.published&&!data.lib.pdf[p.id]?(tab==='pdf'&&<Attach p={p} toast={toast}/>):<PDFView size={data.prefs.size} p={p} lib={data.lib} go={go} page={page} setPage={setPage} active={tab==='pdf'}/>)}
      </div>
      {selection&&createPortal(<div className="select-tools" style={{top:selection.top,left:selection.left}} ref={pop} onMouseDown={e=>e.preventDefault()}>
        <button onClick={()=>select('ask')}><Sparkles size={14}/>提问</button>
        <button onClick={()=>select('note')}><PenLine size={14}/>摘录</button><button onClick={()=>select('copy')}><CopyIcon size={14}/>复制</button>
      </div>,document.body)}
    </section>
    {editing&&<MetadataDialog paper={p} close={()=>setEditing(false)} toast={toast}/>}
    {side&&<SidePanel {...{p,data,quote,setQuote,page,toast,settings,openLog,drafts,setDrafts}} tab={sideTab} setTab={setSideTab} close={()=>toggleSide(false)} jump={goPdf}/>}
  </>;
}


import {CodexImport} from './codex.jsx';
export function Journal({data,chosen,setDay,openPaper,toast,settings}) {
  const [query,setQuery]=useState('');
  const {lib,ai}=data;
  const turns=Object.values(lib.qa).sort((a,b)=>a.time-b.time);
  const days=[...new Set([...turns.map(q=>q.day),...Object.keys(lib.digest)])].sort().reverse();
  const current=chosen||days[0]||dayNow();
  if(!days.includes(current))days.unshift(current);
  const groups=days.map(d=>{const records=turns.filter(q=>q.day===d);return {d,records,papers:new Set(records.map(q=>q.paper)).size};});
  const found=groups.filter(g=>!query||lower([g.d,...g.records.flatMap(q=>[q.title,q.question,q.answer]),lib.digest[g.d]?.text].join(' ')).includes(lower(query)));
  const selected=found.find(g=>g.d===current)||found[0];
  const date=selected?.d||current,items=selected?.records||[],digest=lib.digest[date];
  const journalTitles=useTranslations(items.map(q=>lib.paper[q.paper]?.title||q.title).slice(0,60),{enabled:data.prefs.reading==='zh',background:true,localOnly:true});
  const journalName=q=>{
    const title=lib.paper[q.paper]?.title||q.title||q.paper;
    return data.prefs.reading==='zh'?chineseText(title,journalTitles.dict[title])||'查看关联论文':title;
  };
  const busy=ai.summarizing.includes(date),waiting=ai.scheduled.includes(date);
  const count=items.filter(q=>q.status==='done').length;
  const privateTurns=items.filter(q=>q.status==='done'&&q.source==='codex'&&!q.allowAI).length;
  const autoCount=count-privateTurns;
  async function summary(){
    if(!data.security.hasKey){settings('ai');return;}
    if(privateTurns&&!window.confirm('本次总结会将当天全部完整问答'+(data.settings.provider==='cockpit'?'经 Cockpit 转发给外部模型':'发送给 OpenAI')+'，包括 '+privateTurns+' 条未启用自动总结的 Codex 问答。授权仅限本次，会消耗额度或产生费用。继续吗？'))return;
    try{await ipc.summarize({date,includeCodex:privateTurns>0});toast('当日总结已保存');}catch(e){toast(e.message);}
  }
  return <main className="journal-layout">
    <aside className="journal-nav">
      <div className="journal-nav-header"><div className="cx-entry"><h2>阅读日志</h2><CodexImport data={data} toast={toast} onDay={d=>{setQuery('');if(d)setDay(d);}}/></div><p>按提问当天的本地日期归档</p>
        <label className="find"><Search size={16}/><input placeholder="搜索日期、论文或问答" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button onClick={()=>setQuery('')}><X size={14}/></button>}</label>
      </div>
      <div className="journal-days scroll">{found.map(({d,records,papers})=><button key={d} className={d===date?'chosen':''} onClick={()=>setDay(d)}>
        <span className="cal-block"><span>{Number(d.slice(5,7))} 月</span><b>{d.slice(8)}</b></span>
        <span><strong>{d===dayNow()?'今天':formatDay(d,false)} · {weekday(d)}</strong><small>{papers} 篇论文 · {records.length} 条问答</small></span>
        {lib.digest[d]&&<Check size={15}/>}
      </button>)}
      {!found.length&&<Empty title="未找到匹配的日志"/>}</div>
      <Button icon={BookText} onClick={()=>ipc.openJournal().catch(e=>toast(e.message))}>打开日志文件夹</Button>
    </aside>
    <div className="journal-main scroll" key={date}>
      <div className="journal-paper">
        <div className="journal-title"><div><small>阅读日志</small><h1>{formatDay(date)}<span>{weekday(date)}</span></h1></div>
          <Button className="outlined" icon={ArrowUpRight} disabled={!items.length} onClick={()=>ipc.exportLog({date}).then(ok=>ok&&toast('日志已导出')).catch(e=>toast(e.message))}>导出 Markdown</Button></div>
        {!items.length?<Empty icon={NotebookPen} title={query?'没有匹配的问答':'这里会留下你每天的阅读记录'}>在论文助手里提出第一个问题。原始问答会即时保存，每天的总结也会归档在这里。</Empty>:<>
          <div className="digest-card">
            <div className="digest-head"><Sparkles size={18}/><h2>每日总结</h2><span className="spacer"/>
              <button disabled={busy||!count} onClick={summary}>{busy?<Busy text="正在总结"/>:digest?'重新生成':'立即生成'}</button></div>
            {digest?<><Markdown text={digest.text}/><small>基于 {digest.count} 条问答 · {digest.model} · {timeString(digest.time)} 保存</small></>:!busy&&
              <p>{!count?'尚无完整回答。原始问题与已收到的文字保存在下方。':waiting?'最近一轮问答结束后，将自动生成当天总结。':!data.settings.autoDigest?'自动总结已关闭，可手动生成。':'原始问答已保存，随时可以生成总结。'}</p>}
            {privateTurns>0&&<p className="cx-notice">{privateTurns} 条 Codex 问答已排除在自动总结和后续追问之外。手动总结前会再次询问。</p>}
            {digest&&digest.count!==autoCount&&digest.count!==count&&<div className="digest-warn">有新增问答，{waiting?'总结即将更新。':'可重新生成总结。'}</div>}
            {ai.errors[date]&&<p className="inline-error">{ai.errors[date]} 原始问答已保留。</p>}
          </div>
          <div className="log-heading"><h2>原始问答 <b>{items.length}</b></h2><span>{selected.papers} 篇文献</span></div>
          {items.map(q=><article className="record" key={q.id}>
            <button className="journal-link" onClick={()=>openPaper(q.paper)}><BookOpen size={16}/><span><Rich text={journalName(q)}/></span><ArrowUpRight size={15}/></button>
            {q.source==='codex'&&!q.allowAI&&<div className="cx-private">Codex 导入 · 不自动发送给 GPT</div>}
            <LogTurn q={q} openPaper={openPaper}/>
          </article>)}
        </>}
      </div>
    </div>
  </main>;
}
function LogTurn({q,openPaper}){
  return <><div className="log-meta">{timeString(q.time)} · {q.model} · {q.scope}<span className="spacer"/><Copy text={q.question+'\n\n'+q.answer} label="复制这轮问答"/></div>
    {q.quote&&<blockquote>{q.quote}</blockquote>}
    <h3>{q.question}</h3>
    <Markdown text={q.answer} jump={n=>openPaper(q.paper,n)}/>{q.error&&<span className="inline-error">{q.error}</span>}</>;
}
