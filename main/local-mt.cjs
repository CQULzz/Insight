'use strict';
const {Worker}=require('node:worker_threads');
const path=require('node:path');
const os=require('node:os');

function resourcePath(){
  // A packaged executable must never load a development engine from a user cache.
  if(process.resourcesPath&&__dirname.includes('app.asar'+path.sep))return path.join(process.resourcesPath,'mt');
  return path.resolve(process.env.PL_TOOLS||path.join(os.homedir(),'.cache','insight-build-v1'),'mt-work','resources');
}
class LocalMT{
  constructor(resources=resourcePath()){
    this.closed=false;this.jobs=new Map();this.serial=0;
    const file=path.join(__dirname,'local-mt-worker.cjs');
    // Isolate native inference from Electron. Some N-API libraries cannot
    // register twice when a worker is recreated in the same Electron process.
    this.worker=process.versions.electron
      ?require('electron').utilityProcess.fork(file,[resources],{serviceName:'见微本地翻译'})
      :new Worker(file,{workerData:{resources}});
    this.worker.on('message',({id,result})=>{
      const job=this.jobs.get(id);
      if(!job)return;
      this.jobs.delete(id);
      if(!this.jobs.size)this.worker.unref?.();
      if(Array.isArray(result))job.resolve(result);
      else job.reject(Error('本地翻译失败，已保留原文。'));
    });
    this.worker.once('error',()=>this.stop());
    this.worker.once('exit',()=>this.stop());
    this.worker.unref?.();
  }
  async translate(texts){
    if(this.closed)throw Error('本地翻译已停止');
    if(!Array.isArray(texts)||texts.length>25||texts.some(s=>typeof s!=='string'||s.length>1800))throw Error('待翻译的片段长度无效');
    const id=++this.serial,job=Promise.withResolvers();
    this.jobs.set(id,job);this.worker.ref?.();
    this.worker.postMessage({id,texts});
    return job.promise;
  }
  stop(){
    this.closed=true;
    for(const job of this.jobs.values())job.reject(Error('本地翻译已停止'));
    this.jobs.clear();
  }
  close(){
    this.stop();
    return this.worker.terminate?this.worker.terminate():this.worker.kill();
  }
}
module.exports={LocalMT,resourcePath};
