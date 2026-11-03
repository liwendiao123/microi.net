// Run with a local, authorized real screenshot and an explicit visible-image crop.
// This verifies image-following mechanics and browser work, not detector accuracy or phone thermals.
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
async function run({fixture,crop,face,output}){
 const source=fs.readFileSync(path.join(__dirname,'../src/visual-follow.js'),'utf8'),bytes=fs.readFileSync(fixture),startedAt=new Date().toISOString();
 const browser=await chromium.launch({channel:'msedge',headless:true});let report;
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.setContent('<canvas id="preview" width="144" height="256"></canvas>');
  report=await page.evaluate(async({source,image,crop,face})=>{
   const {createVisualFollower}=await import('data:text/javascript;base64,'+btoa(unescape(encodeURIComponent(source))));
   const img=new Image();img.src=image;await img.decode();const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
   const frame=(time,dx=0,blank=false,occlude=false)=>{ctx.fillStyle='#10151a';ctx.fillRect(0,0,144,256);if(!blank)ctx.drawImage(img,...crop,dx,0,144,256);if(occlude){ctx.fillStyle='#10151a';ctx.fillRect(face.x*144+dx-4,face.y*256-4,face.w*144+8,face.h*256+8);}const rgba=ctx.getImageData(0,0,144,256).data,gray=new Uint8Array(144*256);for(let i=0;i<gray.length;i++)gray[i]=(rgba[i*4]*77+rgba[i*4+1]*150+rgba[i*4+2]*29)>>8;return {time,width:144,height:256,gray};};
   const person={id:'T1',box:{x:0,y:0,w:1,h:1},faceBox:face,faceScore:.99,evidenceKind:'body-face'};
   const f=createVisualFollower();for(let i=0;i<=24;i++)f.push(frame(i*.125,i/2));let start=performance.now();f.anchor({time:0,sequence:1,people:[person]});const replayMs=performance.now()-start,moving=f.read(3);
   f.push(frame(3.125,12.5,true));const clearedOnLeave=f.read(3.125)===null;
   const g=createVisualFollower();g.push(frame(0));g.anchor({time:0,sequence:1,people:[person]});const initial=g.read(0);g.push(frame(.125,0,false,true));const clearedOnOcclusion=g.read(.125)===null;
   const h=createVisualFollower(),samples=[];h.push(frame(0));h.anchor({time:0,sequence:1,people:[person]});let continuous=0;
   for(let i=1;i<=40;i++){const pixels=frame(i*.125,Math.sin(i/6)*2);start=performance.now();h.push(pixels);samples.push(performance.now()-start);if(h.read(i*.125))continuous++;}
   const ordered=[...samples].sort((a,b)=>a-b);
   return {moving: moving?{people:moving.people.length,box:moving.people[0].displayBox,anchorTime:moving.anchorTime,time:moving.time}:null,initial:!!initial,clearedOnLeave,clearedOnOcclusion,stationaryFollowFrames:continuous,stationaryTotalFrames:40,replayMs,stepMedianMs:ordered[20],stepP95Ms:ordered[38],stepMaxMs:Math.max(...samples),buffer:h.diagnostics(),expectedX:face.x+12/144,physicalPhone:false,thermalAcceptance:false,accuracyAcceptance:false};
  },{source,image:'data:image/jpeg;base64,'+bytes.toString('base64'),crop,face});
  assert.ok(report.initial,'real visible face texture establishes the test anchor');assert.ok(report.moving,'3s delayed original anchor must replay to current frame');assert.ok(Math.abs(report.moving.box.x-report.expectedX)<.02,'current box follows measured pixel translation');assert.ok(report.clearedOnLeave);assert.ok(report.clearedOnOcclusion);assert.ok(report.stationaryFollowFrames>=36,'continuous texture evidence supports at least 36/40 frame following');
  report.passed=true;
 }catch(error){report={...report,passed:false,error:error.message};throw error;}
 finally{await browser.close();fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify({startedAt,completedAt:new Date().toISOString(),fixtureSha256:crypto.createHash('sha256').update(bytes).digest('hex'),sourceSha256:crypto.createHash('sha256').update(source).digest('hex'),crop,face,...report},null,2));}
 return report;
}
module.exports={run};
if(require.main===module){const [fixture,output,cropJson,faceJson]=process.argv.slice(2);run({fixture,output,crop:JSON.parse(cropJson),face:JSON.parse(faceJson)}).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1});}
