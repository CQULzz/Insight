import React,{useContext,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ChartColumn,ArrowUp,ArrowUpRight,AlignLeft,Bookmark,BookText,Bot,Check,ChevronDown,ChevronLeft,ChevronRight,ChevronsUpDown,Cloud,CloudCheck,CloudOff,CloudUpload,Command,Compass,ExternalLink,FilePlus2,FileText,Folder,Highlighter,History,Info,Library,Lightbulb,ListFilter,LoaderCircle,Minus,NotebookPen,PanelLeft,PenLine,Plus,Quote,RefreshCw,Search,Send,Settings,SlidersHorizontal,Sparkles,Square,SquareStop,Trash2,X,CalendarDays,BookOpen,MessageSquare,MessagesSquare,Expand,Copy as Duplicate,Download,ScrollText,Pencil,Settings2,FileSearch,ScanText,ArrowDownUp,BookMarked,PanelRightClose} from 'lucide-react';
import {ipc,Rich,Markdown,Button,Busy,Empty,Copy,Popover,Option,Tag,Star,Orbit,formatDay,dayNow,weekday,timeString,section,topics,watchHits,lower} from './common.jsx';

import {TranslationSession,useTranslations,chineseText} from './bilingual.jsx';

import {LibraryBig,FilePlus,UserRound} from 'lucide-react';
import './shelf.css';

