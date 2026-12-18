'use strict';

// Discovery is a relevance filter. It does not restrict the user's own library
// or chat imports. Category membership alone (including cs.RO) is insufficient.
function words(text){
  if(typeof text!=='string')return '';
  return text.slice(0,40000).normalize('NFKC').toLowerCase()
    .replace(/[^a-z0-9\u3400-\u9fff]+/g,' ').replace(/\bglobal navigation satellite systems?\b/g,'gnss').trim();
}
const ground=/\b(?:ugvs?|u g v(?: s)?|rovers?|un(?:manned|crewed) ground (?:vehicles?|systems?)|(?:wheeled|tracked|ground|car like|off road|differential drive|ackermann|skid steer|terrestrial) (?:mobile )?(?:robots?|vehicles?|rovers?|platforms?)|(?:self driving|autonomous|driverless) (?:trucks?|ground vehicles?)|unmanned cars?|robotic vehicles?|robotic cars?|driverless cars?|self driving cars?|autonomous cars?|agvs?|automated guided vehicles?)\b|无人地面(?:车|平台|系统)|地面无人车|无人车|地面(?:移动)?机器人|轮式(?:移动)?机器人|履带式(?:车辆|机器人)|越野车|月球车|火星车/;
const mobile=/\b(?:(?:mobile|legged|quadruped|aerial|underwater|marine|surface|flying|field|service|bipedal|humanoid) robots?|robot dogs?|drones?|uavs?|uass?|quadrotors?|quadcopters?|multirotors?|auvs?|usvs?|mavs?|rovers?|un(?:manned|crewed) (?:surface|aerial|underwater|marine) vehicles?|autonomous (?:underwater |surface |aerial )?vehicles?|autonomous driving|self driving|driverless vehicles?|embodied agents?)\b|移动机器人|四足机器人|无人机|无人艇|无人潜航器|水下机器人|具身智能体|自动驾驶/;
const robot=/\b(?:robots?|robotic|robotics|embodied ai|embodied intelligence|multi agent systems?)\b|机器人|具身智能/;
const unrelated=/\b(?:web(?:site)?|browser|gui|internet|document|hyperlink|menu|software|codebase|latent space|knowledge graph|chemical space|protein|genomic|pedestrian|human|surgical|endoscopic|catheter|neural mechanisms? of|rodent|brain|mouse|mice|animal|avian|insect) (?:spatial |visual |autonomous )?(?:navigation|exploration)\b|\b(?:neuroscience|web pages?|websites?|web browsers?|navigate the web|endoscopy|endoscope|surgery|catheters?|surgical|intravascular|bronchoscopy|colonoscop\w*|hippocamp\w*|brain computer interface|web agents?|browser agents?|web browsing|gui agents?|computer use agents?|molecular design|drug discovery)\b|网页导航|网站导航|手术导航|导管机器人|内窥镜/;
const manipulation=/\b(?:manipulat\w*|grasp\w*|grippers?|end effectors?|robot(?:ic)? arms?|dexterous|pick and place|tabletop|grasping|hand object|tactile|garment|bimanual)\b|机械臂|抓取|灵巧手|双臂操作/;
const perception=/\b(?:object detection|trajectory (?:prediction|forecasting)|motion (?:prediction|forecasting)|(?:semantic|instance|panoptic) segmentation|place recognition|3d reconstruction|occupancy prediction|pose estimation|object tracking|odometry|motion forecasting|lane detection|depth estimation|image retrieval|action recognition|novel view synthesis|image segmentation|point cloud registration)\b|目标检测|轨迹预测|图像分割|位姿估计|视觉里程计/;

