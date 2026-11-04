import test from 'node:test';
import assert from 'node:assert/strict';
import {createTimelineClient} from '../src/timeline-client.js';
import {stepMonitoring,initialState,withDefaultMonitoringRules} from '../src/monitoring-rules.js';
const source={assetId:'a'.repeat(32),objectId:'object-a',sourceSha256:'b'.repeat(64),duration:60};
test('connection changes cancel the original node and never send an owned job id to the new node',async()=>{
  let connection='old',release;const calls=[];
  const client=createTimelineClient({clock:()=>0,createRequest:()=>{const target=connection;return async(path,options)=>{calls.push({target,method:options.method});if(options.method==='POST')return new Promise(r=>release=r);return {};};}});
  client.start(source,'s');connection='new';client.cancel();release({id:'1'.repeat(32)});await new Promise(r=>setImmediate(r));
  assert.deepEqual(calls,[{target:'old',method:'POST'},{target:'old',method:'DELETE'}]);
});
test('expired node window recovers the already saved original frame without resubmitting inference',async()=>{
  const calls=[],states=[];let body,done;const finished=new Promise(r=>done=r);
  const base=()=>({...source,session:'s',generation:body.generation,sequenceStart:1,rulesSha256:'c'.repeat(64),model:'m'});
  const client=createTimelineClient({clock:()=>0,delay:async()=>{},onState:s=>{states.push(s);if(s.status==='Recovered'){client.cancel();done();}},
    request:async(path,options)=>{calls.push(options.method||'GET');if(options.method==='POST'){body=JSON.parse(options.body);return {...base(),id:'1'.repeat(32),status:'Queued',frames:[]};}if(options.method==='DELETE')return {};return {...base(),id:'1'.repeat(32),status:'Expired',frames:[]};},
    readWindow:async query=>{assert.equal(query.Generation,body.generation);assert.equal(query.FromTime,0);return {frames:[{...base(),accepted:true,sequence:1,time:.04,valid:true,result:{time:.04,sequence:1,people:[]}}]};}});
  client.start(source,'s');await finished;assert(states.some(s=>s.status==='Recovered'));
  assert.equal(states.find(s=>s.status==='Recovered').through,.04);assert.equal(calls.filter(m=>m==='POST').length,1);client.cancel();
});
test('cancel while submit awaits cleans late owned job and cannot populate the next source',async()=>{
  const calls=[];let release;const client=createTimelineClient({clock:()=>0,request:async(path,options)=>{calls.push([path,options.method]);if(path==='/timeline-jobs')return new Promise(r=>release=r);return {};}});
  client.start(source,'first');client.cancel();release({id:'1'.repeat(32)});await new Promise(r=>setImmediate(r));
  assert.deepEqual(calls.map(c=>c[1]),['POST','DELETE']);assert.equal(client.at(2),null);
});
test('accepted future frame appears only at its actual PTS and acknowledges the ephemeral node record',async()=>{
  let tick=0,time=0,body,completed,release,done;const states=[],methods=[];let client;const finished=new Promise(r=>done=r);
  client=createTimelineClient({clock:()=>time,now:()=>tick,onState:s=>{states.push(s);if(s.status==='Completed')done();},delay:async()=>{tick+=500;if(completed)await new Promise(r=>release=r);},request:async(path,options)=>{
    methods.push(options.method);
    if(options.method==='POST'){body=JSON.parse(options.body);return {id:'1'.repeat(32),status:'Queued',...source,session:'s',generation:body.generation,sequenceStart:1,rulesSha256:'c'.repeat(64),model:'m',frames:[]};}
    if(options.method==='DELETE')return {};
    const result={id:'1'.repeat(32),status:'Completed',...source,session:'s',generation:body.generation,sequenceStart:1,rulesSha256:'c'.repeat(64),model:'m'};
    result.frames=[{...result,accepted:true,sequence:1,time:.04,valid:true,result:{time:.04,sequence:1,people:[]}}];
    completed=true;return result;
  }});
  client.start(source,'s');await finished;assert(states.some(s=>s.status==='Completed'));
  assert.equal(client.at(0),null);assert.equal(client.at(.04).point.sequence,1);assert.equal(client.at(.3).anchorEligible,false);
  assert(methods.includes('DELETE'));assert.equal(body.times.length,1);assert.equal(body.times[0],0);
  client.cancel();release();assert.equal(client.at(2.04),null);
});

test('20秒推理仍连续采样0/1/2秒，播放跳远不跳过媒体秒且原统计规则可累计',async()=>{
 let tick=0,state=initialState(),done;const requests=[],points=[],finished=new Promise(r=>done=r),rules=withDefaultMonitoringRules();
 const client=createTimelineClient({clock:()=>100,now:()=>tick,delay:async()=>{},onState:s=>{if(s.status==='End')done();},request:async(path,options)=>{
  if(options.method==='DELETE')return {};
  assert.equal(options.method,'POST');const b=JSON.parse(options.body);requests.push(b.times[0]);tick+=20000;
  const time=b.times[0]+.04,frame={time,sequence:b.sequenceStart,valid:true,detections:[],videoDuration:3};
  const saved=stepMonitoring(state,frame,rules);state=saved.state;points.push(saved.result);
  const binding={...source,session:'s',generation:b.generation,model:'m',rulesSha256:'c'.repeat(64)};
  return {...binding,id:'1'.repeat(32),status:'Completed',frames:[{...binding,accepted:true,valid:true,time,sequence:b.sequenceStart,result:saved.result}]};
 }});
 client.start({...source,duration:3},'s');await finished;
 assert.deepEqual(requests,[0,1,2]);assert.equal(points.at(-1).observedSeconds,2);assert.equal(client.diagnostics().acceptedCount,3);
 assert.equal(client.diagnostics().frames,0);assert.equal(client.at(100),null);client.cancel();
});

