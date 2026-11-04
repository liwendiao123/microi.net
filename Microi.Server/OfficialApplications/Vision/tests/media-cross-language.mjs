// 显式传入已配置Python执行器；本专项不让普通纯Node单测隐式安装或运行模型环境。
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {fixture,asset,key} from './media-engine.test.mjs';
import {createTimelineReviewer} from '../src/timeline-behavior.js';
import {withDefaultMonitoringRules} from '../src/monitoring-rules.js';

const python=process.env.MICROI_VISION_TEST_PYTHON;
if(!python)throw Error('MICROI_VISION_TEST_PYTHON must select the existing tested environment');
for(const faces of [false,true])test(`真实Python专用Grant/原帧/行为签名通过实际V8入口和前端投影合同，私有复用=${faces}`,async()=>{
 const f=fixture(),model='rf-detr-large-560-coco-4988fba+tile-small-v2';
 if(faces){
  f.setCapture(true);f.db.mci_vision_monitor_session[0].RulesJson=JSON.stringify(withDefaultMonitoringRules({captureFaces:true,enableIdentity:true,identityConsent:true}));
  f.db.mci_vision_person.push({Id:'employee-1',Name:'员工甲',Kind:'Employee',Enabled:1,FaceModel:'opencv-sface-2021dec',ConsentAt:'2026-10-31',ZoneIds:'[]'});
  f.db.mci_vision_subject.push({Id:'gallery-1',Name:'对象甲',Enabled:1,RecognitionMode:'Face'});
 }
 const detection={label:'person',score:.97,box:{x:.1,y:.1,w:.3,h:.8},faceBox:{x:.15,y:.15,w:.1,h:.1},faceScore:.98};
 const child=spawn(python,['-X','utf8','-B',fileURLToPath(new URL('./fixtures/timeline_protocol.py',import.meta.url))],{stdio:['pipe','pipe','pipe'],windowsHide:true});
 const lines=createInterface({input:child.stdout});let chain=Promise.resolve(),done,stderr='',failure=null,closed=false;
 child.stderr.on('data',chunk=>{stderr+=chunk;if(stderr.length>32768)child.kill();});
 const exit=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code)=>{closed=true;resolve(code);});});
 const timeout=setTimeout(()=>child.kill(),15000);
 lines.on('line',line=>{chain=chain.then(async()=>{
  const message=JSON.parse(line);
  if(message.kind==='platform'){const answer=await f.run(message.request);child.stdin.write(JSON.stringify(answer)+'\n');}
  else if(message.kind==='done')done=message;else throw Error('Unexpected protocol message');
 }).catch(error=>{failure=error;child.kill();});});
 try{
  child.stdin.write(JSON.stringify({asset,key,model,detection,faces})+'\n');
  const code=await exit;await chain;if(failure)throw failure;
  assert.equal(code,0,stderr);assert(done);assert.equal(done.personCompletedBeforeBehavior,true);assert.equal(done.imageReleased,true);
  assert.equal(done.window.frames[0].result.formalBehaviorCount,0);assert.equal(f.db.mci_vision_monitor_frame.length,1);
  assert.deepEqual(done.privateActions,faces?['MatchFaces','CaptureFaces']:[]);
  assert.equal(done.window.frames[0].captureStatus,faces?'Completed':'Disabled');
  if(faces){assert.equal(done.privateFrameId,done.window.frames[0].frameId);assert.equal(done.window.frames[0].result.people[0].subjectName,'员工甲');assert.equal(done.window.frames[0].result.people[0].gallerySubjectName,'对象甲');}
  const originalRow=structuredClone(f.db.mci_vision_monitor_frame[0]);let saved;
  const completed=new Promise((resolve,reject)=>{
   const reviewer=createTimelineReviewer({delay:async()=>{},request:async()=>done.review,
    save:async payload=>{const response=await f.run({Action:'ReviewTimeline',...payload});assert.equal(response.Code,1,response.Msg);saved=response.Data;return response.Data;},
    onResult:()=>resolve(reviewer),onState:state=>{if(state.status==='Failed')reject(Error(state.error));}});
   reviewer.offer({job:done.candidate});
  });
  const reviewer=await completed;
  assert.equal(reviewer.at(1),null);assert.equal(reviewer.at(1.04).formalBehaviorCount,0);
  assert.equal(saved.behaviorReview.detections[0].helmet,true);assert.equal(saved.behaviorReview.detections[0].phoneUse,null);
  for(const field of ['ResultJson','StateJson','OriginalFrameJson','ProjectionSeal'])assert.equal(f.db.mci_vision_monitor_frame[0][field],originalRow[field]);
  assert.equal(f.db.mci_vision_monitor_session[0].ResultJson,'null');
  const read=await f.run({Action:'ReadWindow',SessionNo:'session-one',Generation:1,FromTime:0,ToTime:2});
  assert.equal(read.Code,1,read.Msg);assert.equal(read.Data.frames[0].behaviorReview.sourceTime,1.04);
  reviewer.cancel();
 }finally{clearTimeout(timeout);lines.close();if(!closed)child.kill();await exit;}
});
