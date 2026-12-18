import React,{useState,useRef,useEffect,useMemo} from 'react';
import katex from 'katex';
import {marked} from 'marked';
import DOMPurify from 'dompurify';
import {X, Check,ChevronDown, LoaderCircle, Copy as CopyIcon, ArrowUpRight, Bookmark, ChevronRight, Sparkles, ArrowRight, ExternalLink} from 'lucide-react';
export const ipc=window.paperlight;
export const fields=[['motivation','研究动机','Motivation'],['method','研究方法','Methods'],['result','主要结果','Results'],['conclusion','结论与启示','Conclusion']];
export const topics=[
  ['ground','无人车探索','#087a69'],
  ['explore','机器人探索','#6950c6'],
  ['navigation','机器人导航','#296dac'],
  ['misc','其他文献','#64728a'],
  ['pdf','本地文献','#925cc1'],
  ['ref','Codex 讨论','#6453c5']
].map(([key,name,color],rank)=>({key,name,color,rank}));
const byTopic=Object.fromEntries(topics.map(t=>[t.key,t]));
export const section=p=>p.reference?byTopic.ref:p.local?byTopic.pdf:byTopic[p.topic]||byTopic.misc;
export function lower(s){return String(s??'').normalize('NFC').toLocaleLowerCase();}
export const dayNow=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
export function formatDay(date,year=true) {
  if(!date)return '';
  const parts=date.split('-');return (year?parts[0]+' 年 ':'')+Number(parts[1])+' 月 '+Number(parts[2])+' 日';
}
export const weekday=d=>'周'+'日一二三四五六'[new Date(d+'T12:00:00').getDay()];
export const timeString=t=>new Date(t).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
export const watchHits=(p,words)=>{const text=lower([p.title,p.summary,p.AI?.tldr].join(' '));return words.filter(w=>text.includes(lower(w)));};
const pOrder=p=>p.published?p.date+p.doi:p.id;
export function searchPapers(list,{query,topic,filter,lib,words,sort,pubType,translated={},briefTitles={}}) {
  const terms=lower(query).trim().split(/\s+/).filter(Boolean);
  const personal=new Map();
  if(terms.length||filter==='notes'){
    for(const n of Object.values(lib.note))personal.set(n.paper,[...(personal.get(n.paper)||[]),n.text,n.quote]);
    if(terms.length)for(const q of Object.values(lib.qa))personal.set(q.paper,[...(personal.get(q.paper)||[]),q.question,q.answer]);
  }
  const matches=list.filter(p=>{
    if(pubType&&pubType!=='all'&&p.pubType!==pubType)return false;
    if(topic!=='all'&&section(p).key!==topic)return false;
    if(filter==='watch'&&!watchHits(p,words).length)return false;
    if(filter==='star'&&!lib.star[p.id])return false;
    if(filter==='unread'&&lib.visit[p.id])return false;
    if(filter==='local'&&!p.local)return false;
    if(filter==='notes'&&!Object.values(lib.note).some(n=>n.paper===p.id))return false;
    if(!terms.length)return true;
    const haystack=lower([p.title,p.summary,p.doi,p.source,p.venue,p.publisher,p.year,translated[p.title],briefTitles[p.id],p.published?'':(p.local?'':'arXiv:')+p.id,...p.authors,...p.categories,section(p).name,...Object.values(p.AI||{}),...Object.values(lib.analysis[p.id]?.AI||{}),...(personal.get(p.id)||[])].join('\n'));
    return terms.every(t=>haystack.includes(t));
  });
  if(sort==='watch')matches.sort((a,b)=>watchHits(b,words).length-watchHits(a,words).length);
  if(sort==='topic')matches.sort((a,b)=>section(a).rank-section(b).rank);
  if(sort==='id')matches.sort((a,b)=>pOrder(b).localeCompare(pOrder(a)));
  if(sort==='recent')matches.sort((a,b)=>(lib.visit[b.id]?.time||0)-(lib.visit[a.id]?.time||0));
  return matches;
}

