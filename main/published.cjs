'use strict';
const {setTimeout:pause}=require('node:timers/promises');
const {canonicalDoi,day,localDay,sha,str,normalize,excerpts,limitedBytes}=require('./data.cjs');
const {classifyRobot}=require('./robotics.cjs');

const CACHE='published:1';
const TYPES={'journal-article':'journal','proceedings-article':'conference'};
const FIELDS='DOI,title,container-title,author,type,abstract,published,published-online,published-print,issued,volume,issue,page,article-number,publisher,subject,relation,update-to';
const ROWS=50;
const query='autonomous exploration unmanned ground vehicle mobile robot unknown environment';
function doiUrl(value){
  const doi=canonicalDoi(value);
  return doi?'https://doi.org/'+doi:'';
}

// Crossref fields may contain JATS and HTML entities. Text only, no external
// resource lookups, document rendering or XML entity resolution.
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'–',mdash:'—',minus:'−',times:'×',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”',hellip:'…'};
function entity(full,token){
  if(token[0]!=='#')return entities[token]??full;
  const code=token[1]==='x'?parseInt(token.slice(2),16):Number(token.slice(1));
  return code>=32&&code<=0x10ffff&&(code<0xd800||code>0xdfff)?String.fromCodePoint(code):' ';
}
function clean(value,limit=60000){
  let s=str(value,limit*2);
  for(let i=0;i<2;i++)s=s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-z]{2,8});/g,entity);
  return s.replace(/<\/?(?:[\w-]+:)?(?:sub|sup|italic|bold|i|b|em|strong)\b[^<>]{0,500}>/gi,'')
    .replace(/<\/?[a-z][^<>]{0,500}>/gi,' ').replace(/\s+/g,' ').trim().slice(0,limit);
}
function first(v,n){return Array.isArray(v)?clean(v[0],n):'';}
function publicationDate(item){
  // Prefer an actual publication event over the start of an upcoming issue.
  for(const key of ['published-online','published-print','published','issued']){
    const parts=item[key]?.['date-parts']?.[0];
    if(!Array.isArray(parts)||!parts.length||parts.length>3||!parts.every(Number.isInteger))continue;
    const [year,month=1,d=1]=parts;
    const date=[year,String(month).padStart(2,'0'),String(d).padStart(2,'0')].join('-');
    if(day(date))return {date,datePrecision:['','year','month','day'][parts.length]};
  }
  return null;
}
// Discovery requires a navigation, mapping or exploration task in the title.
// This avoids papers whose only connection is a passing remark in the abstract.
const task=/\b(?:explor\w+|mapping|slam|navigation|navigating|plann\w+|pathfinding|avoidance|frontiers?|waypoints?)\b|探索|导航|建图|避障|规划/i;
const offDomain=/\b(?:human[\W_]+robot (?:trust|interaction)|exploration of (?:unknown )?(?:soft |deformable )?objects?|ontology shift)\b/i;
const withdrawn=/\b(?:retract(?:ion|ed)|withdraw(?:n|al)|erratum|corrigendum|expression of concern|correction to|publisher.s note|preprints?|arxiv|condensed matter)\b|勘误|撤稿|预印本|凝聚态/i;
function candidate(item,until,from){
  if(!item||!Object.hasOwn(TYPES,item.type))return null;
  const doi=canonicalDoi(item.DOI),title=first(item.title,1600),venue=first(item['container-title'],900);
  const date=publicationDate(item);
  if(!doi||!title||!venue||!date||!task.test(title)||offDomain.test(title)||date.date<from||date.date>until||
     withdrawn.test(title+' '+venue)||item.relation?.['is-preprint-of']||
     Array.isArray(item['update-to'])&&item['update-to'].length||
     Array.isArray(item.subject)&&item.subject.some(s=>withdrawn.test(str(s,300))))return null;
  const summary=clean(item.abstract).replace(/^abstract\b\s*[:—–-]?\s*/i,'');
  const match=classifyRobot({title,summary});
  if(!match)return null;
  const authors=(Array.isArray(item.author)?item.author:[]).slice(0,120)
    .map(a=>[clean(a?.given,200),clean(a?.family,200)].filter(Boolean).join(' ')||clean(a?.name,400)).filter(Boolean);
  return normalize({
    ...match,...date,doi,title,venue,summary,authors,id:'pub-'+sha(doi),pubType:TYPES[item.type],
    publisher:clean(item.publisher,400),volume:clean(item.volume,60),issue:clean(item.issue,60),
    page:clean(item.page,100)||clean(item['article-number'],100),excerpt:true,AI:excerpts(summary)
  },date.date);
}

