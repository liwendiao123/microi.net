import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const root=fileURLToPath(new URL('../../microi.skills/ui-design/assets/pattern-showcase/',import.meta.url));
const types={'.html':'text/html','.css':'text/css','.js':'text/javascript'};
const server=http.createServer(async(req,res)=>{const name=decodeURIComponent((req.url||'/').split('?')[0]);const file=path.resolve(root,'.'+(name==='/'?'/index.html':name));if(!file.startsWith(root)){res.writeHead(403).end();return;}try{const bytes=await fs.readFile(file);res.writeHead(200,{'content-type':types[path.extname(file)]||'application/octet-stream'});res.end(bytes);}catch{res.writeHead(404).end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port,checks=[],errors=[];
const artifactIndex=process.argv.indexOf('--artifact-dir'),artifactDirectory=artifactIndex<0?null:path.resolve(process.argv[artifactIndex+1]);if(artifactDirectory)await fs.mkdir(artifactDirectory,{recursive:true});
let browser;
try{
 browser=await chromium.launch({headless:true,...(process.platform==='win32'?{executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}:{})});
 for(const width of [1440,390]){
  const page=await browser.newPage({viewport:{width,height:1000}});page.on('pageerror',e=>errors.push(e.message));await page.goto(url);await page.locator('.mci-life-benefit').first().waitFor();
  await page.locator('[data-life-category="travel"]').click();assert.equal(await page.locator('.mci-life-benefit').count(),1);
  await page.locator('[data-life-claim="city"]').click();assert.equal(await page.locator('[data-life-claim="city"]').isDisabled(),true);assert.equal(await page.locator('#lifeClaimCount').innerText(),'1');
  await page.locator('.mci-life-dock [data-life-view="benefits"]').click();assert.equal(await page.locator('.mci-life-benefit').count(),1);
  await page.locator('.mci-life-dock [data-life-view="profile"]').click();assert.ok((await page.locator('.mci-life-profile').innerText()).includes('1 份'));
  await page.locator('#workFilter').selectOption('risk');assert.equal(await page.locator('[data-work-select]').count(),1);await page.locator('[data-work-complete="reply"]').click();assert.equal(await page.locator('[data-work-select]').count(),0);assert.ok((await page.locator('#workSummary').innerText()).includes('2 项已完成'));
  await page.locator('[data-work-show-all]').click();assert.equal(await page.locator('[data-work-select]').count(),4);
  await page.locator('#sceneReset').click();assert.equal(await page.locator('#lifeClaimCount').innerText(),'0');assert.equal(await page.locator('[data-work-select]').count(),2);
  for(const theme of ['light','dark']){
   await page.evaluate(theme=>document.documentElement.dataset.mciTheme=theme,theme);
   const before=await page.locator('.mci-life-dock button[aria-pressed="true"]').evaluate(el=>getComputedStyle(el).backgroundColor);
   await page.locator('#scenePaletteToggle').click();const after=await page.locator('.mci-life-dock button[aria-pressed="true"]').evaluate(el=>getComputedStyle(el).backgroundColor);assert.notEqual(before,after);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
   const dock=await page.locator('.mci-life-dock').evaluate(el=>({bottom:el.getBoundingClientRect().bottom,bodyBottom:el.closest('.mci-life-phone').getBoundingClientRect().bottom,children:[...el.querySelectorAll('button')].map(b=>({w:b.getBoundingClientRect().width,h:b.getBoundingClientRect().height}))}));assert.ok(dock.bodyBottom-dock.bottom<=15);assert.ok(dock.children.every(b=>b.w>=44&&b.h>=44));
   if(artifactDirectory){await page.locator('.mci-life-phone').screenshot({path:path.join(artifactDirectory,'member-'+width+'-'+theme+'.png')});await page.locator('.mci-workroom').screenshot({path:path.join(artifactDirectory,'workroom-'+width+'-'+theme+'.png')});}
  }
  await page.locator('#sceneMotionToggle').click();assert.equal(await page.locator('.mci-life-city').evaluate(el=>getComputedStyle(el).animationName),'none');
  await page.emulateMedia({reducedMotion:'reduce'});await page.locator('#sceneMotionToggle').click();const motion=await page.locator('.mci-life-city').evaluate(el=>getComputedStyle(el).animationDuration);assert.ok(parseFloat(motion)<=0.00001);
  checks.push({width,memberFlow:true,queueFlow:true,themes:['light','dark'],nonDefaultAccent:true,geometry:true,reducedMotion:true});await page.close();
 }
 assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,checks,errors}));
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
