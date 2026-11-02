import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
const code=fs.readFileSync(new URL('../resources/xjy/proposal-pdf/platform-export.v8.js',import.meta.url),'utf8')
const config=JSON.parse(fs.readFileSync(new URL('../resources/xjy/proposal-pdf/platform-buttons.json',import.meta.url),'utf8'))
const pdf={StatusCode:200,Content:JSON.stringify({Code:1,Data:{FileName:'方案.pdf',FileByteBase64:Buffer.from('%PDF-1.4\nfile').toString('base64')}})}
function harness(responses,{mode='View',id='p1'}={}){
  const calls={requests:[],tips:[],downloads:[],removed:0,released:[],delays:[]},self={}
  const V8={Form:{Id:id,UnsavedPrice:9},FormMode:mode,Tips:(m,ok)=>calls.tips.push({m,ok}),Http:{PostResponse:async p=>{calls.requests.push(p);return responses.shift()}}}
  const env={V8,self,Date,Promise,Error,Blob,Uint8Array,atob,
    URL:{createObjectURL:blob=>{assert.equal(blob.type,'application/pdf');return 'blob:pdf'},revokeObjectURL:u=>calls.released.push(u)},
    document:{body:{appendChild(){}},createElement:()=>({click(){calls.downloads.push(this.download)},remove(){calls.removed++}})},
    setTimeout:(f,delay)=>{calls.delays.push(delay);f()}}
  const context=vm.createContext(env)
  return {calls,self,V8,execute:()=>vm.runInContext(`(async function(){${code}\n})()`,context)}
}
test('平台表单和列表按钮只对已保存记录展示',()=>{
  for(const [mode,id,visible] of [['Add','new-id',false],['View','',false],['View','p1',true],['Edit','p1',true]]){
    const V8={Form:{Id:id},FormMode:mode};vm.runInNewContext(config.V8CodeShow,{V8});assert.equal(V8.Result,visible)
  }
})
test('平台入口带唯一方案 ID 走认证 HTTP facade，下载后回收资源，不修改表单',async()=>{
  const h=harness([pdf],{mode:'Edit'});await h.execute()
  assert.equal(h.calls.requests.length,1)
  const request=h.calls.requests[0];assert.equal(request.Url,'/apiengine/xjy_export_proposal_pdf')
  assert.equal(JSON.stringify(request.PostParam),' {"ProposalId":"p1"}'.trim());assert.equal(request.ParamType,'json')
  assert.ok(request.Timeout<=120&&request.Timeout>0);assert.equal(request.Headers,undefined)
  assert.deepEqual(h.V8.Form,{Id:'p1',UnsavedPrice:9});assert.deepEqual(h.calls.downloads,['方案.pdf']);assert.equal(h.calls.removed,1)
  assert.deepEqual(h.calls.released,['blob:pdf']);assert.equal(h.self.__xjyProposalPdfExporting,false)
  assert.match(h.calls.tips[0].m,/已保存/)
})
test('平台遇网关失败有限重试，持续失败、业务错误、非法 PDF 均不下载',async()=>{
  const recover=harness([{StatusCode:502},pdf]);await recover.execute();assert.equal(recover.calls.requests.length,2);assert.equal(recover.calls.downloads.length,1)
  const cases=[
    [{StatusCode:502},{StatusCode:503},{StatusCode:504}],
    [{StatusCode:200,Content:JSON.stringify({Code:0,Msg:'无权查看方案'})}],
    [{StatusCode:200,Content:JSON.stringify({Code:1001,Msg:'登录已过期'})}],
    [{StatusCode:200,Content:'<html>bad</html>'}],
    [{StatusCode:200,Content:JSON.stringify({Code:1,Data:{FileByteBase64:Buffer.from('not pdf').toString('base64')}})}]
  ]
  for (const responses of cases){const expected=responses.length,h=harness(responses);await h.execute();assert.equal(h.calls.requests.length,expected);assert.equal(h.calls.downloads.length,0);assert.equal(h.calls.tips.at(-1).ok,false);assert.equal(h.self.__xjyProposalPdfExporting,false)}
})
test('新增未保存不请求，生成期间重复点击不创建第二次导出',async()=>{
  const added=harness([],{mode:'Add'});await added.execute();assert.equal(added.calls.requests.length,0)
  const h=harness([]);let resolve;h.V8.Http.PostResponse=p=>{h.calls.requests.push(p);return new Promise(r=>{resolve=r})}
  const pending=h.execute();await h.execute();assert.equal(h.calls.requests.length,1);resolve(pdf);await pending;assert.equal(h.calls.downloads.length,1)
})
