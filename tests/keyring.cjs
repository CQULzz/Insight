'use strict';
const {launch}=require('./launch.cjs');
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
async function run(){
  if(process.env.INSIGHT_EPHEMERAL_KEYRING!=='1')throw Error('Use the isolated D-Bus/keyring runner.');
  const fake=crypto.randomBytes(24).toString('hex');
  const opt={args:['--password-store=gnome-libsecret']};
  const s=await launch(opt);
  try{
    const info=await s.app.evaluate(async({safeStorage})=>[safeStorage.getSelectedStorageBackend(),await safeStorage.isAsyncEncryptionAvailable()]);
    console.log('Storage backend',info);assert.equal(info[0],'gnome_libsecret');
    const v=await s.p.evaluate(sample=>window.paperlight.configure({apiKey:sample,autoDigest:false}),fake);
    assert(v.security.hasKey);assert(v.security.secure);
  }finally{await s.app.close();}
  const file=path.join(s.profile,'Library','library.sqlite');
  assert(!fs.readFileSync(file).includes(fake));
  const other=await launch({...opt,profile:s.profile});
  try {
    const init=await other.p.evaluate(()=>window.paperlight.init());
    assert.equal(init.security.hasKey,true);assert.equal(init.security.secure,true);
    assert(!JSON.stringify(init).includes(fake));
    await other.p.evaluate(()=>window.paperlight.clearApi());
    assert.equal((await other.p.evaluate(()=>window.paperlight.init())).security.hasKey,false);
    console.log('PASS OS encrypted keyring, no cleartext secret in database, restart and remove');
  }finally{await other.app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
