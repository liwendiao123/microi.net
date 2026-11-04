import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {CAMERA_VIDEO_LIMITS,createCaptureBudget,createFrameCapture} from '../src/capture-budget.js';

test('正常采集有间隔，连续失败指数退避，恢复后解除退避',()=>{
 const budget=createCaptureBudget();assert.equal(budget.delay(),500);
 for(const expected of [1000,2000,4000,8000,10000,10000]){budget.fail();assert.equal(budget.delay(),expected)}
 budget.success();assert.equal(budget.delay(),500);budget.fail();budget.reset();assert.equal(budget.delay(),500);
 assert.equal(CAMERA_VIDEO_LIMITS.frameRate.max,15);assert.equal(CAMERA_VIDEO_LIMITS.width.max,1280);
});
test('反复采集复用画布、限制分辨率、画面变化不能当作人员检测',async()=>{
 let level=30;const canvases=[];const capture=createFrameCapture(()=>{
  const c={width:0,height:0,getContext:()=>({drawImage(){},getImageData:()=>({data:new Uint8ClampedArray(64*36*4).fill(level)})}),toBlob:fn=>fn(new Blob(['fixture'],{type:'image/jpeg'}))};canvases.push(c);return c;
 });
 const video={videoWidth:2160,videoHeight:3840,readyState:2,currentTime:12.5};
 const first=await capture.read(video);assert.equal(first.width,720);assert.equal(first.height,1280);assert.equal(first.moving,false);
 for(let i=0;i<100;i++)assert.equal((await capture.read(video)).moving,false);
 assert.equal(canvases.length,2);level=200;assert.equal((await capture.read(video)).moving,true);
 capture.reset();assert.equal((await capture.read(video)).moving,false);
 assert.deepEqual(Object.keys(first).sort(),['blob','height','moving','time','width']);assert.equal(first.time,12.5);
 capture.close();assert(canvases.every(c=>!c.width&&!c.height));
});
test('未就绪媒体和编码失败明确返回错误，不发送空图像',async()=>{
 const capture=createFrameCapture(()=>({width:0,height:0,getContext:()=>({drawImage(){},getImageData:()=>({data:new Uint8ClampedArray(64*36*4)})}),toBlob:fn=>fn(null)}));
 await assert.rejects(capture.read({readyState:0}),/有效画面/);
 await assert.rejects(capture.read({videoWidth:640,videoHeight:480,readyState:2}),/无法读取/);capture.close();
});
test('生产页面不包含浏览器模型运行依赖或启动入口',()=>{
 const pkg=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url)));
 assert(!Object.keys(pkg.dependencies).some(n=>/mediapipe|tensorflow|onnxruntime-web/.test(n)));
 const page=fs.readFileSync(new URL('../src/pages/MonitorPage.vue',import.meta.url),'utf8');
 assert(!/BrowserDetector|ensureLocalDetector|localLoop|wakeLock\.request/.test(page));
 assert.match(page,/document\.hidden/);assert.match(page,/reviewController\?\.abort/);
});
