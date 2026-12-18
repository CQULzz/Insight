import React,{useEffect,useMemo,useState,useCallback,useContext,useRef} from 'react';
import {Languages,RotateCw} from 'lucide-react';
import {ipc,Rich} from './common.jsx';

const segmenter=new Intl.Segmenter('en',{granularity:'sentence'});
export function sentences(text=''){
  const out=[];
  for(const item of segmenter.segment(text.replace(/\s+/g,' '))){
    let t=item.segment.trim();
    // Never pass an unbounded run of OCR or bibliographic text to the model.
    while(t.length>520){
      const end=t.lastIndexOf(' ',520),i=end>180?end:500;
      out.push(t.slice(0,i));t=t.slice(i).trim();
    }
    if(t)out.push(t);
  }
  return out;
}
const translatable=s=>/[a-z]{3}/i.test(s)&&(!/\p{Script=Han}/u.test(s)||(s.match(/[A-Za-z]/g)||[]).length>5*(s.match(/\p{Script=Han}/gu)||[]).length);
const unique=texts=>[...new Set(texts.filter(s=>s&&s.length<=1800&&translatable(s)))];
export const TranslationSession=React.createContext({});
const batches=texts=>{
  const chunks=[];let chunk=[],size=0;
  for(const s of texts){
    if(chunk.length===12||size+s.length>5000){chunks.push(chunk);chunk=[];size=0;}
    chunk.push(s);size+=s.length;
  }
  if(chunk.length)chunks.push(chunk);
  return chunks;
};
const entries=(texts,rows)=>Object.fromEntries(texts.flatMap((s,i)=>rows[i]?.zh?[[s,rows[i].zh]]:[]));

// Mirror a bounded working set so moving back to a paper or PDF page can
// paint its saved text immediately. The durable copy lives in SQLite.
const recent=new Map();
function rememberRows(texts,rows){
  texts.forEach((text,i)=>{
    const row=rows[i];
    if(!row?.zh||recent.get(text)?.source==='online'&&row.source!=='online')return;
    recent.set(text,{zh:row.zh,source:row.source,needsOnline:false});
    if(recent.size>1500)recent.delete(recent.keys().next().value);
  });
}
async function savedRows(texts){
  const known=texts.map(s=>recent.get(s));
  const missing=texts.filter((_,i)=>!known[i]);
  const rows=missing.length?await ipc.translationCache({texts:missing}):[];
  const fetched=new Map(missing.map((s,i)=>[s,rows[i]]));
  // Another component may have finished translating while IPC was pending.
  const result=texts.map((s,i)=>recent.get(s)||known[i]||fetched.get(s));
  rememberRows(texts,result);
  return result;
}
function snapshot(queue){
  const rows=queue.map(s=>recent.get(s));
  const dict=entries(queue,rows),count=Object.keys(dict).length;
  return {dict,count,local:rows.filter(r=>r?.source==='local').length,checking:count<queue.length,pending:false};
}

// Keep catalogue search aware of Chinese titles without requesting fresh
// translations of offscreen papers or sending anything from the private shelf.
export function useCatalogue(papers,enabled,route){
  const key=JSON.stringify(enabled?unique(papers.slice(0,100).map(p=>p.title)):[]);
  const queue=useMemo(()=>JSON.parse(key),[key]);
  const [dict,set]=useState({});
  const wanted=useMemo(()=>new Set(queue),[queue]);
  const remember=useCallback(values=>{
    const pairs=Object.entries(values).filter(([s])=>wanted.has(s));
    if(pairs.length)set(prev=>pairs.some(([s,zh])=>prev[s]!==zh)?{...prev,...Object.fromEntries(pairs)}:prev);
  },[wanted]);
  useEffect(()=>{
    let done=false;
    set(snapshot(queue).dict);
    if(queue.length)savedRows(queue).then(rows=>{
      if(!done)set(prev=>({...entries(queue,rows),...prev}));
    }).catch(()=>{});
    return()=>{done=true;};
  },[queue,route]);
  return {dict:enabled?dict:{},remember};
}

