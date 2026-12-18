'use strict';
// Keys live only in the main process. Never fall back to Electron's basic_text password.
class Secrets {
  constructor(store,safe) {this.store=store;this.safe=safe;this.values=new Map();this.secure=false;this.warning='';}
  async load() {
    try{
      this.secure=await this.safe.isAsyncEncryptionAvailable() &&
        (process.platform!=='linux'||!['basic_text','unknown'].includes(this.safe.getSelectedStorageBackend()));
      if(!this.secure)return;
      for(const k of ['api','sync']){
        const ciphertext=this.store.getLocal('secret:'+k);
        if(!ciphertext)continue;
        try{
          const {result,shouldReEncrypt}=await this.safe.decryptStringAsync(Buffer.from(ciphertext,'base64'));
          const value=JSON.parse(result);
          this.values.set(k,value);
          if(shouldReEncrypt)await this.set(k,value);
        }catch{this.warning='系统密钥环暂时无法解锁，已保存的凭据没有被清除。';}
      }
    }catch{this.secure=false;}
  }
  get(k){return this.values.get(k);}
  async set(k,value) {
    if(!['api','sync'].includes(k))throw new Error('凭据类型无效');
    if(!value){this.values.delete(k);this.store.local('secret:'+k,undefined);return;}
    if(this.secure){
      try {
        const encrypted=await this.safe.encryptStringAsync(JSON.stringify(value));
        this.store.local('secret:'+k,encrypted.toString('base64'));
      }catch{this.secure=false;this.warning='系统密钥环不可用，新凭据仅供本次运行使用。';}
    }
    this.values.set(k,value);
  }
  state() {return {hasKey:!!this.get('api'),secure:this.secure,warning:this.warning};}
}
module.exports={Secrets};
