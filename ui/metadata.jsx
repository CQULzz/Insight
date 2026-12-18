import React,{useState} from 'react';
import {ipc,Modal} from './common.jsx';

export function MetadataDialog({paper,close,toast}) {
  const [fields,edit]=useState({title:paper.title,authors:paper.authors.join('\n'),year:paper.year||'',doi:paper.doi||'',summary:paper.summary||''});
  const [error,fail]=useState(''),[saving,busy]=useState(false);
  const field=name=>({value:fields[name],onChange:e=>edit(prev=>({...prev,[name]:e.target.value}))});
  return <Modal title="编辑文献信息" onClose={close} className="metadata">
    <form className="edit-paper scroll" onSubmit={async e=>{
      e.preventDefault();if(!fields.title.trim()||saving)return;
      fail('');busy(true);
      try{
        await ipc.editPaper({id:paper.id,...fields,authors:fields.authors.split(/\r?\n|[;；]/g).map(v=>v.trim()).filter(Boolean)});
        close();toast('已更新文献信息，PDF 原件保持不变');
      }catch(e){fail(e.message);}finally{busy(false);}
    }}>
      <label>题名<textarea rows={2} required maxLength={1600} {...field('title')}/></label>
      <label>作者 <span>每行一位，保留署名顺序</span><textarea rows={3} maxLength={50000} {...field('authors')}/></label>
      <div className="id-fields">
        <label>年份<input inputMode="numeric" maxLength={4} placeholder="可选" {...field('year')}/></label>
        <label>DOI<input maxLength={160} placeholder="可选" {...field('doi')}/></label>
      </div>
      <label>原文摘要 <span>补充后可用于 GPT 提问和解读</span><textarea rows={6} maxLength={60000} {...field('summary')}/></label>
      {error&&<div className="inline-error">{error}</div>}
      <div className="actions"><span className="spacer"/><button type="button" onClick={close} className="outline">取消</button>
        <button type="submit" className="primary" disabled={!fields.title.trim()||saving}>保存信息</button></div>
    </form>
  </Modal>;
}
