import React,{useMemo,useRef,useState,useEffect,useLayoutEffect,useCallback,startTransition} from 'react';
import {createRoot} from 'react-dom/client';
import 'katex/dist/katex.min.css';
import './styles.css';
import {Minus,Square,Copy as Restore} from 'lucide-react';
import {BookOpen,FilePlus2,ArrowRight,MessageSquare,CloudAlert,RefreshCw,UploadCloud,Check,X,Info} from 'lucide-react';
import {ipc,Empty,dayNow,Button,searchPapers,lower,Busy} from './common.jsx';
import {TranslationSession,useCatalogue} from './bilingual.jsx';
import {Top,LibraryPane} from './sidebar.jsx';
import {useVenueArchive} from './venue.jsx';
import {IssueOverview} from './overview.jsx';
import {Reader,Journal} from './reader.jsx';
import {SettingsDialog} from './settings.jsx';
import {importFile} from './pdf.jsx';
import './workspace.css';

// Keep window controls available while the two reading panes trade places.
function WindowButtons(){
  const [maximized,setMaximized]=useState(false);
  useEffect(()=>{ipc.maximized().then(setMaximized);return ipc.on('maximized',setMaximized);},[]);
  return <div className="window-keys">
    <button title="最小化" aria-label="最小化" onClick={()=>ipc.hide()}><Minus size={16}/></button>
    <button aria-label={maximized?'还原':'最大化'} title={maximized?'还原':'最大化'} onClick={()=>ipc.size()}>{maximized?<Restore size={13}/>:<Square size={12}/>}</button>
    <button className="close-window" aria-label="关闭应用" title="关闭" onClick={()=>ipc.close()}><X size={16}/></button>
  </div>;
}

