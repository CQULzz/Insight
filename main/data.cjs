'use strict';
const crypto = require('node:crypto');

const {classifyRobot}=require('./robotics.cjs');
const sources=['https://rss.arxiv.org/atom/cs.RO','https://rss.arxiv.org/rss/cs.RO'];
const arxivId = id => typeof id === 'string' && /^\d{4}\.\d{4,5}(?:v\d+)?$/.test(id);
const pdfId = id => typeof id === 'string' && /^pdf-[0-9a-f]{64}$/.test(id);
const refId = id => typeof id === 'string' && /^ref-[0-9a-f]{64}$/.test(id);
const pubId = id => typeof id === 'string' && /^pub-[0-9a-f]{64}$/.test(id);
const paperId = id => arxivId(id) || pdfId(id) || refId(id) || pubId(id);
// Restrict the resolver to conventional Crossref DOI suffixes. Never accept a
// URL, separators or path traversal from a remote record as an external link.
function canonicalDoi(value){
  if(typeof value!=='string'||value.length>220)return '';
  const doi=value.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'').toLowerCase();
  if(doi.length>160||!/^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/.test(doi)||
     doi.split('/').some(part=>!part||part==='.'||part==='..'))return '';
  return doi;
}
function publishedIdentity(p){
  const doi=canonicalDoi(p?.doi);
  return !!doi&&p.id==='pub-'+sha(doi)&&['journal','conference'].includes(p.pubType)&&!!str(p.venue);
}
// Imported PDF files are content-addressed, including copies associated with
// a published work. arXiv downloads are disposable caches, never PDF uploads.
function pdfKeyFor(paper){
  if(pdfId(paper?.id))return paper.id;
  return pubId(paper?.id)&&pdfId(paper.pdfKey)?paper.pdfKey:'';
}
const day = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !!Date.parse(d + 'T12:00Z') &&
  new Date(d + 'T12:00Z').toISOString().slice(0,10) === d;
function localDay(time = Date.now()) {
  const d = new Date(time);
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
}
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const str = (v, limit=60000) => typeof v === 'string' ? v.trim().slice(0,limit) : '';
const array = v => Array.isArray(v) ? v.filter(s => typeof s === 'string').slice(0,3000) : [];
const AI_FIELDS = ['tldr','motivation','method','result','conclusion'];
const accents = { "'":'\u0301', '"':'\u0308', '\x60':'\u0300', '^':'\u0302', '~':'\u0303',
  '=':'\u0304', '.':'\u0307', v:'\u030c', c:'\u0327', k:'\u0328', H:'\u030b', u:'\u0306' };
