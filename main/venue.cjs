'use strict';
const {SaxesParser}=require('saxes');
const {setTimeout:pause}=require('node:timers/promises');
const {canonicalDoi,arxivId,publishedIdentity,day,localDay,sha,str,limitedBytes}=require('./data.cjs');

const compact=s=>str(s,2400).replace(/\s+/g,' ').trim();
const plain=s=>compact(s).replace(/<\/?[a-z][^<>]{0,100}>/gi,'').replace(/&amp;/gi,'&').replace(/&(?:nbsp|ndash|mdash);/gi,' ');
const keyOf=s=>plain(s).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const invalid=/\b(?:preprints?|arxiv|biorxiv|medrxiv|submitted|accepted|forthcoming|unpublished|in preparation|in press|under review|to appear|to be published|scheduled for publication|withdrawn|retract(?:ed|ion)|erratum|corrigendum|expression of concern|correction to)\b|投稿|录用|待刊|预印本|在审|撤稿|勘误|即将发表/i;
const kindOf={'journal-article':'journal','proceedings-article':'conference'};
const MISSING=Object.freeze({status:'missing'}),ERROR=Object.freeze({status:'error'}),IDLE=Object.freeze({status:'idle'});
const YEAR=/(?:19|20)\d{2}/g;
const SECOND=1000;

function arxivRecord(xml,id){
  const parser=new SaxesParser(),stack=[],items=[];
  let entry;
  parser.on('doctype',()=>{throw Error('Unexpected XML doctype');});
  parser.on('opentag',({name})=>{
    if(stack.length>20)throw Error('Invalid Atom depth');
    if(name==='entry'){
      if(entry||items.length)throw Error('Unexpected number of entries');
      entry={authors:[]};
    }
    stack.push({name,text:''});
  });
  const append=s=>{const tag=stack.at(-1);if(tag&&tag.text.length<4096)tag.text+=s;};
  parser.on('text',append);parser.on('cdata',append);
  parser.on('closetag',()=>{
    const {name,text}=stack.pop();
    if(!entry)return;
    const parent=stack.at(-1)?.name;
    if(name==='entry'){items.push(entry);entry=null;return;}
    if(name==='name'&&parent==='author')entry.authors.push(compact(text));
    if(parent!=='entry')return;
    if(name==='id')entry.id=compact(text).match(/^https?:\/\/arxiv\.org\/abs\/(\d{4}\.\d{4,5})(?:v\d+)?$/i)?.[1];
    if(name==='title')entry.title=compact(text);
    if(name==='arxiv:doi')entry.doi=canonicalDoi(text);
    if(name==='arxiv:journal_ref')entry.ref=compact(text);
    if(name==='arxiv:comment')entry.comment=compact(text);
  });
  parser.write(xml).close();
  if(items.length!==1||items[0].id!==id)throw Error('Unverified arXiv identifier');
  return items[0];
}

