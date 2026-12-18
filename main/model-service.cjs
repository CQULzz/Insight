'use strict';
const {OpenAI,validModel,validEffort}=require('./ai.cjs');
const {readCockpit}=require('./cockpit.cjs');

// Provider selection lives in device-only settings. Resolve credentials inside
// the main process, from a distinct source for each route.
class ModelService {
  constructor(store,secrets,fetcher,prefs,readLocal=readCockpit) {
    this.store=store;this.secrets=secrets;this.prefs=prefs;
    this.changing=false;this.pending=0;this.readLocal=readLocal;
    const effort=()=>this.prefs().effort;
    this.direct=new OpenAI(fetcher,()=>secrets.get('api'),effort);
    this.cockpit=new OpenAI(null,()=>true,effort,readLocal);
  }
  get local(){return this.prefs().provider==='cockpit';}
  get current(){return this.local?this.cockpit:this.direct;}
  port(){
    if(!this.local)return null;
    try{return this.readLocal().port;}catch{return null;}
  }
  key(){return this.local?!!this.port():!!this.secrets.get('api');}
  state(){
    const status=this.secrets.state(),cockpitPort=this.port();
    return {...status,hasOpenAI:status.hasKey,hasKey:this.local?!!cockpitPort:status.hasKey,cockpitPort};
  }
  async respond(args){
    if(args.translation||args.brief)return this.current.respond(args);
    this.pending++;
    try{return await this.current.respond(args);}
    finally{this.pending--;}
  }
  async models(){
    const client=this.current;
    const names=await client.models();
    if(client===this.current)this.store.local('models',names);
    return names;
  }
  async configure(input){
    if(this.changing)throw Error('正在更新模型服务，请稍后重试。');
    this.changing=true;
    try{
      const prefs=this.prefs();
      const {provider=prefs.provider,apiKey,model,effort,summaryModel,autoDigest,wait}=input;
      if(!['openai','cockpit'].includes(provider))throw Error('请选择可用的模型服务。');
      const switching=provider!==prefs.provider;
      if(switching&&this.pending)throw Error('请等待当前模型请求完成后再切换服务。');
      if(apiKey!==undefined&&apiKey!==''){
        if(provider!=='openai'||typeof apiKey!=='string'||!/^[\x21-\x7e]{12,1024}$/.test(apiKey.trim())||/^agt_codex_/i.test(apiKey.trim()))
          throw Error('请将 OpenAI 密钥用于直连，使用 Cockpit 时请选择本机服务。');
      }
      if(effort!==undefined){
        if(!validEffort(effort))throw Error('推理档位无效');
        prefs.effort=effort;
      }
      if(model!==undefined){
        if(!validModel(model))throw Error('请输入有效模型编号');
        prefs.model=model;
      }
      if(summaryModel!==undefined){
        if(summaryModel!==''&&!validModel(summaryModel))throw Error('总结模型编号无效');
        prefs.summaryModel=summaryModel;
      }
      if(typeof autoDigest==='boolean')prefs.autoDigest=autoDigest;
      if([1,2,5,15,30].includes(wait))prefs.wait=wait;
      let models=this.store.getLocal('models',[]);
      if(provider==='cockpit'&&input.provider==='cockpit'){
        // Verify the local service before changing the active provider or cache.
        models=await this.cockpit.models();
      }else if(apiKey||switching)models=[];
      if(switching&&this.pending)throw Error('请等待当前模型请求完成后再切换服务。');
      if(apiKey)await this.secrets.set('api',apiKey.trim());
      prefs.provider=provider;
      this.store.transaction(()=>{
        this.store.local('models',models);
        this.store.local('ai',prefs);
      });
      return {settings:prefs,security:this.state(),models};
    }finally{this.changing=false;}
  }
  async clear(){
    if(this.changing||this.pending)throw Error('请等待当前模型请求完成后再断开服务。');
    if(this.local)this.store.local('ai',{...this.prefs(),provider:'openai'});
    else await this.secrets.set('api',null);
    this.store.local('models',[]);
  }
}
module.exports={ModelService};
