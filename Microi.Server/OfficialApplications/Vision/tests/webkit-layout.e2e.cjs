const fs=require('fs'),path=require('path'),assert=require('assert/strict');const {webkit}=require('playwright');
exports.run=async function({token,baseUrl,outputDir}){
 fs.mkdirSync(outputDir,{recursive:true});const browser=await webkit.launch({headless:true}),context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),checks=[],errors=[];let page;
 try{
  await context.addInitScript(token=>{window.microApp={getData:()=>({apiBase:'https://api.microi.net',osClient:'iTdos',token,microRoute:'/workbench'}),addDataListener:()=>{},removeDataListener:()=>{}}},token);
  page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(baseUrl);await page.getByTestId('video-monitor').waitFor();
  const codecs=await page.evaluate(()=>{const v=document.createElement('video');return {h264:v.canPlayType('video/mp4; codecs="avc1.42E01E"'),hls:v.canPlayType('application/vnd.apple.mpegurl'),mse:typeof MediaSource!=='undefined'}});
  for(const [width,height,name] of [[320,740,'small'],[390,844,'portrait'],[844,390,'landscape'],[768,1024,'tablet']]){
   await page.setViewportSize({width,height});await page.getByRole('button',{name:'区域与规则',exact:true}).click();await page.getByText('员工与访客核验（可选）',{exact:true}).click();await page.getByRole('button',{name:'人员与邀请',exact:true}).click();await page.locator('.identity').waitFor();
   const layout=await page.evaluate(()=>({width:innerWidth,document:document.documentElement.scrollWidth,outside:[...document.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(-12).map(e=>({tag:e.tagName,cls:e.className,right:e.getBoundingClientRect().right,width:e.getBoundingClientRect().width})),bad:[...document.querySelectorAll('.monitor button,.monitor select,.monitor input:not([type=checkbox])')].filter(e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height<43).map(e=>e.getAttribute('aria-label')||e.textContent)}));assert.ok(layout.document<=layout.width+1,JSON.stringify(layout));assert.deepEqual(layout.bad,[]);await page.screenshot({path:path.join(outputDir,name+'.png'),fullPage:true});checks.push(name+'-settings-personnel-layout-44px');
   await page.getByRole('button',{name:'人员与邀请',exact:true}).click();await page.getByRole('button',{name:'关闭设置',exact:true}).click();
  }
  await page.emulateMedia({colorScheme:'dark'});await page.screenshot({path:path.join(outputDir,'dark.png')});checks.push('dark-theme');assert.deepEqual(errors,[]);const report={engine:'Windows WebKit',checks,errors,codecs,realPlayback:false,physicalIphone:false,reason:'Windows WebKit缺少原生HLS和MSE；H264本身可解码。布局验收不能替代iPhone Safari播放验收'};fs.writeFileSync(path.join(outputDir,'result.json'),JSON.stringify(report,null,2));return report
 }catch(e){await page?.screenshot({path:path.join(outputDir,'failure.png'),fullPage:true}).catch(()=>{});throw e}finally{await context.close();await browser.close()}
}
