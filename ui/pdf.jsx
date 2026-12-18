import React,{useState,useEffect,useRef,useLayoutEffect,memo} from 'react';
import {ChevronUp,ChevronDown,Minus,Plus,ScanLine,FileWarning,ExternalLink,Search,X,Info,TextSearch,Check} from 'lucide-react';
import {PageText} from './bilingual.jsx';
import {ipc,Button,Busy,Empty} from './common.jsx';

let pdfPromise;
async function pdfLib(){
  if(!pdfPromise)pdfPromise=import('pdfjs-dist/build/pdf.mjs').then(pdf=>{
    pdf.GlobalWorkerOptions.workerSrc=new URL('./pdf.worker.mjs',document.baseURI).href;
    return pdf;
  });
  return pdfPromise;
}
const asset=folder=>new URL('./'+folder+'/',document.baseURI).href;
function openDoc(lib,bytes) {
  return lib.getDocument({data:bytes,cMapUrl:asset('cmaps'),cMapPacked:true,standardFontDataUrl:asset('standard_fonts'),wasmUrl:asset('wasm'),
    isEvalSupported:false,enableXfa:false,useSystemFonts:true,disableAutoFetch:true,enableHWA:false,verbosity:0});
}
function pageText(content) {
  return content.items.map(v=>v.str? v.str+(v.hasEOL?'\n':' '):'').join('').replace(/-\s*\n\s*([a-z])/g,'$1').replace(/[ \t]+/g,' ').trim();
}
export async function importFile(file,publication) {
  const bytes=new Uint8Array(file.bytes);
  if(bytes.length>96*1024*1024)throw new Error('目前支持 96 MB 以内的 PDF');
  const lib=await pdfLib(),task=openDoc(lib,bytes.slice());
  let doc;
  try{doc=await task.promise;}
  catch(err){await task.destroy();throw new Error(err.name==='PasswordException'?'请先解除 PDF 密码保护。':'无法解析 PDF，请确认文件完整。');}
  try {
    const metadata=await doc.getMetadata().catch(()=>({}));
    const info=metadata?.info||{};
    const first=pageText(await (await doc.getPage(1)).getTextContent());
    const summary=first.match(/(?:\babstract\b|摘\s*要)\s*[-—:：.]?\s*([\s\S]{45,3000}?)(?:\n\s*(?:[1I][.)]?\s*(?:Introduction|引言)|keywords?|index terms|关键词)\b|\n\s*\n|$)/i)?.[1]?.trim()||'';
    const doi=first.match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/i)?.[0]?.replace(/\.$/,'')||'';
    const title=/^(?:untitled|unknown|microsoft word|document\d*)/i.test(info.Title||'')?'':info.Title;
    return await ipc.importPdf({bytes,publication,name:file.name,title,authors:(info.Author||'').split(/;|\s+and\s+/i).map(s=>s.trim()).filter(Boolean),
      year:info.CreationDate?.match(/(?:19|20)\d{2}/)?.[0]||'',doi,pages:doc.numPages,summary});
  }finally{await doc.destroy();}
}
async function extract(doc,id,cancel,onProgress) {
  // Reuse the index for the same local file. A damaged or incomplete index can
  // be rebuilt from the PDF without re-downloading it.
  const saved=await ipc.pdfIndex({id,count:doc.numPages}).catch(()=>null);
  if(cancel())return;
  if(saved)return saved;
  const pages=[];
  for(let i=1;i<=doc.numPages;i++){
    if(cancel())return;
    const page=await doc.getPage(i);
    const content=await page.getTextContent();
    pages.push(pageText(content));
    onProgress(i);
    if(i%5===0)await new Promise(r=>setTimeout(r,5));
  }
  if(cancel())return;
  const ok=await ipc.pdfText({id,pages});
  return ok?pages:[];
}