const spatial=/\b(?:unknown|unexplored|unseen|unmapped|unstructured|unfamiliar|unvisited|cluttered|terrain|indoors?|outdoors?|subterranean|caves?|tunnels?|forests?|buildings?|environments?|scenes?|spaces?|surfaces?|obstacles?|rooms?|maps?|mapping|slam|frontiers?|waypoints?|navigation|occupancy grids?)\b|未知|环境|自主建图|室内|室外|导航|地图|地形|避障/;
const exploration=/\b(?:exploration|exploratory|explore|exploring|explores)\b|探索|探测未知/;
const clearExploration=/\b(?:(?:multi robot|robots?|robotic|drone|uav|ugv|rover|embodied|autonomous|cooperative|decentralized|indoor|outdoor|frontier based|mapless|environment|terrain|scene|3d|subterranean|underwater|aerial|mobile) (?:3d |environment |robot |spatial )?exploration|explor(?:ing|e|es|ation of) (?:its |an? |the )?(?:previously )?(?:(?:unknown|unexplored|unmapped|unseen|indoor|outdoor|new|unfamiliar|unstructured|cluttered|3d|large scale|real world) ){0,3}(?:environments?|terrain|rooms?|spaces?|maps?|buildings?|forests?|tunnels?|caves?|areas?|scenes?|surroundings?)|exploration (?:planning|planner|in unknown environments|and mapping))\b|自主探索|未知环境探索|机器人探索|环境探索|协同探索|无人(?:地面)?车(?:辆)?探索|无人机探索|(?:ugv|uav)\s*探索/;
const activeMapping=/\b(?:active (?:visual |semantic |collaborative |lidar |autonomous |3d )?(?:slam|mapping|simultaneous locali[sz]ation and mapping)|autonomous (?:3d )?mapping|frontier (?:based exploration|selection|ranking|re ranking|detection|planning)|next best view (?:planning|selection|exploration)|(?:mapping|map building) (?:of |in )?(?:previously )?(?:unknown|unmapped|unexplored) (?:environments?|terrains?|areas?))\b|主动建图|自主建图|主动(?:式)?\s*slam|探索边界|前沿点|下一最佳视点/;
const coverage=/\b(?:coverage path planning|area coverage planning|autonomous area coverage|search and rescue (?:planning|missions?|exploration)|exploratory search)\b|覆盖路径规划|自主搜救/;
const offTask=/\b(?:exploration (?:noise|exploitation|bonus|strategies for (?:deep )?reinforcement learning|in (?:deep )?reinforcement learning|of the (?:action|state|policy|parameter) space)|(?:state|solution|parameter|design|policy|action|latent|feature|architecture|configuration|reward) space exploration|exploring the (?:limits?|potential|effects?|role|impact|benefits?|capabilities|properties|trade off)|space exploration missions?)\b|参数空间探索|探索与利用/;

const navigation=/\b(?:navigat(?:e|es|ing|ion|ional)|objectnav|imagenav|pointnav|vln|vlna|vlnce|vln ce|object goal nav|point goal nav|image goal nav)\b|导航/;
const explicitNav=/\b(?:(?:multi robot|robots?|robotic|mobile robot|uav|ugv|drone|unmanned|underwater|embodied|autonomous|mapless|social|socially aware|goal conditioned|image goal|object goal|point goal|vision (?:and )?language|visual|waypoint|off road|terrain aware|indoor|outdoor|aerial|long range|long horizon) (?:visual |robot |mobile |3d )?navigation|objectnav|imagenav|pointnav|vln ce|vlnce)\b|自主导航|机器人导航|视觉导航|具身导航|目标导航|视觉语言导航|无人车导航/;
const planning=/\b(?:(?:path|trajectory|route|motion|waypoint|collision free|obstacle avoidance|kinodynamic|local path|global path) (?:re ?)?plann(?:ing|ers?)|path finding|pathfinding|obstacle avoidance|collision avoidance|multi agent path finding|waypoint following|waypoint tracking|local navigation|path tracking|trajectory tracking)\b|路径(?:重)?规划|轨迹(?:重)?规划|运动规划|自主避障|避障导航|路径跟踪|多智能体寻路/;
const navigationContext=/\b(?:obstacles?|collision free|collision avoidance|navigable|waypoints?|traversab\w*|point goal|object goal|image goal|habitat|matterport|mp3d|gibson|r2r|rxr|spl|navigation (?:polic\w*|tasks?|agents?|benchmarks?|framework|model|algorithm|planner|system|success)|navigation in (?:unknown|unseen|dynamic|cluttered|complex)|motion constraints?|reaching (?:a |the )?(?:target|goal|destination))\b|可通行|障碍物|行驶|抵达目标|到达目标/;
const mapTask=/\b(?:mapping|map building|slam|simultaneous locali[sz]ation and mapping|construct(?:ing)? (?:a |the )?(?:3d |occupancy )?map)\b|建图|地图构建/;
const unknown=/\b(?:unknown|unexplored|unmapped|previously unseen|uncharted) (?:[a-z0-9]+ ){0,2}(?:environments?|spaces?|worlds?|terrain|areas?|scenes?|buildings?|rooms?|regions?|maps?|tunnels?|forests?)\b|未知(?:环境|地形|场景|空间|地图)|未探索区域/;
const spatialSearch=/\b(?:frontiers?|next best view|active slam|information gain|map coverage|unknown (?:areas?|environments?|terrain)|exploration (?:of|in) (?:[a-z0-9]+ ){0,3}(?:areas?|environments?|terrain|buildings?|scenes?))\b|未知环境|前沿点|探索规划|主动建图/;
const groundDriving=/\b(?:self driving|autonomous driving|off road|autonomous ground vehicles?|terrestrial vehicles?)\b|无人驾驶|自动驾驶|越野/;
const explicitPath=/\b(?:(?:multi )?robots? (?:collision avoidance|path (?:re ?)?planning|path finding|route planning)|(?:path (?:re ?)?planning|path finding|route planning) for (?:a |multiple |multi )?robots?)\b|机器人路径规划|机器人寻路/;
const field=/\b(?:off road|rough terrain|cross country|unstructured terrain|forest trails?|all terrain|autonomous driving|self driving|parking|ground vehicles?)\b|越野|非结构化道路|野外|自动驾驶/;