export function useTranslations(texts,{enabled=true,background=false,cacheOnly:skip=false,localOnly=false}={}){
  const {route,remember,online,configured,reading,previewOnly}=useContext(TranslationSession);
  const cacheOnly=skip||(!background&&previewOnly);
  const key=JSON.stringify(enabled&&(background||reading)?unique(texts):[]);
  const queue=useMemo(()=>JSON.parse(key),[key]);
  const [attempt,retry]=useState(0),force=useRef(false);
  const [state,update]=useState({});
  const session=useMemo(()=>({queue,route,attempt,cacheOnly,background,localOnly}),[queue,route,attempt,cacheOnly,background,localOnly]);
  useEffect(()=>{
    if(!queue.length)return;
    const manual=force.current;force.current=false;
    let disposed=false,timer;
    const run=async()=>{
      const found={},tasks=[],details=new Map();
      let onlineWork=false;
      for(let i=0;i<queue.length;i+=160){
        const batch=queue.slice(i,i+160),rows=await savedRows(batch);
        if(disposed)return;
        Object.assign(found,entries(batch,rows));
        batch.forEach((s,j)=>{
          const row=rows[j];
          if(row?.zh)details.set(s,row);
          if(!localOnly&&row?.needsOnline)onlineWork=true;
          if(!cacheOnly&&(!row?.zh||manual&&!localOnly&&row.source==='local'))tasks.push(s);
        });
      }
      const report=(pending,error='')=>{
        const rows=[...details.values()],local=rows.filter(r=>r.source==='local');
        const reason=local.find(r=>r.reason)?.reason||'';
        const count=rows.length-(manual&&pending?local.length:0);
        update({session,dict:{...found},count,pending,local:local.length,reason,error,retryFailed:manual&&!!reason,onlineWork:manual||onlineWork});
        if(!disposed)remember(found);
      };
      report(tasks.length>0);
      if(!tasks.length)return;
      // Avoid sending every paper passed while scrolling or using J/K.
      if(!manual)await new Promise(resolve=>{timer=setTimeout(resolve,background?640:160);});
      // Local inference may take seconds per segment. Show each result as
      // soon as it is ready instead of waiting for the entire page.
      const chunks=onlineWork||manual?batches(tasks):tasks.map(s=>[s]);
      let error='',retryOnline=manual;
      for(const [i,batch] of chunks.entries()){
        if(disposed)return;
        try{
          const rows=await ipc.translate({texts:batch,background,localOnly,retry:retryOnline});
          rememberRows(batch,rows);
          if(disposed)return;
          Object.assign(found,entries(batch,rows));
          batch.forEach((s,j)=>{
            if(rows[j]?.zh)details.set(s,rows[j]);
            else error=rows[j]?.reason||'部分译文暂不可用。';
          });
        }catch(e){
          if(disposed)return;
          error=e.message;
        }
        if((onlineWork||retryOnline)&&batch.every(s=>details.get(s)?.source==='local')){
          retryOnline=false;
          onlineWork=false;
          const more=chunks.splice(i+1).flat();
          chunks.push(...more.map(s=>[s]));
        }
        report(i+1<chunks.length,error);
        if(background&&error)break;
      }
    };
    run().catch(e=>{if(!disposed)update({...snapshot(queue),session,checking:false,error:e.message});});
    return()=>{disposed=true;clearTimeout(timer);};
  },[session,queue,remember,cacheOnly,background]);
  const current=state.session===session?state:snapshot(queue);
  return {...current,total:cacheOnly?Object.keys(current.dict).length:queue.length,online:online&&!cacheOnly&&!localOnly,configured,cacheOnly,
    retry:()=>{force.current=true;retry(n=>n+1);}};
}
export function Status({mt}){
  if(!mt.total||mt.checking)return null;
  const retryOnline=mt.online&&mt.configured&&mt.local>0;
  const label=mt.local>0?(mt.local===mt.total?'离线译文':'在线与离线译文'):'在线译文';
  if(mt.pending)return <span className="mt-status working" role="status"><Languages size={14}/>{mt.online&&mt.configured&&mt.onlineWork&&navigator.onLine?'在线翻译中':'本机翻译中'} {mt.count}/{mt.total}</span>;
  if(mt.error)return <button onClick={mt.retry} className="mt-status mt-error" title={mt.error}><RotateCw size={13}/>翻译未完成，重试</button>;
  return <span className="mt-status" title={mt.reason||'译文仅供参考，数字、公式和术语请核对原文。'}>
    <Languages size={14}/>{mt.retryFailed?'更新未成功，保留离线译文':label}{retryOnline&&<button className="mt-retry" onClick={mt.retry}><RotateCw size={12}/>重试在线</button>}
  </span>;
}
export function Language({value='zh',change}){
  return <div className="lang-choice" role="group" aria-label="论文显示语言">
    {[['zh','中文'],['dual','对照'],['en','原文']].map(([k,label])=><button key={k} aria-pressed={value===k} onClick={()=>change(k)}>{label}</button>)}
  </div>;
}
const hasChinese=s=>/\p{Script=Han}/u.test(s);
const standaloneFormula=s=>/^(?:\$\$?[^$]+\$\$?|\\\(.+\\\)|\\\[.+\\\]|[\d\s.,:+%=()×√\-–]+)$/u.test(s.trim());
// Never substitute an English sentence while the Chinese view is loading.
// Keep names, source metadata and formulas unchanged in the underlying record.
export function chineseText(text,value){
  if(!text)return '';
  if(!translatable(text)||standaloneFormula(text))return text;
  if(!value||!hasChinese(value))return '';
  const original=text.trim().replace(/\s+/gu,' ');
  if(original.length>18&&value.replace(/\s+/gu,' ').includes(original))return '';
  return value.replace(/\bLiDAR\b/gi,'激光雷达').replace(/\bUAVs?\b/g,'无人机').replace(/\bUGVs?\b/g,'无人地面车')
    .replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})/gu,'');
}
export function Pair({text,mt,mode='zh',terms=[],title=false}){
  const {titles}=useContext(TranslationSession);
  if(!text)return null;
  const value=mode!=='en'&&Object.hasOwn(mt.dict,text)?mt.dict[text]:title&&mode==='zh'?titles?.[text]:null;
  if(mode==='zh'){
    const translated=chineseText(text,value);
    const label=mt.checking?'':mt.pending?(title?'正在翻译题名…':'正在翻译…'):mt.cacheOnly?'打开文献后可查看译文':title?'中文题名暂不可用':'本段译文暂不可用';
    return <span className={'pair'+(title?' pair-heading':'')+(translated?' has-zh':'')}>
      {translated?<span className="zh-line" lang="zh-CN"><Rich text={translated} terms={terms}/></span>:
        <span className="translation-placeholder" aria-busy={!!mt.pending}>{label}</span>}
    </span>;
  }
  const zh=value&&value!==text?value:null;
  return <span className={'pair'+(title?' pair-heading':'')+(zh?' has-zh':'')}>
    {zh&&<span className="zh-line" lang="zh-CN"><Rich text={zh} terms={terms}/></span>}
    <span className="source-line" lang={/\p{Script=Han}/u.test(text)?'zh-CN':'en'}><Rich text={text} terms={terms}/></span>
  </span>;
}
export function PageText({text,page,size,loading,error}){
  const {language:mode='zh'}=useContext(TranslationSession);
  const change=reading=>ipc.prefs({reading});
  const rows=useMemo(()=>sentences(text||''),[text]);
  const mt=useTranslations(rows,{enabled:mode!=='en'});
  return <div className="translated-page scroll" style={{'--reading-size':(size||16)+'px'}}>
    <div className="page-language"><b>第 {page} 页</b><Status mt={mt}/><span className="spacer"/><Language value={mode} change={change}/></div>
    <section key={page} data-page={page}>
      {!rows.length?<div className="page-message">{loading?'正在提取本页文字…':error||'本页没有文字层，扫描页需要先做 OCR。'}</div>:
      rows.map((s,i)=><p key={i}><Pair text={s} mode={mode} mt={mt}/></p>)}
    </section>
  </div>;
}