function syncStatus(sync={}){
  if(sync.error)return {icon:CloudOff,text:'同步异常',hint:sync.error,warn:true};
  if(sync.working)return {icon:RefreshCw,text:'同步中'};
  if(!sync.connected)return {icon:Cloud,text:sync.connecting?'等待授权':'登录同步'};
  if(sync.capacity?.full)return {icon:CloudOff,text:'云端已满',warn:true};
  if(sync.capacity?.last)return {icon:CloudUpload,text:'最后分库',hint:'正在使用最后一个分库',warn:true};
  if(sync.pending||!sync.last)return {icon:CloudUpload,text:'待同步'};
  return {icon:CloudCheck,text:'已同步'};
}
export function Top({mode,setMode,onImport,settings,sync,loading}) {
  const status=syncStatus(sync);
  const account=sync.connected&&sync.user?Array.from(sync.user)[0].toUpperCase():'';
  return <header className="topbar">
    <div className="brand drag"><img src="logo.svg" alt=""/><span>见微</span></div>
    <nav aria-label="工作区">
      {[[Compass,'discover','发现'],[LibraryBig,'library','文献库'],[NotebookPen,'journal','阅读日志']].map(([Icon,key,label])=>
        <button key={key} className={mode===key?'on':''} onClick={()=>setMode(key)} aria-current={mode===key?'page':undefined}><Icon size={22}/>{label}</button>)}
      <div className="nav-divider"/>
      <button className="import" aria-label="导入 PDF" title="导入 PDF (Ctrl+O)" onClick={onImport} disabled={loading}>{loading?<LoaderCircle size={22} className="spin"/>:<FilePlus size={22}/>}<span>导入文献</span></button>
    </nav>
    <div className="spacer drag"/>
    <div className="rail-actions">
      <Button className="gear" label="设置 (Ctrl+,)" icon={Settings} onClick={()=>settings('ai')}/>
      <button className={'sync-button'+(status.warn?' warn':'')} aria-label="账号与同步" title={[sync.user,status.hint||status.text].filter(Boolean).join(' · ')} onClick={()=>settings('sync')}>
        {account||<UserRound size={18}/>}{(status.warn||sync.working)&&<i className={status.warn?'warning':'spinning'}/>}
      </button>
    </div>
  </header>;
}
export function LibraryPane({mode,issue,venueArchive,dates,chooseDate,loading,refresh,list,total,lib,words,active,choose,doStar,change,filters,showSettings,prefs,searchEl,overview,source,changeSource,translated,briefTitles,sync}) {
  const {query,filter,topic,sort}=filters;
  const published=source==='published'&&mode==='discover';
  const library=mode==='library',index=dates.indexOf(issue.date);
  const watched=useMemo(()=>total.filter(p=>watchHits(p,words).length).length,[total,words]);
  const counts=useMemo(()=>{const map={};for(const p of total){const t=section(p).key;map[t]=(map[t]||0)+1;}return map;},[total]);
  const terms=query.trim().split(/\s+/).filter(Boolean);
  const listEl=useRef(null);
  const {listVisible}=useContext(TranslationSession);
  const [seen,setSeen]=useState([]);
  const ids=JSON.stringify(list.map(p=>p.id));
  const chinese=prefs.reading==='zh'&&prefs.lang!=='en';
  const translateList=listVisible&&prefs.lang!=='en'&&prefs.reading!=='en';
  useEffect(()=>{
    const root=listEl.current;
    if(!root||!translateList){setSeen([]);return;}
    const visible=new Set();
    const observer=new IntersectionObserver(changes=>{
      for(const entry of changes){
        const id=entry.target.dataset.paper;
        if(entry.isIntersecting&&entry.intersectionRect.height>0)visible.add(id);
        else visible.delete(id);
      }
      setSeen([...visible]);
    },{root});
    root.querySelectorAll('[data-paper]').forEach(el=>observer.observe(el));
    return()=>observer.disconnect();
  },[ids,translateList]);
  // Only the public items currently visible in Discovery can start background
  // model calls. Private shelf titles stay on-device, including cache misses.
  const publicEntries=useMemo(()=>new Map(issue.papers.map(p=>[p.id,p])),[issue.papers]);
  const visible=list.filter(p=>seen.includes(p.id)).slice(0,12)
    .map(p=>library?p:publicEntries.get(p.id)).filter(Boolean);
  const previews=useTranslations(visible.map(p=>p.title),
    {enabled:translateList,background:true,cacheOnly:library&&!chinese,localOnly:library});
  const display={...previews.dict,...translated};
  useEffect(()=>{
    const el=listEl.current?.querySelector('.current');
    if(el)el.scrollIntoView({block:'nearest'});
  },[active?.id,mode]);
  useEffect(()=>{if(listEl.current)listEl.current.scrollTop=0;},[topic,sort,query,filter,issue.date,source,filters.pubType]);
  const label=library?'我的文献':'探索与导航';
  const groups=library?[['all','全部'],['star','收藏'],['local','导入'],['notes','笔记']]:[['all','全部'],['watch','关注'],['unread','未读']];
  const bit=issue.origin;
  const sortOptions=library?[['recent','最近阅读'],['topic','按领域'],['watch','关注优先'],['id',published?'按出版日期':'按编号']]:[['feed','相关度优先'],['watch','关注优先'],['topic','按领域'],['id',published?'按出版日期':'按编号']];
  const types=[['all','全部类型'],['journal','期刊'],['conference','会议']];
  const publication=filters.pubType||'all';
  const status=syncStatus(sync),SyncIcon=status.icon;
  const sourceName=published?'Crossref':'arXiv cs.RO';
  const cache=({live:'已存本机',cache:'本地缓存',empty:loading?'正在更新':'暂无缓存',unavailable:'网络不可用',missing:'无数据'})[bit]||'查看数据源';
  const selectedFilter=groups.find(([k])=>k===filter)?.[1];
  const menuLabel=[filter!=='all'&&selectedFilter,topics.find(t=>t.key===topic)?.name,publication!=='all'&&types.find(([k])=>k===publication)?.[1]].filter(Boolean).join(' · ');
  const listView=prefs.lang==='en'?'en':prefs.listBrief?'brief':'zh';
  const reset=()=>change({query:'',topic:'all',filter:'all',pubType:'all'});
  return <aside className="library-pane" aria-label={label}>
    <div className="list-top">
      <div className="list-heading">
        <h2>{label}<small>{total.length}</small></h2>
        {!library&&<div className="actions">
          <Button icon={ChartColumn} label="当期概览" onClick={overview} disabled={!total.length}/>
          <Button icon={RefreshCw} label={published?'刷新正式发表论文':'获取最新一期'} className={loading?'rotate':''} onClick={refresh} disabled={loading}/>
        </div>}
      </div>
      <label className="find"><Search size={17}/><input ref={searchEl} placeholder={library?'搜索论文、笔记和问答':published?'搜索标题、作者、刊会名或 DOI':'搜索本期论文'} aria-label="搜索文献" value={query} onChange={e=>change({query:e.target.value})}/>
        {query?<button title="清空" onClick={()=>change({query:''})}><X size={14}/></button>:<kbd>Ctrl K</kbd>}</label>
      <div className={'filters'+(library?' library-groups':'')}>
        {library?groups.map(([k,name])=><button key={k} onClick={()=>change({filter:k})} aria-pressed={filter===k} className={filter===k?'selected':''}>{name}</button>):<>
          <Popover label="论文来源" className="shelf-source" trigger={<>{published?'正式发表':'预印本'}<ChevronDown size={14}/></>}>{close=><>
            <h4>论文来源</h4>
            {[['arxiv','arXiv 预印本'],['published','正式发表']].map(([k,name])=><Option key={k} selected={source===k} onClick={()=>{changeSource(k);close();}}>{name}</Option>)}
            {!published&&issue.papers.length>0&&<><hr/><button className="opt" title="只补查缺少的公开发表记录，不下载 PDF 或调用 AI"
              onClick={()=>venueArchive.save(issue)}>
              {venueArchive.progress?<><SquareStop size={15}/>停止保存 {venueArchive.progress.finished}/{venueArchive.progress.total}</>:<><Download size={15}/>保存本期发表信息</>}
            </button></>}
            <hr/><button className="opt source-link" onClick={()=>{ipc.link({action:published?'crossref':'upstream'});close();}} title="查看数据源">{cache} · {sourceName}<ArrowUpRight size={14}/></button>
            <p className="discovery-note">无人车探索优先 · 仅浏览不会入库</p>
          </>}</Popover>
          <i className="shelf-divider"/>
          {published?<Popover label="发表类型" className="shelf-pubs" trigger={<>{types.find(([k])=>k===publication)?.[1]}<ChevronDown size={14}/></>}>{close=><div className="pub-filters">
            {types.map(([k,name])=><Option key={k} tail={k==='all'?total.length:total.filter(p=>p.pubType===k).length} selected={publication===k} onClick={()=>{change({pubType:k});close();}}>{name}</Option>)}
            <p className="pop-note">{loading?'更新中':issue.updated?new Date(issue.updated).toLocaleString('zh-CN')+' 更新':'暂无缓存'}</p>
          </div>}</Popover>:<div className="date-row">
            <Popover label="选择日期" className="calendar" trigger={<>{formatDay(issue.date,false)||'选择日期'}<ChevronDown size={14}/></>}>{close=>{
              const openDate=d=>{chooseDate(d);close();};
              return <>
                <div className="date-nav"><h4>本机已收取的公告</h4><span className="spacer"/>
                  <Button label="前一期" icon={ChevronLeft} disabled={loading||index<0||index>=dates.length-1} onClick={()=>openDate(dates[index+1])}/>
                  <Button label="后一期" icon={ChevronRight} disabled={loading||index<=0} onClick={()=>openDate(dates[index-1])}/>
                </div>
                <input aria-label="跳转到日期" className="specific-date" type="date" defaultValue={issue.date} onChange={e=>{if(e.target.value)openDate(e.target.value);}}/>
                <div className="date-scroll">{dates.map(d=><Option key={d} selected={d===issue.date} tail={weekday(d)} onClick={()=>openDate(d)}>{formatDay(d)}</Option>)}</div>
              </>;
            }}</Popover>
          </div>}
        </>}
        <div className="spacer"/>
        <Popover icon={SlidersHorizontal} label="筛选研究领域" className="right-align topics" active={topic!=='all'||!library&&filter!=='all'} trigger="筛选">{close=><>
          {!library&&<><h4>阅读状态</h4>{groups.map(([k,name])=><Option key={k} selected={filter===k} tail={k==='watch'?watched:null} onClick={()=>{change({filter:k});close();}}>{name}</Option>)}<hr/></>}
          <h4>研究领域</h4><Option selected={topic==='all'} onClick={()=>{change({topic:'all'});close();}}>全部领域</Option>
          {topics.filter(t=>counts[t.key]).map(t=><Option key={t.key} tail={counts[t.key]} selected={topic===t.key} onClick={()=>{change({topic:t.key});close();}}>{t.name}</Option>)}
          <hr/><button className="opt" onClick={()=>{showSettings('watch');close();}}><Settings2 size={15}/>关注词</button>
        </>}</Popover>
      </div>
    </div>
    {(menuLabel||query)&&<div className="filter-detail"><span>{menuLabel||'检索结果'} · {list.length} 篇</span><button onClick={reset}>清除筛选 <X size={12}/></button></div>}
    <div className={'paper-list scroll '+(chinese?'zh-list ':'')+(prefs.density==='compact'?'dense':'')} ref={listEl}>
      {list.map((p,index)=>{
        const selected=p.id===active?.id,focus=watchHits(p,words),read=!!lib.visit[p.id];
        const chineseTitle=chinese?chineseText(p.title,display[p.title]):'';
        const shownTitle=chinese?(chineseTitle||((previews.error||!previews.pending&&seen.includes(p.id))?'中文题名暂不可用':'正在翻译题名…')):(display[p.title]||p.title);
        const detail=p.published?[p.year,p.pubType==='journal'?'期刊':'会议'].filter(Boolean).join(' · '):p.local?(p.pages?p.pages+' 页':'本地导入'):
          !p.reference&&(!chinese||!chineseTitle||terms.some(t=>p.id.includes(t)))?p.id:p.authors.length?p.authors.length+' 位作者':'';
        const synopsis=prefs.listBrief&&prefs.lang!=='en'&&prefs.density!=='compact'&&(lib.analysis[p.id]?.AI?.tldr||briefTitles[p.id]);
        const header=sort==='topic'&&(index===0||section(list[index-1]).key!==section(p).key);
        return <React.Fragment key={p.id}>{header&&<div className="topic-heading"><i style={{background:section(p).color}}/>{section(p).name}<span>{list.filter(i=>section(i)===section(p)).length}</span></div>}<article className={'item'+(selected?' current':'')+(read?' seen':'')} key={p.id} data-paper={p.id} onClick={()=>choose(p)}>
          <button className="item-title" aria-current={selected||undefined} title={shownTitle}><Rich text={shownTitle} terms={[...terms,...focus]}/></button>
          {!chinese&&prefs.lang!=='en'&&prefs.reading==='dual'&&display[p.title]&&display[p.title]!==p.title&&<div className="item-english"><Rich text={p.title} terms={terms}/></div>}
          {p.published?<div className="item-authors item-venue" title={p.venue}><Rich text={p.venue} terms={terms}/></div>:
            !chinese&&<div className="item-authors"><Rich text={p.authors.slice(0,3).join(', ')+(p.authors.length>3?' 等 '+p.authors.length+' 人':'')||'本地导入'} terms={terms}/></div>}
          <div className="item-meta">
            <span className="topic">{section(p).name}</span>
            {detail&&<><i className="meta-dot"/><span className="shelf-detail"><Rich text={detail} terms={terms}/></span></>}
            {!chinese&&p.announcement?.startsWith('replace')&&<span className="edition">修订</span>}
            {focus.length>0&&<span className="match">关注</span>}
            <span className="spacer"/><Star p={p} lib={lib} doStar={doStar} compact/>
          </div>
          {synopsis&&<p className="item-brief"><Rich text={synopsis} terms={terms}/></p>}
        </article></React.Fragment>;
      })}
      {!list.length&&<Empty icon={library?BookMarked:FileSearch} title={library&&!total.length?'从第一篇文献开始':bit==='empty'?(loading?'正在更新文献':'尚无本地缓存'):bit==='missing'?'这个日期没有缓存':bit==='unavailable'?'未能取得当日数据':!total.length?'本期暂无相关论文':'没有匹配的论文'}
        action={library&&!total.length?null:<button className="text-link" onClick={()=>{change({query:'',topic:'all',filter:'all',pubType:'all'});if(!total.length)refresh();}}>{total.length?'查看全部':bit==='empty'?'重新获取':'返回最新一期'}</button>}>{library&&!total.length?'导入 PDF 或 Codex 讨论，或在发现页收藏论文。':!total.length?published?'可刷新正式发表论文，或切换到预印本。':(['live','cache'].includes(bit)?'当天没有符合探索或导航条件的论文。':'请检查网络或选择已收取的公告日期。'):'试试调整关键词或筛选条件。'}</Empty>}
    </div>
    <div className="list-foot">
      <button className={'shelf-sync'+(status.warn?' warn':'')} onClick={()=>showSettings('sync')} title={status.hint||'账号与同步'}>
        <SyncIcon size={16} className={sync.working?'spin':status.text==='已同步'?'synced':''}/>{status.text}
      </button>
      <Popover label="排序与显示" icon={ListFilter} className="right-align up shelf-sort" trigger={sortOptions.find(([k])=>k===sort)?.[1]||'排序与显示'}>{close=><>
        <h4>排序</h4>{sortOptions.map(([key,text])=><Option key={key} selected={sort===key} onClick={()=>{change({sort:key});close();}}>{text}</Option>)}
        <hr/><h4>列表内容</h4>{[['zh','跟随阅读语言'],['brief','显示 AI 速览'],['en','仅显示原题']].map(([key,text])=><Option key={key} selected={listView===key} onClick={()=>{ipc.prefs({lang:key==='en'?'en':'zh',listBrief:key==='brief'});close();}}>{text}</Option>)}
        <hr/><Option selected={prefs.density==='compact'} onClick={()=>{ipc.prefs({density:prefs.density==='compact'?'comfortable':'compact'});close();}}>紧凑模式</Option>
      </>}</Popover>
    </div>
  </aside>;
}

