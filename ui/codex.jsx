import React,{useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowRight,BookOpen,Check,ChevronDown,FolderOpen,History,LockKeyhole,RefreshCw,Search,Sparkles,TriangleAlert,X} from 'lucide-react';
import {Button,Busy,Modal,ipc,timeString} from './common.jsx';
import './codex.css';

const label=p=>p?.title||(p?.arxiv?'arXiv:'+p.arxiv:p?.doi?'DOI '+p.doi:'未识别题名');
const preferred=paper=>paper?.existingId?'已在文献库':paper?.arxiv?'arXiv:'+paper.arxiv:paper?.doi?'DOI '+paper.doi:'';
const flatten=text=>text.replace(/\s+/g,' ').trim();
const MAX_GPT=60;
function Candidate({item,selected,toggle,expanded,expand,edit,change,library}){
  const {question,answer,day,time,papers,confidence,model,reason,redacted}=item;
  const index=edit?.index||0,match=papers[index];
  const linked=edit?.existingId&&library[edit.existingId];
  const name=linked?.title||edit?.title?.trim()||(edit?.manual?'按会话归档':library[match?.existingId]?.title||label(match));
  const key=linked?'library':edit?.manual||!match?'custom':String(index);
  return <article className={'cx-row'+(selected?' checked':'')+(expanded?' expanded':'')}>
    <div className="cx-brief">
      <input type="checkbox" aria-label={'选择问答 '+flatten(question).slice(0,56)} checked={selected} onChange={toggle}/>
      <button type="button" aria-expanded={expanded} onClick={expand}>
        <span className="cx-meta">
          <span>{day}　{timeString(time)}</span>
          <span className={confidence==='high'?'cx-hit':'cx-check'}>{confidence==='high'?'已识别':'待核对'}</span>
          {papers.length>1&&<span>{papers.length} 篇候选</span>}
          {redacted&&<span>已脱敏</span>}
        </span>
        <strong>{flatten(question)}</strong>
        <span className="cx-paper"><BookOpen size={13}/><span>{name}</span></span>
        <ChevronDown size={16} className="cx-expand"/>
      </button>
    </div>
    {expanded&&<section className="cx-details">
      <p className="cx-why">{[reason,linked?'已在文献库':edit?.manual?'':preferred(match)].filter(Boolean).join(' · ')}</p>
      <label>关联论文
        <select aria-label="关联论文" value={key} onChange={e=>{
          const v=e.target.value;
          if(v==='custom')change({index:0,manual:true,title:''});
          else if(v==='library')change({index:0,existingId:Object.keys(library)[0]});
          else change({index:Number(v)});
        }}>
          {papers.map((paper,i)=><option key={i} value={i}>{(i+1)+' · '+(library[paper.existingId]?.title||label(paper))}</option>)}
          {Object.keys(library).length>0&&<option value="library">从文献库中选择…</option>}
          <option value="custom">自行填写题名…</option>
        </select>
      </label>
      {key==='library'?<label>文献库
        <select aria-label="选择已有论文" value={edit.existingId} onChange={e=>change({index:0,existingId:e.target.value})}>
          {Object.values(library).map(p=><option key={p.id} value={p.id}>{p.title}</option>)}
        </select></label>:
        (!match?.existingId||key==='custom')&&<label>论文题名
          <input type="text" maxLength={1000} aria-label="论文题名" placeholder={key==='custom'?'留空时按会话归档':label(match)}
            value={edit?.title??(key==='custom'?'':match?.title||'')} onChange={e=>change({...edit,index,title:e.target.value})}/>
        </label>}
      {key==='custom'&&!edit?.title?.trim()&&<p className="cx-why">未填写时归入同一会话的“Codex 论文讨论”。</p>}
      <div className="cx-verbatim scroll"><h4>提问</h4><p>{question}</p><h4>回答{model&&' · '+model}</h4><p>{answer}</p></div>
    </section>}
  </article>;
}
function Review({data,close,onDay,toast}){
  const [result,setResult]=useState(null),[action,setAction]=useState('scan'),[progress,setProgress]=useState(null);
  const [auto,setAuto]=useState(!!data.codexAuto),[autoActive,setAutoActive]=useState(!!data.codexAuto);
  const [autoTotal,setAutoTotal]=useState(0);
  const [selected,setSelected]=useState(new Set()),[edits,setEdits]=useState({}),[open,setOpen]=useState(null);
  const [error,setError]=useState(''),[allowAI,setAllowAI]=useState(false),[outcome,setOutcome]=useState(null);
  const [filter,setFilter]=useState('all'),[query,setQuery]=useState(''),[page,setPage]=useState(0);
  const [lookup,setLookup]=useState(false),[keyword,setKeyword]=useState(''),[matched,setMatched]=useState('');
  const term=keyword.trim(),canSearch=term.length>=2&&term.length<=100;
  const serial=useRef(0),list=useRef(),check=useRef();
  const items=result?.items||[],allCount=items.length;
  const missingKey=!data.security.hasKey,cockpit=data.settings.provider==='cockpit';
  const filtered=useMemo(()=>{
    const term=query.trim().toLowerCase();
    return items.filter(x=>(filter==='all'||(filter==='selected'?selected.has(x.id):x.confidence==='review'))&&(!term||
      [x.question,x.answer,x.day,...x.papers.flatMap(p=>[p.title,p.arxiv,p.doi])].join(' ').toLowerCase().includes(term)));
  },[items,selected,filter,query]);
  const groupSize=30,last=Math.max(0,Math.ceil(filtered.length/groupSize)-1),offset=Math.min(page,last)*groupSize;
  const checked=filtered.filter(x=>selected.has(x.id)).length;
  const needReview=items.filter(x=>x.confidence==='review').length;
  const busy=!!action,refining=action==='refine',saving=action==='save';
  const scanning=action==='scan',showList=!!allCount&&!scanning&&!outcome;
  useEffect(()=>{
    if(check.current)check.current.indeterminate=checked!==0&&checked<filtered.length;
  },[checked,filtered.length,showList]);
  useEffect(()=>{if(list.current)list.current.scrollTop=0;},[query,filter,offset]);
  function toggle(ids,yes){
    setSelected(old=>{const next=new Set(old);for(const id of ids)if(yes)next.add(id);else next.delete(id);return next;});
  }
  async function request(name,args={}){
    const ticket=++serial.current;
    setAction(name);setProgress(null);setError('');
    try{
      const reply=await (name==='scan'?ipc.codexScan(args):name==='save'?ipc.codexImport(args):ipc.codexRefine(args));
      if(ticket!==serial.current||!reply)return;
      if(name==='save'){
        setOutcome(reply);onDay(reply.day||result?.autoDay);
        return;
      }
      setResult(reply);setOpen(null);setPage(0);
      if(name==='scan'){
        setMatched(args.keyword||'');setLookup(false);setKeyword(args.keyword||'');
        if(reply.autoAdded){setAutoTotal(n=>n+reply.autoAdded);onDay(reply.autoDay);}
        setFilter('all');setQuery('');setEdits({});setAllowAI(false);
        setSelected(new Set(reply.items.filter(x=>x.confidence==='high').map(x=>x.id)));
      }else{
        // A candidate downgraded by GPT requires an explicit recheck.
        setSelected(new Set(reply.items.filter(x=>selected.has(x.id)&&x.confidence==='high').map(x=>x.id)));
        setEdits(old=>Object.fromEntries(Object.entries(old).filter(([id,v])=>!selected.has(id)||v.existingId||v.manual)));
        setFilter('all');setQuery('');
      }
    }catch(e){if(ticket===serial.current)setError(e.message||'操作未完成，请重试。');}
    finally{if(ticket===serial.current)setAction('');}
  }
  useEffect(()=>{
    const off=ipc.on('codexProgress',setProgress);
    request('scan');
    return()=>{++serial.current;off();ipc.codexCancel().catch(()=>{});};
  },[]);
  function dismiss(){
    if(saving)return;
    ++serial.current;
    if(outcome)toast('已导入 '+outcome.added+' 条 Codex 问答');
    close();
  }
  async function disableAuto(){
    const ticket=++serial.current;setAction('disable');setError('');
    try{await ipc.codexAuto({enabled:false});if(ticket===serial.current){setAuto(false);setAutoActive(false);}}
    catch(e){if(ticket===serial.current)setError(e.message);}
    finally{if(ticket===serial.current)setAction('');}
  }
  function refine(){
    if(!window.confirm('选中的 '+selected.size+' 条问答片段将'+(cockpit?'经 Cockpit 转发给外部模型':'发送给 OpenAI')+'，每条最多包括提问前 900 字和回答前 1200 字。调用 '+data.settings.model+' 会消耗额度或产生费用。继续吗？'))return;
    request('refine',{ids:[...selected]});
  }
  function save(){
    const rows=items.filter(x=>selected.has(x.id)).map(({id})=>{
      const edit=edits[id]||{};
      return {id,index:edit.manual?-1:edit.index||0,existingId:edit.existingId,title:edit.title?.trim()||undefined};
    });
    request('save',{items:rows,allowAI,auto});
  }
  const autoInfo=(autoActive||autoTotal>0)&&<div className="cx-auto">
    <span>{autoTotal?'已自动归档 '+autoTotal+' 条问答':autoActive?'已启用明确匹配时自动导入':''}</span>
    {autoTotal>0&&<button className="text-link" disabled={busy} onClick={dismiss}>查看阅读日志</button>}
    {autoActive&&<button className="text-link" disabled={busy} onClick={disableAuto}>关闭自动导入</button>}
  </div>;
  const controls=<div className="cx-actions">
    <Button icon={Search} disabled={busy} active={lookup} aria-expanded={lookup} onClick={()=>setLookup(v=>!v)}>按关键词补查</Button>
    <Button icon={FolderOpen} disabled={busy} onClick={()=>request('scan',{choose:true,full:true})}>选择历史目录</Button>
    {result?.custom&&<button className="text-link" disabled={busy} onClick={()=>request('scan',{reset:true,full:true})}>恢复默认目录</button>}
    <Button icon={RefreshCw} disabled={busy} onClick={()=>request('scan',{full:true})}>完整重扫</Button>
  </div>;
  const supplemental=lookup?<form className="cx-lookup" onSubmit={e=>{
    e.preventDefault();
    if(!busy&&canSearch)request('scan',{keyword:term,full:true});
  }}>
    <div><input autoFocus type="text" aria-label="补查关键词" placeholder="输入论文标题、术语或编号" maxLength={100}
      value={keyword} onChange={e=>setKeyword(e.target.value)} disabled={busy}/>
      <button type="submit" disabled={!canSearch||busy} className="primary">开始补查</button>
      <Button label="收起补查" icon={X} disabled={busy} onClick={()=>setLookup(false)}/>
    </div>
    <small>输入 2–100 个字符，重新查找本机历史中的提问和回答。补查不会自动导入或调用 GPT。</small>
  </form>:matched?<div className="cx-matched">
    <span title={matched}>补查结果 · {matched}</span>
    <button className="text-link" disabled={busy} onClick={()=>request('scan',{full:true})}>返回全部候选</button>
  </div>:null;
  const scanInfo=result?<span>检查 {result.files} 个来源{result.sqliteThreads>0&&<>，含 {result.sqliteThreads} 个本机历史库会话</>} · 未变 {result.skipped} · 已导入 {result.duplicates}
    {result.failed>0&&<span className="cx-problem"> · {result.failed} 个来源读取失败</span>}</span>:null;
  return <Modal title="同步 Codex" className="cx-modal" onClose={dismiss}>
    {outcome?<div className="cx-state" role="status">
      <Check size={28}/><h3>已导入 {outcome.added} 条问答</h3>
      <p>关联 {outcome.papers} 篇文献，跳过 {outcome.duplicates} 条重复问答。{autoTotal>0?'本次还自动归档了 '+autoTotal+' 条问答。':''}可在原提问日查看，也能从论文侧栏继续阅读。</p>
      <button className="primary" onClick={dismiss}>查看阅读日志<ArrowRight size={15}/></button>
    </div>:scanning?<div role="status" className="cx-state"><Busy text="正在本机查找论文讨论…"/>
      <progress max={Math.max(1,progress?.total||0)} value={progress?.total?progress.done:undefined}/>
      <p>{progress?.total?progress.done+' / '+progress.total+' 个来源':'正在读取 Codex 本机历史'}<br/>扫描不会改动对话，也不会调用 GPT。</p>
      <button className="outline" onClick={dismiss}>取消扫描</button>
    </div>:!showList?<div className="cx-state scroll" role="status">
      {error?<TriangleAlert size={27}/>:<History size={30}/>}
      <h3>{error?'未能完成操作':result?.missing||!result?.files?'未找到 Codex 历史':matched?'没有匹配的新问答':autoTotal?'同步完成':'暂无新的论文问答'}</h3>
      <p>{error||(!result?.files||result.missing?'请在有 Codex 对话的设备上运行见微，或手动选择保存历史的 .codex 目录。':matched?'可以换个关键词，再从本机对话中查找。':'已在本机检查新增和变化的对话。完整重扫可以重新查找先前跳过的问答。')}</p>
      {scanInfo&&<small>{scanInfo}</small>}{result?.warning&&<small className="cx-problem">{result.warning}</small>}{autoInfo}{controls}{supplemental}
      <button className="outline" onClick={dismiss}>关闭</button>
    </div>:<>
      <div className="cx-top">
        <div className="cx-info"><strong>{allCount} 条{matched?'匹配':'论文'}问答</strong><span>{scanInfo}</span>{controls}</div>
        {supplemental}{autoInfo}
        <div className="cx-filters">
          <div className="cx-views">{[['all','全部'],['review','待核对 '+needReview],['selected','已选 '+selected.size]].map(([key,name])=>
            <button key={key} disabled={busy} aria-pressed={filter===key} onClick={()=>{setFilter(key);setPage(0);}}>{name}</button>)}</div>
          <label className="cx-search"><Search size={14}/><input aria-label="搜索 Codex 问答" placeholder="搜索论文或问答" value={query} disabled={busy} onChange={e=>{setQuery(e.target.value);setPage(0);}}/>
            {query&&<Button label="清空搜索" icon={X} onClick={()=>setQuery('')}/>}</label>
        </div>
        <div className="cx-select"><label><input ref={check} type="checkbox" disabled={busy||!filtered.length} checked={!!filtered.length&&checked===filtered.length} onChange={e=>toggle(filtered.map(x=>x.id),e.target.checked)}/>全选{filtered.length!==allCount?'筛选结果':''}（{filtered.length}）</label>
          {last>0?<span className="cx-pages"><button disabled={busy||!offset} onClick={()=>setPage(offset/groupSize-1)}>上一页</button>
            {1+offset/groupSize} / {last+1}
            <button disabled={busy||offset/groupSize>=last} onClick={()=>setPage(offset/groupSize+1)}>下一页</button></span>:<span>展开核对问答与关联论文</span>}</div>
      </div>
      <div className="cx-results scroll" ref={list} inert={busy}>
        {filtered.slice(offset,offset+groupSize).map(x=><Candidate key={x.id} item={x} selected={selected.has(x.id)}
          toggle={()=>toggle([x.id],!selected.has(x.id))} expanded={open===x.id} expand={()=>setOpen(open===x.id?null:x.id)}
          edit={edits[x.id]} change={v=>setEdits(old=>({...old,[x.id]:v}))} library={data.lib.paper}/>)}
        {!filtered.length&&<div className="cx-empty">当前筛选下没有问答</div>}
      </div>
      <div className="cx-bottom">
        <div className="cx-consent scroll">
        {error&&<p role="alert" className="cx-problem">{error}</p>}
        {result.warning&&<p className="cx-problem">{result.warning}</p>}
        <div className="cx-local"><LockKeyhole size={13}/><span>只读本机 Codex 历史，可能包含多个账号。启用云同步后，已导入的问答会加密同步。</span></div>
        {!autoActive&&<label><input type="checkbox" checked={auto} disabled={busy} onChange={e=>setAuto(e.target.checked)}/><span>下次点击时自动导入明确匹配的问答 <small>仅限未检测到敏感信息的记录，不自动发送给 GPT</small></span></label>}
        <label><input type="checkbox" checked={allowAI} disabled={busy} onChange={e=>setAllowAI(e.target.checked)}/><span>将导入的问答用于自动总结和后续追问 <small>{cockpit?'经 Cockpit 转发给外部模型，消耗额度':'发送给 OpenAI，可能产生费用'}</small></span></label>
        </div>
        <div className="cx-footer">
          <div className="cx-refine"><button className="outline" disabled={!selected.size||selected.size>MAX_GPT||busy||missingKey} onClick={refine}><Sparkles size={15}/>GPT 辅助识别</button>
            <small>{missingKey?'请先在设置中连接模型服务':selected.size>MAX_GPT?'每次最多选择 60 条':cockpit?'经 Cockpit 转发所选片段':'仅发所选片段，按用量计费'}</small></div>
          <div className="cx-submit">
            {refining&&<Busy text={'正在识别'+(progress?.total?' '+progress.done+'/'+progress.total:'')}/>}
            <button className="btn" disabled={saving} onClick={dismiss}>{refining?'取消识别':'取消'}</button>
            {!refining&&<button className="primary" aria-label="导入选中" disabled={busy||!selected.size} onClick={save}>{saving?'正在导入…':'导入选中（'+selected.size+'）'}</button>}
          </div>
        </div>
      </div>
    </>}
  </Modal>;
}
export function CodexImport({data,toast,onDay}){
  const [visible,setVisible]=useState(false);
  return <>
    <Button className="cx-launch" icon={History} label="同步 Codex" onClick={()=>setVisible(true)}>同步 Codex</Button>
    {visible&&createPortal(<Review {...{data,toast,onDay}} close={()=>setVisible(false)}/>,document.body)}
  </>;
}
