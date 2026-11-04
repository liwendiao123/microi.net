import test from 'node:test';import assert from 'node:assert/strict';
import {createFrameCapture} from '../src/capture-budget.js';
test('JPEG与灰度锚点用同一画布和同一采样时刻，异步toBlob不挪用新媒体时间',async()=>{
  const video={videoWidth:1280,videoHeight:720,readyState:4,currentTime:7.1},draws=[],canvases=[];
  let finish,anchor;
  function makeCanvas(){const canvas={width:0,height:0,getContext(){return {drawImage(...args){draws.push(args)},getImageData(){return {data:new Uint8ClampedArray(64*36*4)}}}},toBlob(done){finish=()=>done(new Blob(['jpeg']))}};canvases.push(canvas);return canvas;}
  const capture=createFrameCapture(makeCanvas),promise=capture.read(video,{clock:()=>video.currentTime,onSnapshot:(canvas,time)=>{anchor={canvas,time}}});
  video.currentTime=10;finish();const result=await promise;
  assert.equal(result.time,7.1);assert.equal(anchor.time,7.1);assert.equal(anchor.canvas,canvases[0]);assert.equal(draws[0][0],video);assert.equal(draws[1][0],canvases[0]);capture.close();assert.equal(canvases[0].width,0);
});