test('seek只回读原会话窗口，不取消正在分析的作业或创建新代次',async()=>{
 let resolveSubmit,body;const calls=[];const client=createTimelineClient({clock:()=>0,request:async(path,options)=>{calls.push(options.method);if(options.method==='POST'){body=JSON.parse(options.body);return new Promise(r=>resolveSubmit=r);}return {};}});
 client.start(source,'s');const generation=body.generation;client.seek(25);client.seek(1);
 assert.deepEqual(calls,['POST']);assert.equal(client.diagnostics().generation,generation);
 client.cancel();resolveSubmit({id:'1'.repeat(32)});await new Promise(r=>setImmediate(r));assert.deepEqual(calls,['POST','DELETE']);
});

test('暂停后回读暂时断网和空结果会有界重试；成功窗口才记缓存键',async()=>{
 let done,reads=0,clock=100;const rows=[],waits=[],states=[],finished=new Promise(r=>done=r);
 const client=createTimelineClient({clock:()=>clock,delay:async ms=>{waits.push(ms);},onState:s=>{states.push(s);if(s.status==='End')done();},request:async(path,o)=>{
  if(o.method==='DELETE')return {};const b=JSON.parse(o.body),binding={...source,session:'s',generation:b.generation,model:'m',rulesSha256:'c'.repeat(64)},time=b.times[0];
  const f={...binding,accepted:true,sequence:b.sequenceStart,time,valid:true,result:{time,sequence:b.sequenceStart,people:[]}};rows.push(f);return {...binding,id:'1'.repeat(32),status:'Completed',frames:[f]};
 },readWindow:async()=>{reads++;if(reads===1)throw Error('offline');return {frames:reads===2?[]:rows};}});
 client.start({...source,duration:3},'s');await finished;clock=.2;client.seek(clock);await new Promise(r=>setImmediate(r));
 assert.equal(reads,3);assert.equal(client.hasWindow(clock),true);assert(states.some(s=>s.status==='Cached'));assert(waits.includes(500)&&waits.includes(1000));client.cancel();
});

test('连续读取失败最多3次，同秒视频回调不发请求风暴，用户重新定位可恢复',async()=>{
 let done,reads=0;const rows=[],states=[],finished=new Promise(r=>done=r);
 const client=createTimelineClient({clock:()=>100,delay:async()=>{},onState:s=>{states.push(s);if(s.status==='End')done();},request:async(path,o)=>{
  if(o.method==='DELETE')return {};const b=JSON.parse(o.body),binding={...source,session:'s',generation:b.generation,model:'m',rulesSha256:'c'.repeat(64)},time=b.times[0];
  const f={...binding,accepted:true,sequence:b.sequenceStart,time,valid:true,result:{time,sequence:b.sequenceStart,people:[]}};rows.push(f);return {...binding,id:'1'.repeat(32),status:'Completed',frames:[f]};
 },readWindow:async()=>{reads++;if(reads<=3)throw Error('offline');return {frames:rows};}});
 client.start({...source,duration:3},'s');await finished;client.seek(.2);await new Promise(r=>setImmediate(r));assert.equal(reads,3);assert(states.some(s=>s.status==='ReadFailed'));
 for(let i=0;i<30;i++)client.at(.2);await new Promise(r=>setImmediate(r));assert.equal(reads,3);
 client.seek(.2);await new Promise(r=>setImmediate(r));assert.equal(reads,4);assert.equal(client.hasWindow(.2),true);client.cancel();
});
test('已结束分析连续seek只保留最新读取意图，旧慢读取结束后自动接续而非永久等待',async()=>{
 let done,releaseOld;const rows=[],queries=[],states=[],finished=new Promise(r=>done=r);
 const client=createTimelineClient({clock:()=>100,delay:async()=>{},onState:s=>{states.push(s);if(s.status==='End')done();},request:async(path,o)=>{
  if(o.method==='DELETE')return {};const b=JSON.parse(o.body),binding={...source,session:'s',generation:b.generation,model:'m',rulesSha256:'c'.repeat(64)},time=b.times[0];
  const f={...binding,accepted:true,sequence:b.sequenceStart,time,valid:true,result:{time,sequence:b.sequenceStart,people:[]}};rows.push(f);return {...binding,id:'1'.repeat(32),status:'Completed',frames:[f]};
 },readWindow:async q=>{queries.push(q);if(queries.length===1)return new Promise(r=>releaseOld=r);return {frames:rows.filter(f=>f.time>=q.FromTime&&f.time<=q.ToTime)};}});
 client.start(source,'s');await finished;client.seek(50);client.seek(0);assert.equal(queries.length,1);
 releaseOld({frames:rows.filter(f=>f.time>=49&&f.time<=54)});await new Promise(r=>setImmediate(r));
 assert.equal(queries.length,2);assert.equal(queries[1].FromTime,0);assert.equal(client.hasWindow(0),true);assert.equal(states.some(s=>s.status==='ReadFailed'),false);client.cancel();
});