const mathCache=new Map();
function math(source,display=false) {
  const key=String(display)+source;
  if(!mathCache.has(key)){
    if(mathCache.size>1200)mathCache.clear();
    try{mathCache.set(key,katex.renderToString(source,{displayMode:display,throwOnError:false,trust:false,strict:'ignore',maxExpand:600,maxSize:18}));}
    catch{return '';}
  }
  return mathCache.get(key);
}
const mathSplit=/(\$\$[\s\S]+?\$\$|(?<!\\)\$[^$\n]+?(?<!\\)\$|\\\[[\s\S]+?\\\]|\\\(.+?\\\))/g;
const readFormula=s=>{const display=s.startsWith('$$')||s.startsWith('\\[');const n=s.startsWith('$')&&!display?1:2;return math(s.slice(n,-n),display);};
export const Rich=React.memo(function Rich({text='',terms=[]}) {
  const valid=terms.filter(Boolean).slice(0,100).sort((a,b)=>b.length-a.length);
  const re=valid.length?new RegExp('('+valid.map(s=>s.replace(/[.*+?^$()|[\]{}\\]/g,'\\$&')).join('|')+')','iu'):null;
  return String(text).split(mathSplit).map((s,i)=>i%2
    ?<span key={i} className="tex" dangerouslySetInnerHTML={{__html:readFormula(s)}}/>
    :re?<React.Fragment key={i}>{s.split(re).map((v,j)=>j%2?<mark key={j}>{v}</mark>:v)}</React.Fragment>:s);
});
export const Markdown=React.memo(function Markdown({text='',jump}) {
  const out=useMemo(()=>{
    const formulas=[];
    const escaped=String(text).split(mathSplit).map((s,i)=>{
      if(i%2){formulas.push(readFormula(s));return 'PLMATH'+formulas.length+'XEND';}
      // Keep Markdown blockquotes intact. Escape raw HTML openers before
      // parsing and keep the existing DOMPurify allowlist on the result.
      return s.replace(/</g,'&lt;');
    }).join('');
    const clean=DOMPurify.sanitize(marked.parse(escaped,{breaks:true,gfm:true}),{
      ALLOWED_TAGS:['p','h1','h2','h3','h4','ul','li','ol','strong','em','strike','del','br','code','pre','table','thead','tbody','td','th','tr','hr','blockquote','sup','sub'],ALLOWED_ATTR:[]
    });
    return clean.replace(/PLMATH(\d+)XEND/g,(_,n)=>formulas[+n-1]||'')
      .replace(/\[第\s*(\d{1,4})\s*页\]/g,(_,page)=>jump?`<button type="button" class="page-ref" data-jump="${page}">第 ${page} 页</button>`:_);
  },[text,!!jump]);
  return <div className="markdown" onClick={e=>{const n=e.target.dataset?.jump;if(n)jump?.(Number(n));}} dangerouslySetInnerHTML={{__html:out}}/>;
});
export function Button({label,icon:Icon,children,className='',active=false,...props}) {
  return <button type="button" className={`btn ${active?'active':''} ${children?'':'square'} ${className}`} aria-label={label||undefined} title={label} {...props}>
    {Icon&&<Icon size={16}/>} {children}</button>;
}
export function Busy({text='正在读取…'}) {return <span className="busy"><LoaderCircle size={16} className="spin"/>{text}</span>;}
export function Empty({icon:Icon,title,children,action}) {
  return <div className="empty">{Icon&&<Icon size={28} strokeWidth={1.5}/>}<strong>{title}</strong><div>{children}</div>{action}</div>;
}
export function Modal({title,children,onClose,className=''}) {
  const el=useRef(null);
  useEffect(()=>{const n=el.current;n.showModal();return()=>n.close();},[]);
  return <dialog className={`modal ${className}`} ref={el} onCancel={e=>{e.preventDefault();onClose();}} onMouseDown={e=>{if(e.target===el.current)onClose();}}>
    <div className="modal-inner"><div className="modal-head"><h2>{title}</h2><Button label="关闭窗口" icon={X} onClick={onClose}/></div>{children}</div>
  </dialog>;
}
export function Popover({label,icon:Icon,trigger,children,className='',active=false,disabled=false}) {
  const [show,set]=useState(false);
  const ref=useRef(null);
  useEffect(()=>{
    if(!show)return;
    function outside(e){if(!ref.current?.contains(e.target))set(false);}
    function esc(e){if(e.key==='Escape'){e.stopPropagation();set(false);}}
    document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',esc,true);
    return()=>{document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',esc,true);};
  },[show]);
  return <div ref={ref} className={'pop '+className}>
    <Button icon={Icon} label={label} active={show||active} aria-expanded={show} onClick={()=>set(!show)} disabled={disabled}>{trigger}</Button>
    {show&&<div className="popup">{children(()=>set(false))}</div>}
  </div>;
}
export function Option({children,selected,onClick,tail,disabled=false}) {
  return <button className={'opt '+(selected?'chosen':'')} disabled={disabled} onClick={onClick}>{children}<span>{tail}{selected&&<Check size={14}/>}</span></button>;
}
export function Tag({p}) {
  const t=section(p);return <span className="topic" style={{'--topic':t.color}}><i/>{t.name}</span>;
}
export function Star({p,lib,doStar,compact=false}) {
  const saved=!!lib.star[p.id];
  return <Button className={'bookmark '+(compact?'small ':'')+(saved?'saved':'')} label={saved?'取消收藏':'收藏文献'}
    aria-pressed={saved} onClick={e=>{e.stopPropagation();doStar(p);}}><Bookmark size={compact?15:17} fill={saved?'currentColor':'none'}/></Button>;
}
export function Copy({text,children,label='复制',className=''}) {
  const [ok,setOk]=useState(false);
  return <Button className={className} icon={ok?Check:CopyIcon} label={ok?'已复制':label} onClick={async()=>{
    await ipc.copy({text});setOk(true);setTimeout(()=>setOk(false),1600);
  }}>{ok&&children?'已复制':children}</Button>;
}
export function Orbit({small=false}) {
  return <svg aria-hidden="true" viewBox="0 0 130 108" className={'orbit'+(small?' mini':'')} fill="none">
    <defs><linearGradient id="orb" x1=".12" y1=".2" x2=".85" y2=".82"><stop stopColor="#9c8cf9"/><stop offset=".6" stopColor="#7160df"/><stop offset="1" stopColor="#4134ab"/></linearGradient>
      <radialGradient id="glow"><stop stopColor="#8275f5" stopOpacity=".21"/><stop offset="1" stopColor="#ada6ff" stopOpacity="0"/></radialGradient></defs>
    <circle cx="65" cy="54" r="51" fill="url(#glow)"/>
    {[0,1,2,3,4].map(i=><ellipse key={i} cx="64" cy="54" rx="49" ry={14+i*1.9} transform={`rotate(${-26+i*11} 64 54)`} stroke="#8d81ee" strokeWidth=".95" opacity={.34+i*.08}/>)}
    <path d="M65 22C69 43 74 49 95 53C75 57 69 63 65 85C61 63 55 57 34 53C55 49 61 43 65 22Z" fill="url(#orb)"/>
    <path d="M96 13Q97.7 23 107 24Q97.7 26 96 35Q94 26 85 24Q94 23 96 13" fill="#a595fb"/>
    <circle cx="28" cy="74" r="4" fill="#8f81ee"/><circle cx="24" cy="30" r="2" fill="#ada0f3"/>
  </svg>;
}
export function Wave() {
  return <svg aria-hidden="true" className="wave" viewBox="0 0 320 200" preserveAspectRatio="xMaxYMid slice" fill="none">
    {Array.from({length:32},(_,i)=><path key={i} stroke="currentColor" opacity={.25+i*.016} strokeWidth=".8"
      d={`M-58 ${165-i*2} Q40 ${155-i*4} 95 ${120+i*.7} C175 ${72+i*3} 182 ${21+i*3.5} 227 ${56+i*3.5} S290 ${138-i*2.8} 351 ${-6+i*2}`}/>)}
  </svg>;
}