import './assistant.css';

function PromptList({ask,isPdf}) {
  const suggestions=[
    [Lightbulb,'这篇论文的核心贡献是什么？'],
    [ScanText,'逐步解释作者的研究方法'],
    [FileSearch,'结论有哪些前提和局限？']
  ];
  return <div className="chat-start">
    <Orbit/><h3>从这篇论文开始</h3>
    <p>{isPdf?'结合 PDF 相关段落回答，附原文页码。':'围绕当前文献提问，也可以选中文字追问。'}</p>
    <div className="prompts">{suggestions.map(([Icon,t])=><button key={t} onClick={()=>ask(t)}><Icon size={16}/>{t}<ArrowUpRight size={15}/></button>)}</div>
  </div>;
}
export function Turn({q,jump,retry,toNote,archive=false}) {
  const status=q.status;
  const imported=q.source==='codex';
  const details=[q.model,q.scope,timeString(q.time)].filter(Boolean).join(' · ');
  return <div className={'turn'+(archive?' wide':'')} data-turn={q.id}>
    <div className="question">{q.quote&&<blockquote>{q.quote}</blockquote>}<p>{q.question}</p></div>
    <div className="answer">
      <div className="ai-sign" title={details}>
        {imported?<MessageSquare size={18}/>:<img width="23" height="23" src="logo.svg" alt=""/>}
        <b>{imported?'导入的 Codex 对话':'见微助手'}</b>
        <span>{timeString(q.time)}</span>
      </div>
      {q.answer?<Markdown text={q.answer} jump={jump}/>:status==='streaming'?<Busy text="正在阅读相关材料…"/>:null}
      {status==='streaming'&&q.answer&&<span className="typing"/>}
      {q.error&&<div className="inline-error">{q.error}{retry&&<button onClick={()=>retry(q)}>重试</button>}</div>}
      {status!=='streaming'&&<div className="turn-tools">
        <Copy label="复制本轮问答" text={q.question+'\n\n'+q.answer}/>
        {toNote&&q.answer&&<Button icon={NotebookPen} label="将回答添加到笔记草稿" onClick={()=>toNote(q)}/>}
        <div className="spacer"/>
        <span className="turn-scope" title={details}>{q.scope}</span>
        {status==='done'&&<span className="turn-saved"><Check size={14}/>{imported?'已导入':'已自动保存'}</span>}
      </div>}
    </div>
  </div>;
}
function Notes({p,notes,selected,draft,editing,update,toast,jump}) {
  const [confirm,setConfirm]=useState(null),[saving,setSaving]=useState(false);
  const input=useRef(null);
  useEffect(()=>{if(selected?.text)input.current?.focus();},[selected]);
  function reset(){update({text:'',quote:null,editing:null});}
  async function save(){
    if(saving||(!draft.trim()&&!selected))return;
    setSaving(true);
    try{
      await ipc.note({paper:p,id:editing,text:draft,quote:selected?.text||'',page:selected?.page||0});
      reset();toast('笔记已保存');
    }catch(e){toast(e.message);}finally{setSaving(false);}
  }
  function edit(n){
    if(saving||editing===n.id)return;
    if(draft.trim()||selected||editing){toast('请先保存或取消当前笔记，再编辑其他笔记。');return;}
    update({text:n.text,editing:n.id,quote:n.quote?{text:n.quote,page:n.page}:null});
    input.current?.focus();
  }
  async function remove(n){
    try{
      await ipc.deleteNote({id:n.id});
      setConfirm(null);
      if(editing===n.id)reset();
    }catch(e){toast(e.message);}
  }
  return <div className="notes scroll">
    <div className="note-compose">
      {selected&&<div className="quote-chip"><Quote size={13}/><span>{selected.text}</span><button aria-label="移除笔记选段" disabled={saving} onClick={()=>update({quote:null})}><X size={14}/></button></div>}
      <textarea ref={input} aria-label="本篇笔记草稿" disabled={saving} value={draft} onChange={e=>update({text:e.target.value})} maxLength={40000} onKeyDown={e=>{if(e.ctrlKey&&e.key==='Enter')save();}} placeholder="写下你的理解或待核对的问题…"/>
      <div className="actions"><span>Ctrl + Enter</span><div className="spacer"/>{editing&&<button onClick={reset} disabled={saving}>取消</button>}
        <button className="primary" onClick={save} disabled={saving||(!draft.trim()&&!selected)}>{editing?'更新笔记':'保存笔记'}</button></div>
    </div>
    <h4>本篇笔记 · {notes.length}</h4>
    {notes.map(n=><article className="note" key={n.id}>
      <div className="note-meta">{new Date(n.time).toLocaleDateString()} · {timeString(n.time)}<span className="spacer"/>
        <Button label="编辑笔记" icon={Pencil} onClick={()=>edit(n)}/>
        <Button label="删除笔记" icon={Trash2} onClick={()=>setConfirm(n.id)}/>
      </div>
      {confirm===n.id&&<div className="inline-error">删除这条笔记？<button onClick={()=>remove(n)}>删除</button><button onClick={()=>setConfirm(null)}>取消</button></div>}
      {n.quote&&<blockquote>{n.quote}{n.page>0&&<button onClick={()=>jump(n.page)}>第 {n.page} 页</button>}</blockquote>}
      <Markdown text={n.text} jump={jump}/>
    </article>)}
    {!notes.length&&<Empty icon={Highlighter} title="把原文和想法放在一起">在正文或 PDF 中选中文字，点击“摘录”即可保存。</Empty>}
  </div>;
}

