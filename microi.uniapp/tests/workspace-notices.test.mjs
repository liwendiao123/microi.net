import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const source=fs.readFileSync(new URL('../src/pages/workspace/index.vue',import.meta.url),'utf8').split('<script>')[1].split('</script>')[0]
  .replace(/import[\s\S]*?from ['"][^'"]+['"]\r?\n/g,'').replace('export default','return')
const runtimeSource=fs.readFileSync(new URL('../src/tenants/xjy/runtime.js',import.meta.url),'utf8')
  .replace(/^import[^\n]+\n/gm,'').replace(/export (async )?function/g,'$1function').replace('export default','return')
const runtime=new Function(runtimeSource)()
function fixture(loader){
  const identity={Id:'first'}, timers=new Set()
  const component=new Function('themeMixin','tenantRuntime','callApiEngine','getUser','getToken','clearInterval',source)(
    {},{loadWorkspaceNotices:loader},()=>{},()=>identity,()=>identity.Id?'token':'',id=>timers.delete(id))
  const page={isLoggedIn:true,currentUser:identity,workspaceNotices:[],workspaceNoticesError:false,workspaceNoticesRequestId:0,workspaceNoticesLoading:false,workspaceNoticesTimer:null}
  for(const [key,method] of Object.entries(component.methods))page[key]=method.bind(page)
  return {page,identity,timers}
}
test('新提醒不依赖 AI 或消息 Tab，零待办不展示',async()=>{
  const notices=await runtime.loadWorkspaceNotices({callApiEngine:async()=>({Code:1,Data:{Value:3,Pending:2,Unassigned:1,MenuId:'authorized-menu'}})})
  assert.equal(notices[0].count,3);assert.equal(notices[0].menuId,'authorized-menu')
  assert.deepEqual(await runtime.loadWorkspaceNotices({callApiEngine:async()=>({Code:1,Data:{Value:0}})}),[])
})
test('提醒服务失败不能伪装为零待办',async()=>{
  await assert.rejects(()=>runtime.loadWorkspaceNotices({callApiEngine:async()=>({Code:0,Msg:'offline'})}),/offline/)
  const {page}=fixture(async()=>{throw Error('offline')});page.workspaceNotices=[{count:1}]
  await page.loadWorkspaceNotices();assert.equal(page.workspaceNotices[0].count,1);assert.equal(page.workspaceNoticesError,true)
})
test('账号切换后迟到的提醒不进入新帐号页面',async()=>{
  let resolve;const {page,identity}=fixture(()=>new Promise(r=>resolve=r))
  const pending=page.loadWorkspaceNotices();identity.Id='second';resolve([{count:8}]);await pending
  assert.deepEqual(page.workspaceNotices,[])
})
test('离开工作台取消轮询，并丢弃进行中的响应',async()=>{
  let resolve;const {page,timers}=fixture(()=>new Promise(r=>resolve=r));timers.add(7);page.workspaceNoticesTimer=7
  const pending=page.loadWorkspaceNotices();page.stopWorkspaceNotices();resolve([{count:1}]);await pending
  assert.equal(timers.size,0);assert.deepEqual(page.workspaceNotices,[]);assert.equal(page.workspaceNoticesLoading,false)
})
test('同一页面同时触发刷新只请求一次',async()=>{
  let resolve,calls=0;const {page}=fixture(()=>{calls++;return new Promise(r=>resolve=r)})
  const first=page.loadWorkspaceNotices();await page.loadWorkspaceNotices();assert.equal(calls,1)
  resolve([{count:1}]);await first;assert.equal(page.workspaceNotices[0].count,1)
})
