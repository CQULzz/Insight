import {useCallback,useContext,useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {TranslationSession} from './bilingual.jsx';
import {ipc} from './common.jsx';

// SQLite is authoritative. This small window-local mirror also shares a result
// with the reader when the user is saving a whole issue in the background.
const recent=new Map(),listeners=new Set();
const subscribe=fn=>{listeners.add(fn);return ()=>listeners.delete(fn);};
const stable=r=>r&&!r.stale&&['found','accepted','missing'].includes(r.status);
const keyFor=p=>p.local||p.reference?JSON.stringify([p.id,p.doi,p.title]):p.id.replace(/v\d+$/,'');
function remember(key,value){
  if(!stable(value)||value.refreshFailed)return;
  if(recent.size>=1200&&!recent.has(key))recent.delete(recent.keys().next().value);
  recent.set(key,value);
  for(const listener of listeners)listener();
}

// An explicit bulk action only reads public discovery metadata. It never
// submits a private title, starts a model request or downloads a PDF.
export function useVenueArchive(toast){
  const [progress,setProgress]=useState(null);
  const job=useRef(null);
  useEffect(()=>()=>{job.current=null;},[]);
  const save=async issue=>{
    if(job.current){job.current=null;setProgress(null);toast('已停止，查过的发表信息已保留。');return;}
    const token=job.current={};
    const total=issue.papers.length;
    let saved=0,finished=0;
    for(const p of issue.papers){
      if(job.current!==token)return;
      setProgress({date:issue.date,finished,total});
      const key=keyFor(p);
      let value=recent.get(key)||issue.venueHints?.[p.id];
      if(!stable(value)){
        try{
          value=await ipc.venue({id:p.id,date:issue.date});
          remember(key,value);
        }catch{/* Preserve completed rows. A later run retries only missing results. */}
      }
      if(stable(value))saved++;
      finished++;
      if(value?.status==='offline')break;
    }
    if(job.current!==token)return;
    job.current=null;setProgress(null);
    toast(saved===total?'本期 '+total+' 篇的发表查询结果已存本机。':
      '已保存 '+saved+' 篇的查询结果，剩余 '+(total-saved)+' 篇可稍后补查。');
  };
  return {progress,save};
}

// A private record gets a local read only. A DOI request must be explicit.
export function useVenue(p,hint){
  const {reading,previewOnly,network}=useContext(TranslationSession);
  const {id,date}=p,key=keyFor(p);
  const published=p.published&&p.venue;
  const local=p.local||p.reference;
  const automatic=!local&&p.excerpt===true&&p.categories?.includes('cs.RO')&&reading&&!previewOnly;
  const unavailable=local&&!p.doi?.trim();
  const saved=useSyncExternalStore(subscribe,()=>recent.get(key))||hint;
  const [record,setRecord]=useState(null);
  const request=useRef(0);
  const visible=record?.key===key?record.value:null;
  const lookup=useCallback(async manual=>{
    const ticket=++request.current;
    const live=()=>ticket===request.current;
    const show=value=>{if(live())setRecord({key,value});};
    let cache=recent.get(key)||hint;
    try{
      if(!manual){
        if(stable(cache))return;
        cache=cache||await ipc.venue({id,date,cacheOnly:true});
        if(!live())return;
        if(stable(cache)){remember(key,cache);return;}
        if(!automatic){show(cache);return;}
        if(!navigator.onLine){show(cache.stale?cache:{status:'offline'});return;}
        // Only show a network indicator after an actual cache miss. Browsing
        // past a paper should not enqueue work or flash a loading label.
        await new Promise(resolve=>setTimeout(resolve,550));
        if(!live()||document.hidden||stable(recent.get(key)))return;
      }
      show(cache&&cache.status!=='idle'?{...cache,updating:true}:{status:'loading'});
      const result=await ipc.venue({id,date,force:manual});
      remember(key,result);
      show(result.status==='idle'&&manual?{status:'unavailable'}:result);
    }catch{show(stable(cache)?{...cache,refreshFailed:true}:{status:navigator.onLine?'error':'offline'});}
  },[key,id,date,automatic,hint]);
  useEffect(()=>{
    if(published||unavailable||stable(recent.get(key)||hint))return;
    const run=()=>{if(!document.hidden&&!stable(recent.get(key)||hint))lookup(false);};
    run();
    document.addEventListener('visibilitychange',run);
    return()=>{request.current++;document.removeEventListener('visibilitychange',run);};
  },[lookup,network,published,unavailable,key,hint]);
  const result=published?{status:'found',kind:p.pubType,venue:p.venue,year:p.year,doi:p.doi,source:'Crossref'}:
    unavailable?{status:'unavailable'}:visible?.updating||visible?.refreshFailed?visible:
    stable(saved)?saved:visible||saved||{status:automatic?'waiting':'idle'};
  return {result,refresh:()=>lookup(true)};
}
