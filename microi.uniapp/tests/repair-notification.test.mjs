import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {submit} from './repair-installation-contact.test.mjs'

const source=fs.readFileSync(new URL('../src/tenants/xjy/api-engines/xjy-repair-notify-runtime.js',import.meta.url),'utf8')
function fixture(options={}) {
  const service={Id:'engineer',Name:'工程师',Account:'engineer',State:1,TenantId:'merchant',RoleIds:'["service-role"]',Level:1}
  const support={Id:'support',Name:'客服',Account:'support',State:1,TenantId:'merchant',RoleIds:'["support-role"]',Level:1}
  const manager={Id:'manager',Name:'调度',Account:'manager',State:1,TenantId:'merchant',RoleIds:'["manager-role"]',Level:998}
  const users=options.users||[service,support,manager]
  const task={Id:'task-1',TaskSource:'CustomerRepair',TenantId:'merchant',KehuID:'customer',DingdanID:'order',ZhuangtaiZ:1,ShouhouRYID:'engineer',HouxuFZRID:'support',...options.task}
  const customer={Id:'customer',TenantId:'merchant',ShouhouRYID:'engineer',ZhuanshuKFID:'support',...options.customer}
  const order={Id:'order',KehuID:'customer',TenantId:'merchant',ShouhouRYID:'engineer',ZhaunshuKFID:'support',...options.order}
  const outbox={Id:'task-1',TaskId:'task-1',TenantId:'merchant',State:'Pending',Signature:'',NextAttemptAt:'2026-11-06 10:00:00',RetryCount:0,...options.outbox}
  const policy={Id:'policy',Key:'xjy_repair_submitted',IsEnable:1,Receivers:'[]',ReceiversRoles:'[]',...options.policy}
  const delivery={Id:'delivery',IsEnable:1,Type:'["平台内部"]',Receivers:'[]',ReceiversRoles:'[]',...options.delivery}
  const grants=options.grants||[
    {RoleId:'service-role',Name:'售后工程师',Permission:'["Read","接单"]'},
    {RoleId:'support-role',Name:'客服',Permission:'["Read","商家验收通过"]'},
    {RoleId:'manager-role',Name:'客服主管',Permission:'["Read","指派"]'}]
  const logs=[],notifications=[],writes=[],queries=[]
  const V8={Param:{Action:'Process',Id:'task-1',...options.param},InvokeType:options.invokeType||'Server',CurrentUser:{Id:options.actor||'engineer'},
    EncryptHelper:{Sha256Hex:s=>createHash('sha256').update(s).digest('hex')},
    DbTrans:{FromSql(sql){const params={};return {AddInParameter(k,v){params[k]=v;return this},
      First(){return sql.includes('diy_xjy_repair_notice')?outbox:null},
      ToArray(){if(sql.includes('sys_rolelimit'))return grants;if(sql.includes('FROM sys_user'))return users.filter(u=>u.TenantId===params['@tenant']&&u.State===1);return []}}}},
    FormEngine:{
      GetFormData(table,param){let data=table==='Diy_ShouhouDD'?task:table==='Diy_Kehu'?customer:table==='Diy_Dingdan'?order:table==='sys_user'?users.find(u=>u.Id===param.Id):table==='mic_msgset'?(param._Where[0][2]==='xjy_repair_submitted'?policy:delivery):null;return data?{Code:1,Data:data}:{Code:2}},
      GetTableData(table,param){queries.push({table,param});return {Code:1,Data:table==='sys_user'?users.filter(u=>param._Where[0][2].includes(u.Id)&&u.TenantId===task.TenantId&&u.State===1):table==='mic_msg_event_log'?logs:[],DataCount:0}},
      UptFormData(table,row){writes.push({table,row});if(table==='diy_xjy_repair_notice')Object.assign(outbox,row);if(table==='mic_msg_event_log')Object.assign(logs.find(l=>l.Id===row.Id),row);return {Code:1}}
    },
    ApiEngine:{Run(key,param){
      assert.equal(key,'msg_event');notifications.push(param);for(const id of param.ReceiverUserIds)if(!logs.some(l=>l.ReceiverUserId===id&&l.EventId===param.EventId))logs.push({Id:`log-${id}`,ReceiverUserId:id,EventId:param.EventId,IsSuccess:options.failedDelivery?0:1});return {Code:1}
    }},
    Notification:{Send(param){notifications.push(param);return {Code:options.failedDelivery?0:1}}}
  }
  V8.ModuleEngine={GetTableData:()=>assert.fail('范围接口不应嵌套查询任务数据')}
  function run(param={}){V8.Param={Action:'Process',Id:'task-1',...param};return new Function('V8','DateNow','DateAdd',source)(V8,()=> '2026-11-06 10:00:00',()=> '2026-11-06 10:01:00')}
  return {run,V8,task,outbox,notifications,writes,logs,queries}
}
test('新报修同时通知工程师和客服；同一消费重放不重复通知',()=>{
  const f=fixture();assert.equal(f.run().Code,1)
  assert.deepEqual(f.notifications[0].ReceiverUserIds,['engineer','support'])
  assert.equal(f.outbox.State,'Done');assert.equal(f.run().Code,1);assert.equal(f.notifications.length,1)
  assert.equal(f.notifications[0].Payload.TaskId,'task-1')
})
test('同人担任工程师和客服只收到一条，客服查看消息不修改任务状态',()=>{
  const f=fixture({task:{HouxuFZRID:'engineer'}});f.run()
  assert.deepEqual(f.notifications[0].ReceiverUserIds,['engineer'])
  assert.equal(f.writes.some(w=>w.table==='Diy_ShouhouDD'),false)
})
test('无有效工程师时知会客服及有派单权人员，配置用户仍须具备数据权限',()=>{
  const f=fixture({task:{ShouhouRYID:''}});f.run()
  assert.deepEqual(f.notifications[0].ReceiverUserIds,['manager','support'])
  assert.equal(f.notifications[0].Title,'客户报修待分派')
})
test('合同工程师停用时回退客户工程师，客服独立解析',()=>{
  const f=fixture({order:{ShouhouRYID:'disabled'},param:{}})
  const r=f.run({Action:'Resolve',Row:f.task})
  assert.equal(r.Data.ShouhouRYID,'engineer');assert.equal(r.Data.HouxuFZRID,'support')
})
test('额外接收人员按当前商家、有效角色和真实任务读取范围过滤',()=>{
  const f=fixture({policy:{Receivers:'["outside","reader","manager"]'},users:[
    {Id:'engineer',Account:'engineer',State:1,TenantId:'merchant',RoleIds:'["service-role"]'},
    {Id:'outside',State:1,TenantId:'other',RoleIds:'["manager-role"]'},
    {Id:'reader',Account:'unrelated',State:1,TenantId:'merchant',RoleIds:'["service-role"]'},
    {Id:'manager',Account:'manager',State:1,TenantId:'merchant',Level:998,RoleIds:'["manager-role"]'}]})
  f.run();assert.deepEqual(f.notifications[0].ReceiverUserIds,['engineer','manager'])
})
test('接单不重复通知，转派后新负责人收到稳定的新事件',()=>{
  const f=fixture();f.run();const event=f.notifications[0].EventId
  f.task.ZhuangtaiZ=2;f.run();assert.equal(f.notifications.length,1)
  f.task.ShouhouRYID='manager';f.outbox.NextAttemptAt='';f.run()
  assert.notEqual(f.notifications[1].EventId,event)
  f.task.ShouhouRYID='engineer';f.outbox.NextAttemptAt='';f.run()
  assert.notEqual(f.notifications[2].EventId,event)
  assert.notEqual(f.notifications[2].EventId,f.notifications[1].EventId)
})
test('角色名称相似不扩大总经理数据范围，只有现有菜单授权范围生效',()=>{
  const f=fixture({policy:{Receivers:'["custom"]'},users:[{Id:'custom',Account:'custom',State:1,TenantId:'merchant',RoleIds:'["custom-role"]',Level:1}],grants:[{RoleId:'custom-role',Name:'分组总经理',Permission:'["Read","指派"]'}]})
  f.run();assert.equal(f.notifications.length,0);assert.equal(f.outbox.State,'Retry')
})
test('相同请求号配不同内容被拒绝，不能覆盖原任务',()=>{
  const r=submit({RequestId:'repair-fixture-changed',Neirong:'已变化'},{FormEngine:{GetFormData(table){if(typeof table==='object')return {Code:1,Data:table.FormEngineKey==='Diy_KehuSB'?{Id:'device-1',KehuID:'customer-1',KehuZHID:'user-1'}:{Id:'customer-1'}};return {Code:1,Data:{Id:'original',RepairRequestHash:'different'}}},AddFormData(){assert.fail('不应写入')}}})
  assert.equal(r.result.Code,0);assert.match(r.result.Msg,/不一致/)
})
test('取消、完成、其他来源维修均不通知；HTTP不能进入内部运行时',()=>{
  for(const task of [{ZhuangtaiZ:5},{ZhuangtaiZ:9},{TaskSource:'IoTFault'}]){const f=fixture({task});f.run();assert.equal(f.notifications.length,0)}
  const f=fixture({invokeType:'Client'});assert.equal(f.run({Action:'Tick'}).Code,0);assert.equal(f.notifications.length,0)
})
test('投递失败保留原事件与接收人并重试，不伪装成功',()=>{
  const f=fixture({failedDelivery:true});f.run();assert.equal(f.outbox.State,'Retry')
  const id=f.notifications[0].EventId;f.outbox.NextAttemptAt='';f.run()
  assert.equal(f.notifications.findLast(n=>n.ReceiverUserIds).EventId,id)
  assert.equal(f.outbox.RetryCount,2)
})
test('内部投递规则被配置跨商家额外人员时失败关闭',()=>{
  const f=fixture({delivery:{Receivers:'["someone"]'}});f.run()
  assert.equal(f.notifications.length,0);assert.equal(f.outbox.State,'Retry')
})
test('提醒范围按数据库中的有效商家用户和任务菜单权限计算，不嵌套读取任务',()=>{
  const f=fixture();const r=f.run({Action:'Metrics'})
  assert.equal(r.Code,1)
  assert.deepEqual(r.Data,{QueryRequired:true,MenuId:'aab7df97-4009-4d9f-89f7-ed30e5eba3fb',AllAuthorized:false,ActorId:'engineer',TenantId:'merchant'})
  assert.equal(f.queries.some(q=>q.table==='Diy_ShouhouDD'),false)
  assert.equal(f.writes.length,0);assert.equal(f.notifications.length,0)
})

