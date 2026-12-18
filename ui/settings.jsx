import React,{useState,useEffect,useRef} from 'react';
import {Cloud,CalendarClock,CloudUpload,CloudCheck,ArrowUpRight,Check,FolderOpen,Eye,EyeOff,LockKeyhole,Sun,Moon,Monitor,Download,Import,KeyRound,NotebookPen,ShieldCheck,SlidersHorizontal,Trash2,ExternalLink,CheckCircle,Bookmark,Plus,RefreshCw,X,BookOpen,Keyboard,ScanText,RefreshCcw,Palette,Sparkles,ArrowRight,FileKey,FolderSync,LoaderCircle,BadgeCheck,BookOpenCheck,BookMarked,Settings2} from 'lucide-react';
import {ipc,Button,Option,Modal,Busy,timeString,watchHits} from './common.jsx';
const navigation=[['ai','模型与问答',Sparkles],['sync','账号与同步',Cloud],['watch','关注词',Bookmark],['appearance','阅读偏好',Palette],['backup','备份与恢复',FolderSync],['help','使用帮助',BookOpen]];
function Toggle({label,note,checked,onChange,disabled}) {
  return <div className="setting-row">
    <div><b>{label}</b>{note&&<p>{note}</p>}</div>
    <button className="switch" aria-label={label} role="switch" aria-checked={checked} disabled={disabled} onClick={()=>onChange(!checked)}><span/></button>
  </div>;
}
function SecretInput({placeholder,value,onChange,label,disabled}) {
  const [show,set]=useState(false);
  return <div className="secret-input">
    <input type={show?'text':'password'} value={value} onChange={e=>onChange(e.target.value)} aria-label={label||placeholder} placeholder={placeholder} disabled={disabled} maxLength={1024}
      autoComplete="off" autoCapitalize="none" spellCheck="false"/>
    <button className="reveal" aria-label={show?'隐藏':'显示'} onClick={()=>set(!show)}><EyeControl show={show}/></button>
  </div>;
}
function EyeControl({show}) {return show?<EyeOff size={16}/>:<Eye size={16}/>;}
function StorageStatus({security}) {
  return <div className={'hint-strip '+(security.secure?'':'warning')}><LockKeyhole size={15}/>
    <span>{security.warning||(security.secure?'见微保存的凭据由系统密钥库保护。模型密钥不会参与同步。':'此系统未提供安全密钥库。密钥和登录授权仅在本次运行有效。')}</span></div>;
}
function AISettings({data,toast}) {
  const {security,settings,models}=data;
  const current=settings.provider||'openai';
  const localOnly=data.prefs.translation==='local';
  const [provider,setProvider]=useState(current);
  const cockpit=provider==='cockpit',usingCockpit=current==='cockpit';
  const configured=security.hasOpenAI??(!usingCockpit&&security.hasKey);
  const connected=usingCockpit&&security.hasKey;
  const [key,setKey]=useState(''),[model,setModel]=useState(settings.model),[daily,setDaily]=useState(settings.summaryModel||'');
  const [effort,setEffort]=useState(settings.effort||'max');
  const [list,setList]=useState(models),[loading,setLoading]=useState(false),[status,setStatus]=useState(''),[error,setError]=useState('');
  const [auto,setAuto]=useState(settings.autoDigest),[wait,setWait]=useState(settings.wait);
  const selected=[...new Set([model.trim(),daily.trim()].filter(Boolean))];
  const hasAstra=selected.some(m=>/^gpt-6\.3-astra(?:-\d{4}-\d{2}-\d{2})?$/.test(m));
  const missing=list.length?selected.filter(m=>!list.includes(m)):[];
  function choose(next){
    if(next===provider||loading)return;
    setProvider(next);setStatus('');setError('');setKey('');
    setList(next===current?models:[]);
  }
  async function save(test=false){
    if(loading)return;
    setLoading(true);setError('');setStatus('');
    try{
      if(!cockpit&&test&&!key.trim()&&!configured)throw new Error('请先填写密钥。');
      const request={provider,model:model.trim(),summaryModel:daily.trim(),effort,autoDigest:auto,wait};
      if(!cockpit&&key.trim())request.apiKey=key.trim();
      const result=await ipc.configure(request);
      setKey('');
      if(cockpit){
        setList(result.models);
        setStatus('已连接本机 Cockpit，可选 '+result.models.length+' 个文本模型。');
      }else{
        if(request.apiKey||usingCockpit)setList([]);
        if(test){
          const names=await ipc.models();setList(names);
          setStatus('连接成功，找到 '+names.length+' 个候选文本模型。');
        }else setStatus('偏好已保存。');
      }
      if(!test)toast(result.security.hasKey?'GPT 设置已保存':'模型偏好已保存');
    }catch(e){setError(e.message);if(!test)toast(e.message);}
    finally{setLoading(false);}
  }
  async function clear(){
    if(loading||provider!==current)return;
    setLoading(true);setError('');setStatus('');
    try{
      await ipc.clearApi();
      setKey('');setList([]);setProvider('openai');
      setStatus(cockpit?'已断开 Cockpit。'+(configured?'已恢复 OpenAI 直连。':''):'已从本机移除密钥。');
    }catch(e){setError(e.message);}
    finally{setLoading(false);}
  }
  return <>
    <h2>模型与问答</h2><p className="setting-intro">AI 论文总结、在线翻译、GPT 精读、侧栏问答、每日总结和 Codex 辅助识别会调用所选服务，消耗额度或产生费用。</p>
    <section className="setting-block">
      <div className="label-line"><h3>模型服务</h3><span className="spacer"/>
        {security.hasKey&&<span className="safe"><Check size={13}/>当前使用 {usingCockpit?'Cockpit':'OpenAI'}</span>}
      </div>
      <div className="provider-choices" role="group" aria-label="选择模型服务">
        <button aria-pressed={!cockpit} disabled={loading} onClick={()=>choose('openai')}><Cloud size={15}/>OpenAI 直连</button>
        <button aria-pressed={cockpit} disabled={loading} onClick={()=>choose('cockpit')}><Monitor size={15}/>Cockpit 本机</button>
      </div>
      {cockpit?<>{connected&&security.cockpitPort?<div className="cockpit-address"><span>本机接口</span><code>http://127.0.0.1:{security.cockpitPort}/v1</code></div>:
        <p>请先在这台电脑启动 Cockpit 的 Codex API 服务。连接时，见微会在本机读取端口和客户端密钥，无需手动粘贴。</p>}
        <div className="key-actions">
          <button className="outline" disabled={loading} onClick={()=>save(true)}>{loading?<LoaderCircle className="spin" size={14}/>:<RefreshCw size={14}/>}{connected?'重新读取模型':'连接 Cockpit 并读取模型'}</button>
          {usingCockpit&&<><span className="spacer"/><button className="text-link gray" disabled={loading} onClick={clear}>断开 Cockpit</button></>}
        </div>
        {usingCockpit&&configured&&<p className="caution">断开后将恢复已配置的 OpenAI 直连。</p>}
        <div className="hint-strip"><LockKeyhole size={15}/><span>客户端密钥仅在本机使用。Cockpit 会将请求转发给外部模型，请确认材料可以外发。</span></div>
      </>:<>
        <div className="label-line"><b>OpenAI API Key</b><span className="spacer"/><button className="text-link" onClick={()=>ipc.link({action:'keys'})}>获取密钥 <ArrowUpRight size={14}/></button></div>
        <SecretInput label="OpenAI API Key" value={key} onChange={setKey} disabled={loading} placeholder={configured?'已配置，输入新密钥可替换':'sk-…'}/>
        <div className="key-actions">
          <button className="outline" disabled={loading} onClick={()=>save(true)}>{loading?<LoaderCircle className="spin" size={14}/>:<RefreshCw size={14}/>}验证并读取模型</button>
          {configured&&!usingCockpit&&<><span className="spacer"/><button className="text-link gray" disabled={loading} onClick={clear}>移除密钥</button></>}
        </div>
        <StorageStatus security={security}/>
      </>}
      {error&&<div role="alert" className="inline-error">{error}</div>}{status&&<div role="status" className="good-text">{status}</div>}
    </section>
    <section className="setting-block">
      <Toggle label="打开论文时自动总结" checked={data.prefs.autoBrief!==false}
        onChange={autoBrief=>ipc.prefs({autoBrief}).catch(err=>toast(err.message))}
        note="打开“结构化解读”后，优先显示已有总结。没有总结时，将当前论文的题名和摘要发给问答模型，消耗额度。结果缓存在本机，预览不会入库。"/>
      <p>{data.prefs.autoBrief===false?'自动总结已关闭，仍可手动点“生成 AI 总结”。':localOnly?'已选“仅本机”，暂停自动总结。':data.prefs.reading==='en'?'已选“原文”，暂停自动总结。':!security.hasKey?'连接模型服务后才能生成新总结。':'断网时可查看已有总结。没有摘要时，可手动点“根据 PDF 总结”。'}</p>
    </section>
    <section className="setting-block">
      <label className="setting-select">论文翻译<select aria-label="论文翻译" value={localOnly?'local':'auto'} onChange={e=>ipc.prefs({translation:e.target.value}).catch(err=>toast(err.message))}>
        <option value="auto">在线优先，离线时用本机</option><option value="local">仅本机</option>
      </select></label>
      {localOnly?<p>只用本机模型翻译，同时暂停自动生成论文总结。问答、手动精读和每日总结仍按各自设置运行。</p>:<>
        <p>{security.hasKey?'在线翻译使用已选的问答模型。':'未连接模型服务，当前使用本机翻译。'}断网、超时或服务不可用时自动使用本机模型。已保存的译文可离线查看，需要时点“重试在线”更新离线译文。</p>
        <p>在线时会发送需要翻译的题名、摘要或正文对照当前页的文字。阅读保密材料前，请先选“仅本机”。</p>
      </>}
      <p>更改立即生效。译文只缓存在这台电脑上。</p>
    </section>
    <section className="setting-block">
      <div className="label-line"><h3>模型选择</h3><span className="spacer"/><button className="text-link" disabled={loading} onClick={()=>{setModel('gpt-6.3-astra');setDaily('');setEffort('max');setStatus('已选 Astra 最高档，每日总结跟随问答模型。请保存设置。');}}>恢复默认模型</button></div>
      <div className="two-fields">
        <label>问答与精读<input list="text-models" value={model} onChange={e=>setModel(e.target.value)} placeholder="输入模型编号"/></label>
        <label>每日总结<input list="text-models" value={daily} onChange={e=>setDaily(e.target.value)} placeholder="跟随问答模型"/></label>
      </div>
      <datalist id="text-models">{[...new Set(['gpt-6.3-astra',settings.model,...list])].map(m=><option key={m} value={m}/>)}</datalist>
      {list.length>0&&<label className="setting-select">{cockpit?'Cockpit 文本模型':'账号可见的文本模型'}<select aria-label="从账号选择模型" value={list.includes(model)?model:''} onChange={e=>{if(e.target.value)setModel(e.target.value);}}><option value="">手动输入</option>{list.map(m=><option key={m} value={m}>{m}</option>)}</select></label>}
      {missing.length>0&&<p className="caution" role="status">{cockpit?'Cockpit':'账号'}列表中未找到 {missing.join('、')}。已保留你的选择。若无法调用，请手动选择可用模型。</p>}
      {hasAstra&&<><label className="setting-select">GPT-6.3 Astra 推理强度<select aria-label="推理强度" value={effort} onChange={e=>setEffort(e.target.value)}>
        <option value="max">最高（Max）</option><option value="xhigh">很高（XHigh）</option><option value="high">高（High）</option><option value="medium">中（Medium）</option><option value="low">低（Low）</option>
      </select></label><p>最高档适合复杂推理，耗时和费用可能增加。自动生成论文总结和在线翻译使用低档（Low），GPT 精读按此处的选择运行。</p></>}
      <p>模型需支持 Responses API。生成结构化解读还需支持 JSON Schema。实际可用性取决于账号权限。</p>
    </section>
    <section className="setting-block">
      <Toggle label="自动生成每日总结" note="每轮原始问答立即保存在本机。总结按提问日期更新，退出前未完成的任务下次启动时补做。" checked={auto} onChange={setAuto}/>
      {auto&&<label className="setting-select">最后一次回答结束后<select value={wait} onChange={e=>setWait(Number(e.target.value))}>{[1,2,5,15,30].map(n=><option key={n} value={n}>{n} 分钟</option>)}</select></label>}
      <p>提问时会发送当前问题、本文最近的对话、摘要和所选材料。总结仅使用当天已完成的问答。每次自动更新会产生额外调用。</p>
    </section>
    <button className="primary" disabled={loading} onClick={()=>save()}>{provider===current?'保存设置':cockpit?'连接 Cockpit 并保存设置':'切换到 OpenAI 并保存设置'}</button>
  </>;
}
function Capacity({state}){
  if(!state?.shards?.length)return null;
  const mb=b=>(b/1000000).toLocaleString('zh-CN',{maximumFractionDigits:2});
  return <section className="setting-block">
    <div className="label-line"><h3>云端容量</h3><div className="spacer"/><button className="text-link" onClick={()=>ipc.link({action:'cloudHelp'})}>D1 限额 <ArrowUpRight size={13}/></button></div>
    <div className="db-list">{state.shards.map(s=><div className={'database'+(s.index===state.active?' writing':'')} key={s.index}>
      <div><strong>资料库 {s.index+1}</strong><span>{s.closed?'历史记录':s.index===state.active?'正在写入':'备用'}</span>
        <div className="spacer"/><small title={'D1 实际占用约 '+mb(s.physical)+' MB'}>{mb(s.used)} / {mb(state.limit)} MB</small></div>
      <div className="usage"><div style={{width:Math.max(.15,Math.min(100,100*s.used/state.limit))+'%'}}/></div>
    </div>)}</div>
    {state.full?<p className="sync-warning">所有分库均已达到写入上限。新内容保存在本机，增加分库后会自动补传。</p>:
      state.last?<p className="caution">已启用最后一个分库。请在接近上限前扩容，避免暂停上传。</p>:null}
    <p>图中显示估计占用和安全写入上限。接近上限后自动切到备用库，旧记录仍可在所有设备上搜索和更新。每个库共享同一账号的每日读写额度。</p>
  </section>;
}
function SyncSettings({data,toast}) {
  const {sync,security}=data;
  const [pass,set]=useState(''),[again,confirm]=useState('');
  const [error,fail]=useState(''),[working,busy]=useState(false);
  const waiting=working||sync.connecting;
  async function login() {
    if(waiting)return;
    fail('');
    if(pass.trim().length<8){fail('请设置至少 8 个字符的同步口令。');return;}
    if(pass!==again){fail('两次口令不一致。');return;}
    busy(true);
    try{await ipc.login({pass});set('');confirm('');toast('已关联同步资料库');}
    catch(e){if(!e.message.includes('取消登录'))fail(e.message);}
    finally{busy(false);}
  }
  return <>
    <h2>账号与同步</h2>
    <p className="setting-intro">在 Windows 和 Ubuntu 使用同一个 GitHub 账号和同步口令，阅读记录会自动合并。</p>
    {sync.connected?<section className="connected-card"><div className="cloud-icon"><CloudCheck size={26}/></div>
      <div><h3>{sync.user}</h3><p>{sync.working?'正在同步…':sync.last?'上次同步 '+new Date(sync.last).toLocaleString():'等待首次同步'}</p></div>
      <div className="spacer"/><button className="outline" disabled={sync.working} onClick={()=>{fail('');ipc.sync().then(()=>toast('同步完成')).catch(e=>fail(e.message));}}><RefreshCw size={14}/>立即同步</button>
    </section>:<section className="setting-block">
      <h3>{sync.previous?'重新连接 '+sync.previous:'登录个人资料库'}</h3>
      {sync.challenge?<div className="device-login">
        <p>请在 GitHub 官方设备授权页输入下方验证码。只在自己发起登录时确认授权。</p>
        <div className="actions"><code>{sync.challenge.code}</code><button className="outline" onClick={()=>ipc.copy({text:sync.challenge.code}).then(()=>toast('验证码已复制'))}>复制验证码</button></div>
        <button className="text-link" onClick={()=>ipc.link({action:'githubDevice'})}>打开 github.com/login/device <ArrowUpRight size={13}/></button>
      </div>:<>
        <p>GitHub 仅用于确认身份，不读取私人仓库。数据会在这台设备上加密后传到你的 Cloudflare D1。</p>
        <div className="pass-fields">
          <label>同步口令 <SecretInput value={pass} disabled={waiting} onChange={set} placeholder="首次使用请自设口令，至少 8 个字符"/></label>
          <label>确认口令 <SecretInput value={again} disabled={waiting} onChange={confirm} placeholder="再次输入相同口令"/></label>
        </div>
        <p className="caution">口令与 GitHub 密码分开。新设备必须输入同一口令，遗失后无法从云端找回。</p>
      </>}
      {waiting?<div className="actions"><Busy text={sync.challenge?'等待你在 GitHub 确认…':'正在连接加密库…'}/><button className="text-link" onClick={()=>ipc.cancelLogin()}>取消</button></div>:
        <button className="primary" onClick={login}><Cloud size={16}/>使用 GitHub 登录</button>}
    </section>}
    {(error||sync.error)&&<div className="inline-error">{error||sync.error}</div>}
    {sync.connected&&<><p className="sync-info">{sync.pending?'本机有 '+sync.pending+' 条更改待同步。':'本机没有待上传的记录。'}更改后约 12 秒自动上传，打开应用期间每 5 分钟检查云端。</p>
      <Capacity state={sync.capacity}/></>}
    <section className="setting-block">
      <h3>同步范围</h3>
      <p>文献资料、收藏、阅读页码、关注词、GPT 精读、摘录笔记、原始问答和每日总结会同步。AI 论文总结仅缓存在本机。arXiv 原文在各端按需下载。</p>
      <Toggle label="用 R2 同步导入的 PDF" checked={sync.includePdf} disabled={sync.working||waiting||!sync.connected||(!sync.capacity?.r2&&!sync.includePdf)}
        onChange={enabled=>ipc.syncPdf({enabled}).catch(e=>fail(e.message))}
        note={sync.capacity?.r2?'开启后双向传输本机加密后的原文。关闭后，已上传的副本会保留。':'默认关闭。未绑定 R2 时，在另一台电脑导入同一文件即可关联记录。开通 R2 可能需要付款方式，超额会计费。'}/>
      <button className="text-link" onClick={()=>ipc.link({action:'r2Info'})}>查看 R2 计费说明 <ArrowUpRight size={13}/></button>
      <StorageStatus security={security}/>
    </section>
    {sync.connected&&<button className="outline" disabled={working} onClick={async()=>{const revoked=await ipc.logout();fail('');set('');confirm('');toast(revoked?'已退出同步，本机资料已保留':'已在本机退出。网络异常，云端会话可能仍有效。');}}>退出登录</button>}
  </>;
}
function WatchSettings({data,toast}) {
  const [term,set]=useState('');
  const terms=Object.values(data.lib.watch).map(v=>v.term);
  return <>
    <h2>关注词</h2><p className="setting-intro">在论文标题和摘要中匹配关键词。忽略大小写，支持短语。</p>
    <form className="add-watch" onSubmit={async e=>{
      e.preventDefault();if(!term.trim())return;
      if(terms.some(t=>t.toLowerCase()===term.trim().toLowerCase())){toast('这个关注词已存在');return;}
      await ipc.watch({term:term.trim(),enabled:true});set('');
    }}><input maxLength={80} placeholder="输入关键词，例如 frontier exploration" value={term} onChange={e=>set(e.target.value)}/><button className="primary" disabled={!term.trim()}><Plus size={15}/>添加</button></form>
    <div className="watch-terms">{terms.map(t=><div key={t}><span>{t}</span><b>{data.issue.papers.filter(p=>watchHits(p,[t]).length).length} 篇命中</b><Button label={'移除 '+t} icon={X} onClick={()=>ipc.watch({term:t,enabled:false})}/></div>)}</div>
    {!terms.length&&<p>尚未添加关注词。</p>}
  </>;
}
function Appearance({data}) {
  const prefs=data.prefs;
  return <><h2>阅读偏好</h2><p className="setting-intro">这些设置只保存在当前设备，适配不同大小的显示器。</p>
    <section className="setting-block"><h3>应用外观</h3><div className="theme-choices">
      {[['system',Monitor,'跟随系统'],['light',Sun,'浅色'],['dark',Moon,'深色']].map(([k,Icon,title])=>
        <button key={k} className={(prefs.theme||'system')===k?'chosen':''} onClick={()=>ipc.prefs({theme:k})}><Icon size={20}/>{title}</button>)}
    </div></section>
    <section className="setting-block"><h3>阅读区</h3>
      <label className="setting-select">论文显示语言<select aria-label="论文显示语言" value={prefs.reading||'zh'} onChange={e=>ipc.prefs({reading:e.target.value})}><option value="dual">中英对照</option><option value="zh">中文</option><option value="en">原文</option></select></label>
      <p>默认只显示中文题名和译文。正文对照也沿用此选择，翻页后保持不变。选择“原文”会暂停自动生成论文总结。</p>
      <label className="setting-select">正文字号<select value={prefs.size||17} onChange={e=>ipc.prefs({size:Number(e.target.value)})}>{[15,16,17,18,19,20].map(n=><option key={n} value={n}>{n} px</option>)}</select></label>
      <p className="font-example" style={{fontSize:prefs.size||17}}>从研究动机到主要结论，逐段阅读。</p>
    </section>
    <section className="setting-block"><h3>文献列表</h3>
      <label className="setting-select">列表内容<select value={prefs.lang==='en'?'en':prefs.listBrief?'brief':'zh'} onChange={e=>ipc.prefs({lang:e.target.value==='en'?'en':'zh',listBrief:e.target.value==='brief'})}><option value="zh">跟随阅读语言</option><option value="brief">显示 AI 速览</option><option value="en">仅显示原题</option></select></label>
      <Toggle label="紧凑模式" checked={prefs.density==='compact'} onChange={v=>ipc.prefs({density:v?'compact':'comfortable'})} note="隐藏列表速览，在同一屏浏览更多论文。"/>
    </section></>;
}
function Backups({toast}) {
  const [pass,set]=useState(''),[working,busy]=useState(false),[err,fail]=useState(''),[full,setFull]=useState(false);
  async function act(restore) {
    if(pass.trim().length<8){fail('请填写至少 8 个字符的备份口令');return;}
    busy(true);fail('');
    try{const result=await ipc[restore?'restore':'backup']({pass,includePdf:full});if(result!==false&&result!==null){toast((restore?'已合并 ':'已导出 ')+result.records+' 条记录和 '+result.files+' 份 PDF');set('');}}
    catch(e){fail(e.message);}finally{busy(false);}
  }
  return <><h2>备份与恢复</h2>
    <p className="setting-intro">不登录也可以迁移阅读记录。请妥善保留备份口令。</p>
    <section className="setting-block"><h3>加密备份</h3><p>包括文献资料、阅读进度、笔记、关注词、GPT 精读、已保存的问答和每日总结。备份不含 AI 论文总结缓存、密钥或账号授权。恢复时按记录合并，同一条记录采用较新的版本。</p>
      <Toggle label="备份中包含导入的 PDF" note="可用 U 盘等方式在两台电脑间迁移原文，无需 R2。公开 arXiv 文件仍按需下载。" checked={full} disabled={working} onChange={setFull}/>
      <SecretInput label="备份口令" value={pass} onChange={set} placeholder="创建或输入备份口令"/>
      <div className="actions"><button className="primary" disabled={working} onClick={()=>act(false)}><Download size={15}/>导出备份</button>
        <button className="outline" disabled={working} onClick={()=>act(true)}><Import size={15}/>恢复备份</button></div>
      {err&&<div className="inline-error">{err}</div>}
    </section>
    <section className="setting-block"><h3>Markdown 日志</h3>
      <p>原问答和总结另存为每天一份的 Markdown 文件。这些本地文件为明文，适合导入个人知识库。请注意设备访问权限。</p>
      <button className="outline" onClick={()=>ipc.openJournal().catch(e=>toast(e.message))}><FolderOpen size={15}/>打开日志文件夹</button>
    </section></>;
}
export function SettingsDialog({data,start,close,toast}) {
  const [tab,set]=useState(start);
  return <Modal className="settings" title="设置" onClose={close}>
    <div className="settings-grid"><div className="settings-nav">
      {navigation.map(([key,name,Icon])=><button key={key} className={tab===key?'chosen':''} onClick={()=>set(key)}><Icon size={16}/>{name}</button>)}
      <div className="spacer"/><span>见微 {data.version}</span>
    </div>
    <section className="setting-main scroll" key={tab}>
      {tab==='ai'?<AISettings {...{data,toast}}/>:tab==='sync'?<SyncSettings {...{data,toast}}/>:tab==='watch'?<WatchSettings {...{data,toast}}/>:tab==='appearance'?<Appearance data={data}/>:tab==='backup'?<Backups toast={toast}/>:<>
        <h2>使用帮助</h2><p className="setting-intro">见微　{data.version}</p>
        <section className="setting-block"><h3>开始阅读</h3>
          <p>“发现”优先展示无人地面车探索，也收录机器人自主探索和导航。预览或翻页只在本机保留进度。收藏、记笔记、提问、使用 GPT 精读或主动导入后才会入库。</p>
          <p>标题下显示发表期刊或会议，点名称可通过 DOI 打开出版页。查看公开预印本时，见微会按编号查 arXiv，再用公开 DOI 或公开题名核对 Crossref。未查到记录不代表论文尚未发表。导入的 PDF 可手动按 DOI 查询，也可关联到正式发表的论文。</p>
          <p>打开“结构化解读”后，AI 会根据题名和摘要用中文概括论文的动机、方法、结果与局限。可在“模型与问答”里关闭“打开论文时自动总结”。要结合 PDF 分析，请先打开原文，再点“结合正文精读”。</p>
          <p>默认只显示中文。点阅读区左上角的列表按钮可专注阅读，点“论文助手”可边读边问。点右上角“…”可切换语言、调整字号或复制引用。在“摘要”中切到“对照”可核对原句。翻译默认在线优先，断网时改用本机模型。选“模型与问答 → 论文翻译 → 仅本机”会暂停在线翻译和自动生成论文总结。</p>
          <p>打开 PDF 后，点“正文对照”逐页查看译文。点“返回 PDF”查看原版排版。选中文字后可“提问”或“摘录”。点提问框左下角的“＋”可查看和切换提问依据。未打开过 PDF 时，助手只有摘要和解读。扫描件需要先进行 OCR。</p>
          <p>在“阅读日志 → 同步 Codex”查找本机论文讨论，漏掉的可按关键词补查。首次核对后可开启下次点击时自动导入。不会修改 Codex，默认不会把历史问答发给模型。</p>
          <p>在“模型与问答”里可以选用 OpenAI 直连或本机 Cockpit。使用 Cockpit 时，先在同一台电脑启动 Codex API 服务，再点“连接 Cockpit 并读取模型”。Cockpit 会将材料转发给外部模型，服务需在每台设备分别配置。</p>
          <p>AI 使用本文最近六轮已获准使用的问答作为上下文。模型回答和解读可能有误，请核对页码、公式及实验条件。</p>
          <p>导入 PDF 后，点击阅读区右上角的“… → 编辑文献信息”可以修改题名、作者、年份、DOI 和摘要。原文保持不变。</p>
          <button className="outline" onClick={()=>ipc.openLibrary().catch(e=>toast(e.message))}><FolderOpen size={15}/>打开本机资料库</button>
        </section>
        <section className="setting-block"><h3>快捷键</h3>
          <div className="shortcuts">{[['Ctrl K / /','搜索论文'],['Ctrl O','导入 PDF'],['J / K','下一篇 / 上一篇'],['S','收藏或取消收藏'],['O','PDF 原文'],['Ctrl L','展开论文助手'],['Ctrl F','在 PDF 中查找'],['Enter','发送问题'],['Shift Enter','问题换行'],['Ctrl ,','打开设置'],['T / D','主题 / 列表密度'],['Esc','退出输入、助手或专注阅读']].map(([k,v])=><div key={k}><kbd>{k}</kbd>{v}</div>)}</div>
        </section><p>见微根据标题和摘要在本机筛选 <button className="text-link" onClick={()=>ipc.link({action:'upstream'})}>arXiv 机器人学公告（cs.RO） <ExternalLink size={12}/></button> 和 <button className="text-link" onClick={()=>ipc.link({action:'crossref'})}>Crossref 出版记录 <ExternalLink size={12}/></button>。</p>
      </>}
    </section></div>
  </Modal>;
}
