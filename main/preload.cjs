'use strict';
const {contextBridge,ipcRenderer}=require('electron');
const methods=['paperBrief','briefTitles','publications','venue','translationCache','translate','excerpts','codexScan','codexImport','codexRefine','codexCancel','codexAuto','init','calendar','issue','visit','star','position','watch','note','editPaper','deleteNote','prefs',
  'configure','models','ask','stop','analyze','summarize','pdf','pdfIndex','pdfText','pick','importPdf','link','exportLog',
  'openJournal','openLibrary','backup','restore','login','cancelLogin','logout','sync','syncPdf','online','clearApi','copy','hide','size','close','maximized'];
const events=['codexProgress','refresh','stream','maximized','fileOpen','command','network'];
const bridge=Object.fromEntries(methods.map(name=>[name,async args=>{
  const response=await ipcRenderer.invoke('paperlight:'+name,args);
  if(!response.ok)throw new Error(response.error);
  return response.value;
}]));
bridge.on=(name,fn)=>{
  if(!events.includes(name)||typeof fn!=='function')throw new Error('Unknown event');
  const listener=(_,v)=>fn(v);
  ipcRenderer.on('paperlight:'+name,listener);
  return ()=>ipcRenderer.removeListener('paperlight:'+name,listener);
};
contextBridge.exposeInMainWorld('paperlight',Object.freeze(bridge));