test('报修计数只用宿主认证身份，不接受请求身份或数据库人员行替代',()=>{
  const f=fixture()
  const r=f.run({Action:'Metrics',_CurrentUser:{Id:'manager',Level:9999},CurrentUser:{Id:'manager'}})
  assert.equal(r.Code,1)
  assert.equal(r.Data.ActorId,'engineer')
  assert.equal(r.Data.AllAuthorized,false)
  assert.equal(f.writes.length,0);assert.equal(f.notifications.length,0)
})

test('无真实任务读取权时不返回模块查询范围',()=>{
  const f=fixture({grants:[]})
  assert.equal(f.run({Action:'Metrics'}).Data.QueryRequired,undefined)
  assert.equal(f.writes.length,0);assert.equal(f.notifications.length,0)
})
test('同一报修请求重放返回原任务，不登记第二次通知',()=>{
  const key='repair-fixture-request',first=submit({RequestId:key})
  let writes=0
  const r=submit({RequestId:key},{FormEngine:{
    GetFormData(table){if(typeof table==='object')return {Code:1,Data:table.FormEngineKey==='Diy_KehuSB'?{Id:'device-1',KehuID:'customer-1',TenantId:'tenant-1',KehuZHID:'user-1',DingdanID:'order-1'}:{Id:'customer-1',LianxiR:'普通客户联系人',LianxiDH:'13800000000'}};return {Code:1,Data:{Id:'original',RepairRequestHash:first.task.RepairRequestHash}}},
    AddFormData(){writes++;return {Code:1}}}})
  assert.equal(r.result.Data.TaskId,'original');assert.equal(writes,0)
})
test('同设备未结束维修返回已有任务，不静默丢失本次问题或再次创建',()=>{
  let writes=0
  const r=submit({},{DbTrans:{FromSql:sql=>({AddInParameter(){return this},First:()=>({Id:sql.includes('FROM Diy_KehuSB')?'device-1':'existing'})})},FormEngine:{GetFormData(table){if(typeof table==='object')return {Code:1,Data:table.FormEngineKey==='Diy_KehuSB'?{Id:'device-1',KehuID:'customer-1',KehuZHID:'user-1'}:{Id:'customer-1'}};return {Code:1,Data:{Id:'existing'}}},AddFormData(){writes++;return {Code:1}}}})
  assert.equal(r.result.Code,0);assert.equal(r.result.Data.ExistingTaskId,'existing');assert.equal(writes,0)
})
test('设备明细关联的维修也阻止重复创建，无读取权限时不泄露任务编号',()=>{
  let checkedChildren=false
  const r=submit({},{DbTrans:{FromSql:sql=>({AddInParameter(){return this},First(){if(sql.includes('FROM Diy_KehuSB'))return {Id:'device-1'};checkedChildren=sql.includes('diy_shouhousp');return {Id:'hidden-task'}}})},FormEngine:{GetFormData(table){if(typeof table==='object')return {Code:1,Data:table.FormEngineKey==='Diy_KehuSB'?{Id:'device-1',KehuID:'customer-1',KehuZHID:'user-1'}:{Id:'customer-1'}};return {Code:2}},AddFormData(){assert.fail('不应创建第二张维修任务')}}})
  assert.equal(checkedChildren,true);assert.equal(r.result.Code,0);assert.equal(r.result.Data.ExistingTaskId,undefined)
})
