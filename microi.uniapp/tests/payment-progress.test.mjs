import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { createHash } from 'node:crypto'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import { paymentValues, paymentForm, paymentRequestId } from '../src/tenants/xjy/payment-progress.mjs'

const read = path => fs.readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const source = read('tenants/xjy/api-engines/shouhoudd_payment_save.js')
const finishSource = read('tenants/xjy/api-engines/shouhoudd_finish.js')
const pageSource = read('pages/native/task-feedback.vue')
const clone = value => JSON.parse(JSON.stringify(value))
function fixture() {
  let db = { task: { Id:'task', TenantId:'merchant', TenantName:'商家', ShouhouRYID:'owner', Leixing:'收款', LeixingZ:10, Zhuangtai:'待服务', ZhuangtaiZ:2,
    ShouhouFY:'7465.00', Jieguo:'', JieguoTP:'[]', ShipinSC:'[]', YujiSKSJ:'2026-11-20', KaipiaoSJ:'', ShoukuanDZSJ:'', UpdateTime:'2026-11-17 16:00:00' }, logs:[] }
  const controls = { failLog:false, failTransport:false, loseResponse:false, failRead:false }
  let tick = 0
  const owner = { Id:'owner', Name:'工程师', TenantId:'merchant', Level:1 }
  function run(params, user = owner, finishing = false) {
    const tx = clone(db)
    const V8 = {
      Param: params, CurrentUser:user, OsClient:'xjy', EncryptHelper:{SHA256:value=>createHash('sha256').update(value).digest('hex')},
      DbTrans:{ FromSql(sql) { assert.match(sql,/FOR UPDATE/); return { AddInParameter(){return this}, First:()=>({Id:'task'}) } } },
      FormEngine:{
        GetFormData(table, query, transaction) {
          if(typeof table==='object'){transaction=query;query=table;table=query.FormEngineKey}
          assert.equal(transaction,V8.DbTrans)
          if(table==='Diy_ShouhouDD')return {Code:1,Data:tx.task}
          if(table==='Diy_ShouhouFlowLog'){const row=tx.logs.find(row=>row.Id===query.Id);return row?{Code:1,Data:row}:{Code:2}}
          throw new Error(table)
        },
        GetTableData(table,query,transaction){assert.equal(transaction,V8.DbTrans);assert.equal(table,'Diy_ShouhouFlowLog');assert.ok(query._PageSize<=5);return{Code:1,Data:tx.logs.slice().reverse().slice(0,5)}},
        UptFormData(table,row,transaction){assert.equal(transaction,V8.DbTrans);assert.equal(table,'Diy_ShouhouDD');Object.assign(tx.task,clone(row),{UpdateTime:`2026-11-17 16:00:${String(++tick).padStart(2,'0')}`});return{Code:1}},
        AddFormData(table,row,transaction){assert.equal(transaction,V8.DbTrans);if(controls.failLog)return{Code:0,Msg:'日志故障'};tx.logs.push({...clone(row),CreateTime:tx.task.UpdateTime});return{Code:1}}
      }
    }
    V8.ApiEngine={Run(key,args,transaction){assert.equal(key,'shouhoudd_payment_save');assert.equal(transaction,V8.DbTrans);return vm.runInNewContext(`(function(){${source}\n})()`,{V8:{...V8,Param:args}})}}
    const code=finishing?finishSource.slice(0,finishSource.indexOf('var typePolicyResult ='))+'\nreturn {Code:1};':source
    const result=vm.runInNewContext(`(function(){${code}\n})()`,{V8})||V8.Result
    if(Number(result.Code)===1)db=tx
    return clone(result)
  }
  const readProgress=()=>run({Id:'task',Action:'Read'}).Data
  function save(values,version=readProgress().Version,id=paymentRequestId(),user=owner){return run({Id:'task',Action:'Save',ExpectedVersion:version,RequestId:id,Values:values},user)}
  function page(draft=null) {
    const calls={toasts:[],submitted:0,drafts:[],requests:[]}
    let local=draft
    const descriptor=parse(pageSource).descriptor
    const script=descriptor.script.content.replace(/^import[^\n]+\n/gm,'').replace('export default','const component =')
    const component=vm.runInNewContext(`${script}\ncomponent`,{
      paymentValues,paymentForm,paymentRequestId,getUser:()=>owner,invalidateTask(){},themeMixin:{},V8:{},XjyTaskPaymentOrder:{},XjyTaskServiceDate:{},
      loadTask:async()=>({task:{...clone(db.task),type:'收款',result:db.task.Jieguo}}),loadTaskDevices:async()=>[],
      post:async(url,args)=>{calls.requests.push(args);if(controls.failTransport)throw new Error('网络失败');if(controls.failRead&&args.Action==='Read')throw new Error('读取失败');const result=run(args);if(controls.loseResponse){controls.loseResponse=false;throw new Error('响应丢失')}return result},
      readTaskDraft:()=>local,writeTaskDraft:(key,value)=>{local={...value,savedAt:Date.now()};calls.drafts.push(local);return local},removeTaskDraft:()=>{local=null},
      runTaskAction:async(action,task,values)=>{const result=run({Id:'task',...values},owner,true);if(result.Code!==1)throw new Error(result.Msg);calls.submitted++;db.task.ZhuangtaiZ=11},
      uni:{showToast:value=>calls.toasts.push(value),showModal:args=>args.success({confirm:true}),showLoading(){},hideLoading(){}},setTimeout(){}
    })
    const instance={...component.data(),taskId:'task',taskType:'收款'}
    Object.entries(component.methods).forEach(([key,method])=>{instance[key]=method.bind(instance)})
    Object.entries(component.computed).forEach(([key,getter])=>Object.defineProperty(instance,key,{get:()=>getter.call(instance)}))
    instance.prepareTaskFileContexts=async()=>{}
    return {page:instance,calls,local:()=>local}
  }
  return {run,save,readProgress,page,controls,owner,get db(){return db}}
}

