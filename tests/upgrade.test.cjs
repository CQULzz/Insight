'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {profileFor}=require('../main/profile.cjs');

function profiles(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'insight-upgrade-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const old=path.join(root,'Paperlight'),current=path.join(root,'Insight');
  const seed=dir=>{
    const library=path.join(dir,'Library');
    fs.mkdirSync(library,{recursive:true});
    fs.writeFileSync(path.join(library,'library.sqlite'),'fixture',{flag:'wx'});
  };
  return {root,old,current,seed};
}

test('Fresh install keeps the Insight profile, including when only an empty old folder exists',t=>{
  const {root,old,current}=profiles(t);
  assert.equal(profileFor(root,current),current);
  fs.mkdirSync(path.join(old,'Library'),{recursive:true});
  assert.equal(profileFor(root,current),current);
  assert(!fs.existsSync(current));
});
test('An existing Paperlight database is reopened in place with its WAL and pending data',t=>{
  const {root,old,current,seed}=profiles(t);
  seed(old);
  fs.mkdirSync(current);
  const wal=path.join(old,'Library','library.sqlite-wal');
  fs.writeFileSync(wal,'pending transaction');
  assert.equal(profileFor(root,current),old);
  assert.equal(fs.readFileSync(wal,'utf8'),'pending transaction');
  assert.deepEqual(fs.readdirSync(current),[]);
});
test('Existing Insight data takes precedence without overwriting either library',t=>{
  const {root,old,current,seed}=profiles(t);
  seed(old);seed(current);
  assert.equal(profileFor(root,current),current);
  for(const dir of [old,current])assert.equal(fs.readFileSync(path.join(dir,'Library','library.sqlite'),'utf8'),'fixture');
});
test('An explicitly selected profile is never routed into the old default library',t=>{
  const {root,old,current,seed}=profiles(t);
  seed(old);
  const custom=path.join(root,'独立测试目录','Insight');
  assert.equal(profileFor(root,custom),custom);
  seed(current);seed(custom);
  assert.equal(profileFor(root,custom),custom);
});