// The author-supplied journal_ref is an unstructured citation. Ignore comments,
// acceptance announcements and ambiguous references. Never infer a venue from
// a publisher, a DOI prefix, an abstract or a PDF's bibliography.
function citedVenue(p){
  const ref=p.ref;
  if(!ref||ref.length>520||invalid.test(ref)||/https?:|[;；]/i.test(ref))return null;
  const years=[...new Set(ref.match(YEAR)||[])];
  if(years.length!==1||years[0]>localDay().slice(0,4))return null;
  if(!/\b(?:vol(?:ume)?\.?\s*\d|pp?\.\s*\d|pages?\s*\d|\d+\s*[-–—]\s*\d+|\d+\s*\(\d+\)\s*[:,])|第\s*\d+\s*[卷期页]/i.test(ref))return null;
  const venue=ref.split(/\s*[,，]\s*(?=(?:vol(?:ume)?\.?|no\.?|pp?\.|pages?|\d+\s*\(|(?:19|20)\d{2}(?:\D|$)))|\s+(?=(?:vol(?:ume)?\.?\s*\d|\d+\s*\(\d+\)\s*[:,]))/i)[0].trim();
  const conference=/\b(?:proceedings|conference|symposium|workshop|congress|ICRA|IROS|RSS|ICML|NeurIPS|CVPR)\b|会议|研讨会/i.test(venue);
  const journal=/\b(?:journal|transactions|letters|magazine|review|annals|periodical|scientific reports|IEEE access)\b|学报|期刊|杂志/i.test(venue);
  if(journal===conference||venue.length<4||venue===ref)return null;
  return {status:'found',kind:journal?'journal':'conference',venue,year:years[0],doi:'',source:'arXiv'};
}
// Acceptance is an author statement, never a publication date. Parse only
// direct declarations in the two author metadata fields, not the abstract,
// title, cited papers, or a workshop named after a larger conference.
const conferences=[
  'AAAI','ICRA','IROS','RSS','CoRL','ICML','NeurIPS','ICLR','IJCAI','CVPR','ICCV','ECCV',
  'WACV','ICAPS','IAV','ITSC','IV','AAMAS','ISRR','ICAR','CASE','RO-MAN','ICUAS',
  'IEEE International Conference on Robotics and Automation',
  'IEEE/RSJ International Conference on Intelligent Robots and Systems',
  'Robotics: Science and Systems','Conference on Robot Learning','AAAI Conference on Artificial Intelligence'
];
const journals=[
  'RA-L','RAL','T-RO','TRO','IJRR','JFR','T-ASE','T-ITS','IEEE Robotics and Automation Letters',
  'IEEE Transactions on Robotics','IEEE Transactions on Intelligent Transportation Systems',
  'IEEE Transactions on Automation Science and Engineering','International Journal of Robotics Research',
  'Journal of Field Robotics','Robotics and Autonomous Systems','Autonomous Robots','Science Robotics'
];
function acceptedVenue(p){
  const fields=[p.comment,p.ref].filter(Boolean);
  if(fields.some(s=>/\b(?:withdraw\w*|retract\w*|reject\w*|rescind\w*|revok\w*|not accepted|conditionally accepted|pending acceptance|subject to|references?|cited|companion paper|earlier version|previous version)\b|撤稿|拒稿|未录用/i.test(s)))return null;
  const seen=new Map();
  for(const field of fields){
    for(const part of field.split(/[;；]|\.(?=\s|$)/)){
      const clause=part.trim().replace(/^comments?:\s*/i,'');
      const declaration=clause.match(/^(?:(?:this |the )?(?:paper|work|manuscript|article) (?:was |is |has been )?)?accepted (?:for (?:publication|presentation) )?(?:by|at|in|to) (?:the )?(.+)$/i);
      if(!declaration)continue;
      const match=declaration[1].match(/^(?:(20\d\d) )?(.+?)(?:\s*[-–—'’ ]\s*(20\d\d|\d\d))?(?: \((?:oral|poster|spotlight)\))?$/i);
      if(!match||match[1]&&match[3])continue;
      const raw=match[3]||match[1]||'',year=raw.length===2?'20'+raw:raw;
      if(Number(year)>Number(localDay().slice(0,4))+2)continue;
      const name=match[2].toLowerCase();
      const conference=conferences.find(n=>n.toLowerCase()===name.replace(/^ieee(?:\/(?:rsj|cvf))? (?=[a-z-]+$)/,''));
      const venue=conference||journals.find(n=>n.toLowerCase()===name.replace(/^ieee (?=[a-z-]+$)/,''));
      if(!venue)continue;
      seen.set(venue+year,{status:'accepted',kind:conference?'conference':'journal',venue,year,doi:'',source:'arXiv'});
    }
  }
  return seen.size===1?[...seen.values()][0]:null;
}
// Never lose a verified publication when a service temporarily returns fewer
// matches. A manual refresh may promote an acceptance to a published record.
function evidenceRank(record){
  if(record?.status==='found')return record.source==='Crossref'?3:2;
  return record?.status==='accepted'?1:0;
}
function publishedYear(item){
  for(const field of ['published-online','published-print','published','issued']){
    const parts=item[field]?.['date-parts']?.[0];
    if(!Array.isArray(parts)||parts.length<1||parts.length>3||!parts.every(Number.isInteger))continue;
    const [y,m=1,d=1]=parts;
    const date=[y,String(m).padStart(2,'0'),String(d).padStart(2,'0')].join('-');
    if(day(date)&&y>=1800)return date<=localDay()?String(y):'';
  }
  return '';
}
function sameAuthors(names,authors){
  if(!names?.length||!Array.isArray(authors)||!authors.length)return false;
  const seen=new Set();
  for(const [i,a] of authors.slice(0,150).entries()){
    const family=keyOf(a?.family),given=keyOf(a?.given);
    if(!family||!given){if(!i)return false;continue;}
    const match=names.findIndex((name,j)=>{
      if(seen.has(j))return false;
      const n=keyOf(name);
      if(n===family+given||n===given+family)return true;
      if(!n.endsWith(family))return false;
      const first=keyOf(name.split(/\s+/)[0]),other=keyOf(a.given.split(/\s+/)[0]);
      return !!first&&!!other&&(first===other||(Math.min(first.length,other.length)===1&&first[0]===other[0]));
    });
    if(!i&&match!==0)return false;
    if(match>=0)seen.add(match);
  }
  return seen.size>=Math.min(2,Math.max(names.length,authors.length));
}
function matchWork(item,p,doi){
  if(!item||!Object.hasOwn(kindOf,item.type)||item.relation?.['is-preprint-of']||
    item['update-to']?.length||item['updated-by']?.some?.(u=>/retract|withdraw/i.test(u?.type)))return null;
  if(!Array.isArray(item['container-title'])||!Array.isArray(item.title))return null;
  const id=canonicalDoi(item.DOI),venue=plain(item['container-title'][0]),title=plain(item.title[0]);
  const year=publishedYear(item);
  if(!year||!venue||venue.length>900||!title||!id||invalid.test(title+' '+venue)||id.startsWith('10.48550/arxiv.'))return null;
  if(doi&&id!==doi)return null;
  const t=keyOf(p.title);
  // Bare identifiers produced on import carry no meaningful title to compare.
  const noTitle=!t||t===keyOf('DOI '+doi)||t===keyOf(doi)||p.title==='未命名论文';
  if(!noTitle&&keyOf(title)!==t)return null;
  if(!doi&&(t.length<16||!sameAuthors(p.authors,item.author)))return null;
  return {status:'found',kind:kindOf[item.type],venue,year,doi:id,source:'Crossref'};
}

class VenueLookup {
  constructor(store,fetcher){
    this.db=store.db;this.fetch=fetcher;this.pending=new Map();this.backoff=new Map();
    this.queues=new Map();this.next=new Map();this.blocked=new Map();
    this.db.exec('CREATE TABLE IF NOT EXISTS venue_cache (hash TEXT PRIMARY KEY, value TEXT NOT NULL, created INTEGER NOT NULL)');
    this.readCache=this.db.prepare('SELECT value FROM venue_cache WHERE hash=?');
    this.writeCache=this.db.prepare('INSERT OR REPLACE INTO venue_cache(hash,value,created) VALUES(?,?,?)');
  }
  read(p){
    if(p?.published&&publishedIdentity(p)&&day(p.date)&&p.date<=localDay()&&!invalid.test(p.venue))
      return {cached:{status:'found',kind:p.pubType,venue:p.venue,year:p.date.slice(0,4),doi:canonicalDoi(p.doi),source:'Crossref'}};
    const local=p?.local||p?.reference;
    const id=!local&&arxivId(p?.id)?p.id.replace(/v\d+$/,''):'';
    const doi=local?canonicalDoi(p.doi):'';
    if(!id&&!doi)return {};
    const hash=sha('venue:1:'+JSON.stringify(id?['arxiv',id]:['doi',doi,keyOf(p.title)]));
    const row=this.readCache.get(hash);
    let cached;
    try{
      if(row){
        const value=JSON.parse(row.value);
        if(value.status==='found'||value.status==='accepted')cached=value;
        // Older misses did not check author acceptance notices. Recheck only
        // those arXiv entries once. Neither successful results nor new misses
        // expire with age, and imported DOIs still require an explicit click.
        if(value.status==='missing')cached=id&&!value.checkedAcceptance?{...MISSING,stale:true}:MISSING;
      }
    }catch{/* A damaged cache entry may be fetched again. */}
    return {id,doi,local,hash,cached};
  }
  peek(p){
    return this.read(p).cached||IDLE;
  }
  async lookup(p,{cacheOnly=false,force=false}={}){
    const {id,doi,local,hash,cached}=this.read(p);
    if(cacheOnly||!hash||!force&&(local||cached&&!cached.stale))return cached||IDLE;
    if(this.pending.has(hash))return this.pending.get(hash);
    if(!force&&this.backoff.get(hash)>Date.now())return cached||ERROR;
    const task=this.resolve(id,doi,p,cached).then(result=>{
      if(evidenceRank(result)<evidenceRank(cached))return {...cached,refreshFailed:true};
      if(result.status!=='error'){
        const value=id&&result.status==='missing'?{...result,checkedAcceptance:true}:result;
        this.writeCache.run(hash,JSON.stringify(value),Date.now());
      }
      this.backoff.delete(hash);
      return result;
    }).catch(()=>{
      this.backoff.set(hash,Date.now()+90*SECOND);
      if(this.backoff.size>500)this.backoff.delete(this.backoff.keys().next().value);
      return cached?{...cached,refreshFailed:true}:ERROR;
    }).finally(()=>this.pending.delete(hash));
    this.pending.set(hash,task);
    return task;
  }
  async resolve(id,doi,p,cached){
    if(!id)return this.crossref({title:p.title},doi);
    // Even if a private discussion has an arXiv ID, its local title, authors
    // and abstract must never be posted. Only reuse fields from the public API.
    const xml=await this.get('https://export.arxiv.org/api/query?id_list='+id);
    if(xml===null)throw Error('No arXiv metadata returned');
    const item=arxivRecord(xml,id);
    if(item.doi?.startsWith('10.48550/arxiv.'))item.doi='';
    const cited=citedVenue(item),accepted=acceptedVenue(item);
    if(!item.doi&&(!item.title||item.title.length>600||!item.authors.length))return cited||accepted||MISSING;
    try{
      const result=await this.crossref(item,item.doi);
      if(result.status==='found')return result;
      return !item.doi&&cited?cited:accepted||MISSING;
    }catch(e){
      // An outage must not replace an already verified publication with a
      // lower-confidence notice. A first lookup can still show the author.
      if(cached?.status==='found'||cached?.status==='accepted'&&!cited)throw e;
      if(cited||accepted)return cited||accepted;
      throw e;
    }
  }
  async crossref(p,doi){
    const url=new URL('https://api.crossref.org/works'+(doi?'/'+encodeURIComponent(doi):''));
    if(!doi)url.search=new URLSearchParams({'query.title':p.title,rows:'6',select:'DOI,type,title,container-title,author,published,published-online,published-print,issued,relation,update-to'});
    const body=await this.get(url.href);
    if(body===null){
      if(doi)return MISSING;
      throw Error('No Crossref search response');
    }
    const data=JSON.parse(body);
    if(data?.status!=='ok'||!data.message)throw Error('Invalid Crossref result');
    if(doi)return matchWork(data.message,p,doi)||MISSING;
    if(!Array.isArray(data.message.items)||data.message.items.length>6)throw Error('Unexpected search result');
    const matches=new Map();
    for(const work of data.message.items){
      const result=matchWork(work,p);
      if(result)matches.set(result.doi,result);
    }
    return matches.size===1?[...matches.values()][0]:MISSING;
  }
  async get(url){
    const host=new URL(url).hostname;
    const previous=this.queues.get(host)||Promise.resolve();
    let release;
    this.queues.set(host,new Promise(r=>{release=r;}));
    await previous;
    const gap=host==='export.arxiv.org'?3100:1050;
    try{
      if(this.blocked.get(host)>Date.now())throw Error('Service temporarily unavailable');
      const delay=(this.next.get(host)||0)-Date.now();
      if(delay>0)await pause(delay);
      this.next.set(host,Date.now()+gap);
      const r=await this.fetch(url,{signal:AbortSignal.timeout(16000),credentials:'omit',cache:'no-store',redirect:'error'});
      if(r.status===404)return null;
      if(!r.ok){
        if(r.status===429||r.status===503)this.blocked.set(host,Date.now()+Math.max(60,Math.min(3600,Number(r.headers.get('retry-after'))||0))*SECOND);
        throw Error('Metadata request failed');
      }
      return (await limitedBytes(r,2*1024*1024)).toString('utf8');
    }finally{release();}
  }
}
module.exports={VenueLookup};
