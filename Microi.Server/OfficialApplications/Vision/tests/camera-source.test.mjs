import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultVideoSource,createLiveClock,createCameraSource,cameraErrorMessage} from '../src/camera-source.js';
import {createPersonConfirmation,projectTrustedPeople} from '../src/browser-observations.js';

test('手机横屏、iPad 默认摄像头，桌面窗口缩窄不改变来源',()=>{
 for(const nav of [{userAgent:'Android Mobile'},{userAgent:'iPhone'},{userAgent:'Macintosh',maxTouchPoints:5},{userAgentData:{mobile:true}}])assert.equal(defaultVideoSource(nav),'Camera');
 assert.equal(defaultVideoSource({userAgent:'Windows NT',maxTouchPoints:0}),'File');
});
test('摄像头以本次打开归零，录像保留原媒体位置，切换与流时钟回退不产生113小时',()=>{
 const c=createLiveClock();assert.equal(c.read(0,true),0);assert.equal(c.read(409813,true),0);assert.equal(c.read(409815,true),2);assert.equal(c.read(.1,true),2);assert.equal(c.read(.6,true),2.5);c.reset();assert.equal(c.read(999999,true),0);assert.equal(c.read(1800,false),1800);
});
function stream(id,facing){const track={stopped:false,stop(){this.stopped=true},getSettings:()=>({deviceId:id,facingMode:facing})};return {track,getTracks:()=>[track],getVideoTracks:()=>[track]};}
test('前后切换前释放原镜头，向浏览器传递正确的 facingMode',async()=>{
 const rear=stream('rear','environment'),front=stream('front','user'),requests=[];
 const controller=createCameraSource({getUserMedia:async opts=>{requests.push(opts);if(requests.length===2)assert.equal(rear.track.stopped,true);return requests.length===1?rear:front;}});
 await controller.open('environment');assert.deepEqual(requests[0].video.facingMode,{ideal:'environment'});
 const result=await controller.open('user',true);assert.equal(result.facing,'user');assert.deepEqual(requests[1].video.facingMode,{exact:'user'});controller.stop();assert.equal(front.track.stopped,true);
});
test('关闭或退出时到达的授权结果必须关闭轨道',async()=>{
 let resolve;const s=stream('rear','environment'),controller=createCameraSource({getUserMedia:()=>new Promise(r=>resolve=r)});const opened=controller.open('environment');controller.stop();resolve(s);await assert.rejects(opened,{name:'AbortError'});assert.equal(s.track.stopped,true);
});
test('浏览器忽略切换约束时不能把同一镜头显示成切换成功',async()=>{
 const controller=createCameraSource({getUserMedia:async()=>stream('rear','environment')});await controller.open('environment');await assert.rejects(controller.open('user',true),{name:'OverconstrainedError'});
});
test('不支持 facingMode 时按授权后的设备列表切换，权限拒绝不重复弹窗',async()=>{
 let calls=0;const controller=createCameraSource({getUserMedia:async opts=>{calls++;if(calls===1)return stream('a','');if(opts.video.facingMode)throw new DOMException('unsupported','OverconstrainedError');assert.equal(opts.video.deviceId.exact,'b');return stream('b','');},enumerateDevices:async()=>[{kind:'videoinput',deviceId:'a'},{kind:'videoinput',deviceId:'b'}]});
 await controller.open('environment');await controller.open('user',true);controller.stop();assert.equal(calls,3);
 let rejects=0;const denied=createCameraSource({getUserMedia:async()=>{rejects++;throw new DOMException('denied','NotAllowedError')}});await assert.rejects(denied.open('user',true));assert.equal(rejects,1);assert.match(cameraErrorMessage({name:'NotAllowedError'}),/权限/);
});
const person=(score=.9)=>({label:'person',score,box:{x:.2,y:.1,w:.2,h:.6}});
test('0.47 误报不能因重复出现被确认为人员，宠物与瓶子不变成人员',()=>{
 const g=createPersonConfirmation();for(let i=0;i<20;i++){const r=g.step([person(.47),{...person(.99),label:'dog'},{...person(.99),label:'bottle'}],i*.16,{camera:true});assert.equal(r.detections.length,0);}
});
test('连续真实候选确认后跟随，空画面立即清除，跳播重新确认',()=>{
 const g=createPersonConfirmation();assert.equal(g.step([person()],0,{camera:true}).detections.length,0);assert.equal(g.step([person()],.16,{camera:true}).detections.length,0);assert.equal(g.step([person()],.32,{camera:true}).detections.length,1);assert.equal(g.step([],.48,{camera:true}).detections.length,0);assert.equal(g.step([person()],.64,{camera:true}).detections.length,0);assert.equal(g.step([person()],8,{camera:true}).detections.length,0);
});
test('服务端没有人员时，小模型的机器/宠物误报不能显示为人员；断流也不当无人',()=>{
 const local={time:1,people:[{...person(),id:'T1'}]};
 assert.deepEqual(projectTrustedPeople({time:1,people:[]},local,1,true),[]);
 assert.equal(projectTrustedPeople(null,local,1,true),null);
 assert.equal(projectTrustedPeople({time:1,people:[]},local,1,false),null);
 assert.equal(projectTrustedPeople({time:1,people:[]},local,1,true,false),null);
 assert.equal(projectTrustedPeople({time:1,people:[]},local,8,true),null);
});
