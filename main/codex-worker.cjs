'use strict';
// The reader and classifier run away from the window's event loop. Only
// redacted candidates cross the thread boundary. No tools, network or file writes.
const {workerData,parentPort}=require('node:worker_threads');
const {scanCodex}=require('./codex-scan.cjs');
const {detectPapers,redactTurn}=require('./codex-detect.cjs');
const {localDay}=require('./data.cjs');
async function collect({root,previous,library,known,keyword}){
  let last=0;
  const onProgress=progress=>{
    if(Date.now()-last>120||progress.done===progress.total){parentPort.postMessage({progress});last=Date.now();}
  };
  const {sessions,...info}=await scanCodex({root,previous,onProgress});
  const items=[],clear={},groups={};
  let duplicates=0,units=0,deferred=0;
  for(const session of sessions){
    let pending=false;
    let hits=detectPapers(session.turns,library);
    if(keyword){
      const match=new Map(hits.map(r=>[r.turn.id,r]));
      hits=[];
      for(const raw of session.turns){
        if(known.has(raw.id))continue;
        const turn=redactTurn(raw);
        if(!(turn.question+'\n'+turn.answer).normalize('NFKC').toLowerCase().includes(keyword))continue;
        const found=match.get(turn.id);
        hits.push(found||{turn,papers:[],reason:'关键词命中，请核对这轮问答是否在讨论论文',confidence:'review'});
      }
    }
    for(const {turn,papers,reason,confidence} of hits){
      if(known.has(turn.id)){duplicates++;continue;}
      pending=true;
      const size=turn.question.length+turn.answer.length;
      if(items.length>=1500||units+size>12*1024*1024){deferred++;continue;}
      units+=size;
      groups[turn.id]=session.key;
      items.push({...turn,day:localDay(turn.time),papers,reason,confidence:turn.redacted?'review':confidence});
    }
    // Never checkpoint a file with unconfirmed candidates. They stay available
    // after cancelling the dialog, closing the app or making a partial selection.
    if(!keyword&&!pending)clear[session.key]=session.signature;
  }
  items.sort((a,b)=>b.time-a.time||a.id.localeCompare(b.id));
  return {info:{...info,duplicates,items,missing:!info.files&&!info.failed,
    warning:[deferred?'本次仅预览部分问答，导入后再次点击同步可继续收取。':'',
      info.failed?'部分历史无法安全读取，请检查文件权限、完整性或分批选择历史目录。':''].filter(Boolean).join(' ')},clear,groups};
}
if(parentPort)collect(workerData).then(result=>parentPort.postMessage({result})).catch(()=>parentPort.postMessage({failed:true}));
