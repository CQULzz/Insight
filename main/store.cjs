'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {day,paperId,arxivId,pdfId,refId,pubId,publishedIdentity,pdfKeyFor,canonicalDoi,excerpts,sha,normalize,str}=require('./data.cjs');

const TYPES=['paper','star','visit','position','watch','note','qa','digest','analysis'];
const MAX_PDF=96*1024*1024;
const UUID=/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/;
const cleanName=s=>String(s).replace(/[\r\n]+/g,' ').trim();
const clockFormat=t=>new Date(t).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
function atomic(file,bytes) {
  const temp=file+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(temp,bytes,{mode:0o600,flag:'wx',flush:true});
    fs.renameSync(temp,file);
  } finally {try{fs.unlinkSync(temp);}catch{}}
}
function checkPdf(bytes) {
  if(!bytes||bytes.length>MAX_PDF||!Buffer.from(bytes.subarray(0,1024)).includes('%PDF-')) {
    throw new Error('请选择有效 PDF，单篇不超过 96 MB');
  }
}
function validateRecord(r) {
  if (!r||!TYPES.includes(r.kind)||typeof r.id!=='string'||r.id.length>200||
    !/^\d{15}-[a-f0-9-]{36}$/.test(r.stamp)||Number(r.stamp.slice(0,15))>Date.now()+7*86400000) return false;
  const {kind,id,value:v}=r;
  if(['paper','star','visit','position','analysis'].includes(kind)&&!paperId(id)) return false;
  if(['qa','note'].includes(kind)&&!UUID.test(id))return false;
  if(kind==='digest'&&!day(id))return false;
  if(kind==='watch'&&!/^[a-f0-9]{64}$/.test(id))return false;
  if(v===null)return true;
  if(!v||typeof v!=='object'||Array.isArray(v))return false;
  if(JSON.stringify(v).length>1500000)return false;
  if(kind==='paper')return v.id===id&&day(v.date)&&(!pubId(id)||publishedIdentity(v)&&(v.pdfKey===undefined||pdfId(v.pdfKey)))&&typeof v.title==='string'&&Array.isArray(v.authors)&&Array.isArray(v.categories);
  if(kind==='watch')return typeof v.term==='string'&&v.term.length<=80&&sha(v.term.normalize('NFC').toLowerCase())===id;
  if(kind==='qa')return v.id===id&&day(v.day)&&paperId(v.paper)&&Number.isFinite(v.time)&&
    typeof v.question==='string'&&typeof v.answer==='string'&&typeof v.model==='string'&&['done','failed','cancelled','interrupted'].includes(v.status);
  if(kind==='digest')return v.day===id&&typeof v.text==='string'&&typeof v.fingerprint==='string'&&Number.isFinite(v.time);
  if(kind==='note')return v.id===id&&paperId(v.paper)&&typeof v.text==='string'&&Number.isFinite(v.time);
  if(kind==='analysis')return v.AI&&['tldr','motivation','method','result','conclusion'].every(k=>typeof v.AI[k]==='string');
  if(kind==='position')return Number.isInteger(v.page)&&v.page>0&&v.page<=5000;
  return Number.isFinite(v.time);
}

