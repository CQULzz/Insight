'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {classifyRobot}=require('../main/robotics.cjs');

function check(topic,examples){
  for(const [title,summary=''] of examples){
    const paper=Object.freeze({title,summary,categories:['cs.RO']});
    const result=classifyRobot(paper);
    if(!topic){assert.equal(result,null,title);continue;}
    assert.equal(result?.topic,topic,title);
    assert.ok(Number.isFinite(result.score));
    assert.match(result.reason,/[\u3400-\u9fff]/);
    assert.ok(result.reason.length<=20);
    assert.deepEqual(result,classifyRobot({title,summary,categories:['cs.CV','cs.AI']}),title);
  }
}
test('Ground vehicle exploration outranks other robot exploration, and exploration outranks navigation',()=>{
  check('ground',[
    ['Frontier-based Exploration with Unmanned Ground Vehicles'],
    ['Adaptive Viewpoint Selection','An uncrewed ground vehicle explores unknown forests and builds an occupancy map.'],
    ['Autonomous Exploration with a Mars Rover'],
    ['Active SLAM for wheeled robots in subterranean tunnels'],
    ['Leveraging reachability for UGV autonomous mapping'],
    ['Off-road robot exploration in unstructured environments'],
    ['Mapping unknown terrain with a tracked platform'],
    ['基于前沿点的无人车自主探索'],
    ['轮式移动机器人的覆盖路径规划'],
    ['地面机器人未知环境建图'],
    ['基于信息增益的无人地面车辆探索算法'],
    ['无人车探索'],
    ['利用激光雷达的 UGV 探索'],
    ['Autonomous exploration with a rover'],
    ['Ｄｉｓｔｒｉｂｕｔｅｄ　ＵＧＶ　Ｅｘｐｌｏｒａｔｉｏｎ']
  ]);
  const rank=title=>classifyRobot({title}).score;
  assert(rank('UGV exploration')>rank('Frontier-based autonomous exploration with a UAV'));
  assert(rank('Robot Exploration')>rank('UGV Navigation With Obstacle Avoidance'));
  assert(rank('UGV navigation')>rank('Underwater robot navigation'));
});
test('Other exploration requires a spatial mission or a recognized autonomous mapping task',()=>{
  check('explore',[
    ['Decentralized Multi-Robot Exploration of Caves'],
    ['Active SLAM with learned loop closure'],
    ['Long-Term Robot Navigation and Exploration','A robot searches for objects in an indoor environment.'],
    ['Efficient Frontier Re-ranking for LiDAR-Based UAV Exploration'],
    ['Autonomous Exploration of Unknown Indoor Environments'],
    ['Distributed Maps','The robots explore a previously unseen building and share LiDAR scans.'],
    ['Multi-robot coverage path planning in cluttered environments'],
    ['Active Mapping and Autonomous Exploration in Unknown Spaces'],
    ['Autonomous Exploration and Mapping in Complex Urban Environments'],
    ['Exploring unknown terrain with a quadruped robot'],
    ['机器人自主探索与语义建图'],
    ['无人机协同探索陌生室内环境'],
    ['基于声呐的水下机器人主动建图']
  ]);
});
test('Admit embodied and mobile navigation without relabelling all driving as exploration',()=>{
  check('navigation',[
    ['Ground Robot Navigation in Multi-Level Environments','We use a pre-built surface map.'],
    ['Path Planning for Mobile Robots'],
    ['Decentralized Multi-robot Path Planning'],
    ['Visual Navigation for Autonomous Vehicles in GNSS-Denied Environments'],
    ['Motion Replanning for End-to-End Autonomous Driving'],
    ['Prior Memory for Embodied Agents','We present a navigation framework for embodied navigation.'],
    ['Low-latency Vision-and-Language Navigation'],
    ['Mapless Drone Navigation'],
    ['ObjectNav for Household Tasks'],
    ['Collision Avoidance for Autonomous Underwater Vehicles'],
    ['Learning real-time obstacle avoidance for quadrotors'],
    ['Exploring the limits of vision-language navigation','Embodied agents use observations to reach a goal.'],
    ['面向无人地面车的路径规划'],
    ['基于视觉语言导航的目标搜索'],
    ['自动驾驶车辆的运动规划与路径跟踪']
  ]);
});
test('Reject unrelated subject words, manipulators, perception alone and driving prediction',()=>{
  check(null,[
    ['Crystal structures in the strong-coupling limit','We explore a new phase of matter.'],
    ['Visual Navigation of Websites with Multimodal Agents'],
    ['Navigation of knowledge graphs with web agents'],
    ['Robotic Surgical Navigation for Catheter Placement'],
    ['Spatial navigation in the hippocampus'],
    ['Exploration-exploitation strategies for reinforcement learning','We evaluate on wheeled robots.'],
    ['Exploring New Representations for Mobile Robots','Our robot is trained in outdoor environments.'],
    ['Exploring unstructured pruning with embodied agents'],
    ['Exploration Strategies for Deep Reinforcement Learning on Mobile Robots'],
    ['Learning to navigate a web browser with robots'],
    ['Policy Space Exploration in Robotics'],
    ['Tactile exploration for grasping by a robot arm'],
    ['Next-Best-View Planning for Tabletop Robotic Manipulation'],
    ['Motion Planning for Manipulators in Cluttered Environments'],
    ['Fast Trajectory Prediction for Autonomous Driving','Future trajectories help autonomous navigation planners.'],
    ['Vision Transformers for Object Detection','We use an autonomous driving dataset with onboard LiDAR.'],
    ['Reliable Visual Place Recognition','Robots need accurate localization for autonomous navigation.'],
    ['Cooperative SLAM for Robot Teams','A method for estimation with camera observations.'],
    ['3D Reconstruction with Multi-View Stereo'],
    ['GNSS Spoofing Detection for UGV Fleets','The global navigation satellite system is vulnerable.'],
    ['Learning to Drive with Sensor Fusion'],
    ['Optimizing Motion Plans for Wearable Devices'],
    ['基于机械臂的抓取运动规划'],
    ['激光雷达目标检测及自动驾驶轨迹预测'],
    ['机器人手术导航技术'],
    ['探索水下机器人控制器的训练方法']
  ]);
  for(const p of [null,{}, {title:27,summary:[]},{title:'Multi-agent systems',categories:['cs.RO']}])
    assert.equal(classifyRobot(p),null);
});