function classifyRobot(p){
  const t=words(p?.title),a=words(p?.summary);
  if(!t&&!a)return null;
  const text=t+' '+a;
  if(unrelated.test(t)||unrelated.test(a)&&!mobile.test(t)&&!ground.test(t)&&!explicitNav.test(t))return null;
  const land=ground.test(text)||groundDriving.test(text),platform=land||mobile.test(text),physical=platform||robot.test(text);
  const titleNav=navigation.test(t),titlePlan=planning.test(t),titleExplore=exploration.test(t);
  const nav=explicitNav.test(text),plan=planning.test(text),context=navigationContext.test(text);
  // A paper may mention navigation only as an application of perception or
  // as a benchmark for arm control. A task in the title carries more weight.
  if(manipulation.test(t)&&!titleNav)return null;
  if(perception.test(t)&&!titleNav&&!activeMapping.test(t)&&
     !(titleExplore&&clearExploration.test(t)&&spatial.test(text)))return null;
  if(manipulation.test(text)&&!platform&&!nav&&!titleNav&&!clearExploration.test(t))return null;

  const active=activeMapping.test(text);
  const search=coverage.test(text);
  const explicit=clearExploration.test(text);
  const mapping=mapTask.test(text)&&unknown.test(text);
  const exploratory=!offTask.test(t)&&(active||search||mapping||
    (!offTask.test(text)&&(explicit||titleExplore&&/\bexploration\b|探索规划|探索未知|探索环境/.test(t)&&(spatial.test(text)||platform))));
  const hasExplorer=physical||/\b(?:active slam|autonomous exploration and mapping|active mapping and autonomous exploration)\b|主动\s*slam/.test(t)||spatialSearch.test(text)&&
    /\b(?:multi agent|multiagent|frontier based|autonomous|active slam|occupancy grid|lidar based)\b|多智能体|激光雷达|自主探索/.test(text);
  if(exploratory&&hasExplorer){
    const topic=land?'ground':'explore';
    const reason=active?'主动建图或前沿点选择':search?'覆盖规划或自主搜救':mapping?'未知环境建图':'环境探索';
    const score=(land?300:200)+(titleExplore||activeMapping.test(t)?30:0)+(active?12:0)+(mapping?8:0)+(ground.test(t)?10:0);
    return {topic,score,reason:(land?'地面平台':'机器人')+' · '+reason};
  }

  const navTask=titleNav&&(physical||nav||context||spatial.test(a)&&plan)||
    nav&&(context||titlePlan||physical&&/\b(?:navigation|planning|path)\b/.test(t))||
    navigation.test(a)&&platform&&context;
  const pathTask=plan&&(platform||explicitPath.test(text)||physical&&context||field.test(text)&&context)&&
    (titlePlan||context||navigation.test(text))&&(!manipulation.test(text)||nav||titleNav);
  if(!navTask&&!pathTask)return null;
  const vehicle=land||field.test(text);
  const reason=navTask?'自主导航':/avoidance|避障/.test(text)?'避障':'路径与运动规划';
  return {topic:'navigation',score:100+(vehicle?38:0)+(titleNav?25:0)+(titlePlan?12:0)+(context?5:0),
    reason:(vehicle?'地面平台':'机器人')+' · '+reason};
}

module.exports={classifyRobot};