const letters = {ss:'ß',o:'ø',O:'Ø',ae:'æ',AE:'Æ',l:'ł',L:'Ł',dh:'ð',DH:'Ð',aa:'å',AA:'Å'};
function tex(value) {
  return str(value).split(/(\$[^$]+\$)/g).map((part,i) => i%2 ? part : part
    .replace(/\\(['"\x60^~=.vckHu])(?:\{(\\?[A-Za-z])\}|(\\?[A-Za-z]))/g,
      (_, mark, grouped, bare) => (grouped || bare).replace(/^\\/,'') + accents[mark])
    .replace(/\{\\(ss|[oOlL]|ae|AE|dh|DH|aa|AA)\}|\\(ss|[oOlL]|ae|AE|dh|DH|aa|AA)(?![a-zA-Z])/g,
      (_, grouped, bare) => letters[grouped || bare])
    .replace(/\{(\p{L}\p{M}*)\}/gu,'$1').normalize('NFC')).join('');
}
function normalize(raw, date) {
  if (!paperId(raw?.id)) throw new Error('文献编号无效');
  const reference=refId(raw.id), local = reference||pdfId(raw.id), published=pubId(raw.id);
  if(published&&(!publishedIdentity(raw)||!day(date)))throw Error('正式发表文献的编号或出版信息无效');
  const names = array(raw.authors).map(a => tex(a.slice(0,500)));
  let authors = names;
  const combined = names.join(', ');
  if (/\([^()]+\)/.test(combined)) {
    const cleaned = combined.replace(/\s*\([^()]+\)(?=, |$)/g,'');
    if (!/[()]/.test(cleaned)) authors = cleaned.split(', ').filter(Boolean);
  }
  return {
    ...(!local&&['ground','explore','navigation'].includes(raw.topic)?{topic:raw.topic,
      reason:str(raw.reason,100),announcement:str(raw.announcement,16),excerpt:raw.excerpt===true}:{}),
    id:raw.id, title:tex(str(raw.title,1600)) || '未命名论文', authors,
    date: day(date) ? date : localDay(), local, categories:array(raw.categories).slice(0,80).map(s=>s.slice(0,100)),
    summary:tex(raw.summary), AI: Object.fromEntries(AI_FIELDS.map(k=>[k,tex(str(raw.AI?.[k],18000))])),
    year:local ? str(raw.year,4) : published?date.slice(0,4):'20'+raw.id.slice(0,2),
    pages: local ? Math.min(Number(raw.pages)||0,5000) : published&&pdfId(raw.pdfKey)?Math.max(0,Math.min(Math.trunc(Number(raw.pages))||0,5000)):0,
    ...(published?{
      published:true,...(pdfId(raw.pdfKey)?{pdfKey:raw.pdfKey}:{}),doi:canonicalDoi(raw.doi),venue:str(raw.venue,900),pubType:raw.pubType,
      publisher:str(raw.publisher,400),volume:str(raw.volume,60),issue:str(raw.issue,60),page:str(raw.page,100),
      datePrecision:['month','year'].includes(raw.datePrecision)?raw.datePrecision:'day',
      source:raw.pubType==='journal'?'期刊论文':'会议论文'
    }:{doi:str(raw.doi,160),...(reference?{reference:true}:{}),source:reference?'Codex':local?'本地 PDF':'arXiv'})
  };
}
async function limitedBytes(response, maxBytes) {
  if (Number(response.headers.get('content-length'))>maxBytes) throw new Error('文件超过大小限制');
  const list=[]; let size=0;
  for await (const b of response.body) {
    size+=b.byteLength;
    if (size>maxBytes) throw new Error('文件超过大小限制');
    list.push(Buffer.from(b));
  }
  return Buffer.concat(list);
}
// Keep original sentences intact. A missing finding is preferable to invented evidence.
function excerpts(summary){
  const sentences=Array.from(new Intl.Segmenter('en',{granularity:'sentence'}).segment(summary),s=>s.segment.trim()).filter(Boolean);
  const used=new Set();
  function take(pattern,reverse=false){
    for(const s of reverse?[...sentences].reverse():sentences){
      if(!used.has(s)&&pattern.test(s)){used.add(s);return s;}
    }
    return '';
  }
  const method=take(/\b(?:we (?:present|propose|introduce|develop|design|formulate|build)|our (?:method|approach|framework|system)|this (?:paper|article|work|study) (?:presents|proposes|introduces|develops))\b/i);
  const result=take(/\b(?:outperforms?|results? (?:demonstrate|show|suggest|indicate)|achiev\w+|success rate|experiments? (?:on|in|show|demonstrate)|evaluat\w*|we (?:find|show)|reduce[sd]? by)\b|\d\s*%/i,true);
  const conclusion=take(/\b(?:these (?:results|findings)|our (?:results|findings)|findings suggest|demonstrat(?:e|es|ing) that|we conclude|highlight\w*|indicat\w* that|suggest\w* that|future work|enabl\w*|paves? the way|demonstrat(?:e|es|ing) (?:an?|the) (?:effective|potential|feasibility))\b/i,true);
  const motivation=take(/\b(?:challeng\w*|unexplored|remains?|problem|limitation\w*|difficult|crucial|requires?|however|goal|limited|existing|current)\b/i)||take(/./);
  return {tldr:method||motivation||sentences[0]||'',motivation,method,result,conclusion};
}
const isDiscoveryCategory=categories=>Array.isArray(categories)&&categories.includes('cs.RO')&&
  !categories.some(c=>/^cond-mat(?:\.|$)/i.test(c));
function parseFeed(text){
  const {announcements}=require('./announcements.cjs');
  const {date,rows}=announcements(text);
  if(!day(date))throw Error('公告日期无效');
  const found=new Map();
  for(const raw of rows){
    if(!arxivId(raw.id)||found.has(raw.id)||!isDiscoveryCategory(raw.categories))continue;
    const match=classifyRobot(raw);
    if(!match)continue;
    const paper=normalize({...raw,...match,excerpt:true,AI:excerpts(raw.summary)},date);
    found.set(raw.id,{paper,score:match.score});
  }
  const papers=[...found.values()].sort((a,b)=>b.score-a.score||
    Number(a.paper.announcement.startsWith('replace'))-Number(b.paper.announcement.startsWith('replace'))||
    b.paper.id.localeCompare(a.paper.id)).map(x=>x.paper);
  return {date,papers};
}
class Feed {
  constructor(store,fetcher){
    this.store=store;this.fetch=fetcher;
    // Only disposable issue caches are migrated. Personal records are never
    // removed by an upgrade, even if they came from an earlier publication.
    if(store.getLocal('discoverySource')!=='robotics:1'){
      store.transaction(()=>{
        store.db.exec('DELETE FROM issues');
        store.local('dates',undefined);store.local('lastDate',undefined);
        store.local('discoverySource','robotics:1');
      });
    }
    this.dates=this.savedDates();
  }
  savedDates(){return this.store.db.prepare('SELECT day FROM issues ORDER BY day DESC').all().map(r=>r.day);}
  async fetchLatest(){
    for(const url of sources){
      try{
        const r=await this.fetch(url,{signal:AbortSignal.timeout(12000),credentials:'omit',cache:'no-store',redirect:'error'});
        if(!r.ok){if(r.status===429)break;continue;}
        const {date,papers}=parseFeed((await limitedBytes(r,8*1024*1024)).toString('utf8'));
        this.store.cache(date,papers);
        this.dates=this.savedDates();
        this.liveDate=date;
        return {dates:this.dates,live:true};
      }catch{}
    }
    this.liveDate='';
    return {dates:this.dates,live:false};
  }
  async calendar(refresh=false){
    // A day with zero matching papers is also a successful, saved issue.
    if(!refresh&&this.initial().origin!=='empty')return {dates:this.dates,live:false};
    if(!this.updating)this.updating=this.fetchLatest().finally(()=>{this.updating=null;});
    return this.updating;
  }
  cached(date){
    const papers=this.store.cached(date);
    // An older installation might still open the same profile after migration.
    // Never show an older feed, even offline or via a date deep link.
    if(papers&&(!Array.isArray(papers)||!papers.every(p=>p?.excerpt===true&&
      ['ground','explore','navigation'].includes(p.topic)&&isDiscoveryCategory(p.categories)))){
      this.store.db.prepare('DELETE FROM issues WHERE day=?').run(date);
      this.dates=this.savedDates();
      return null;
    }
    return papers?{date,papers,origin:this.liveDate===date?'live':'cache'}:null;
  }
  initial(){
    const date=this.store.getLocal('lastDate',this.dates[0]);
    return (date&&this.cached(date))||(this.dates[0]&&this.cached(this.dates[0]))||{date:localDay(),papers:[],origin:'empty'};
  }
  async issue(date,refresh=false){
    if(!day(date))throw Error('日期格式无效');
    if(refresh&&this.liveDate!==date&&date===this.dates[0])await this.calendar(true);
    return this.cached(date)||{date,origin:'missing',papers:[]};
  }
}
module.exports={Feed,pdfKeyFor,pubId,canonicalDoi,publishedIdentity,refId,AI_FIELDS,localDay,day,sha,str,arxivId,pdfId,paperId,normalize,parseFeed,tex,limitedBytes,excerpts};
