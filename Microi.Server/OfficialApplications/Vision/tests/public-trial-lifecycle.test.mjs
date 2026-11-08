// 执行共用Monitor的实际生命周期及相机/播放/控制器；仅API和媒体设备使用夹具。
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {createCameraSource} from '../src/camera-source.js'
import {createMediaPlayback} from '../src/media-playback.js'
import {createPublicMonitorController} from '../src/public-monitor-controller.js'
const source=fs.readFileSync(new URL('../src/pages/MonitorPage.vue',import.meta.url),'utf8').match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1]
const parsed=ts.createSourceFile('MonitorPage.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS)
const names=['closeCurrentSession','armMediaStart','startPreparedMedia','playSafely','pause','stopMedia','activateCamera','waitPublicMedia','startPublic','openPublicExample','replaceVideoElement','start']
const fragments=parsed.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).map(n=>n.getText(parsed)).join('\n')
assert.equal(parsed.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).length,names.length)
const script=ts.transpileModule(fragments,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText
const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve}}
function setup(stage){
 const pending=deferred(),entered=deferred(),calls=[],tracks=[]
 const opened={getTracks:()=>[{stop:()=>tracks.push('stopped')}],getVideoTracks:()=>[{getSettings:()=>({facingMode:'environment'})}]}
 const video={src:'',srcObject:null,paused:true,readyState:3,currentTime:0,duration:60,pause(){this.paused=true},play(){this.paused=false;if(stage==='play'){entered.resolve();return pending.promise}return Promise.resolve()},removeAttribute(){},load(){},addEventListener(){},removeEventListener(){}}
 const ctx={console,Promise,Error,Number,Date,setTimeout,clearTimeout,AbortController,DOMException,URL,disposed:false,publicMode:true,operation:0,runGeneration:0,pendingMediaStart:null,cameraOpeningOp:-1,media:null,uploadController:null,ticketTimer:0,peer:null,sourceObject:'',session:'',asset:'',sequence:0,lastCaptured:-1,publicResumeSeek:false,publicExampleId:'a'.repeat(32),
  nextTick:async()=>{},fit(){},fail(e){throw e},stopNativeFile(){},cancelScrub(){},resetLocal(){},clearPublicPicture(){},armPublicMediaRecovery(){},cameraErrorMessage:e=>e.message,requestLogin(){calls.push({action:'login'})},
  timeline:{cancel(){}},mediaClock:{reset(){}},hlsPlayback:{destroy(){}},publicCapture:{close(){}},realtimeCapture:{close(){}},realtimeController:null,realtimeRenderHandle:0,cancelAnimationFrame(){},realtimeActive:{value:false},mediaProgressGuard:{cancel(){}},publicLoadAbort:null,mediaResumeWanted:false,mediaRecovering:{value:false},videoElementEpoch:{value:0},
  publicApi:async(action,payload)=>{calls.push({action,payload});if(action==='Open'){entered.resolve();return pending.promise}if(action==='Close')return {closed:true,nativeDrained:true};throw Error('UnexpectedApi:'+action)}}
 for(const name of ['historySummary','historySession','remoteMedia','timelineMessage','cameraBusy','clock','playbackBlocked','serverOnline','uploading','camera','ready','playing','mediaDuration','result','running','error','settings','publicFrame','publicPicture'])ctx[name]={value:name==='ready'}
 ctx.source={value:stage==='camera'?'Camera':'File'};ctx.cameraFacing={value:'environment'};ctx.publicAccurate={value:true};ctx.publicStatus={value:{loading:false}};ctx.capabilities={value:{personLocationsReady:true}};ctx.examplesOpen={value:false};ctx.publicExamples={value:[{id:'a'.repeat(32),url:'https://backup.example.invalid/video.mp4',duration:60}]};ctx.video={value:video}
 ctx.cameraSource=createCameraSource({getUserMedia:()=>{calls.push({action:'getUserMedia'});if(stage==='camera'){entered.resolve();return pending.promise}return Promise.resolve(opened)}})
 ctx.playback=createMediaPlayback(()=>video,()=>{},()=>{})
 ctx.publicController=createPublicMonitorController({api:ctx.publicApi,capture:async()=>null,present:()=>{},clear:()=>{},now:()=>1000000,onState:s=>{ctx.publicStatus.value=s;ctx.running.value=s.running}})
 const api=vm.runInNewContext('(function(){'+script+'\nreturn {activateCamera,startPublic,stopMedia,openPublicExample};})()',ctx)
 return {api,ctx,pending,entered,calls,tracks,opened}
}
for(const stage of ['camera','play','open'])test(`close during ${stage} startup clears loading and rejects late open`,async()=>{
 const f=setup(stage),starting=stage==='camera'?f.api.activateCamera('environment'):stage==='play'?f.api.openPublicExample('a'.repeat(32)):f.api.startPublic()
 await f.entered.promise
 if(stage==='open')assert.equal(f.ctx.publicStatus.value.loading,true)
 f.api.stopMedia();assert.equal(f.ctx.publicStatus.value.loading,false,'stop must release its loading ownership before pending start finishes');assert.equal(f.ctx.running.value,false)
 f.pending.resolve(stage==='camera'?f.opened:stage==='open'?{ticket:'b'.repeat(64),session:'c'.repeat(32),source:'a'.repeat(32),expiresAtMs:2000000}:undefined)
 await starting;await f.ctx.publicController.stop()
 assert.equal(f.ctx.publicStatus.value.loading,false);assert.equal(f.ctx.running.value,false)
 if(stage==='camera')assert.equal(f.tracks.length,1)
 if(stage==='open')assert(f.calls.some(row=>row.action==='Close'&&row.payload.Ticket==='b'.repeat(64)))
 assert(!f.calls.some(row=>['Frame','Process','Create','Describe'].includes(row.action)))
})
test('experience example selects approved video and never requests camera permission',async()=>{
 const f=setup('open');f.ctx.source.value='Camera'
 const starting=f.api.openPublicExample('a'.repeat(32));await f.entered.promise
 assert.equal(f.ctx.source.value,'File');assert(!f.calls.some(row=>row.action==='getUserMedia'))
 f.api.stopMedia();f.pending.resolve({ticket:'b'.repeat(64),session:'c'.repeat(32),source:'a'.repeat(32),expiresAtMs:2000000});await starting;await f.ctx.publicController.stop()
 assert(f.calls.some(row=>row.action==='Close'&&row.payload.Ticket==='b'.repeat(64)))
})