const filters=mode=>({query:'',filter:'all',topic:'all',sort:mode==='library'?'recent':'feed'});
const deepLink=()=>location.hash.match(/^#(\d{4}-\d{2}-\d{2})\/(\d{4}\.\d{4,5}(?:v\d+)?)$/);
const themeQuery=matchMedia('(prefers-color-scheme: dark)');
// Only read the device cache here. The active reader owns generation.
function useBriefTitles(papers){
  const [titles,setTitles]=useState({});
  const key=JSON.stringify(papers.map(p=>[p.id,p.title,p.summary,p.pdfKey]));
  const current=useRef(papers);
  current.current=papers;
  const rememberBrief=useCallback((paper,brief)=>{
    if(current.current.some(p=>p.id===paper.id&&p.title===paper.title&&p.summary===paper.summary&&p.pdfKey===paper.pdfKey))
      setTitles(prev=>prev[paper.id]===brief.AI.tldr?prev:{...prev,[paper.id]:brief.AI.tldr});
  },[]);
  useEffect(()=>{
    let live=true;
    setTitles({});
    (async()=>{
      const found={};
      for(let i=0;live&&i<papers.length;i+=100){
        Object.assign(found,await ipc.briefTitles({papers:papers.slice(i,i+100)}));
      }
      if(live&&Object.keys(found).length)setTitles(prev=>({...found,...prev}));
    })().catch(()=>{});
    return()=>{live=false;};
  },[key]);
  return {briefTitles:titles,rememberBrief};
}
function App(){
  const [data,setData]=useState(null),[error,setError]=useState(''),[mode,setMode]=useState('discover');
  const [selection,setSelection]=useState({id:'',explicit:false}),[options,setOptions]=useState(filters('discover'));
  const [modal,show]=useState(''),[loading,setLoading]=useState(false),[importing,setImporting]=useState(false),[drag,setDrag]=useState(false);
  const [side,setSide]=useState(false),[collapse,setCollapse]=useState(false),[w,setW]=useState(innerWidth);
  const [notice,notify]=useState(''),[chosen,setDay]=useState(''),[drafts,setDrafts]=useState({}),[debounced,setDebounced]=useState('');
  const [open,setOpen]=useState(null),[sysDark,setSysDark]=useState(themeQuery.matches);
  const [libraryOrder,setLibraryOrder]=useState([]);
  const [overview,setOverview]=useState(false);
  const [source,setSource]=useState('arxiv'),[pubBusy,setPubBusy]=useState(false);
  const isPublished=source==='published';
  const searchEl=useRef(null),readerRef=useRef(null),timer=useRef(null),request=useRef(0),lastRef=useRef(null),dataRef=useRef(null);
  const toast=useCallback(message=>{notify(message);clearTimeout(timer.current);timer.current=setTimeout(()=>notify(''),3500);},[]);
  const venueArchive=useVenueArchive(toast);
  const prefs=useMemo(()=>({reading:'zh',lang:'zh',theme:'system',density:'comfortable',size:17,...data?.prefs}),[data?.prefs]);
  const dark=prefs.theme==='dark'||(prefs.theme==='system'&&sysDark);
  useLayoutEffect(()=>{document.documentElement.dataset.theme=dark?'dark':'light';},[dark]);
  const lib=data?.lib;
  dataRef.current=data;
  const words=useMemo(()=>Object.values(lib?.watch||{}).map(w=>w.term),[lib?.watch]);
  const useLibrary=mode==='library';
  const currentIssue=isPublished?data?.published:data?.issue;
  const total=useMemo(()=>{
    if(!lib)return [];
    if(!useLibrary)return isPublished?currentIssue.papers.map(p=>lib.paper[p.id]?.pdfKey?lib.paper[p.id]:p):currentIssue.papers;
    const sorted=Object.values(lib.paper);
    const ranks=new Map(libraryOrder.map((id,i)=>[id,i]));
    return sorted.sort((a,b)=>(ranks.get(a.id)??-1)-(ranks.get(b.id)??-1));
  },[lib?.paper,useLibrary,currentIssue,libraryOrder,isPublished]);
  const [network,setNetwork]=useState(0);
  const online=prefs.translation!=='local';
  const configured=!!data?.security.hasKey;
  const route=JSON.stringify([online,configured,data?.settings.provider,data?.settings.model,data?.settings.effort,data?.security.cockpitPort,network]);
  const titles=useCatalogue(total,mode!=='journal'&&prefs.lang!=='en'&&prefs.reading!=='en',route);
  const {briefTitles,rememberBrief}=useBriefTitles(total);
  const list=useMemo(()=>!lib?[]:searchPapers(total,{...options,query:debounced,translated:titles.dict,briefTitles,sort:options.sort==='recent'?'feed':options.sort,lib,words}),[total,options.filter,options.topic,options.pubType,options.sort,debounced,lib,words,titles.dict,briefTitles]);
  const active=useMemo(()=>list.find(p=>p.id===selection.id)||list[0]||null,[list,selection]);
  // The assistant temporarily replaces the catalogue. Closing it restores the
  // prior browse/focus layout, with the reader and list scroll positions intact.
  const hideList=!!active&&(side||collapse);
  const exposed=mode!=='journal'&&(w>860||(hideList&&!side));
  const previewOnly=useLibrary&&(!selection.explicit||selection.id!==active?.id);
  const translation={route,network,language:prefs.reading,titles:titles.dict,rememberBrief,remember:titles.remember,online,configured,reading:exposed,previewOnly,
    canSummarize:!modal&&!overview&&!loading&&!pubBusy&&!importing,
    listVisible:mode!=='journal'&&!hideList};
  const interruptLoad=()=>{++request.current;setLoading(false);};
  const updateOptions=patch=>{interruptLoad();setOptions(s=>({...s,...patch}));setOpen(null);};
  const changeSide=useCallback(value=>{
    if(value&&innerWidth<=860)setCollapse(true);
    setSide(value);
  },[]);
  useEffect(()=>{if(side&&w<=860)setCollapse(true);},[side,w]);
  function showList(){setSide(false);setCollapse(false);}
  function changeList(){
    if(hideList)showList();else setCollapse(true);
  }
  // A date is a local archive selection. Only a first visit without an
  // archive, or an explicit refresh, needs the latest announcement feed.
  const loadDate=useCallback(async(date,{refresh=false,seek}={})=>{
    const ticket=++request.current;
    setLoading(!date);
    try{
      if(!date){
        const cal=await ipc.calendar({refresh});
        if(ticket!==request.current)return;
        setData(d=>({...d,dates:cal.dates}));
        date=cal.dates[0];
        if(!date){toast('暂时无法获取机器人学公告，请稍后重试。');return;}
        if(refresh&&!cal.live&&['cache','live'].includes(dataRef.current?.issue.origin)){
          toast('未能获取最新公告，已保留本机的论文。');return;
        }
      }
      const r=await ipc.issue({date});
      if(ticket!==request.current)return;
      if(r.origin==='unavailable'){
        toast('该期尚未缓存，网络恢复后可重试。');return;
      }
      const different=dataRef.current?.issue.date!==r.date;
      if(seek&&!r.papers.some(p=>p.id===seek)){toast('未找到链接指向的文献');return;}
      setData(d=>({...d,issue:r}));
      if(seek){
        setSource('arxiv');setOptions(filters('discover'));setDebounced('');setSelection({id:seek,explicit:true});setOpen(null);setMode('discover');
        if(innerWidth<=860){setCollapse(true);setSide(false);}
      }else if(different){setOptions(filters('discover'));setDebounced('');setSelection({id:r.papers[0]?.id||'',explicit:false});setOpen(null);}
    }catch(e){if(ticket===request.current)toast(e.message);}
    finally{if(ticket===request.current)setLoading(false);}
  },[toast]);
  const loadPublished=useCallback(async(refresh=false)=>{
    setPubBusy(true);
    try{
      const result=await ipc.publications({refresh});
      setData(d=>({...d,published:result}));
      if(result.error)toast(result.error);
    }catch(e){toast(e.message);}finally{setPubBusy(false);}
  },[toast]);
  function changeSource(next){
    if(next===source)return;
    interruptLoad();setSource(next);setOptions(filters('discover'));setDebounced('');setOpen(null);
    setSelection({id:'',explicit:false});ipc.prefs({discovery:next}).catch(e=>toast(e.message));
    if(next==='published'&&!pubBusy&&data.published.origin==='empty')loadPublished();
    if(next==='arxiv'&&data.issue.origin==='empty')loadDate();
  }
  function switchMode(next){
    if(next===mode){showList();return;}
    showList();
    ++request.current;setLoading(false);setMode(next);setOptions(filters(next));setDebounced('');setOpen(null);
    if(next==='library')setLibraryOrder(Object.values(lib.paper).sort((a,b)=>(lib.visit[b.id]?.time||0)-(lib.visit[a.id]?.time||0)).map(p=>p.id));
    if(next==='discover')setSelection({id:currentIssue?.papers[0]?.id||'',explicit:false});
    if(next==='journal')setDay('');
  }
  function choose(p,tab,page,sideTab){
    if(!p)return;
    interruptLoad();setSelection({id:p.id,explicit:true});setOpen({id:p.id,tab,page,side:sideTab,at:Date.now()});
    ipc.visit({paper:p}).catch(e=>toast(e.message));
    if(options.filter==='unread')setOptions(old=>({...old,filter:'all'}));
    if(innerWidth<=860){setCollapse(true);setSide(false);}
  }
  function openPaper(id,page) {
    const p=lib.paper[id]||data.issue.papers.find(p=>p.id===id);
    if(!p){toast('未找到此论文的本地资料');return;}
    switchMode('library');choose(p,page?'pdf':'analysis',page,'ask');changeSide(true);
  }
  function move(step){
    const i=list.findIndex(p=>p.id===active?.id);
    if(list[i+step])choose(list[i+step]);
  }
  function doStar(p){
    if(!p)return;
    const value=!lib.star[p.id];
    ipc.star({paper:p,value}).then(()=>toast(value?'已收藏并加入文献库':'已取消收藏')).catch(e=>toast(e.message));
  }
  const pick=useCallback(async(file)=>{
    if(importing)return;
    interruptLoad();setImporting(true);
    try{
      const pdf=file||await ipc.pick();if(!pdf)return;
      if(pdf.error)throw new Error(pdf.error);
      const p=await importFile(pdf);
      const latest=await ipc.init();
      setData(d=>({...d,lib:latest.lib}));
      setLibraryOrder([p.id,...Object.keys(latest.lib.paper).filter(k=>k!==p.id).reverse()]);
      setMode('library');setOptions(filters('library'));setDebounced('');setSelection({id:p.id,explicit:true});
      setOpen({id:p.id,tab:'pdf',at:Date.now()});show('');
      setCollapse(innerWidth<=860);setSide(false);
      toast('已打开文献，共 '+p.pages+' 页');
    }catch(e){toast(e.message);}
    finally{setImporting(false);}
  },[toast,importing]);
  useEffect(()=>{
    let cancelled=false;
    ipc.init().then(base=>{
      if(cancelled)return;
      setData(base);setSelection({id:base.issue.papers[0]?.id||'',explicit:false});
      setSide(false);
      const link=deepLink();
      if(link)loadDate(link[1],{seek:link[2]});
      else if(base.prefs.discovery==='published'){
        setSource('published');
        if(base.published.origin==='empty')loadPublished();
      }else if(base.issue.origin==='empty')loadDate();
    }).catch(e=>setError(e.message));
    const hash=()=>{const link=deepLink();if(link)loadDate(link[1],{seek:link[2]});};
    window.addEventListener('hashchange',hash);
    const changed=()=>{if(!cancelled)setNetwork(n=>n+1);};
    const online=()=>ipc.online().catch(()=>{}).finally(changed);
    const offline=()=>ipc.online({connected:false}).catch(()=>{}).finally(changed);
    window.addEventListener('online',online);window.addEventListener('offline',offline);
    const resize=()=>setW(innerWidth);
    const theme=()=>setSysDark(themeQuery.matches);
    window.addEventListener('resize',resize);themeQuery.addEventListener('change',theme);
    const off=[
      ipc.on('refresh',payload=>setData(d=>d?{...d,...payload}:d)),
      ipc.on('stream',({id,answer})=>setData(old=>{
        const turn=old?.lib.qa[id];if(!turn||turn.status!=='streaming')return old;
        return {...old,lib:{...old.lib,qa:{...old.lib.qa,[id]:{...turn,answer}}}};
      })),
      ipc.on('fileOpen',file=>pick(file)),
      ipc.on('network',changed)
    ];
    return()=>{window.removeEventListener('hashchange',hash);window.removeEventListener('online',online);window.removeEventListener('offline',offline);cancelled=true;off.forEach(fn=>fn());window.removeEventListener('resize',resize);themeQuery.removeEventListener('change',theme);};
  },[]);
  useEffect(()=>{
    if(!data||loading)return;
    const next=!isPublished&&mode==='discover'&&selection.explicit&&selection.id===active?.id&&active?'#'+data.issue.date+'/'+active.id:'';
    if(location.hash!==next)history.replaceState(null,'',location.pathname+next);
  },[active?.id,selection.id,selection.explicit,mode,loading,isPublished,data?.issue.date]);
  useEffect(()=>{
    const t=setTimeout(()=>setDebounced(options.query),120);return()=>clearTimeout(t);
  },[options.query]);
  useEffect(()=>{
    if(!active||!data||modal||mode==='journal'||selection.explicit&&selection.id===active.id)return;
    // Do not mark a preview read just because the catalogue opened.
    if(open?.id===active.id)return;
    const click=e=>{
      if(!e.target.closest('.reader,.side-panel')||e.target.closest('.reader-bar'))return;
      interruptLoad();
      if(mode==='library'&&e.target.closest('.reader'))setSelection({id:active.id,explicit:true});
      if(lastRef.current!==active.id){lastRef.current=active.id;ipc.visit({paper:active}).catch(e=>toast(e.message));}
    };
    window.addEventListener('pointerdown',click);return()=>window.removeEventListener('pointerdown',click);
  },[active,selection,modal,mode,open]);
  // Bind shortcuts to the same list the user sees before the next frame.
  // A passive effect can leave Enter or S pointing at the previous result.
  useLayoutEffect(()=>{
    const def=key=>{
      if(modal||overview||!data||document.querySelector('dialog[open]'))return;
      if(key==='o')pick();
      if(key===',')show('ai');
      if(key==='k'){
        if(mode==='journal'){document.querySelector('.journal-nav input')?.focus();return;}
        if(hideList)showList();requestAnimationFrame(()=>{searchEl.current?.focus();searchEl.current?.select();});
      }
      if(key==='l'&&active&&mode!=='journal'){readerRef.current?.showSide('ask');requestAnimationFrame(()=>document.querySelector('.composer textarea')?.focus());}
    };
    const unsub=ipc.on('command',def);
    const keydown=e=>{
      if(e.isComposing||e.metaKey||e.altKey||modal||overview||!data||document.querySelector('dialog[open]'))return;
      const key=e.key.toLowerCase(),editing=e.target.closest('input,textarea,select,[contenteditable]');
      if(e.ctrlKey){
        // Native accelerators are consumed in the main process. Embedded input
        // methods can also deliver a keydown directly to the renderer.
        if(!e.shiftKey&&!e.repeat&&['o','k','l',','].includes(key)){e.preventDefault();def(key);}
        return;
      }
      if(key==='escape'){
        if(editing)editing.blur();else if(side)setSide(false);else if(collapse)showList();else if(selection.explicit){setSelection({id:active?.id||'',explicit:false});setOpen(null);}
        return;
      }
      if(editing)return;
      if(key==='/'){e.preventDefault();def('k');return;}
      if(key==='t'){ipc.prefs({theme:dark?'light':'dark'});return;}
      if(mode==='journal')return;
      if(key==='j'||key==='k')move(key==='j'?1:-1);
      if(key==='s')doStar(active);
      if(key==='o')readerRef.current?.goPdf();
      if(key==='d')ipc.prefs({density:prefs.density==='compact'?'comfortable':'compact'});
      if(key==='enter'&&!e.target.closest('button,a'))choose(active);
    };
    window.addEventListener('keydown',keydown);
    return()=>{unsub();window.removeEventListener('keydown',keydown);};
  });
  if(!data)return <div className="startup"><img src="logo.svg"/>{error||'见微'}{error&&<button onClick={()=>location.reload()}>重新打开</button>}</div>;
  const ds={...data,prefs};
  const fetching=isPublished?pubBusy:loading;
  return <TranslationSession.Provider value={translation}><div className="shell"
      onDragOver={e=>{e.preventDefault();if(e.dataTransfer.types.includes('Files'))setDrag(true);}}
      onDragLeave={e=>{if(!e.relatedTarget)setDrag(false);}}
      onDrop={async e=>{e.preventDefault();setDrag(false);const files=e.dataTransfer.files;
        if(!files.length)return;
        if(files.length>1){toast('请每次导入一篇 PDF。');return;}
        const f=files[0];if(!/\.pdf$/i.test(f.name)||f.size>96*1024*1024){toast('请选择小于 96 MB 的 PDF 文献。');return;}
        try{await pick({name:f.name,bytes:new Uint8Array(await f.arrayBuffer())});}catch{toast('文件读取失败');}
      }}>
    <WindowButtons/>
    <Top mode={mode} setMode={switchMode} onImport={()=>pick()} settings={show} sync={data.sync} platform={data.platform} loading={importing}/>
    {mode==='journal'?<Journal data={ds} chosen={chosen} setDay={setDay} openPaper={openPaper} toast={toast} settings={show}/>:<main className={'workspace '+(hideList?'no-list ':'')+(side&&active?'has-side ':'')+(w<1110?'narrow':'')}>
      <LibraryPane venueArchive={venueArchive} sync={data.sync} {...{mode,lib,list,words,active,total,choose,doStar,searchEl,prefs,source,changeSource,briefTitles}} loading={fetching} translated={titles.dict}
        filters={options} change={updateOptions} issue={currentIssue} dates={data.dates} chooseDate={d=>loadDate(d)}
        refresh={isPublished?()=>loadPublished(true):()=>loadDate('',{refresh:true})} showSettings={show} overview={()=>setOverview(true)}/>
      {active?<Reader key={active.id+(open?.id===active.id?'-'+open.at:'')} p={active} data={ds} collapse={hideList} {...{toast,list,move,doStar,side,drafts,setDrafts,readerRef}}
        initialTab={open?.id===active.id?open.tab:undefined} initialSide={open?.id===active.id?open.side:undefined} initialPage={open?.id===active.id?open.page:undefined}
        settings={show} toggleSide={changeSide} toggleList={changeList} queries={debounced.trim().split(/\s+/).filter(Boolean)}
        openLog={d=>{switchMode('journal');setDay(d);}}/>:<div className="empty-reader">
          {!useLibrary&&isPublished&&!total.length?<Empty icon={BookOpen} title={fetching?'正在查找期刊和会议论文':'还没有正式发表的论文'} action={!fetching&&<button className="outline" onClick={()=>loadPublished(true)}>重新获取</button>}>{fetching?'正在从 Crossref 获取出版记录并筛选探索与导航论文。':data.published.error||'上次检索没有找到符合条件的论文，可手动重新获取。'}</Empty>:<Empty icon={useLibrary?FilePlus2:BookOpen} title={useLibrary&&!total.length?'建立你的文献库':data.issue.origin==='empty'?(loading?'正在获取最新论文':'从你的阅读记录开始'):'暂时没有可读的文献'}
            action={!useLibrary&&data.issue.origin==='empty'?<button className="primary" onClick={()=>switchMode('journal')}><MessageSquare size={16}/>前往阅读日志</button>:useLibrary?<button className="primary" onClick={()=>pick()}><FilePlus2 size={16}/>导入 PDF</button>:<button className="outline" onClick={()=>setOptions(filters(mode))}>重置筛选</button>}>
            {useLibrary?'拖入 PDF，或在“发现”页收藏论文。只浏览不会入库。':data.issue.origin==='empty'?'可在阅读日志中同步 Codex 论文讨论，或直接导入 PDF。':'调整搜索条件或选择其他来源。'}</Empty>}
        </div>}
    </main>}
    {overview&&<IssueOverview issue={currentIssue} published={isPublished} words={words} close={()=>setOverview(false)}
      filter={patch=>{updateOptions({...filters('discover'),...patch});setDebounced('');setOverview(false);}}
      open={p=>{updateOptions(filters('discover'));setDebounced('');choose(p);setOverview(false);}}/>}
    {modal&&<SettingsDialog data={ds} start={modal} close={()=>show('')} toast={toast}/>}
    {drag&&<div className="drop-zone"><UploadCloud size={48}/><b>松开以导入 PDF</b><span>原文将复制到本机资料库</span></div>}
    {(notice||data.archiveError)&&<div role="status" className="toast">{notice||data.archiveError}</div>}
  </div></TranslationSession.Provider>;
}
class Boundary extends React.Component {
  state={broken:false};
  static getDerivedStateFromError(){return {broken:true};}
  render(){return this.state.broken?<div className="startup"><Info/>当前视图未能载入。<button className="outline" onClick={()=>location.reload()}>重新载入</button></div>:this.props.children;}
}
createRoot(document.querySelector('#root')).render(<Boundary><App/></Boundary>);
