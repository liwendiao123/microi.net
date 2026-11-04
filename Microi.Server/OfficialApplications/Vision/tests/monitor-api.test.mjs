import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url),ts=require('typescript')
const compiled=ts.transpileModule(fs.readFileSync(new URL('../src/monitor-api.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
function api(fetch){
 const context={exports:{},fetch,location:{origin:'https://app.example.test'},require:name=>{
  if(name==='./microi')return {getMicroiContext:()=>({apiBase:'https://api.example.test',osClient:'tenant',token:'fixture'}),microiV8:{}}
  if(name==='./edge-origin.js')return {createEdgeRegistration:()=>({resolve:()=> 'https://node.example.test'})}
  if(name==='./relay-client')return {relayRequest:()=>{throw Error('Relay was not part of this direct fixture')}}
  throw Error(name)
 }};vm.runInNewContext(compiled,context);return context.exports
}
test('actual direct edge HTTP 429 retains typed status and exact path without credentials',async()=>{
 const a=api(async()=>new Response(JSON.stringify({detail:'忙碌，稍后重试'}),{status:429}));
 await assert.rejects(a.edgeRequest('registered','/detect'),e=>{
  assert.equal(e.name,'EdgeHttpError');assert.equal(e.status,429);assert.equal(e.path,'/detect');assert.equal(e.message,'忙碌，稍后重试');
  assert.equal(a.isEdgeHttpError(e,429,'/detect'),true);assert.equal(a.isEdgeHttpError(e,429,'/assets'),false);
  assert(!JSON.stringify(e).includes('fixture'));assert(!JSON.stringify(e).includes('node.example.test'));return true
 })
})
test('typed edge error keeps 403/500 distinct and rejects message-only or duck-typed Busy claims',async()=>{
 for(const status of [403,500]){const a=api(async()=>new Response('not-json',{status}));await assert.rejects(a.edgeRequest('registered','/detect'),e=>{
  assert.equal(e.status,status);assert.equal(a.isEdgeHttpError(e,429,'/detect'),false);assert.match(e.message,new RegExp(String(status)));return true
 })}
 const a=api();assert.equal(a.isEdgeHttpError(Error('视觉节点正在处理上一帧'),429,'/detect'),false)
 assert.equal(a.isEdgeHttpError({name:'EdgeHttpError',status:429,path:'/detect'},429,'/detect'),false)
})
test('successful edge JSON and unrelated network failures retain their existing behavior',async()=>{
 const good=api(async()=>new Response(JSON.stringify({valid:true})));assert.equal((await good.edgeRequest('registered','/detect')).valid,true)
 const failure=Error('fixture transport failed'),bad=api(async()=>{throw failure});await assert.rejects(bad.edgeRequest('registered','/detect'),e=>e===failure)
})