const Page=memo(function Page({doc,num,width,ratio,visible,search}) {
  const canvas=useRef(null),textLayer=useRef(null),[height,setHeight]=useState(0),[error,setError]=useState(false);
  useEffect(()=>{
    if(!visible)return;
    let cancelled=false,render,text;
    const el=textLayer.current,c=canvas.current;
    (async()=>{
      const lib=await pdfLib(),page=await doc.getPage(num);
      if(cancelled)return;
      const scale=width/page.getViewport({scale:1}).width;
      const view=page.getViewport({scale});
      const pixel=Math.min(2.4,Math.max(1.5,window.devicePixelRatio),Math.sqrt(15500000/(view.width*view.height)));
      setHeight(view.height/width);
      c.width=Math.floor(view.width*pixel);c.height=Math.floor(view.height*pixel);
      c.style.width=view.width+'px';c.style.height=view.height+'px';
      render=page.render({canvasContext:c.getContext('2d',{alpha:false}),viewport:view,transform:[pixel,0,0,pixel,0,0]});
      await render.promise;
      if(cancelled)return;
      el.replaceChildren();
      el.style.setProperty('--total-scale-factor',String(scale));
      el.style.setProperty('--scale-factor',String(scale));
      el.style.setProperty('--user-unit',String(view.userUnit||1));
      text=new lib.TextLayer({textContentSource:page.streamTextContent(),container:el,viewport:view});
      await text.render();
      if(cancelled)return;
      if(search)for(const span of el.querySelectorAll('span'))if(span.textContent.toLowerCase().includes(search.toLowerCase()))span.classList.add('found');
      setError(false);
    })().catch(e=>{if(!cancelled&&e.name!=='RenderingCancelledException')setError(true);});
    return ()=>{cancelled=true;render?.cancel();text?.cancel();el?.replaceChildren();if(c){c.width=0;c.height=0;}};
  },[visible,doc,width,num,search]);
  return <div className="pdf-page" data-page={num} style={{width,height:width*(height||ratio)}}>
    {visible?<><canvas ref={canvas}/><div ref={textLayer} className="textLayer"/>{error&&<span className="page-error">第 {num} 页渲染失败</span>}</>:<span className="paper-num">{num}</span>}
  </div>;
});
export function PDFView({p,lib,go,page,setPage,onPageReady,active,size}) {
  const [paired,setPaired]=useState(false);
  const [doc,setDoc]=useState(null),[error,setError]=useState(''),[zoom,setZoom]=useState(1),[width,setWidth]=useState(600);
  const [visible,setVisible]=useState([1,2]),[ratio,setRatio]=useState(1.414),[progress,setProgress]=useState(0);
  const [extractError,setExtractError]=useState(''),[searching,setSearching]=useState(false),[search,setSearch]=useState(''),[needle,setNeedle]=useState('');
  const [texts,setTexts]=useState([]),[attempt,redo]=useState(0);
  const scroller=useRef(null),input=useRef(null),current=useRef(page||1),scrollRequest=useRef(0),lastJump=useRef(null);
  const id=p.id;
  const fit=Math.round(Math.max(290,Math.min(width-38,1000))*zoom);
  const move=(n)=>{
    if(!doc)return;
    const next=Math.max(1,Math.min(doc.numPages,Math.trunc(Number(n))||1));
    if(paired){current.current=next;setPage(next);return;}
    const el=scroller.current?.querySelector(`[data-page="${next}"]`);
    if(el){scroller.current.scrollTop=el.offsetTop-14;current.current=next;setPage(next);}
  };
  useEffect(()=>{
    let stopped=false,task;
    setError('');setDoc(null);setProgress(0);setExtractError('');
    (async()=>{
      const [pdf,bytes]=await Promise.all([pdfLib(),ipc.pdf({paper:p})]);
      if(stopped)return;
      task=openDoc(pdf,new Uint8Array(bytes));
      const document=await task.promise;
      if(stopped)return;
      const first=await document.getPage(1);
      if(stopped)return;
      const vp=first.getViewport({scale:1});setRatio(vp.height/vp.width);
      setDoc(document);
      const n=Math.max(1,Math.min(document.numPages,current.current));
      setVisible([n-1,n,n+1]);setPage(n);
      try {
        const pages=await extract(document,id,()=>stopped,setProgress);
        if(stopped)return;
        setTexts(pages||[]);
        if(pages?.length){onPageReady?.(true);}
        else setExtractError('此文件没有可提取的文字，扫描件需要先做 OCR。');
      }catch{if(!stopped)setExtractError('文字提取未完成，可选中可复制的原文提问。');}
    })().catch(e=>{if(!stopped)setError(e.message||'PDF 未能打开');});
    return()=>{stopped=true;task?.destroy().catch(()=>{});};
  },[id,attempt]);
  useLayoutEffect(()=>{
    if(!scroller.current||!active)return;
    const s=scroller.current;
    setWidth(s.clientWidth);
    const ro=new ResizeObserver(()=>{if(s.clientWidth>0)setWidth(s.clientWidth);});
    ro.observe(s);return()=>ro.disconnect();
  },[active,doc,paired]);
  useLayoutEffect(()=>{
    if(!doc||!active)return;
    const root=scroller.current;
    const goNow=go&&go.at!==lastJump.current;
    move(goNow?go.page:current.current);
    if(goNow)lastJump.current=go.at;
    if(paired)return;
    const measure=()=>{
      if(!root.clientHeight)return;
      const top=root.scrollTop,mid=top+Math.min(260,root.clientHeight*.42),end=top+root.clientHeight;
      let index=0,vis=[];
      const nodes=root.querySelectorAll('.pdf-page');
      for(let i=0;i<nodes.length;i++){
        const el=nodes[i],at=el.offsetTop;
        if(at<=mid)index=i;
        if(at>end+root.clientHeight)break;
        if(at+el.offsetHeight>=top-root.clientHeight)vis.push(i+1);
      }
      setVisible(old=>old.join(',')===vis.join(',')?old:vis);
      if(current.current!==index+1){current.current=index+1;setPage(index+1);}
    };
    const scroll=()=>{cancelAnimationFrame(scrollRequest.current);scrollRequest.current=requestAnimationFrame(measure);};
    root.addEventListener('scroll',scroll,{passive:true});
    scroll();
    return()=>{root.removeEventListener('scroll',scroll);cancelAnimationFrame(scrollRequest.current);};
  },[doc,fit,active,go?.at,paired]);
  useEffect(()=>{
    if(input.current&&document.activeElement!==input.current)input.current.value=page;
    if(!doc||!active)return;
    const t=setTimeout(()=>ipc.position({id,page}).catch(()=>{}),420);
    return()=>clearTimeout(t);
  },[id,page,doc,active]);
  useEffect(()=>{
    const f=e=>{if(active&&e.ctrlKey&&e.key.toLowerCase()==='f'){e.preventDefault();setSearching(true);}};
    window.addEventListener('keydown',f);return()=>window.removeEventListener('keydown',f);
  },[active]);
  const results=useMemoPages(texts,needle);
  const find=dir=>{
    if(!needle)return;
    const newPage=(dir>0?results.find(n=>n>page):[...results].reverse().find(n=>n<page))||(dir>0?results[0]:results.at(-1));
    if(newPage)move(newPage);
  };
  useEffect(()=>{const t=setTimeout(()=>setNeedle(search.trim().toLowerCase()),220);return()=>clearTimeout(t);},[search]);
  useEffect(()=>{if(needle&&results.length)move(results[0]);},[needle,texts]);
  return <section className={'pdf-area'+(active?'':' hidden')} aria-label="PDF 阅读器">
    {error?<Empty title="无法打开原文" icon={FileWarning} action={<div className="actions"><button className="primary" onClick={()=>redo(x=>x+1)}>重试</button>{!p.published&&!p.local&&<Button icon={ExternalLink} onClick={()=>ipc.link({action:'pdf',id})}>浏览器打开</Button>}</div>}>{error}</Empty>:!doc?<Empty title="正在打开 PDF"><Busy text={p.local||lib.pdf[id]?'读取本地原文':'正在从 arXiv 获取原文'}/></Empty>:<>
      <div className="pdf-tools">
        <Button label="上一页" icon={ChevronUp} disabled={page<=1} onClick={()=>move(page-1)}/>
        <input ref={input} aria-label="当前页" defaultValue={page} onFocus={e=>e.target.select()} onBlur={e=>{move(e.target.value);e.target.value=current.current;}} onKeyDown={e=>{if(e.key==='Enter')e.target.blur();}}/>
        <span>/ {doc.numPages}</span><Button label="下一页" icon={ChevronDown} disabled={page>=doc.numPages} onClick={()=>move(page+1)}/>
        {!paired&&<><i/><Button label="缩小" icon={Minus} disabled={zoom<=.56} onClick={()=>setZoom(z=>z-.15)}/>
        <button className="zoom" onClick={()=>setZoom(1)} title="适合宽度">{Math.round(zoom*100)}%</button>
        <Button label="放大" icon={Plus} disabled={zoom>=2.4} onClick={()=>setZoom(z=>z+.15)}/>
        <Button label="适合宽度" icon={ScanLine} onClick={()=>setZoom(1)}/></>}
        <i/><Button label="页内查找 (Ctrl+F)" icon={Search} active={searching} onClick={()=>{setSearching(!searching);setSearch('');}}/>
        <button className="pair-toggle" aria-pressed={paired} onClick={()=>setPaired(x=>!x)}>{paired?'返回 PDF':'正文对照'}</button>
        <span className="spacer"/>
        {extractError?<span title={extractError} className="muted"><Info size={15}/> 无文字层</span>:texts.length?<span className="ready" title="文字已在本机建立索引，可引用页码提问"><Check size={13}/> 全文就绪</span>:<span>索引 {progress}/{doc.numPages}</span>}
      </div>
      {searching&&<div className="findbar"><Search size={15}/><input autoFocus placeholder="查找 PDF 文字" value={search} onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')find(e.shiftKey?-1:1);if(e.key==='Escape'){setSearching(false);setSearch('');}}}/><span>{needle?results.length+' 页':''}</span>
        <Button label="上一个结果" icon={ChevronUp} onClick={()=>find(-1)}/><Button label="下一个结果" icon={ChevronDown} onClick={()=>find(1)}/><Button label="关闭查找" icon={X} onClick={()=>{setSearching(false);setSearch('');}}/></div>}
      {paired&&active&&<PageText key={page} page={page} text={texts[page-1]} loading={!texts.length&&!extractError} error={extractError} size={size}/>}
      <div className={'pdf-scroll'+(paired?' hidden':'')} ref={scroller}>
        {Array.from({length:doc.numPages},(_,i)=><Page key={i} visible={active&&!paired&&visible.includes(i+1)} doc={doc} num={i+1} width={fit} ratio={ratio} search={needle}/>)}
      </div>
    </>}
  </section>;
}
function useMemoPages(pages,s) {
  return React.useMemo(()=>s?pages.flatMap((text,i)=>text.toLowerCase().includes(s)?[i+1]:[]):[],[pages,s]);
}
