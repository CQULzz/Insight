'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {Translations}=require('../main/translation.cjs');
test('local translation coalesces equivalent source text and persists without writing library or sync records',async()=>{
  const db=new DatabaseSync(':memory:'),calls=[];
  const mt=new Translations({db},{translate:async([s])=>{calls.push(s);return ['中文'+s];},close(){}});
  try{
    assert.deepEqual(await Promise.all([mt.translate('Test  title'),mt.translate('Test\ntitle',true)]),['中文Test title','中文Test title']);
    assert.equal(calls.length,1);assert.deepEqual(mt.cached(['Test title','Other']),['中文Test title','']);
    const second=new Translations({db},{translate:async()=>assert.fail('cache missed'),close(){}});
    assert.equal(await second.translate('Test title'),'中文Test title');second.close();
    assert.deepEqual(db.prepare("select name from sqlite_schema where type='table'").all().map(r=>r.name),['translation_cache']);
    assert.throws(()=>mt.cached(new Array(201).fill('A')));assert.throws(()=>mt.translate('a'.repeat(1801)));
  }finally{mt.close();db.close();}
});
test('local queue prioritizes current reading and allows retry after an inference failure',async()=>{
  const db=new DatabaseSync(':memory:'),calls=[];let fail=true;
  const mt=new Translations({db},{translate:async([s])=>{
    calls.push(s);if(fail&&s==='bad'){fail=false;throw Error('private implementation detail');}return ['已翻译'];
  },close(){}});
  try{
    await Promise.all([mt.translate('first',true),mt.translate('queued',true),mt.translate('reading')]);
    assert.deepEqual(calls,['first','reading','queued']);
    await assert.rejects(mt.translate('bad'),/本地翻译暂不可用/);
    assert.deepEqual(mt.cached(['bad']),['']);assert.equal(await mt.translate('bad'),'已翻译');
  }finally{mt.close();db.close();}
});