test('多次保存及清除本机后仍读到服务器内容，任务保持待服务并保留历史',()=>{
  const f=fixture();let version=f.readProgress().Version
  for(const content of ['首次拜访，财务未付款','第二次联系，预计周五付款']){const r=f.save({Jieguo:content},version);assert.equal(r.Code,1);version=r.Data.Version}
  assert.equal(f.readProgress().Values.Jieguo,'第二次联系，预计周五付款');assert.equal(f.db.logs.length,2)
  assert.equal(f.db.task.ZhuangtaiZ,2);assert.equal(f.db.task.FinishTime,undefined)
  assert.deepEqual(f.readProgress().History.map(row=>row.Values.Jieguo),['第二次联系，预计周五付款','首次拜访，财务未付款'])
})
test('重复请求编号返回已提交回执，不重复记录；新内容不得复用旧编号',()=>{
  const f=fixture(),version=f.readProgress().Version,id=paymentRequestId()
  assert.equal(f.save({Jieguo:'已拜访'},version,id).Code,1);assert.equal(f.save({Jieguo:'已拜访'},version,id).Code,1)
  assert.equal(f.db.logs.length,1);assert.equal(f.save({Jieguo:'其他内容'},version,id).Code,0)
})
test('两个页面持有旧版本时拒绝覆盖，包括相同秒内的更新',()=>{
  const f=fixture(),version=f.readProgress().Version
  f.save({Jieguo:'新内容'},version);assert.equal(f.save({Jieguo:'旧内容'},version).Data.Reason,'Conflict');assert.equal(f.db.task.Jieguo,'新内容')
})
test('日志失败回滚任务字段，金额支持精确字符串和日期清空',()=>{
  const f=fixture();f.controls.failLog=true;assert.equal(f.save({Jieguo:'不应保存'}).Code,0);assert.equal(f.db.task.Jieguo,'')
  f.controls.failLog=false;assert.equal(f.save({ShouhouFY:'9999999999999999.99',YujiSKSJ:'',JieguoTP:'[{"Path":"/file/invoice.jpg"}]'}).Code,1)
  assert.equal(f.db.task.ShouhouFY,'9999999999999999.99');assert.equal(f.db.task.YujiSKSJ,'')
})
for(const values of [{ZhuangtaiZ:'11'},{ShouhouRYID:'attacker'},{ShouhouFY:'-1'},{ShouhouFY:'1.234'},{ShouhouFY:'1e3'},{YujiSKSJ:'2026-02-30'},{Jieguo:'x'.repeat(1501)},{JieguoTP:'{}'},{ShipinSC:'[{"Path":"javascript:bad"}]'}])test(`拒绝无效字段和值 ${JSON.stringify(values).slice(0,70)}`,()=>{const f=fixture();assert.equal(f.save(values).Code,0);assert.equal(f.db.logs.length,0)})
for(const user of [{Id:'stranger',TenantId:'merchant',Level:1},{Id:'owner',TenantId:'other',Level:999},null])test(`拒绝越权 ${JSON.stringify(user)}`,()=>{const f=fixture();assert.equal(f.save({Jieguo:'越权'},f.readProgress().Version,paymentRequestId(),user).Code,0)})
test('完成任务只读且不能暂存，非收款任务不可调用；外层未知字段不能透传',()=>{
  const f=fixture();f.db.task.ZhuangtaiZ=11;assert.equal(f.readProgress().CanEdit,false);assert.equal(f.save({Jieguo:'错误'}).Data.Reason,'StateChanged')
  f.db.task.Leixing='维修';assert.equal(f.run({Id:'task',Action:'Read'}).Code,0)
  assert.equal(f.run({Id:'task',Action:'Read',sql:'DROP TABLE x'}).Code,0)
})
test('最终完成接口在原事务中拒绝旧版本，新版本通过，旧客户端入口保留',()=>{
  const f=fixture(),old=f.readProgress().Version;f.save({Jieguo:'已更新'})
  assert.equal(f.run({Id:'task',PaymentProgressVersion:old},f.owner,true).Data.Reason,'Conflict')
  assert.equal(f.run({Id:'task',PaymentProgressVersion:f.readProgress().Version},f.owner,true).Code,1)
  assert.equal(f.run({Id:'task'},f.owner,true).Code,1)
})
test('收款页面模板可编译，服务器保存和最终提交分开，放弃恢复最近服务器内容',async()=>{
  const f=fixture(),p=f.page();await p.page.loadData();p.page.form.result='初次上门未收到款'
  assert.equal(await p.page.savePageProgress(),true);assert.equal(f.db.task.ZhuangtaiZ,2);assert.equal(p.calls.submitted,0)
  const next=f.page();await next.page.loadData();assert.equal(next.page.form.result,'初次上门未收到款')
  next.page.form.result='未保存';next.page.discardDraft();assert.equal(next.page.form.result,'初次上门未收到款')
  await next.page.submit();assert.equal(next.calls.submitted,1);assert.equal(f.db.task.ZhuangtaiZ,11)
  const {descriptor}=parse(pageSource);assert.deepEqual(compileTemplate({source:descriptor.template.content,filename:'task-feedback.vue',id:'payment-progress'}).errors,[])
})
test('读取失败禁止保存和提交；跨账号或旧版本本机草稿不得覆盖服务器',async()=>{
  const f=fixture();f.controls.failRead=true;const p=f.page();await p.page.loadData();assert.equal(await p.page.savePageProgress(),false);await p.page.submit();assert.equal(p.calls.submitted,0)
  f.controls.failRead=false;f.save({Jieguo:'服务器新内容'});const old=f.page({savedAt:1,form:{result:'本机旧内容'},paymentVersion:'old',paymentOwner:'owner:merchant'})
  await old.page.loadData();assert.equal(old.page.form.result,'服务器新内容');assert.ok(old.page.paymentLocalDraft)
  const other=f.page({savedAt:1,form:{result:'其他账号'},paymentOwner:'other:merchant'});await other.page.loadData();assert.equal(other.page.paymentLocalDraft,null)
})
test('响应丢失后恢复原请求编号重试，留痕一次；附件处理中不提交',async()=>{
  const f=fixture(),p=f.page();await p.page.loadData();p.page.form.result='已联系财务';f.controls.loseResponse=true
  assert.equal(await p.page.savePageProgress(),false);assert.equal(f.db.logs.length,1);const id=p.page.paymentPending.RequestId
  assert.equal(await p.page.savePageProgress(),true);assert.equal(p.calls.requests.filter(r=>r.RequestId===id).length,2);assert.equal(f.db.logs.length,1)
  p.page.paymentUploadStates.photos={pendingCount:1};assert.equal(await p.page.savePageProgress(),false);await p.page.submit();assert.equal(p.calls.submitted,0)
})
