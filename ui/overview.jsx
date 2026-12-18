import React,{useContext} from 'react';
import {TranslationSession,chineseText,useTranslations} from './bilingual.jsx';
import {ArrowRight,ArrowUpRight,CalendarDays} from 'lucide-react';
import {Modal,section,topics,watchHits,formatDay,weekday,Rich} from './common.jsx';
export function IssueOverview({issue,words,open,filter,close,published}){
  const all=issue.papers;
  const topicsUsed=topics.map(t=>({...t,n:all.filter(p=>section(p)===t).length})).filter(t=>t.n>0);
  const watched=all.filter(p=>watchHits(p,words).length);
  const exploration=all.filter(p=>p.topic==='ground'||p.topic==='explore');
  const {language,titles}=useContext(TranslationSession);
  const preview=useTranslations([...watched.slice(0,4),...exploration.slice(0,4)].map(p=>p.title),{enabled:language==='zh',background:true});
  const authors=new Set(all.flatMap(p=>p.authors.map(a=>a.toLowerCase().normalize('NFC'))));
  return <Modal title="当期概览" className="issue-overview" onClose={close}>
    <div className="ov-scroll scroll">
      <div className="ov-top"><CalendarDays size={17}/>{published?'正式发表 · 期刊与会议':formatDay(issue.date)+' · '+weekday(issue.date)}</div>
      <div className="ov-metrics">{[[all.length,'篇论文'],[topicsUsed.length,'个领域'],[authors.size,'位作者'],[watched.length,'篇命中关注']].map(([n,name])=><div key={name}><b>{n}</b><span>{name}</span></div>)}</div>
      <section className="ov-topics"><h3>按研究领域浏览</h3>
        {topicsUsed.map(t=><button key={t.key} onClick={()=>filter({topic:t.key})}>
          <span>{t.name}</span><div><i style={{background:t.color,width:(100*t.n/Math.max(...topicsUsed.map(x=>x.n)))+'%'}}/></div>
          <strong>{t.n}</strong><ArrowRight size={14}/></button>)}
        <p>按标题和摘要筛选，无人地面车探索优先。{published?'仅显示有 DOI 的期刊与会议论文。':'包含新发布和修订的论文。'}</p>
      </section>
      {[[watched,'关注命中'],[exploration,'自主探索']].map(([items,title],i)=><section className="ov-entries" key={title}>
        <div><h3>{title}</h3>{!i&&items.length>0&&<button className="text-link" onClick={()=>filter({filter:'watch'})}>查看全部 {items.length} 篇 <ArrowUpRight size={13}/></button>}</div>
        {items.slice(0,4).map(p=><button key={p.id} onClick={()=>open(p)}>
          <span><Rich text={language==='zh'?chineseText(p.title,titles?.[p.title]||preview.dict[p.title])||(preview.pending?'正在翻译题名…':'中文题名暂不可用'):p.title} terms={i?[]:watchHits(p,words)}/></span>
          <small>{i?section(p).name:watchHits(p,words)[0]}</small>
        </button>)}
        {!items.length&&<p>本期没有匹配项。</p>}
      </section>)}
    </div>
  </Modal>;
}
