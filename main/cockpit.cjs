'use strict';
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {Readable}=require('node:stream');

// Only the service's local client configuration is needed. Never read account or
// OAuth files, persist a second copy of a key, or trust a configurable host.
function readCockpit(home=os.homedir()) {
  let conf;
  try{
    const file=path.join(home,'.cockpit_tools','codex_local_access.json');
    const st=fs.lstatSync(file);
    if(!st.isFile()||st.size>4*1024*1024||
      (typeof process.getuid==='function'&&st.uid!==process.getuid()))throw Error();
    conf=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\ufeff/,''));
    if(!conf||typeof conf!=='object')throw Error();
  }catch{
    throw Error('未找到可用的 Cockpit 本机配置。请在这台电脑上启动 Cockpit 的 Codex API 服务后重试。');
  }
  if(conf.enabled!==true)throw Error('Cockpit 的 Codex API 服务已停用，请先在本机启动服务。');
  const {port,apiKey:key}=conf;
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('Cockpit 服务端口无效，请检查本机设置。');
  if(typeof key!=='string'||!/^agt_codex_[a-zA-Z0-9._~-]{8,1000}$/.test(key))
    throw Error('未找到有效的 Cockpit 客户端密钥，请检查本机服务配置。');
  if(Array.isArray(conf.apiKeys)&&conf.apiKeys.length&&
    !conf.apiKeys.some(k=>k?.key===key&&k.enabled===true))throw Error('Cockpit 默认客户端密钥已停用，请在 Cockpit 中检查客户端 Key。');
  return {port,key};
}

// Node HTTP with a fixed numeric destination and a fresh agent avoids both
// Chromium/system proxy settings and environment-driven proxy dispatchers.
// The local API must not be able to redirect a bearer credential elsewhere.
function localRequest(port,route,options) {
  if(!Number.isInteger(port)||port<1||port>65535||!['responses','models'].includes(route))throw Error('本机接口地址无效。');
  return new Promise((resolve,reject)=>{
    const request=http.request({hostname:'127.0.0.1',port,path:'/v1/'+route,
      agent:false,method:options.method,headers:options.headers,signal:options.signal},res=>{
      const status=res.statusCode||500;
      if(status>=300&&status<400){res.resume();reject(Error('Cockpit 不支持重定向。'));return;}
      const empty=[204,205,304].includes(status);
      if(empty)res.resume();
      resolve(new Response(empty?null:Readable.toWeb(res),{status,
        headers:{'content-type':res.headers['content-type']||'application/json'}}));
    });
    request.on('error',reject);
    request.end(options.body);
  });
}
module.exports={readCockpit,localRequest};
