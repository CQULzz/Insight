'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {translatePassage,chunks}=require('../main/local-mt-text.cjs');
const {LocalMT,resourcePath}=require('../main/local-mt.cjs');
const noInference=()=>assert.fail('Unexpected model call for a covered term');
test('local English/Chinese terminology composes titles, methods and resource constraints',async()=>{
  assert.equal(await translatePassage('UGV-Nav: Ground Vehicle Exploration in Unknown Environments',noInference),
    'UGV-Nav：未知环境中的地面车辆探索');
  assert.equal(await translatePassage('We propose a planner for ground vehicle exploration.',noInference),
    '我们提出了一种面向地面车辆探索的规划器。');
  assert.equal(await translatePassage('Autonomous navigation with UGVs requires safe path planning under limited computing resources.',noInference),
    '无人地面车自主导航需要在计算资源受限的条件下实现安全路径规划。');
  assert.equal(await translatePassage('A Lightweight Path-Aware Planner for Mobile Robots',noInference),
    '面向移动机器人的轻量级路径感知规划器');
});
test('vehicle numbers and sensor-fusion terminology survive a paragraph',async()=>{
  assert.equal(await translatePassage('Multi-Sensor Fusion',noInference),'多传感器融合');
  const seen=[];
  const result=await translatePassage('AGV1 AGV2 AGV3 and AGVs use multi-sensor fusion.',async s=>{
    seen.push(s);
    return s.includes('AXA')?'采用AXA。':'与';
  });
  assert.equal(result,'AGV1 AGV2 AGV3与AGVs采用多传感器融合。');
  assert(!seen.some(s=>s.includes('AGV')));
});
test('robotics publication titles keep the platform and fused sensor meaning',async()=>{
  const title=await translatePassage('Development of an Autonomous Unmanned Ground Vehicle System for Forest Fire Detection and Exploration with Multi-Sensor Fusion and Web-Based Control',noInference);
  assert.match(title,/多传感器融合/);assert.match(title,/无人地面车/);
  const low=await translatePassage('A Low-Cost Climbing Unmanned Ground Vehicle for Hazardous Environment Exploration of Emergency Operators',noInference);
  assert.match(low,/低成本攀爬式无人地面车/);
  const failed=await translatePassage('Models use multi-sensor fusion in the wild.',async()=>'测试');
  assert.match(failed,/多传感器融合/);assert.doesNotMatch(failed,/AX[A-T]/);
});
test('a missed terminology token causes an unmasked retry, with no visible marker',async()=>{
  const seen=[];
  const s=await translatePassage('We visited the nearest frontier.',async input=>{
    seen.push(input);
    return seen.length===1?'我们访问了最近的。':'我们访问了最近的边界。';
  });
  assert.match(seen[0],/AXA/);
  assert.equal(seen[1],'We visited the nearest frontier.');
  assert.equal(s,'我们访问了最近的前沿点。');
});
test('numbers survive model drift and equations, DOI, URLs and references bypass the model',async()=>{
  const source='We save 14.1% and 9.5%. See [42], $f(x)=2.5$ and https://arxiv.org/abs/2001.00001 or 10.1234/test.';
  const translated=await translatePassage(source,async input=>{
    assert.doesNotMatch(input,/\$|\[42\]|arxiv\.org|10\.1234/);
    return input.includes('percent')?'共节省 55%':'内容';
  });
  for(const value of ['14.1%','9.5%','[42]','$f(x)=2.5$','https://arxiv.org/abs/2001.00001','10.1234/test.']){
    assert(translated.includes(value));
  }
  assert.doesNotMatch(translated,/55%/);
});
test('long passages are segmented into bounded inputs',()=>{
  const pieces=chunks('The environment is unknown. '+'A mobile robot must plan a safe path, '.repeat(30));
  assert(pieces.length>3&&pieces.every(s=>s.length<=340));
});
test('offline CPU model performs real inference in its worker',{
  skip:!fs.existsSync(path.join(resourcePath(),'engine.cjs'))&&'Run node scripts/prepare-mt.mjs to provision the offline model'
},async()=>{
  const engine=new LocalMT();
  try{
    const [result,title]=await engine.translate([
      'We introduce a new method for autonomous robot exploration and path planning.',
      'Ground robot navigation in dynamic environments'
    ]);
    assert.match(result,/机器人/);
    assert.match(result,/路径规划/);
    assert.equal(title,'动态环境中的地面机器人导航');
  }finally{await engine.close();}
});
