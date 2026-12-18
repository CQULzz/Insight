'use strict';
// Both feeds are published by arXiv. Do not fetch links or resources from XML.
const {SaxesParser}=require('saxes');
const compact=s=>String(s||'').replace(/\s+/g,' ').trim();
function dateOf(s){
  if(!s)return '';
  if(/^\d{4}-\d\d-\d\d/.test(s))return s.slice(0,10);
  const ms=Date.parse(s);
  return Number.isFinite(ms)?new Date(ms).toISOString().slice(0,10):'';
}
function announcements(text){
  const xml=new SaxesParser(),stack=[],rows=[];
  let current=null,root='',publication='',updated='',entries=0;
  xml.on('doctype',()=>{throw Error('不支持自定义 XML 实体');});
  xml.on('opentag',({name,attributes})=>{
    if(!stack.length)root=name;
    if(stack.length>=20)throw Error('公告格式异常');
    if(name==='entry'||name==='item'){
      if(current||++entries>5000)throw Error('公告格式异常');
      current={categories:[],authors:[]};
    }
    if(current&&name==='category'&&attributes.term)current.categories.push(attributes.term);
    stack.push({name,text:''});
  });
  const append=s=>{const field=stack.at(-1);if(field&&field.text.length<256000)field.text+=s;};
  xml.on('text',append);xml.on('cdata',append);
  xml.on('closetag',()=>{
    const {name,text}=stack.pop(),v=compact(text);
    if(!current){
      if(name==='pubDate')publication=dateOf(v);
      if(name==='updated')updated=dateOf(v);
      return;
    }
    if(name==='item'||name==='entry'){
      const p=current;current=null;
      if(p.id&&p.title&&p.categories.includes('cs.RO')&&/^(?:new|cross|replace|replace-cross)$/.test(p.announcement)){
        p.summary=(p.summary||'').replace(/^arXiv:\s*[\d.v]+\s+Announce Type:\s*[\w-]+\s+Abstract:\s*/i,'');
        if(p.summary)rows.push(p);
      }
    }else if(name==='id'||name==='guid'){
      current.id=v.match(/^(?:oai:arXiv\.org:|https?:\/\/arxiv\.org\/abs\/)(\d{4}\.\d{4,5})(?:v\d+)?$/i)?.[1];
    }else if(name==='category'&&v)current.categories.push(v);
    else if(name==='title')current.title=v;
    else if(name==='summary'||name==='description')current.summary=v;
    else if(name==='published'||name==='pubDate')current.date=dateOf(v);
    else if(name==='arxiv:announce_type')current.announcement=v;
    else if(name==='dc:creator')current.authors.push(...v.split(/,\s*/).filter(Boolean));
    else if(name==='name'&&stack.at(-1)?.name==='author')current.authors.push(v);
  });
  xml.write(text).close();
  if(!['feed','rss'].includes(root)||!rows.length)throw Error('未收到有效的机器人学公告');
  const date=publication||updated||rows.find(p=>p.date)?.date;
  if(!rows.some(p=>!p.date||p.date===date))throw Error('公告日期不一致');
  return {date,rows:rows.filter(p=>!p.date||p.date===date)};
}
module.exports={announcements};
