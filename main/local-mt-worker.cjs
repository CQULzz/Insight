'use strict';
const {workerData,parentPort:threadPort}=require('node:worker_threads');
const parentPort=process.parentPort||threadPort;
const resources=workerData?.resources||process.argv[2];
const path=require('node:path');
const {translatePassage}=require('./local-mt-text.cjs');

let translator;
async function infer(sentence){
  if(!translator){
    const {env,pipeline}=require(path.join(resources,'engine.cjs'));
    env.allowRemoteModels=false;
    env.allowLocalModels=true;
    env.useFSCache=false;
    env.useBrowserCache=false;
    env.localModelPath=resources+path.sep;
    translator=await pipeline('translation','model',{device:'cpu',dtype:'q8',local_files_only:true,
      session_options:{intraOpNumThreads:2,interOpNumThreads:1}});
  }
  const [answer]=await translator(sentence,{max_new_tokens:Math.min(300,Math.max(40,sentence.length+24)),num_beams:1});
  return answer.translation_text;
}
let queue=Promise.resolve();
parentPort.on('message',message=>{
  const {id,texts}=process.parentPort?message.data:message;
  // Marian generation should not overlap on the same inference session.
  queue=queue.then(async()=>{
    const result=[];
    for(const text of texts)result.push(await translatePassage(text,infer));
    parentPort.postMessage({id,result});
  }).catch(()=>parentPort.postMessage({id}));
});
