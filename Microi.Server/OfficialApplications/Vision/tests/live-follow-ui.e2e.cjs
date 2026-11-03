// Contract-fixture UI regression with real image pixels and delayed node responses.
// It does not certify a detector, a physical camera, or temperature/accuracy targets.
const {chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
async function run(url,fixture,output){
 const {stepMonitoring}=await import('../src/monitoring-rules.js');
 const browser=await chromium.launch({channel:'msedge',headless:true});let context,page,report={startedAt:new Date().toISOString(),simulatedCamera:true,simulatedNode:true,physicalPhone:false,thermalAcceptance:false,accuracyAcceptance:false,cases:[],layouts:[]};
 const image='data:image/jpeg;base64,'+fs.readFileSync(fixture).toString('base64');let inFlight=0,peak=0,detects=0,reviews=0,state=null,rules,revision=0;
 const errors=[],modelRequests=[];fs.mkdirSync(output,{recursive:true});
 try{
  context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'});
  await context.addInitScript(({image})=>{
   window.fixtureTheme='light';window.hostListeners=[];
   window.microApp={getData:()=>({apiBase:'http://127.0.0.1:61508',osClient:'iTdos',token:'isolated-contract-fixture',microRoute:'/workbench',themeMode:window.fixtureTheme,themeTokens:window.fixtureTheme==='dark'?{surface:'#142235',surfaceSoft:'#0c1623',textPrimary:'#e8f1fa',textSecondary:'#a9bbce',border:'#2d435d'}:{surface:'#ffffff',surfaceSoft:'#f5f7fa',textPrimary:'#17202a',textSecondary:'#66727d',border:'#dce3e8'}}),addDataListener(fn){window.hostListeners.push(fn)},removeDataListener(){},dispatch(){}};
   window.fixtureMode='still';window.webglCalls=0;window.cameraConstraints=[];window.testTracks=[];
   const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,...args){if(/webgl/.test(type))window.webglCalls++;return original.call(this,type,...args)};
   const img=new Image();img.src=image;const canvas=document.createElement('canvas');canvas.width=288;canvas.height=512;const ctx=canvas.getContext('2d');let tick=0;
   const draw=()=>{ctx.fillStyle='#10151a';ctx.fillRect(0,0,288,512);const dx=window.fixtureMode==='moving'?Math.sin(tick++/9)*12:0;if(window.fixtureMode!=='empty')ctx.drawImage(img,451,921,378,674,dx,0,288,512);if(window.fixtureMode==='occluded'){ctx.fillStyle='#10151a';ctx.fillRect(52,120,170,245)}};
   const interval=setInterval(()=>{if(img.complete&&img.naturalWidth)draw()},100);
   Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async constraints=>{await img.decode();draw();window.cameraConstraints.push(constraints);const stream=canvas.captureStream(10),facing=constraints.video.facingMode?.exact||constraints.video.facingMode?.ideal||'environment';stream.getVideoTracks().forEach(track=>{const get=track.getSettings.bind(track);track.getSettings=()=>({...get(),deviceId:facing,facingMode:facing})});window.testTracks.push(...stream.getTracks());return stream}});
   window.addEventListener('beforeunload',()=>clearInterval(interval));
  },{image});
  await context.route('**/platform-vision-monitor',async route=>{
   const p=route.request().postDataJSON();let data={};
   if(p.Action==='Bootstrap')data={Sessions:[],ExampleVideos:[{id:'fixture-demo',name:'授权示例（测试夹具）'}]};
   if(p.Action==='People')data={People:[]};
   if(p.Action==='Create'){state=null;rules=p.Rules;revision=0;data={SessionNo:p.SessionNo,Revision:0};}
   if(p.Action==='Process'){const frame=JSON.parse(p.Observation),stepped=stepMonitoring(state,frame,rules);state=stepped.state;data={Revision:++revision,Result:stepped.result};}
   await route.fulfill({json:{Code:1,Data:data}});
  });
  await context.route('http://127.0.0.1:61502/**',async route=>{
   const pathname=new URL(route.request().url()).pathname;
   if(pathname==='/detect'){
    const p=route.request().postDataJSON(),mode=await page.evaluate(()=>window.fixtureMode);detects++;inFlight++;peak=Math.max(peak,inFlight);
    const person={label:'person',score:.98,box:{x:0,y:.15,w:1,h:.85},faceBox:{x:.20,y:.25,w:.56,h:.44},faceScore:.99,evidenceKind:'body-face'};
    await new Promise(resolve=>setTimeout(resolve,3100));inFlight--;
    await route.fulfill({json:{observation:JSON.stringify({session:p.session,time:p.time,sequence:p.sequence,valid:true,discontinuity:p.discontinuity,detections:mode==='empty'?[]:[person]}),signature:'isolated-contract-fixture',elapsedMs:120,behaviorModelReady:false}}).catch(()=>{});
   }else if(pathname==='/review'){reviews++;await route.fulfill({status:503,json:{detail:'unconfigured'}});}
   else await route.fulfill({json:{detectorReady:true,faceModelReady:true,behaviorModelConfigured:false,identityModelReady:true}});
  });
  page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/\.wasm|\.tflite|\.onnx|mediapipe|tensorflow/i.test(r.url()))modelRequests.push(r.url())});
  await page.goto(url);assert.equal(await page.getByLabel('视频来源').inputValue(),'Camera');report.cases.push('mobile defaults to camera');
  await page.getByRole('button',{name:'打开摄像头',exact:true}).click();await page.locator('.person-track').waitFor({timeout:15000});
  assert.equal(await page.locator('.person-track').count(),1);assert.equal(await page.locator('.person-track.face-track').count(),1);assert.match(await page.locator('.video-hud').innerText(),/有人/);assert.match(await page.locator('.hud-engine').innerText(),/图像跟随/);report.cases.push('3.1s delayed response displays current visually followed face despite 2.5s signed-result TTL');
  const bodyWidth=await page.locator('.person-track .person').getAttribute('width'),videoWidth=await page.locator('video').evaluate(v=>v.videoWidth);assert.ok(Number(bodyWidth)<videoWidth*.7);report.cases.push('face is rendered before body');
  await page.screenshot({path:path.join(output,'mobile-follow.png')});
  await page.evaluate(()=>window.fixtureMode='moving');await page.waitForTimeout(900);assert.equal(await page.locator('.person-track').count(),1);report.cases.push('current moving real-image texture keeps target');
  await page.evaluate(()=>window.fixtureMode='empty');await page.waitForFunction(()=>document.querySelectorAll('.person-track').length===0,{},{timeout:1000});report.cases.push('target leaving clears before the next delayed node response');
  await page.getByRole('button',{name:'暂停识别',exact:true}).click();const stopped=detects;await page.waitForTimeout(3400);assert.equal(detects,stopped);assert.equal(await page.locator('.person-track').count(),0);report.cases.push('paused request result cannot repaint or restart');
  assert.equal(reviews,0);assert.equal(peak,1);assert.equal(await page.evaluate(()=>window.webglCalls),0);assert.deepEqual(modelRequests,[]);
  await page.evaluate(()=>window.fixtureMode='still');await page.getByRole('button',{name:'切换前后摄像头',exact:true}).click();await page.waitForTimeout(400);const constraints=await page.evaluate(()=>window.cameraConstraints);assert.equal(constraints.at(-1).video.facingMode.exact,'user');assert.equal(constraints.at(-1).video.frameRate.max,15);report.cases.push('front/back switch releases old camera with bounded capture settings');
  await page.getByRole('button',{name:'关闭摄像头',exact:true}).click();
  for(const [width,height] of [[320,568],[390,844],[1440,900],[844,390]])for(const theme of ['light','dark']){
   await page.setViewportSize({width,height});await page.evaluate(t=>{window.fixtureTheme=t;window.hostListeners.forEach(fn=>fn());window.dispatchEvent(new Event('resize'))},theme);await page.waitForTimeout(800);
   const layout=await page.evaluate(()=>{const r=document.querySelector('[data-testid="video-monitor"]').getBoundingClientRect(),metric=document.querySelector('.priority-metrics').getBoundingClientRect(),viewer=document.querySelector('.viewer').getBoundingClientRect(),records=document.querySelector('.records-trigger').getBoundingClientRect();return {viewport:innerHeight,scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth,bottom:r.bottom,metricsBottom:metric.bottom,viewerHeight:viewer.height,recordsBottom:records.bottom};});
   assert.ok(layout.scrollWidth<=layout.clientWidth+1,JSON.stringify({width,theme,layout}));assert.ok(layout.metricsBottom<=height+1,JSON.stringify({width,theme,layout}));assert.ok(layout.recordsBottom<=layout.bottom+1,JSON.stringify({width,theme,layout}));
   await page.getByRole('button',{name:'巡检记录与统计说明',exact:true}).click();await page.getByRole('dialog',{name:'巡检记录与统计说明'}).waitFor();assert.match(await page.getByRole('dialog').innerText(),/100%不代表全过程在岗/);await page.getByRole('button',{name:'关闭巡检记录',exact:true}).click();
   await page.getByRole('button',{name:'服务设置',exact:true}).click();await page.getByRole('dialog',{name:'巡检设置'}).waitFor();assert.equal(await page.getByRole('dialog').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);await page.getByRole('button',{name:'关闭设置',exact:true}).click();
   await page.screenshot({path:path.join(output,`layout-${width}-${height}-${theme}.png`)});report.layouts.push({width,height,theme,...layout,passed:true});
  }
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('appstate-change',{detail:{appState:'afterhidden'}})));assert.equal(await page.evaluate(()=>window.testTracks.every(t=>t.readyState==='ended')),true);assert.deepEqual(errors,[]);
  report={...report,passed:true,detectRequests:detects,peakConcurrent:peak,reviewRequests:reviews,webglCalls:0,modelRequests:0,errors};
 }catch(error){report={...report,passed:false,error:error.stack};if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw error;}
 finally{await context?.close();await browser.close();fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({...report,completedAt:new Date().toISOString()},null,2));}
 return report;
}
module.exports={run};
if(require.main===module)run(...process.argv.slice(2)).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1});
