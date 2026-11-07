// 运行实际App脚本生命周期，验证入口决策；不启动浏览器或伪造宿主会话。
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {shouldUsePublicTrial} from '../src/public-trial-client.js'
const app=fs.readFileSync(new URL('../src/App.vue',import.meta.url),'utf8')
const source=app.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1]
const script=ts.transpileModule(source.replace(/^import .*$/gm,''),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText.replace(/^export \{\};?$/gm,'')
function setup(embedded=false){
 let mounted;const calls=[],flow={state:{authenticated:false,loading:false},acceptHostContext:()=>false,initialize:async()=>calls.push('initialize'),expire:(_context,reason)=>calls.push(reason),revokeCaptcha(){}}
 const window={microApp:embedded?{addDataListener(){},removeDataListener(){}}:undefined,location:{hash:''},addEventListener(){},removeEventListener(){},setTimeout:()=>1,clearTimeout(){},matchMedia:()=>({addEventListener(){},removeEventListener(){}})}
 const api=vm.runInNewContext('(function(){'+script+';return {publicTrial,handleAuthExpired,enterWorkbench,refreshContext};})()',{ref:value=>({value}),computed:fn=>({get value(){return fn()}}),nextTick:async()=>{},watch(){},onMounted:fn=>mounted=fn,onUnmounted(){},useMicroiAuthentication:()=>flow,getMicroiContext:()=>({apiBase:'https://session.example.invalid',osClient:'iTdos',token:'',route:{}}),configureMicroiV8(){},createMicroiThemeStyles:()=>({}),routes:[{path:'/',isHome:true}],findRoute:()=>({}),normalizeRoutePath:value=>value,shouldUsePublicTrial,window})
 return {api,calls,mounted}
}
test('standalone starts public without probing cached credentials; workbench is an explicit authority action',async()=>{
 const f=setup();await f.mounted();assert.equal(f.api.publicTrial.value,true);assert.deepEqual(f.calls,[])
 await f.api.enterWorkbench();assert.equal(f.api.publicTrial.value,false);assert.deepEqual(f.calls,['initialize'])
})
test('embedded startup validates host session and preserves backend expiry reason',async()=>{
 const f=setup(true);await f.mounted();assert.equal(f.api.publicTrial.value,false);assert.deepEqual(f.calls,['initialize'])
 const reason={Code:1001,Msg:'宿主会话已撤销'};f.api.handleAuthExpired({detail:reason});assert.equal(f.calls.at(-1),reason)
})
