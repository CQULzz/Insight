'use strict';
const path=require('node:path'),fs=require('node:fs');
// Keep the old SQLite database, browser keyring metadata, pending encrypted
// outbox and cached files together. Do not copy a live SQLite/WAL file pair.
function profileFor(root,current){
  const legacy=path.join(root,'Paperlight'),fresh=path.join(root,'Insight');
  const hasData=folder=>fs.existsSync(path.join(folder,'Library','library.sqlite'));
  if(path.resolve(current)!==path.resolve(fresh)||hasData(current))return current;
  return hasData(legacy)?legacy:current;
}
module.exports={profileFor};
