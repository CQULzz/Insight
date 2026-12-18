'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {promisify}=require('node:util');
const {randomUUID}=require('node:crypto');
const zlib=require('node:zlib');
const {setImmediate:yieldLoop}=require('node:timers/promises');
const {sha,pdfKeyFor}=require('./data.cjs');
const {checkPdf,validateRecord,MAX_PDF}=require('./store.cjs');
const {makeVault,unlock,seal,openBox}=require('./sync.cjs');
const compress=promisify(zlib.gzip),decompress=promisify(zlib.gunzip);
const magic=Buffer.from('PLBK2');
const FRAME_LIMIT=8*1024*1024;
const invalid=()=>{throw Error('备份不完整或校验失败，未合并资料。');};
const batchLabel=(i,t)=>'backup/2/'+i+'/'+t;
async function writeAll(handle,buf){
  for(let i=0;i<buf.length;){
    const {bytesWritten}=await handle.write(buf,i,buf.length-i);
    if(!bytesWritten)throw Error('写入失败，请检查可用空间。');
    i+=bytesWritten;
  }
}
async function readAll(handle,n){
  const b=Buffer.allocUnsafe(n);
  for(let i=0;i<n;){
    const {bytesRead}=await handle.read(b,i,n-i);
    if(!bytesRead)invalid();
    i+=bytesRead;
  }
  return b;
}
// All frames are authenticated with their sequence and type. Each export gets a
// fresh KDF salt. The encrypted trailer is mandatory, so truncation is detectable.
async function save(store,file,pass,includePdf=false) {
  const {key,anchor}=await makeVault(pass);
  const rows=store.entries();
  if(rows.length>200000)throw Error('记录过多，无法导出为单个备份。');
  const pdfs=includePdf?[...new Set(rows.filter(r=>r.kind==='paper').map(r=>pdfKeyFor(r.value)).filter(id=>id&&store.hasFile(id)))]:[];
  const temp=file+'.'+randomUUID()+'.tmp';
  const handle=await fs.promises.open(temp,'wx',0o600);
  let serial=0;
  try {
    await writeAll(handle,Buffer.concat([magic,anchor]));
    const frame=async(type,plain)=>{
      const bin=seal(key,plain,batchLabel(serial++,type));
      const header=Buffer.alloc(5);header[0]=type;header.writeUInt32BE(bin.length,1);
      await writeAll(handle,header);await writeAll(handle,bin);
    };
    let batch=[],len=0;
    const flush=async()=>{
      if(batch.length)await frame(1,await compress(JSON.stringify(batch)));
      batch=[];len=0;
    };
    for(const row of rows){
      const next=Buffer.byteLength(JSON.stringify(row));
      if(batch.length&&(len+next>900000||batch.length>=500))await flush();
      batch.push(row);len+=next;
    }
    await flush();
    for(const id of pdfs){
      const bytes=await fs.promises.readFile(store.location(id));
      checkPdf(bytes);
      if('pdf-'+sha(bytes)!==id)throw Error('导入的 PDF 文件已被外部修改，请重新导入。');
      await frame(2,bytes);await yieldLoop();
    }
    await frame(3,Buffer.from(JSON.stringify({records:rows.length,files:pdfs.length})));
    await handle.sync();await handle.close();
    await fs.promises.rename(temp,file);
    return {records:rows.length,files:pdfs.length};
  }finally{
    key.fill(0);
    await handle.close().catch(()=>{});
    await fs.promises.unlink(temp).catch(()=>{});
  }
}
async function restore(store,file,pass) {
  const handle=await fs.promises.open(file,'r');
  const staging=await fs.promises.mkdtemp(path.join(store.files,'.restore-'));
  let key;
  try{
    const size=(await handle.stat()).size;
    const signature=(await readAll(handle,5)).toString('ascii');
    if(signature==='PLBK1'){
      const len=(await readAll(handle,4)).readUInt32BE();
      if(len!==66||size>200*1024*1024||size<9+len+32)invalid();
      key=await unlock(pass,await readAll(handle,len));
      const raw=openBox(key,await readAll(handle,size-9-len),'backup');
      const rows=JSON.parse(await decompress(raw,{maxOutputLength:256*1024*1024}));
      return {records:store.merge(rows),files:0};
    }
    if(signature!=='PLBK2'||size<108)invalid();
    key=await unlock(pass,await readAll(handle,66));
    let used=71,serial=0,finished=false;
    const rows=[],local=new Set(),files=new Set();
    while(used<size){
      if(finished||used+5>size)invalid();
      const header=await readAll(handle,5),type=header[0],len=header.readUInt32BE(1);
      used+=len+5;
      if(used>size||![1,2,3].includes(type)||len<32||len>(type===2?MAX_PDF+32:FRAME_LIMIT))invalid();
      const buf=openBox(key,await readAll(handle,len),batchLabel(serial++,type));
      if(type===1){
        if(files.size)invalid();
        const chunk=JSON.parse(await decompress(buf,{maxOutputLength:FRAME_LIMIT}));
        if(!Array.isArray(chunk)||chunk.length>500||rows.length+chunk.length>200000||!chunk.every(validateRecord))invalid();
        for(const r of chunk){if(r.kind==='paper'&&pdfKeyFor(r.value))local.add(pdfKeyFor(r.value));rows.push(r);}
      }else if(type===2){
        checkPdf(buf);const id='pdf-'+sha(buf);
        if(!local.has(id)||files.has(id))invalid();
        files.add(id);
        if(!store.hasFile(id))await fs.promises.writeFile(path.join(staging,id),buf,{flag:'wx',mode:0o600});
      }else{
        const check=JSON.parse(buf);
        if(check.records!==rows.length||check.files!==files.size)invalid();
        finished=true;
      }
    }
    if(!finished)invalid();
    // Only publish the validated, content-addressed PDF files. Existing local
    // files are preserved. A failed database transaction rolls back new files.
    const written=[];
    try{
      for(const id of files)if(!store.hasFile(id)){
        fs.renameSync(path.join(staging,id),store.location(id));written.push(id);
      }
      const records=store.merge(rows);
      return {records,files:written.length};
    }catch(error){for(const id of written)try{fs.unlinkSync(store.location(id));}catch{}throw error;}
  }finally{
    key?.fill(0);
    await handle.close().catch(()=>{});
    await fs.promises.rm(staging,{force:true,recursive:true}).catch(()=>{});
  }
}
module.exports={save,restore};