class Store {
  constructor(base) {
    this.base=base;
    this.files=path.join(base,'PDF');
    this.journal=path.join(base,'Journal');
    for (const dir of [base,this.files,this.journal]) fs.mkdirSync(dir,{recursive:true,mode:0o700});
    this.db=new DatabaseSync(path.join(base,'library.sqlite'));
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA busy_timeout=4000;
      CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS records(kind TEXT NOT NULL,id TEXT NOT NULL,stamp TEXT NOT NULL,value TEXT NOT NULL,dirty INTEGER NOT NULL,PRIMARY KEY(kind,id));
      CREATE TABLE IF NOT EXISTS pieces(batch TEXT NOT NULL, idx INTEGER NOT NULL, body BLOB NOT NULL, PRIMARY KEY(batch,idx));
      CREATE TABLE IF NOT EXISTS synced(name TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS issues(day TEXT PRIMARY KEY,body TEXT NOT NULL,updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS extracts(id TEXT PRIMARY KEY, pages TEXT NOT NULL);
      -- Discovery previews are device-local, outside the library, backups and outbox.
      CREATE TABLE IF NOT EXISTS browsing(id TEXT PRIMARY KEY, seen INTEGER NOT NULL, page INTEGER);
      CREATE TRIGGER IF NOT EXISTS clear_preview AFTER INSERT ON records
      WHEN NEW.kind='paper'
      BEGIN
        DELETE FROM browsing WHERE id=NEW.id;
      END;
      CREATE INDEX IF NOT EXISTS stamps ON records(stamp);
      CREATE INDEX IF NOT EXISTS dirty_stamps ON records(stamp) WHERE dirty=1;
      CREATE INDEX IF NOT EXISTS journal_dates ON records(json_extract(value,'$.day')) WHERE kind='qa';
      CREATE INDEX IF NOT EXISTS paper_chats ON records(json_extract(value,'$.paper')) WHERE kind='qa';
      CREATE TRIGGER IF NOT EXISTS journal_changed AFTER INSERT ON records
      WHEN NEW.kind IN ('qa','digest') AND json_extract(NEW.value,'$.day') IS NOT NULL
      BEGIN
        INSERT OR REPLACE INTO settings(k,value) VALUES('journal-dirty:'||json_extract(NEW.value,'$.day'),'true');
      END;
    `);
    this.device=this.getLocal('device')||randomUUID();
    this.local('device',this.device);
    this.last=Number(this.db.prepare('SELECT MAX(stamp) AS s FROM records').get().s?.slice(0,15)||0);
    // A closing laptop may interrupt a streamed answer. Keep the actual partial reply visible.
    const interrupted=this.db.prepare("SELECT value FROM records WHERE kind='qa' AND json_extract(value,'$.status')='streaming'").all();
    const affected=new Set();
    for (const row of interrupted) {
      const q=JSON.parse(row.value);
      this.write('qa',q.id,{...q,status:'interrupted',error:'上次回答中断，可重新提问'});
      affected.add(q.day);
    }
    for (const d of this.days()){
      if(affected.has(d)||this.getLocal('journal-dirty:'+d)||!fs.existsSync(path.join(this.journal,d+'.md')))this.archive(d);
    }
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {const out=fn();this.db.exec('COMMIT');return out;}
    catch (e){this.db.exec('ROLLBACK');throw e;}
  }
  local(k,value) {
    if(value===undefined)this.db.prepare('DELETE FROM settings WHERE k=?').run(k);
    else this.db.prepare('INSERT OR REPLACE INTO settings(k,value) VALUES(?,?)').run(k,JSON.stringify(value));
  }
  getLocal(k,fallback=null) {
    const row=this.db.prepare('SELECT value FROM settings WHERE k=?').get(k);
    return row?JSON.parse(row.value):fallback;
  }
  tick() {
    this.last=Math.max(Date.now(),this.last+1);
    return String(this.last).padStart(15,'0')+'-'+this.device;
  }
  write(kind,id,value) {
    if(!TYPES.includes(kind))throw new Error('不能写入该类数据');
    this.db.prepare('INSERT OR REPLACE INTO records(kind,id,stamp,value,dirty) VALUES(?,?,?,?,1)').run(kind,id,this.tick(),JSON.stringify(value));
    return value;
  }
  row(kind,id) {
    const r=this.db.prepare('SELECT * FROM records WHERE kind=? AND id=?').get(kind,id);
    return r?{kind,id,stamp:r.stamp,value:JSON.parse(r.value)}:null;
  }
  get(kind,id) {return this.row(kind,id)?.value||null;}
  map(kind) {
    return Object.fromEntries(this.db.prepare("SELECT id,value FROM records WHERE kind=? AND value!='null' ORDER BY stamp").all(kind)
      .map(r=>[r.id,JSON.parse(r.value)]));
  }
  entries(onlyDirty=false) {
    return this.db.prepare('SELECT kind,id,stamp,value FROM records'+(onlyDirty?' WHERE dirty=1':'')+' ORDER BY stamp').all()
      .map(r=>({...r,value:JSON.parse(r.value)})).filter(r=>r.kind!=='qa'||r.value?.status!=='streaming');
  }
  *dirtyRows(){
    for(const r of this.db.prepare('SELECT kind,id,stamp,value FROM records WHERE dirty=1 ORDER BY stamp').iterate()){
      const value=JSON.parse(r.value);
      if(r.kind!=='qa'||value?.status!=='streaming')yield {...r,value};
    }
  }
  pending(){return this.db.prepare("SELECT COUNT(*) AS n FROM records WHERE dirty=1 AND (kind!='qa' OR json_extract(value,'$.status') IS NOT 'streaming')").get().n;}
  known(name) {return !!this.db.prepare('SELECT 1 FROM synced WHERE name=?').get(name);}
  remember(name) {this.db.prepare('INSERT OR IGNORE INTO synced VALUES(?)').run(name);}
  uploaded(name,rows,queue) {
    this.transaction(()=>{
      const ack=this.db.prepare('UPDATE records SET dirty=0 WHERE kind=? AND id=? AND stamp=?');
      for (const r of rows) ack.run(r.kind,r.id,r.stamp);
      this.remember(name);
      if(queue)this.local(queue,undefined);
    });
  }
  merge(rows,name=null) {
    const affected=new Set();
    let changes=0;
    this.transaction(()=>{
      if(!Array.isArray(rows)||rows.length>200000)throw new Error('同步记录格式有误');
      for(const r of rows) {
        if(!validateRecord(r))throw new Error('数据校验失败，原有资料未被覆盖');
        const current=this.row(r.kind,r.id);
        if(current&&current.stamp>=r.stamp){
          if(name&&current.stamp===r.stamp)this.db.prepare('UPDATE records SET dirty=0 WHERE kind=? AND id=? AND stamp=?').run(r.kind,r.id,r.stamp);
          continue;
        }
        const value=r.kind==='paper'&&r.value?normalize(r.value,r.value.date):r.value;
        this.db.prepare('INSERT OR REPLACE INTO records VALUES(?,?,?,?,?)')
          .run(r.kind,r.id,r.stamp,JSON.stringify(value),name?0:1);
        this.last=Math.max(this.last,Number(r.stamp.slice(0,15)));
        if (r.kind==='qa'||r.kind==='digest')affected.add(value?.day||current?.value?.day);
        changes++;
      }
      for(const d of affected)if(day(d))this.local('journal-dirty:'+d,true);
      if(name)this.remember(name);
    });
    for (const d of affected)if(day(d))this.archive(d);
    return changes;
  }
  setWatch(term,enabled) {
    term=str(term,80).normalize('NFC');
    if(!term)throw new Error('关注词不能为空');
    this.write('watch',sha(term.toLowerCase()),enabled?{term}:null);
  }
  touch(p) {
    const paper=normalize(pubId(p.id)?{...p,pdfKey:undefined}:p,p.date);
    const existing=this.get('paper',p.id);
    // A stale window or a re-import must not replace manually corrected bibliographic data.
    if(existing&&(pdfId(p.id)||refId(p.id)||pubId(p.id)&&existing.pdfKey||existing.summary&&!paper.summary))return existing;
    if(!existing){
      const preview=this.db.prepare('SELECT page FROM browsing WHERE id=?').get(p.id);
      this.write('paper',p.id,paper);
      if(preview){
        // Only the deliberate save starts a shared reading record.
        const time=Date.now();
        this.write('visit',p.id,{time});
        if(preview.page)this.write('position',p.id,{page:preview.page,time});
      }
    }else if(JSON.stringify(existing)!==JSON.stringify(paper))this.write('paper',p.id,paper);
    return paper;
  }
  // Only a deliberate association can add a local PDF to a published work.
  // Incoming metadata and stale discovery windows cannot remap its attachment.
  attachPublished(p,bytes,{pages,summary,doi}={}){
    if(!pubId(p?.id)||!publishedIdentity(p))throw Error('请选择正式发表的论文。');
    if(!Number.isInteger(pages)||pages<1||pages>5000)throw Error('未能识别 PDF 页码。');
    if(canonicalDoi(doi)&&canonicalDoi(doi)!==canonicalDoi(p.doi))throw Error('PDF 首页的 DOI 与这篇论文不一致，请核对原文。');
    checkPdf(bytes);
    const pdfKey='pdf-'+sha(bytes),exists=this.hasFile(pdfKey);
    this.putFile(pdfKey,bytes);
    try{
      return this.transaction(()=>{
        const paper=this.visit(p);
        const extra=!paper.summary&&str(summary);
        const attached=normalize({...paper,pdfKey,pages,...(extra?{summary:extra,AI:excerpts(extra)}:{})},paper.date);
        return this.write('paper',p.id,attached);
      });
    }catch(error){
      if(!exists)try{fs.unlinkSync(this.location(pdfKey));}catch{}
      throw error;
    }
  }
  editPaper(input){
    const prior=this.get('paper',input.id);
    if(!prior||!(pdfId(input.id)||refId(input.id)))throw Error('仅可编辑导入的文献信息。');
    const title=str(input.title,1600),year=str(input.year,4);
    if(!title)throw Error('题名不能为空。');
    if(year&&!/^\d{4}$/.test(year))throw Error('年份应为四位数字。');
    const doi=str(input.doi,160).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'');
    const paper=normalize({...prior,title,year,doi,authors:input.authors,summary:str(input.summary)},prior.date);
    return this.write('paper',paper.id,paper);
  }
  // The UI uses browse() for incidental opens. visit() also adds an item, so
  // reserve it for explicit imports and items already in the personal library.
  browse(p) {
    if(this.get('paper',p.id)){
      this.visit(p);
      return true;
    }
    if(arxivId(p.id)||pubId(p.id)){
      this.db.prepare('INSERT INTO browsing(id,seen) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET seen=excluded.seen')
        .run(p.id,Date.now());
    }
    return false;
  }
  setPosition(id,page) {
    if(!paperId(id)||!Number.isInteger(page)||page<1||page>5000)return;
    if(this.get('paper',id)){
      if(this.get('position',id)?.page===page)return;
      this.write('position',id,{page,time:Date.now()});
      return 'saved';
    }
    if((arxivId(id)||pubId(id))&&this.db.prepare('UPDATE browsing SET page=? WHERE id=? AND page IS NOT ?').run(page,id,page).changes)
      return 'local';
  }
  visit(p) {
    const paper=this.touch(p);
    this.write('visit',paper.id,{time:Date.now()});
    this.local('lastPaper',paper.id);
    return paper;
  }
  saveNote(p,params) {
    const id=params.id||randomUUID();
    if(!UUID.test(id)) throw new Error('笔记编号无效');
    const existing=this.get('note',id);
    if(existing&&existing.paper!==p.id)throw new Error('该笔记不属于本文');
    const text=str(params.text,40000),quote=str(params.quote,12000);
    if(!text&&!quote)throw new Error('请输入笔记或选择原文');
    this.touch(p);
    return this.write('note',id,{id,paper:p.id,time:existing?.time||Date.now(),updated:Date.now(),
      page:Number.isInteger(params.page)&&params.page>0?params.page:0,quote,text});
  }
  snapshot() {
    const data=Object.fromEntries(TYPES.map(k=>[k,this.map(k)]));
    for(const {id,seen,page} of this.db.prepare('SELECT id,seen,page FROM browsing').iterate()){
      data.visit[id]={time:seen};
      if(page)data.position[id]={page,time:seen};
    }
    data.pdf=Object.fromEntries(fs.readdirSync(this.files,{withFileTypes:true})
      .filter(f=>f.isFile()&&f.name.endsWith('.pdf')).map(f=>f.name.slice(0,-4)).filter(paperId).map(id=>[id,true]));
    data.extract=Object.fromEntries(this.db.prepare('SELECT id FROM extracts').all().map(r=>[r.id,true]));
    for(const p of Object.values(data.paper)){
      if(!pubId(p.id)||!pdfId(p.pdfKey))continue;
      if(data.pdf[p.pdfKey])data.pdf[p.id]=true;
      if(data.extract[p.pdfKey])data.extract[p.id]=true;
    }
    return data;
  }
  cache(date,papers) {
    this.db.prepare('INSERT OR REPLACE INTO issues VALUES(?,?,?)').run(date,JSON.stringify(papers),Date.now());
  }
  cached(date) {
    const r=this.db.prepare('SELECT body FROM issues WHERE day=?').get(date);
    return r?JSON.parse(r.body):null;
  }
  fileKey(id) {
    return pubId(id)?pdfKeyFor(this.get('paper',id))||id:id;
  }
  location(id) {
    if(!paperId(id)) throw new Error('文件编号无效');
    return path.join(this.files,this.fileKey(id)+'.pdf');
  }
  hasFile(id) {return paperId(id)&&fs.existsSync(this.location(id));}
  file(id) {return fs.readFileSync(this.location(id));}
  putFile(id,buf) {
    checkPdf(buf);
    if(pubId(id))throw Error('请通过关联原文添加这篇论文的 PDF。');
    if(pdfId(id)&&'pdf-'+sha(buf)!==id)throw new Error('PDF 内容校验失败');
    if(!this.hasFile(id))atomic(this.location(id),buf);
  }
  setPages(id,pages) {
    if(!paperId(id)||!this.hasFile(id)||!Array.isArray(pages)||!pages.length||pages.length>5000)
      throw new Error('未能识别 PDF 页码');
    let length=0;
    const clean=pages.map(s=>{
      if(typeof s!=='string')throw new Error('PDF 文字无效');
      length+=s.length;
      if(length>15000000)throw new Error('全文过长，请选择片段提问');
      return s.slice(0,80000);
    });
    if(clean.join('').trim().length<25)return false;
    this.db.prepare('INSERT OR REPLACE INTO extracts VALUES(?,?)').run(this.fileKey(id),JSON.stringify(clean));
    return true;
  }
  pages(id) {
    const row=this.db.prepare('SELECT pages FROM extracts WHERE id=?').get(this.fileKey(id));
    return row?JSON.parse(row.pages):[];
  }
  days() {
    return this.db.prepare("SELECT DISTINCT json_extract(value,'$.day') AS date FROM records WHERE kind='qa' ORDER BY date DESC").all().map(r=>r.date).filter(day);
  }
  chatDay(d) {
    return this.db.prepare("SELECT value FROM records WHERE kind='qa' AND json_extract(value,'$.day')=?").all(d)
      .map(r=>JSON.parse(r.value)).sort((a,b)=>a.time-b.time||a.id.localeCompare(b.id));
  }
  recentReplies(id) {
    return this.db.prepare("SELECT value FROM records WHERE kind='qa' AND json_extract(value,'$.paper')=? AND json_extract(value,'$.status')='done' AND (json_extract(value,'$.source') IS NOT 'codex' OR json_extract(value,'$.allowAI')=1) ORDER BY json_extract(value,'$.time') DESC,id DESC LIMIT 6").all(id)
      .map(r=>JSON.parse(r.value)).reverse();
  }
  markdown(d) {
    if(!day(d))throw new Error('日志日期有误');
    const digest=this.get('digest',d);
    const turns=this.chatDay(d);
    const lines=['# 见微 · 阅读日志 · '+d,'',`${new Set(turns.map(q=>q.paper)).size} 篇文献 · ${turns.length} 条问答`,'','## 每日总结','',
      digest?.text||'尚未生成总结。','','## 原始问答',''];
    for(const q of turns) {
      const title=this.get('paper',q.paper)?.title||q.title||q.paper;
      lines.push(`### ${clockFormat(q.time)} · ${cleanName(title)}`,'',`${q.model} · ${q.scope||'论文资料'}`,'');
      if(q.quote)lines.push('> '+q.quote.split('\n').join('\n> '),'');
      lines.push('**提问**','',q.question,'','**回答**','',q.answer||'（尚无回答）','');
      if(q.status!=='done')lines.push('> '+(q.error||'回答未完成'),'');
    }
    return lines.join('\n');
  }
  archive(d) {
    if(!day(d))return;
    try {atomic(path.join(this.journal,d+'.md'),this.markdown(d));this.local('journal-dirty:'+d,undefined);this.archiveError='';}
    catch {this.archiveError='日志已保存在数据库，但 Markdown 文件暂时无法写入。';}
  }
  close(){this.db.close();}
}
module.exports={Store,atomic,checkPdf,validateRecord,MAX_PDF};
