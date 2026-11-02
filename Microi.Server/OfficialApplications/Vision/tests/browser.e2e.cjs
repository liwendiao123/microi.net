// 显式浏览器验收；摄像头用浏览器测试设备，RTSP用录像回推，分别记录，不能代替物理设备验收。
const {chromium}=require('playwright');const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
exports.run=async function({token,baseUrl,fixture,outputDir,stream=true,edgeUrl='http://127.0.0.1:61502',tenant='iTdos'}){
 fs.mkdirSync(outputDir,{recursive:true});
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
 const context=await browser.newContext({viewport:{width:1440,height:1000},permissions:['camera']});
 const errors=[],failed=[],checks=[],assets=new Set(),sessions=new Set(),receipts=[];let page;
 try{
  await context.addInitScript(token=>localStorage.setItem('microi_token',token),token);
  page=await context.newPage();page.on('pageerror',e=>errors.push(e.message.slice(0,180)));
  page.on('response',r=>{const u=new URL(r.url());if(r.request().method()==='POST'&&r.status()===200&&(u.pathname==='/assets'||u.pathname.endsWith('/platform-vision-monitor')))receipts.push(r.json().then(body=>{if(u.pathname==='/assets'&&body.id)assets.add(body.id);if(body.Code===1&&body.Data?.SessionNo?.startsWith('monitor-')){sessions.add(body.Data.Id);if(body.Data.SourceKind==='File'&&/^[a-f0-9]{32}$/.test(body.Data.AssetId||''))assets.add(body.Data.AssetId)}}).catch(()=>{}));if(r.status()>=400)failed.push({path:new URL(r.url()).pathname.replace(/\/gateway\/[^/]+\//,'/gateway/<ticket>/'),status:r.status()})});
  await page.goto(baseUrl);await page.getByTestId('video-monitor').waitFor();
  await page.locator('input[type=file]').first().setInputFiles(fixture);
  await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2,{},{timeout:60000});
  await page.locator('video').evaluate(v=>{v.pause();v.currentTime=8});
  await page.getByRole('button',{name:'区域与规则',exact:true}).click();
  await page.getByRole('button',{name:'在画面上画区',exact:true}).click();
  const box=await page.locator('.overlay').boundingBox();
  for(const [x,y] of [[.05,.1],[.95,.1],[.95,.9],[.05,.9]])await page.mouse.click(box.x+box.width*x,box.y+box.height*y);
  await page.getByRole('button',{name:'完成区域',exact:true}).click();
  await page.getByRole('button',{name:'区域与规则',exact:true}).click();
  await page.getByRole('button',{name:'识别当前帧',exact:true}).click();
  await page.locator('.zone-result').waitFor({timeout:30000});assert.equal(await page.locator('.notice.error').count(),0);checks.push('real-file-upload-playback-zone-detect-save');
  await page.getByRole('button',{name:'开启识别',exact:true}).click();await page.waitForTimeout(5500);await page.getByRole('button',{name:'暂停识别',exact:true}).click();checks.push('continuous-single-flight');
  await page.screenshot({path:path.join(outputDir,'desktop.png')});
  for(const [width,height,name] of [[390,844,'portrait'],[844,390,'landscape']]){
   await page.setViewportSize({width,height});await page.waitForTimeout(800);
   const layout=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth,bottom:document.querySelector('[data-testid=video-monitor]').getBoundingClientRect().bottom,height:innerHeight}));
   assert.ok(layout.width<=layout.viewport+1);assert.ok(layout.bottom<=layout.height+1);await page.screenshot({path:path.join(outputDir,name+'.png')});checks.push(name+'-geometry');
  }
  await page.setViewportSize({width:1440,height:1000});await page.emulateMedia({colorScheme:'dark'});await page.waitForTimeout(300);
  assert.equal(await page.getByTestId('microservice-root').getAttribute('data-theme'),'dark');await page.screenshot({path:path.join(outputDir,'dark.png')});checks.push('system-dark-theme');
  await page.getByLabel('视频来源',{exact:true}).selectOption('Camera');await page.getByRole('button',{name:'打开摄像头',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('video')?.srcObject?.getVideoTracks().some(t=>t.readyState==='live'));
  await page.locator('video').evaluate(v=>{window.__visionTestTracks=v.srcObject.getTracks()});
  await page.getByRole('button',{name:'关闭摄像头',exact:true}).click();
  assert.ok(await page.evaluate(()=>window.__visionTestTracks.every(t=>t.readyState==='ended')));checks.push('fake-camera-open-close-tracks-released');
  await page.evaluate(()=>{const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=async args=>{await new Promise(r=>setTimeout(r,500));const s=await original(args);window.__visionLateTracks=s.getTracks();return s}});
  await page.getByRole('button',{name:'打开摄像头',exact:true}).click();await page.getByLabel('视频来源',{exact:true}).selectOption('File');await page.waitForTimeout(1200);
  assert.ok(await page.evaluate(()=>window.__visionLateTracks.every(t=>t.readyState==='ended')));checks.push('camera-open-close-race');
  if(stream){await page.getByLabel('视频来源',{exact:true}).selectOption('Gateway');await page.getByLabel('已登记监控源').waitFor();await page.getByRole('button',{name:'连接视频流',exact:true}).click();await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2,{},{timeout:30000});await page.getByRole('button',{name:'识别当前帧',exact:true}).click();await page.locator('.zone-result').waitFor({timeout:30000});assert.equal(await page.locator('.notice.error').count(),0);checks.push('recording-rtsp-hls-gateway-playback-and-analysis');await page.screenshot({path:path.join(outputDir,'rtsp-hls.png')})}
  await page.getByLabel('视频来源',{exact:true}).selectOption('Camera');
  await page.evaluate(()=>navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('Denied by browser test','NotAllowedError')));
  await page.getByRole('button',{name:'打开摄像头',exact:true}).click();await page.locator('.notice.error').waitFor();checks.push('camera-permission-denied-visible');
  assert.deepEqual(errors,[]);assert.deepEqual(failed,[]);
  const report={checks,errors,failed,physicalCameraTest:false,physicalHikvisionTest:false,modelAccuracyTest:false};fs.writeFileSync(path.join(outputDir,'result.json'),JSON.stringify(report,null,2));return report;
 }catch(e){await page?.screenshot({path:path.join(outputDir,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(outputDir,'failure.json'),JSON.stringify({checks,errors,failed,message:e.message},null,2));throw e}finally{await context.close();await browser.close();await Promise.allSettled(receipts);const cleanupErrors=[];for(const id of assets)try{const r=await fetch(edgeUrl+'/assets/'+id,{method:'DELETE',headers:{Authorization:'Bearer '+token,osclient:tenant}});if(!r.ok)throw Error('HTTP '+r.status)}catch(e){cleanupErrors.push('media: '+e.message)}if(sessions.size){const {connect}=require('../scripts/mcp-client.cjs');const client=await connect(process.env.MICROI_VISION_PROFILE||'microi_itdos_api_microi_net');try{for(const id of sessions)await client.call('microi_admin_table_data',{operation:'delete',tableName:'mci_vision_monitor_session',id,confirmExecution:'DELETE:mci_vision_monitor_session:'+id})}finally{client.close()}}fs.writeFileSync(path.join(outputDir,'cleanup.json'),JSON.stringify({media:assets.size,sessions:sessions.size,errors:cleanupErrors}));if(cleanupErrors.length)throw Error('浏览器验收清理未完成：'+cleanupErrors.join(';'))}

};
