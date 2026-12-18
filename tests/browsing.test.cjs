'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {fixture}=require('./cloud-environment.cjs');
const {save,restore}=require('../main/backup.cjs');
const {ReadingAI}=require('../main/ai.cjs');
const {normalize,sha}=require('../main/data.cjs');

function setup(t){
  const f=fixture();
  t.after(()=>f.done());
  return f;
}
const sample=i=>normalize({id:'2612.'+String(i).padStart(5,'0'),title:'Synthetic mobile robot navigation study '+i,
  authors:['Example Author'],summary:'We plan paths for a ground vehicle in an unexplored environment.',categories:['cs.RO']},'2026-12-11');
const bytes=Buffer.from('%PDF-1.4\nSynthetic file for local cache verification.\n%%EOF');

test('Discovery clicks, local PDF cache, index and page changes stay out of backups and upload queues',async t=>{
  const f=setup(t),s=f.open('desktop'),first=sample(1),next=sample(2);
  assert.equal(s.browse(first),false);
  assert.equal(s.browse(next),false);
  s.putFile(first.id,bytes);s.setPages(first.id,[first.summary,next.summary]);
  assert.equal(s.setPosition(first.id,2),'local');
  assert.equal(s.setPosition(first.id,2),undefined);
  assert.equal(s.setPosition(first.id,5001),undefined);
  assert.equal(s.browse(first),false);
  assert.throws(()=>s.saveNote(next,{text:'  '}),/笔记/);
  assert.deepEqual(s.entries(),[]);assert.deepEqual([...s.dirtyRows()],[]);
  assert.equal(s.pending(),0);assert.equal(s.getLocal('lastPaper'),null);
  f.close(s);
  const reopened=f.open('desktop'),snap=reopened.snapshot();
  assert.deepEqual(snap.paper,{});assert.deepEqual(reopened.map('visit'),{});
  assert.equal(snap.pdf[first.id],true);assert.equal(snap.extract[first.id],true);
  assert.equal(snap.position[first.id].page,2);
  assert.equal(Object.keys(snap.visit).length,2);
  assert(snap.visit[first.id].time>0&&snap.visit[next.id].time>0);
  assert.equal(reopened.pending(),0);
  const file=path.join(f.tmp,'empty.plbackup'),pass='synthetic-device-pass';
  assert.deepEqual(await save(reopened,file,pass,true),{records:0,files:0});
  const other=f.open();
  assert.deepEqual(await restore(other,file,pass),{records:0,files:0});
  assert.deepEqual(other.snapshot().visit,{});assert.deepEqual(other.snapshot().position,{});
  assert.deepEqual(other.snapshot().pdf,{});assert.deepEqual(other.snapshot().extract,{});
});
test('Saving a preview promotes only that paper, keeps current page and restores normal sync behavior',t=>{
  const f=setup(t),s=f.open(),p=sample(1),other=sample(2);
  s.browse(p);s.browse(other);s.setPosition(p.id,3);
  s.touch(p);s.write('star',p.id,{time:Date.now()});
  assert.deepEqual(Object.keys(s.snapshot().paper),[p.id]);
  assert(s.entries().every(row=>row.id===p.id));
  assert.equal(s.get('position',p.id).page,3);
  s.uploaded('mock-upload',s.entries());assert.equal(s.pending(),0);
  assert.equal(s.browse(other),false);assert.equal(s.pending(),0);
  assert.equal(s.browse(p),true);assert.equal(s.pending(),1);
  assert.equal(s.setPosition(p.id,4),'saved');assert.equal(s.pending(),2);
  assert.equal(s.get('position',p.id).page,4);assert.equal(s.getLocal('lastPaper'),p.id);
  const note=s.saveNote(other,{text:'Keep this note.'});
  assert.equal(note.paper,other.id);assert.equal(s.get('paper',other.id).title,other.title);
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM browsing').get().n,0);
});
test('Incoming library data replaces incidental preview state, without creating pending records',t=>{
  const f=setup(t),a=f.open(),b=f.open(),p=sample(1);
  a.browse(p);a.setPosition(p.id,4);
  b.visit(p);b.setPosition(p.id,2);
  a.merge(b.entries(),'remote-change');
  assert.equal(a.pending(),0);
  assert.deepEqual(a.snapshot().visit,b.snapshot().visit);
  assert.deepEqual(a.snapshot().position,b.snapshot().position);
  assert.deepEqual(a.snapshot().paper,b.snapshot().paper);
});
test('Intentional local PDF imports, questions and generated analyses are still saved',async t=>{
  const f=setup(t),s=f.open(),p=sample(1),next=sample(2);
  s.browse(p);s.browse(next);
  const local=normalize({...p,id:'pdf-'+sha(bytes)},p.date);
  s.putFile(local.id,bytes);s.visit(local);
  assert.equal(s.get('paper',local.id).title,p.title);
  const client={key:()=>true,respond:async({schema})=>schema?JSON.stringify({
    tldr:'Overview',motivation:'Motivation',method:'Method',result:'Result',conclusion:'Conclusion'
  }):'Synthetic answer'};
  s.local('ai',{autoDigest:false});const ai=new ReadingAI(s,client);t.after(()=>ai.shutdown());
  await ai.ask(p,{question:'What does the algorithm do?'});
  await ai.analyze(next);
  assert.equal(s.get('paper',p.id).title,p.title);
  assert.equal(s.get('paper',next.id).title,next.title);
  assert.equal(s.get('analysis',next.id).AI.method,'Method');
  assert.equal(s.recentReplies(p.id)[0].answer,'Synthetic answer');
  assert.equal(Object.keys(s.snapshot().paper).length,3);
});