function ranked(papers){
  const out=[],ids=new Set(),titles=new Set();
  const eligible=papers.map(p=>({p,match:classifyRobot(p)})).filter(x=>x.match);
  eligible.sort((a,b)=>b.match.score-a.match.score||Number(!!b.p.summary)-Number(!!a.p.summary)||
    b.p.date.localeCompare(a.p.date)||a.p.id.localeCompare(b.p.id));
  for(const {p} of eligible){
    const title=p.title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
    if(!title||ids.has(p.id)||titles.has(title))continue;
    ids.add(p.id);titles.add(title);out.push(p);
    if(out.length>=ROWS*2)break;
  }
  return out;
}
function parsePublished(items,until=localDay(),from='1900-01-01'){
  if(!Array.isArray(items)||!day(until)||!day(from))throw Error('出版记录格式无效');
  return ranked(items.slice(0,ROWS*2).map(item=>candidate(item,until,from)).filter(Boolean));
}
class Published {
  constructor(store,fetcher){this.store=store;this.fetch=fetcher;}
  initial(){
    const cache=this.store.getLocal(CACHE);
    const papers=[];
    if(Array.isArray(cache?.papers))for(const p of cache.papers.slice(0,ROWS*2)){
      try{
        if(p?.published===true&&p.excerpt===true&&p.date<=localDay()&&!withdrawn.test(p.title+' '+p.venue)){
          const paper=normalize(p,p.date);
          if(paper.published)papers.push(paper);
        }
      }catch{/* A broken cache item must never make the reader unusable. */}
    }
    const rows=ranked(papers);
    const knownEmpty=cache?.papers?.length===0&&cache.empty===true&&Number.isFinite(cache.updated);
    const saved=!!rows.length||knownEmpty;
    return {papers:rows,origin:saved?'cache':'empty',updated:saved&&Number.isFinite(cache.updated)?cache.updated:0};
  }
  async read(refresh=false){
    if(!refresh){
      const saved=this.initial();
      if(saved.origin==='cache')return saved;
    }
    return this.refresh();
  }
  async refresh(){
    if(!this.updating)this.updating=this.fetchLatest().finally(()=>{this.updating=null;});
    return this.updating;
  }
  async fetchLatest(){
    const until=localDay(),from=(Number(until.slice(0,4))-2)+'-01-01';
    const prior=this.initial(),fresh=[],complete=new Set();
    let limited=false,received=0;
    for(const type of Object.keys(TYPES)){
      if(type==='proceedings-article')await pause(250);
      const url=new URL('https://api.crossref.org/works');
      url.search=new URLSearchParams({'query.title':query,filter:'type:'+type+',from-pub-date:'+from+',until-pub-date:'+until,
        rows:String(ROWS),select:FIELDS}).toString();
      try{
        const r=await this.fetch(url.href,{signal:AbortSignal.timeout(18000),credentials:'omit',cache:'no-store',redirect:'error'});
        if(r.status===429){limited=true;break;}
        if(!r.ok)continue;
        const body=JSON.parse((await limitedBytes(r,6*1024*1024)).toString('utf8'));
        const items=body?.message?.items;
        if(body?.status!=='ok'||!Array.isArray(items)||items.length>ROWS||items.some(p=>p?.type!==type))continue;
        received++;
        const subset=parsePublished(items,until,from);
        if(!subset.length)continue;
        fresh.push(...subset);
        complete.add(TYPES[type]);
      }catch{/* Keep the last good results for this publication type. */}
    }
    if(!fresh.length){
      // A completed search with zero matches is reusable. A partial response
      // or network failure must never replace an existing offline catalogue.
      if(received===Object.keys(TYPES).length&&!prior.papers.length){
        const updated=Date.now();
        this.store.local(CACHE,{papers:[],updated,empty:true});
        return {papers:[],origin:'live',updated};
      }
      return {...prior,error:limited?'Crossref 请求过于频繁，请稍后再试。':'暂未取得相关的正式发表论文，请稍后重试。'};
    }
    const papers=ranked([...fresh,...prior.papers.filter(p=>!complete.has(p.pubType))]);
    const updated=Date.now();
    this.store.local(CACHE,{papers,updated});
    return {papers,origin:'live',updated,...(complete.size<2?{
      error:(complete.has('journal')?'会议':'期刊')+'论文暂未更新，已保留可用的缓存。'
    }:{})};
  }
}
module.exports={Published,parsePublished,doiUrl};
