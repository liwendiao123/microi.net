// 执行实际SFC script setup的start/stop；只替换Vue refs和媒体/API依赖，不发HTTP或开镜头。
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
const source=fs.readFileSync(new URL('../src/pages/PublicTrialPage.vue',import.meta.url),'utf8').match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1]
const script=ts.transpileModule(source.replace(/^import .*$/gm,''),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText.replace(/^export \{\};?$/gm,'')
const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve}}
function setup(stage){
 const pending=deferred(),entered=deferred(),calls=[],tracks=[]
 const opened={getTracks:()=>[{stop:()=>tracks.push('stopped')}]}
 const video={src:'',srcObject:null,pause(){},play:()=>{if(stage==='play'){entered.resolve();return pending.promise}return Promise.resolve()},removeAttribute(){},load(){}}
 const context={ref:value=>({value}),computed:fn=>({get value(){return fn()}}),nextTick:async()=>{},defineProps:()=>({context:{apiBase:'https://api.example.invalid',osClient:'iTdos'}}),defineEmits:()=>()=>{},onMounted(){},onUnmounted(){},
  createPublicTrialApi:()=>async(action,payload)=>{calls.push({action,payload});if(action==='Open'){entered.resolve();return pending.promise}return {}},
  safeTrialExample:value=>value,trialFrameMatches:()=>false,publicTrialImageSha256:async()=>'',
  navigator:{mediaDevices:{getUserMedia:()=>{calls.push({action:'getUserMedia'});if(stage==='camera'){entered.resolve();return pending.promise}return Promise.resolve(opened)}}},window:{setTimeout},clearTimeout,setTimeout,AbortController,DOMException,console}
 const api=vm.runInNewContext('(function(){'+script+'\nreturn {start,stop,experienceExample,loading,running,selected,video,examples};})()',context)
 api.video.value=video
 if(stage!=='camera'){api.selected.value='a'.repeat(32);api.examples.value=[{id:'a'.repeat(32),url:'https://backup.example.invalid/video.mp4'}];video.src='https://backup.example.invalid/video.mp4'}
 return {api,pending,entered,calls,tracks,opened}
}
for(const stage of ['camera','play','open'])test(`close during ${stage} startup clears loading and rejects late open`,async()=>{
 const f=setup(stage),starting=f.api.start();await f.entered.promise
 assert.equal(f.api.loading.value,true);f.api.stop()
 assert.equal(f.api.loading.value,false,'stop must release its loading ownership before pending start finishes')
 assert.equal(f.api.running.value,false)
 f.pending.resolve(stage==='camera'?f.opened:stage==='open'?{ticket:'fixture-late-ticket',session:'a',source:'camera'}:undefined)
 await starting
 assert.equal(f.api.loading.value,false);assert.equal(f.api.running.value,false)
 if(stage==='camera')assert.equal(f.tracks.length,1)
 if(stage==='open')assert(f.calls.some(row=>row.action==='Close'&&row.payload.Ticket==='fixture-late-ticket'))
})
test('experience example selects approved video and never requests camera permission',async()=>{
 const f=setup('open');f.api.selected.value='camera'
 const starting=f.api.experienceExample();await f.entered.promise
 assert.equal(f.api.selected.value,'a'.repeat(32));assert(!f.calls.some(row=>row.action==='getUserMedia'))
 f.api.stop();f.pending.resolve({ticket:'fixture-late-example',session:'a',source:'a'.repeat(32)});await starting
 assert(f.calls.some(row=>row.action==='Close'&&row.payload.Ticket==='fixture-late-example'))
})
