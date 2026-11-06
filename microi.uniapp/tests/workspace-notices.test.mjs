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
test('两类提醒独立统计，唯一报修直达任务且不触发弹窗',async()=>{
  const notices=await runtime.loadWorkspaceNotices({callApiEngine:async(key)=>({Code:1,Data:key==='xjy-repair-notices'
    ? {Value:1,Pending:1,Unassigned:0,MenuId:'tasks',TaskId:'repair/1'}
    : {Value:2,Pending:1,Unassigned:1,MenuId:'faults'}})})
  assert.deepEqual(notices.map(n=>[n.key,n.count]),[['device-fault',2],['customer-repair',1]])
  let route
  assert.equal(runtime.openWorkspaceNotice({notice:notices[1],navigateTo:o=>route=o.url}),true)
  assert.equal(route,'/pages/task/detail?id=repair%2F1')
  assert.equal(runtime.openWorkspaceNotice({notice:notices[0],navigateTo:()=>assert.fail()}),false)
})
test('报修多条时携带来源、待接单和全时间范围，不受默认本月筛选影响',()=>{
  let route
  runtime.openWorkspaceNotice({notice:{key:'customer-repair'},navigateTo:o=>route=o.url})
  const url=new URL(route,'https://fixture.invalid')
  assert.equal(url.searchParams.get('source'),'CustomerRepair')
  assert.equal(url.searchParams.get('period'),'all')
  assert.equal(url.searchParams.get('state'),'待接单')
})
test('一个来源失败保留该来源旧结果，另一个来源仍更新并显示重试状态',async()=>{
  const previousNotices=[{key:'device-fault',count:8}]
  const notices=await runtime.loadWorkspaceNotices({previousNotices,callApiEngine:async(key)=>{
    if(key==='xjy-iot-fault-action')throw Error('offline')
    return {Code:1,Data:{Value:1,MenuId:'tasks',TaskId:'task-1',Pending:1}}
  }})
  assert.equal(notices[0].count,8)
  assert.equal(notices[1].count,1)
  assert.equal(notices.hasErrors,true)
})
