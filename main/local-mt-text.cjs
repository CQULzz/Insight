'use strict';
// High-frequency robotics noun phrases. Only use a compositional title translation
// when every word is covered. Full sentences are translated by the local model.
const terms=new Map(Object.entries({
  'development':'开发','design':'设计','implementation':'实现','evaluation':'评估','control':'控制',
  'web based control':'网页控制','web based':'基于网络的','forest fire':'森林火灾','forest fires':'森林火灾',
  'forest':'森林','fire':'火灾','emergency operators':'应急救援人员','emergency operator':'应急救援人员',
  'first responders':'应急救援人员','position':'位置','resource':'资源','monitoring':'监测','search and rescue':'搜救',
  'low cost':'低成本','hazardous':'危险','climbing':'攀爬式','emergency':'应急','low power':'低功耗',
  'multi sensor fusion':'多传感器融合','sensor fusion':'传感器融合','multi sensor':'多传感器','fusion':'融合',
  'automated guided vehicle':'自动导引车','automated guided vehicles':'自动导引车','agvs':'AGVs','agv':'AGV',
  'unmanned ground vehicles':'无人地面车','unmanned ground vehicle':'无人地面车',
  'unmanned aerial vehicles':'无人机','unmanned aerial vehicle':'无人机',
  'ground vehicle':'地面车辆','ground vehicles':'地面车辆','planner':'规划器','planners':'规划器',
  'ground robots':'地面机器人','ground robot':'地面机器人','mobile robot':'移动机器人','mobile robots':'移动机器人',
  'autonomous vehicles':'无人车','autonomous vehicle':'无人车','robotic':'机器人','robots':'机器人','robot':'机器人',
  'lidar based':'基于激光雷达的','lidar':'激光雷达','ugv':'无人地面车','ugvs':'无人地面车','uav':'无人机','uavs':'无人机',
  'drone':'无人机','drones':'无人机','aerial':'空中','multi robot':'多机器人','multi agent':'多智能体',
  'multi level':'多层','multi floor':'多楼层','long term':'长期','short term':'短期','real time':'实时',
  'trajectory guided':'轨迹引导的','path aware':'路径感知','frontier based':'基于前沿点的','frontiers':'前沿点',
  'frontier':'前沿点','re ranking':'重排序','ranking':'排序','selection':'选择','detection':'检测','target':'目标',
  'collision avoidance':'防碰撞','obstacle avoidance':'避障','unknown':'未知','unstructured':'非结构化','dynamic':'动态',
  'unexplored':'未经探索的','environments':'环境','environment':'环境','large scale':'大规模','indoor':'室内','outdoor':'室外',
  'exploration':'探索','autonomous':'自主','navigation':'导航','path':'路径','trajectory':'轨迹','planning':'规划',
  'optimization':'优化','efficient':'高效','safe':'安全','active':'主动','lightweight':'轻量级','robust':'鲁棒',
  'adaptive':'自适应','deep':'深度','learning':'学习','reinforcement':'强化','visual':'视觉','semantic':'语义',
  'flight time':'飞行时间','onboard computation':'机载算力','onboard computing':'机载算力','computing resources':'计算资源',
  'computational resources':'计算资源','computational budget':'计算预算','resources':'资源','battery life':'续航时间',
  'energy':'能量','communication':'通信','budget':'预算','memory':'内存','time':'时间','bandwidth':'带宽',
  'available':'可用','coverage':'覆盖','distance':'距离','euclidean':'欧氏','travel cost':'行驶代价',
  'candidate':'候选点','candidates':'候选点','frontier candidates':'候选前沿点','cost':'代价','costs':'代价',
  'feasible':'可行','collision free':'无碰撞','state estimation':'状态估计','optimal':'最优','utility function':'效用函数',
  'global':'全局','local':'局部','pipeline':'流程','pipelines':'流程','performance':'性能','quality':'质量',
  'mapping':'建图','surface':'表面','localization':'定位','collaborative':'协作','distributed':'分布式',
  '3d':'三维','2d':'二维','and':'与','or':'或','a':'','an':'','the':'','algorithm':'算法','approach':'方法',
  'method':'方法','system':'系统','framework':'框架','review':'综述','survey':'综述','comprehensive':'全面'
}));
function phrase(input){
  const words=input.trim().replace(/[-‐‑–]+/g,' ').split(/\s+/);
  let zh='';
  for(let i=0;i<words.length;){
    let step=Math.min(words.length-i,3);
    for(;step;step--){
      const key=words.slice(i,i+step).join(' ').toLowerCase();
      if(terms.has(key)){zh+=terms.get(key);break;}
    }
    if(!step){
      if(!/^[A-Z][A-Z0-9]{1,11}$/.test(words[i]))return '';
      zh+=words[i];step=1;
    }
    i+=step;
  }
  return zh;
}
function titleText(text,depth=0){
  if(depth>4||!text||text.length>240||/[.!?,;。]/.test(text))return '';
  for(const [split,combine] of [
    [/\s+for\s+/i,(a,b)=>b.startsWith('基于')?b+'：'+a:'面向'+b+'的'+a],
    [/\s+in\s+/i,(a,b)=>b+'中的'+a],
    [/\s+(?:using|via|based on)\s+/i,(a,b)=>'基于'+b+'的'+a],
    [/\s+with\s+/i,(a,b)=>b+a],
    [/\s+of\s+/i,(a,b)=>b+'的'+a]
  ]){
    const parts=text.split(split);
    if(parts.length===2){
      const a=titleText(parts[0],depth+1),b=titleText(parts[1],depth+1);
      return a&&b?combine(a,b):'';
    }
  }
  return phrase(text);
}
function structured(raw){
  const sentence=raw.replace(/[.]$/,'');
  const end=raw.endsWith('.')?'。':'';
  // Titles with a development/design head need the action at the end in Chinese.
  const engineering=sentence.match(/^(development|design|implementation|evaluation) of (.+?) for (.+?) with (.+)$/i);
  if(engineering){
    const [action,device,task,tech]=engineering.slice(1).map(v=>titleText(v));
    if(action&&device&&task&&tech)return '面向'+task+'的'+device+action+'：基于'+tech+end;
  }
  const headline=titleText(sentence);
  if(headline)return headline+end;
  const present=sentence.match(/^(this (?:paper|work|study)|we) (present|propose|introduce|develop|design)s? (?:an? )?(.+)$/i);
  if(present){
    const object=titleText(present[3]);
    const verb={present:'提出',propose:'提出',introduce:'介绍',develop:'开发',design:'设计'}[present[2].toLowerCase()];
    if(object){
      const subject=/^we$/i.test(present[1])?'我们':'本文';
      const article=/^an? /i.test(sentence.slice(present[1].length).trim().replace(/^\w+ /,''))?'一种':'';
      const [context,method]=object.split('：');
      return subject+(method?'针对'+context+'，':'')+verb+'了'+article+(method||context)+end;
    }
  }
  const limited=sentence.match(/^(.+?) requires? (.+?) under limited (.+)$/i);
  if(limited){
    const [subject,action,limit]=limited.slice(1).map(v=>titleText(v));
    if(subject&&action&&limit)return subject+'需要在'+limit+'受限的条件下实现'+action+end;
  }
  return '';
}
// Replace domain-specific nouns with short, distinct tokens. Accept an inference
// only if each token is returned exactly once, otherwise retry the unmasked text.
const glossary=[
  [/\blow[- ]cost\b/gi,'低成本'],[/\bclimbing unmanned ground vehicles?\b/gi,'攀爬式无人地面车'],
  [/\bhazardous environments?\b/gi,'危险环境'],[/\bemergency operators?\b/gi,'应急救援人员'],
  [/\bautonomous unmanned ground vehicles?\b/gi,'自主无人地面车'],
  [/\bcommunication[- ]aware\b/gi,'通信感知'],[/\bgoal assigners?\b/gi,'目标分配器'],
  [/\btopological mapping\b/gi,'拓扑建图'],[/\bground robots?\b/gi,'地面机器人'],
  [/\bmulti[- ]?sensor fusion\b/gi,'多传感器融合'],[/\bsensor fusion\b/gi,'传感器融合'],
  [/\beuclidean[- ]distance[- ]based\s+frontier\s+pipelines?\b/gi,'基于欧氏距离的前沿点处理流程'],
  [/\beuclidean[- ]distance[- ]based\b/gi,'基于欧氏距离的'],
  [/\beuclidean[- ]distances?\b/gi,'欧氏距离'],
  [/\bgeometric distances?\b/gi,'几何距离'],
  [/\bcollision[- ]free travel costs?\b/gi,'无碰撞通行代价'],
  [/\bcluttered environments?\b/gi,'障碍物密集的环境'],
  [/\bfrontier (?:selection|choices?)\b/gi,'前沿点选择'],
  [/\bfrontier[- ]based\b/gi,'基于前沿点的'],
  [/\b(?:a )?(?:small )?top[- ](?:[NK]|\d+) set of (?:promising )?/gi,m=>'排名前 '+m.match(/top[- ]([NK]|\d+)/i)[1]+' 的'],
  [/\bfrontier (?:candidates?|points?)\b/gi,'候选前沿点'],
  [/\bfrontier (?:pipelines?|baselines?)\b/gi,m=>/pipelines?/i.test(m)?'前沿点处理流程':'前沿点基线方法'],
  [/\bfrontiers?\b/gi,'前沿点'],
  [/\bpath[- ]aware\b/gi,'路径感知'],
  [/\btime[- ]bounded\s+([\w-]+\*?)\s+planning\b/gi,m=>'有时间限制的 '+m.split(/\s+/).at(-2)+' 规划'],
  [/\bglobal planning\b/gi,'全局规划'],[/\blocal planning\b/gi,'局部规划'],
  [/\b(?:feasible )?path costs?\b/gi,m=>/feasible/i.test(m)?'可行路径代价':'路径代价'],
  [/\b(?:utility|cost) function\b/gi,m=>/utility/i.test(m)?'效用函数':'代价函数'],
  [/\bre[- ]?ranking\b/gi,'重排序'],[/\bpipelines?\b/gi,'处理流程'],
  [/\btarget selection\b/gi,'目标选择'],[/\bmapping quality\b/gi,'建图质量'],
  [/\bexploration efficiency\b/gi,'探索效率'],[/\bexploration trajectories\b/gi,'探索轨迹'],
  [/\btrave[l]{1,2}ed[- ]distance\b/gi,'行驶距离'],
  [/\bLiDAR[- ]based\b/gi,'基于激光雷达的'],[/\bLiDAR\b/gi,'激光雷达'],
  [/\bOctoMap[- ]based baseline\b/gi,'基于 OctoMap 的基线方法'],
  [/\bOctoMap\b/g,'OctoMap'],
  [/\b(?:UGVs?|unmanned ground vehicles?)\b/gi,'无人地面车'],
  [/\b(?:UAVs?|unmanned aerial vehicles?)\b/gi,'无人机']
];
async function withTerms(source,infer){
  if(/\bAX[A-Z]\b/.test(source))return infer(source);
  let masked=source;
  const slots=[];
  for(const [find,value] of glossary){
    masked=masked.replace(find,m=>{
      if(slots.length>=20)return m;
      const key='AX'+String.fromCharCode(65+slots.length);
      slots.push([key,typeof value==='function'?value(m):value]);
      return key;
    });
  }
  if(!slots.length)return infer(source);
  async function fallback(){
    const raw=await infer(source);
    // If the decoder dropped a placeholder for a critical term, translate the
    // surrounding language independently. Keep the verified term verbatim.
    const protect=/\b(?:multi[- ]?sensor fusion|sensor fusion|low[- ]cost|climbing unmanned ground vehicles?|autonomous unmanned ground vehicles?)\b/i;
    if(!protect.test(source))return raw;
    const critical=slots.filter(([,v])=>/传感器融合|低成本|攀爬式|自主无人地面车/.test(v));
    if(critical.every(([,v])=>raw.includes(v)))return raw;
    let out='';
    for(const part of masked.split(/(AX[A-T])/)){
      const item=slots.find(([k])=>k===part);
      if(item)out+=item[1];
      else if(part.trim())out+=phrase(part)||(/[a-z]{2}/i.test(part)?await infer(part.trim()):part.trim());
    }
    return out;
  }
  let result=await infer(masked);
  if((result.match(/AX[A-Z]/g)||[]).length!==slots.length)return fallback();
  for(const [key,value] of slots){
    if(!result.includes(key)||result.indexOf(key)!==result.lastIndexOf(key))return fallback();
    result=result.replace(key,()=>value);
  }
  return result;
}
const sentences=new Intl.Segmenter('en',{granularity:'sentence'});
function chunks(text){
  const pieces=[];
  for(const {segment} of sentences.segment(text)){
    let rest=segment.trim();
    while(rest.length>340){
      const head=rest.slice(0,340);
      const clause=Math.max(head.lastIndexOf('; '),head.lastIndexOf(', '));
      const word=head.lastIndexOf(' ');
      const end=clause>=130?clause+1:word>=80?word:340;
      pieces.push(rest.slice(0,end));rest=rest.slice(end).trim();
    }
    if(rest)pieces.push(rest);
  }
  return pieces;
}
// Keep equations and identifiers byte-for-byte. Never send them to the model.
// If a translation drops or invents a number, retry only the surrounding words.
const literal=/(\b(?:AGV(?:s|[-_]?\d+)?|(?:UGV|UAV|RRT|ROS)[-_]?\d+|SLAM|RGB-D|GNSS|IMU|GPS|VIO|RTK)\b|\$\$[\s\S]*?\$\$|\$[^$\n]+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|https?:\/\/[^\s]+|\b10\.\d{4,9}\/[^\s]+|\[\d+(?:\s*[,–-]\s*\d+)*\])/g;
const number=/\d+(?:[.,]\d+)*%?/g;
const digits=s=>(s.match(number)||[]).sort().join('|');
async function translateSentence(input,infer){
  if(!/[A-Za-z]{2}/.test(input))return input;
  const prefix=input.match(/^([a-zA-Z][\w.+-]{1,40}):\s+(.+)$/);
  const raw=prefix?prefix[2]:input;
  const name=prefix?prefix[1]+'：':'';
  const direct=structured(raw);
  if(direct&&/[\u3400-\u9fff]/.test(direct))return name+direct;
  const source=raw
    .replace(/\bonboard computation\b/gi,'onboard computing')
    .replace(/(\d)%/g,'$1 percent');
  let result=(await withTerms(source,infer)).trim().replace(/(\d)\s*[%％]/g,'$1%')
    .replace(/本文件/g,'本文').replace(/规划员/g,'规划器').replace(/不明环境/g,'未知环境')
    .replace(/奥克托马普/g,'OctoMap').replace(/拟议方法/g,'所提出的方法')
    .replace(/勘探/g,'探索').replace(/无人驾驶地面飞行器/g,'无人地面车')
    .replace(/无人驾驶(?:航空器|飞机)/g,'无人机').replace(/全球规划/g,'全局规划')
    .replace(/(制图|绘图)质量/g,'建图质量').replace(/地图的?详细(?:程度|度)/g,'地图细节')
    .replace(/之间有有效的权衡/g,'之间实现了有效权衡').replace(/(所提出的方法)的/g,'该方法的')
    .replace(/有希望的候选前沿点/g,'有潜力的候选前沿点').replace(/实际的无碰撞通行代价/g,'实际无碰撞通行代价')
    .replace(/(可能)?不能充分代表/g,'$1难以准确反映').replace(/进一步再利用用于/g,'进一步复用于').replace(/减少多余的全局规划/g,'减少冗余的全局规划')
    .replace(/[,，] */g,'，').replace(/; */g,'；').replace(/: */g,'：');
  if(/\bsensor fusion\b/i.test(raw))result=result.replace(/传感器(?:爆炸|聚变|熔化)/g,'传感器融合');
  if(/\btrave[l]{1,2}ed[- ]distance\b/i.test(raw))result=result.replace(/远距(?=减少|缩短)/g,'行驶距离');
  if(/\blow[- ]cost\b/i.test(raw))result=result.replace(/低C(?:ost)?|低费用/gi,'低成本');
  if(/\bfrontiers?\b/i.test(raw))result=result.replace(/(?:边界|边境|前沿点?|前沿边界)候选人/g,'候选前沿点').replace(/(?:前沿边界|边境|边界)/g,'前沿点').replace(/重新排位|重新排名/g,'重排序');
  if(/\bpath[- ]aware\b/i.test(raw))result=result.replace(/路透觉|路透感|路径意识/g,'路径感知');
  if(/\bpath costs?\b/i.test(raw))result=result.replace(/路径成本/g,'路径代价').replace(/(?:他们|其)?(?:重排序|重新排名)的可行路径代价/g,'其可行路径代价以进行重排序');
  if(!result||/([\u3400-\u9fff]{1,8})\1{3,}/u.test(result))return input;
  if(digits(raw)!==digits(result.replace(/(\d)，(?=\d)/g,'$1,'))){
    if(!/\d/.test(raw))return input;
    let restored='';
    for(const part of raw.split(/(\d+(?:[.,]\d+)*%?)/g)){
      if(!part)continue;
      restored+=/\d/.test(part)?part:await translateSentence(part,infer);
    }
    return name+restored;
  }
  return name+result;
}
async function translatePassage(text,infer){
  const parts=text.split(literal);
  let result='';
  for(let i=0;i<parts.length;i++){
    if(i%2){result+=(/[A-Za-z0-9]$/.test(result)&&/^[A-Za-z0-9]/.test(parts[i])?' ':'')+parts[i];continue;}
    for(const chunk of chunks(parts[i]))result+=await translateSentence(chunk,infer);
  }
  return result.trim();
}
module.exports={translatePassage,titleText,chunks};
