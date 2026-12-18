'use strict';
const {createHash}=require('node:crypto');
// This table is intentionally separate from user records, backups and the sync outbox.
const key=s=>createHash('sha256').update('en-zh:opus:3\0'+s).digest('hex');
function source(text){
  if(typeof text!=='string'||!text.trim()||text.length>1800)throw Error('待翻译的片段长度无效');
  return text.replace(/\s+/g,' ').normalize('NFC').trim();
}
class Translations{
  constructor(store,engine){
    this.db=store.db; this.engine=engine;
    this.db.exec('CREATE TABLE IF NOT EXISTS translation_cache (hash TEXT PRIMARY KEY, zh TEXT NOT NULL, created INTEGER NOT NULL)');
    this.read=this.db.prepare('SELECT zh FROM translation_cache WHERE hash=?');
    this.save=this.db.prepare('INSERT OR REPLACE INTO translation_cache VALUES(?,?,?)');
    this.pending=new Map();this.busy=false;this.closed=false;
  }
  cached(texts){
    if(!Array.isArray(texts)||texts.length>200)throw Error('一次最多读取 200 条译文');
    return texts.map(s=>this.read.get(key(source(s)))?.zh||'');
  }
  translate(text,background=false){
    const raw=source(text),hash=key(raw);
    const hit=this.read.get(hash);
    if(hit)return hit.zh;
    if(this.pending.has(hash)){
      const job=this.pending.get(hash);
      if(!background)job.background=false;
      return job.promise;
    }
    if(this.closed||this.pending.size>20)throw Error('翻译任务较多，请稍后重试。');
    const job={hash,raw,background,...Promise.withResolvers()};
    this.pending.set(hash,job);this.drain();
    return job.promise;
  }
  async drain(){
    if(this.busy||this.closed)return;
    clearTimeout(this.idle);
    this.busy=true;
    while(this.pending.size&&!this.closed){
      const jobs=[...this.pending.values()];
      const job=jobs.find(j=>!j.background)||jobs[0];
      try{
        if(this.engine?.closed)this.engine=null;
        this.engine??=new (require('./local-mt.cjs').LocalMT)();
        const [answer]=await this.engine.translate([job.raw]);
        if(!answer?.trim()||this.closed||answer.length>6000)throw Error();
        this.save.run(job.hash,answer.trim(),Date.now());
        job.resolve(answer.trim());
      }catch{job.reject(Error('本地翻译暂不可用，已保留原文。请重试或检查安装包。'));}
      finally{this.pending.delete(job.hash);}
      // Let foreground reads overtake the list before starting the next sentence.
      await new Promise(resolve=>setImmediate(resolve));
    }
    this.busy=false;
    if(!this.closed)this.idle=setTimeout(()=>{this.engine?.close();this.engine=null;},60000).unref();
  }
  close(){
    this.closed=true;clearTimeout(this.idle);
    for(const job of this.pending.values())job.reject(Error('本地翻译已停止'));
    this.pending.clear();this.engine?.close();
  }
}
module.exports={Translations,source};