export function SidePanel({p,data,quote:selection,setQuote:clearSelection,page,tab,setTab,close,toast,settings,jump,openLog,drafts,setDrafts}) {
  const {lib,ai,models,security,settings:options}=data;
  const {language,titles}=useContext(TranslationSession);
  const turns=Object.values(lib.qa).filter(q=>q.paper===p.id).sort((a,b)=>a.time-b.time);
  const notes=Object.values(lib.note).filter(n=>n.paper===p.id).sort((a,b)=>b.time-a.time);
  const last=turns.at(-1),working=ai.active.includes(p.id),hasText=!!lib.extract[p.id];
  const [sending,setSending]=useState(false);
  const end=useRef(null),input=useRef(null),follow=useRef(true);
  // Keep the two drafts and their excerpts independent across tab changes, paper switches and panel closes.
  const key=p.id+'-'+tab;
  const {text:draft='',quote=null,editing=null,scope='auto'}=drafts[key]||{};
  const update=patch=>setDrafts(old=>({...old,[key]:{...old[key],...patch}}));
  const setDraft=text=>update({text});
  useLayoutEffect(()=>{
    if(!selection)return;
    update({quote:selection});
    clearSelection(null);
  },[selection]);
  function toNote(q){
    const noteKey=p.id+'-note',old=drafts[noteKey];
    if(old?.editing){setTab('note');toast('请先完成当前笔记的编辑。');return;}
    const text=[old?.text,q.answer].filter(Boolean).join('\n\n');
    if(text.length>40000){toast('笔记超过四万字，请复制需要的部分。');return;}
    setDrafts(s=>({...s,[noteKey]:{...s[noteKey],text}}));
    setTab('note');toast('已添加到笔记草稿，确认后可保存。');
  }
  function goPage(n){jump(n);if(innerWidth<=860)close();}
  const usePdf=hasText&&scope!=='abstract';
  useEffect(()=>{if(follow.current)end.current?.scrollIntoView({block:'end'});},[last?.answer,last?.id,tab,last?.status]);
  useEffect(()=>{if(quote&&tab==='ask')input.current?.focus();},[quote,tab]);
  async function ask(value,excerpt=quote) {
    if(!value.trim()||working||sending)return;
    if(!security.hasKey){if(!draft.trim())setDraft(value);settings('ai');return;}
    if(p.reference&&!p.summary&&!excerpt&&!turns.some(q=>q.source==='codex'&&q.allowAI===true)){toast('这篇文献的历史仅供本地查看。请先补充摘要，或选中一段材料提问。');return;}
    follow.current=true;setSending(true);
    const question=value.trim();
    update({text:'',quote:null});
    try{await ipc.ask({paper:p,question,model:options.model,quote:excerpt?.text||'',page:excerpt?(excerpt.page||0):(usePdf?page||1:0),usePdf});}
    catch(e){setDrafts(old=>old[key]?.text||old[key]?.quote?old:{...old,[key]:{...old[key],text:question,quote:excerpt}});toast(e.message);}
    finally{setSending(false);}
  }
  const available=[...new Set([options.model,...models])];
  return <aside className="side-panel">
    <div className="side-top drag">
      <nav><button className={tab==='ask'?'active':''} onClick={()=>setTab('ask')}>论文助手</button>
      <button className={tab==='note'?'active':''} onClick={()=>setTab('note')}>笔记{notes.length>0&&<small>{notes.length}</small>}</button></nav>
      <Button icon={PanelRightClose} label="收起侧栏" onClick={close}/>
    </div>
    {tab==='note'?<Notes {...{p,notes,editing,update,draft,toast}} selected={quote} jump={goPage}/>:<>
      {last&&<div className="chat-paper">
        <MessagesSquare size={16}/><strong title={language==='zh'?chineseText(p.title,titles?.[p.title])||'当前论文':p.title}>当前论文</strong>
        <div className="spacer"/><Button label="查看当天阅读日志" icon={History} onClick={()=>openLog(last.day)}/>
      </div>}
      <div className="thread scroll" onScroll={e=>{const n=e.currentTarget;follow.current=n.scrollHeight-n.scrollTop-n.clientHeight<110;}}>
        {!turns.length?<PromptList ask={ask} isPdf={usePdf}/>:<>
          {turns.map((q,i)=><React.Fragment key={q.id}>
            {(i===0?q.day!==dayNow():q.day!==turns[i-1].day)&&<div className="chat-day">{q.day===dayNow()?'今天':q.day}</div>}
            <Turn q={q} jump={goPage} toNote={toNote} retry={item=>ask(item.question,item.quote?{text:item.quote,page:item.page}:null)}/>
          </React.Fragment>)}
        </>}
        <div ref={end}/>
      </div>
      <div className="chat-bottom">
        <div className="composer">
          {quote?.text&&<div className="quote-chip"><Quote size={13}/><span>{quote.page?'第 '+quote.page+' 页 · ':''}{quote.text}</span><button aria-label="移除选段" onClick={()=>update({quote:null})}><X size={14}/></button></div>}
          <textarea aria-label="向论文提问" ref={input} value={draft} maxLength={20000} onChange={e=>setDraft(e.target.value)}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();ask(draft);}}}
            placeholder={last?'继续提问…':'向这篇论文提问…'}/>
          <div className="composer-foot">
            <div className="context-line">
              <Popover label="选择提问依据" className="up scope-choice" icon={Plus} active={scope==='abstract'}>
                {hide=><><h4>提问依据 · {quote?.text?'已选原文':usePdf?'PDF 相关段落':p.reference&&!p.summary?'Codex 历史讨论':(p.local||p.published)&&!p.summary?'等待提取文字':'摘要与解读'}</h4>
                  <Option selected={scope==='auto'} onClick={()=>{update({scope:'auto'});hide();}}>优先引用 PDF 原文</Option>
                  <Option selected={scope==='abstract'} onClick={()=>{update({scope:'abstract'});hide();}}>仅摘要与解读</Option>
                  {!hasText&&!p.reference&&<Option onClick={()=>{update({scope:'auto'});hide();goPage(page||1);}}><FileText size={14}/>打开 PDF 提取正文</Option>}
                  <hr/><p className="pop-note">{hasText?'全文检索在本机完成，仅发送相关段落。':'打开 PDF 原文后可提取文字。'} 选中的原文会随问题发送。</p>
                </>}
              </Popover>
            </div>
            <Popover className="up models" label="选择 GPT 模型" trigger={<><span className="model-name" title={options.model+' · '+options.effort}>{security.hasKey?options.model==='gpt-6.3-astra'?'Astra 6.3':options.model:'选择模型'}</span><ChevronDown size={13}/></>}>
              {hide=><><h4>回答模型 · {options.provider==='cockpit'?'Cockpit':'OpenAI'}</h4><div className="model-list scroll">{available.map(m=><Option key={m} selected={m===options.model} onClick={()=>{ipc.configure({model:m}).catch(e=>toast(e.message));hide();}}>{m}</Option>)}</div>
                <hr/><Option onClick={()=>{hide();settings('ai');}}><Settings2 size={14}/>配置服务与模型</Option></>}
            </Popover>
            <span className="spacer"/>{working||sending?<button className="send stop" title="停止生成" aria-label="停止生成" onClick={()=>ipc.stop({id:p.id})}><Square size={13} fill="currentColor"/></button>:
              <button className="send" title="发送 (Enter)" aria-label="发送问题" onClick={()=>ask(draft)} disabled={!draft.trim()}><ArrowUp size={19}/></button>}
          </div>
        </div>
        <div className="chat-hint">
          {security.hasKey&&options.provider==='cockpit'&&<button className="chat-route" title="经本机 Cockpit 转发至外部模型，点击查看设置" onClick={()=>settings('ai')}>Cockpit</button>}
          {!security.hasKey?<button onClick={()=>settings('ai')}>{options.provider==='cockpit'?'重新连接 Cockpit':'连接 Cockpit 或配置 OpenAI'}</button>:working?'回答生成中，原文持续保存':<button onClick={()=>openLog(last?.day||dayNow())}>{options.autoDigest?'问答自动归档 · 每日总结已开启':'问答自动归档 · 查看阅读日志'}</button>}</div>
      </div>
    </>}
  </aside>;
}
