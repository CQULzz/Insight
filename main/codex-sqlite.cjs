'use strict';
// Optional fallback for Codex Desktop threads whose JSONL has been evicted.
// Both connections are independently read-only. No ATTACH or paths from the
// index are opened, and the authorizer permits only direct reads of these tables.
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync,constants}=require('node:sqlite');
const {createHash}=require('node:crypto');

function safeDatabase(root,name){
  const file=path.join(root,name);
  if(!fs.existsSync(file))return null;
  for(const ext of ['','-wal','-shm','-journal']){
    let st;
    try{st=fs.lstatSync(file+ext);}catch(e){if(ext&&e.code==='ENOENT')continue;throw e;}
    if(!st.isFile()||st.isSymbolicLink())throw Error('Unsafe history database');
  }
  if(path.relative(root,fs.realpathSync.native(file))!==name)throw Error('Indirect history database path');
  return file;
}
function openReadOnly(file,tables){
  const db=new DatabaseSync(file,{readOnly:true,allowExtension:false,timeout:700});
  try{
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;');
    for(const table of tables){
      const schema=db.prepare("SELECT sql FROM main.sqlite_schema WHERE name=? AND type='table'").get(table);
      if(!/^CREATE\s+TABLE\b/i.test(schema?.sql||''))throw Error('Unsupported history schema');
    }
    if(typeof db.setAuthorizer==='function'){
      db.setAuthorizer((action,table,column,database,source)=>{
        if(!source&&(action===constants.SQLITE_SELECT||
          action===constants.SQLITE_READ&&database==='main'&&tables.includes(table)))return constants.SQLITE_OK;
        return constants.SQLITE_DENY;
      });
    }
    return db;
  }catch(e){db.close();throw e;}
}
function sqliteIndex(root,paths){
  const index=safeDatabase(root,'state_5.sqlite'),history=safeDatabase(root,'thread_history_1.sqlite');
  if(!index||!history)return [];
  const files=new Set(paths.map(f=>path.basename(f).toLowerCase()));
  const identifiers=new Set([...files].map(f=>f.match(/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/)?.[1]).filter(Boolean));
  const db=openReadOnly(index,['threads']);
  try{
    const threads=[];
    const rows=db.prepare(`SELECT id,rollout_path,model FROM main.threads
      WHERE source IN ('vscode','cli','exec')
        AND (agent_path IS NULL OR agent_path='')
        AND (attached_thread_parent_id IS NULL OR attached_thread_parent_id='')`);
    for(const row of rows.iterate()){
      if(typeof row.id!=='string'||!row.id||row.id.length>200)continue;
      // Only compare basenames against files already enumerated by the scanner.
      const basename=String(row.rollout_path||'').split(/[\\/]/).pop().toLowerCase();
      if(files.has(basename)||identifiers.has(row.id.toLowerCase()))continue;
      threads.push({id:row.id,model:typeof row.model==='string'&&/^[\w.:/-]{1,120}$/.test(row.model)?row.model:'Codex'});
    }
    return threads;
  }finally{db.close();}
}
function sqliteReader(root,{messageText,turnId,millis,sessionKey,MAX_TURN,MAX_TEXT}){
  const file=safeDatabase(root,'thread_history_1.sqlite');
  if(!file)throw Error('History is unavailable');
  const db=openReadOnly(file,['thread_turns','thread_items']);
  try{
    const rows=db.prepare(`SELECT t.turn_id, u.created_at_ms, u.item_json AS question, a.item_json AS answer
      FROM main.thread_turns t
      JOIN main.thread_items u ON u.thread_id=t.thread_id AND u.turn_id=t.turn_id
        AND u.item_id=t.first_user_item_id AND u.item_type='userMessage'
      JOIN main.thread_items a ON a.thread_id=t.thread_id AND a.turn_id=t.turn_id
        AND a.item_id=t.final_agent_item_id AND a.item_type='agentMessage'
      WHERE t.thread_id=? AND t.status='completed'
      ORDER BY u.created_at_ms, t.turn_id`);
    return {
      close(){db.close();},
      read(thread,previous,signal){
        const key=sessionKey(thread.id),sha=createHash('sha256').update('insight/sqlite/1\0'+thread.model);
        const turns=[];
        let units=0;
        for(const row of rows.iterate(thread.id)){
          signal?.throwIfAborted();
          if(typeof row.question!=='string'||typeof row.answer!=='string'||row.question.length>8*1024*1024||row.answer.length>8*1024*1024)continue;
          let u,a;
          try{u=JSON.parse(row.question);a=JSON.parse(row.answer);}catch{continue;}
          if(!Array.isArray(u?.content)||typeof a?.text!=='string'||
            (u.type&&u.type!=='userMessage')||(a.type&&a.type!=='agentMessage')||
            (a.phase!=null&&a.phase!=='final_answer'&&a.phase!=='finalAnswer')||
            a.is_compaction_summary||a.metadata?.compaction_output||u.metadata?.mcp_attribution)continue;
          const question=messageText(u.content,true),answer=a.text.trim(),time=millis(row.created_at_ms);
          if(!time||!question||!answer||question.length>MAX_TURN||answer.length>MAX_TURN||
            /^Another language model started to solve\b/i.test(answer))continue;
          const id=turnId(time,question,row.turn_id);
          units+=question.length+answer.length;
          if(units>MAX_TEXT)throw Error('History thread too large');
          sha.update(JSON.stringify([id,time,question,answer]));
          turns.push({id,time,question,answer,model:thread.model});
        }
        const signature=sha.digest('hex');
        return previous?.[key]===signature?'skipped':{key,signature,turns,units};
      }
    };
  }catch(e){db.close();throw e;}
}
module.exports={sqliteIndex,sqliteReader};
