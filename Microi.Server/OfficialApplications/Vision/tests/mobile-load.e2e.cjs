// 模拟摄像头与节点，用于验证端侧负载边界；不是手机温度或模型准确率验收。
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
async function run(url,output){
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'});
 const requests=[],errors=[],modelRequests=[];let inFlight=0,peak=0,revision=0;
 try{
  await context.addInitScript(()=>{
   window.microApp={getData:()=>({apiBase:'http://127.0.0.1:61503',osClient:'iTdos',token:'isolated-fixture',microRoute:'/workbench'}),addDataListener(){},removeDataListener(){},dispatch(){}};
   window.webglCalls=0;window.cameraConstraints=[];window.testTracks=[];
   const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,...args){if(/webgl/.test(type))window.webglCalls++;return original.call(this,type,...args)};
   const canvas=document.createElement('canvas');canvas.width=360;canvas.height=640;const ctx=canvas.getContext('2d');let tick=0;
   const interval=setInterval(()=>{ctx.fillStyle=tick++%2?'#ced6df':'#d0d8e1';ctx.fillRect(0,0,360,640)},100);
   Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async constraints=>{window.cameraConstraints.push(constraints);const stream=canvas.captureStream(10);window.testTracks.push(...stream.getTracks());return stream}});
   window.addEventListener('beforeunload',()=>clearInterval(interval));
  });
  await context.route('**/platform-vision-monitor',async r=>{
   const p=r.request().postDataJSON(),a=p.Action;let data={};
   if(a==='Bootstrap')data={Sessions:[]};
   if(a==='Create')data={SessionNo:p.SessionNo,Revision:0};
   if(a==='Process'){const frame=JSON.parse(p.Observation);data={Revision:++revision,Result:{time:frame.time,people:[],zones:[],events:[]}}}
   await r.fulfill({json:{Code:1,Data:data}});
  });
  await context.route('http://127.0.0.1:61502/**',async r=>{
   const pathname=new URL(r.request().url()).pathname;
   if(pathname==='/detect'){
    requests.push(Date.now());inFlight++;peak=Math.max(peak,inFlight);const p=r.request().postDataJSON();
    await new Promise(resolve=>setTimeout(resolve,120));inFlight--;
    await r.fulfill({json:{observation:JSON.stringify({session:p.session,time:p.time,valid:true,detections:[]}),signature:'isolated-fixture',elapsedMs:120,behaviorModelReady:false}});
   }else if(pathname==='/review')await r.fulfill({status:503,json:{detail:'isolated behavior unavailable'}});
   else await r.fulfill({json:{detectorReady:true}});
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/\.wasm|\.tflite|\.onnx|mediapipe|tensorflow/i.test(r.url()))modelRequests.push(r.url())});
  await page.goto(url);await page.getByRole('button',{name:'打开摄像头',exact:true}).click();await page.getByRole('button',{name:'暂停识别',exact:true}).waitFor();
  await page.waitForTimeout(60000);
  assert(requests.length>30&&requests.length<=120,`unexpected request count ${requests.length}`);assert.equal(peak,1);
  assert.equal(await page.locator('.person-track').count(),0);assert.equal(await page.evaluate(()=>window.webglCalls),0);assert.deepEqual(modelRequests,[]);
  const constraints=await page.evaluate(()=>window.cameraConstraints);assert.equal(constraints[0].video.frameRate.max,15);
  await page.getByRole('button',{name:'暂停识别',exact:true}).click();const stopped=requests.length;await page.waitForTimeout(1500);assert.equal(requests.length,stopped);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('appstate-change',{detail:{appState:'afterhidden'}})));
  assert(await page.evaluate(()=>window.testTracks.every(t=>t.readyState==='ended')));assert.deepEqual(errors,[]);
  const report={simulatedCamera:true,simulatedNode:true,physicalPhone:false,thermalAcceptance:false,durationSeconds:60,detectRequests:requests.length,peakConcurrent:peak,webglCalls:0,modelRequests:0,pauseStopsRequests:true,hiddenStopsTracks:true,errors};
  if(output)fs.writeFileSync(output,JSON.stringify(report,null,2));return report;
 }finally{await context.close();await browser.close()}
}
module.exports={run};
if(require.main===module)run(process.argv[2]||'http://127.0.0.1:61503',process.argv[3]).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1});
