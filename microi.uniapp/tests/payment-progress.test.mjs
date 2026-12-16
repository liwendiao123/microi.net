import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { createHash } from 'node:crypto'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import { paymentValues, paymentForm, paymentRequestId } from '../src/pages/native/utils/payment-progress.mjs'

const read = path => fs.readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const source = read('tenants/xjy/api-engines/shouhoudd_payment_save.js')
const finishSource = read('tenants/xjy/api-engines/shouhoudd_finish.js')
const pageSource = read('pages/native/task-feedback.vue')
const clone = value => JSON.parse(JSON.stringify(value))
function fixture() {
  let db = { task: { Id:'task', TenantId:'merchant', TenantName:'商家', ShouhouRYID:'owner', Leixing:'收款', LeixingZ:10, Zhuangtai:'待服务', ZhuangtaiZ:2,
    ShouhouFY:'7465.00', Jieguo:'', JieguoTP:'[]', ShipinSC:'[]', YujiSKSJ:'2026-11-20', KaipiaoSJ:'', ShoukuanDZSJ:'', UpdateTime:'2026-11-17 16:00:00' }, logs:[] }
  const controls = { failLog:false, failTransport:false, loseResponse:false, failRead:false, sameSecond:false, modalMode:'confirm', failFinish:false }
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
        GetTableData(table,query,transaction){assert.equal(transaction,V8.DbTrans);assert.equal(table,'Diy_ShouhouFlowLog');assert.ok(query._PageSize<=1000);const rows=tx.logs.filter(row=>row.TaskId===query._Where[0][2]).sort((a,b)=>String(a.CreateTime).localeCompare(String(b.CreateTime))||String(a.Id).localeCompare(String(b.Id)));if(query._OrderByType==='DESC')rows.reverse();const start=((query._PageIndex||1)-1)*query._PageSize;return{Code:1,Data:rows.slice(start,start+query._PageSize),DataCount:rows.length}},
        UptFormData(table,row,transaction){assert.equal(transaction,V8.DbTrans);assert.equal(table,'Diy_ShouhouDD');Object.assign(tx.task,clone(row),{UpdateTime:`2026-11-17 16:00:${String(controls.sameSecond?0:++tick).padStart(2,'0')}`});return{Code:1}},
        AddFormData(table,row,transaction){assert.equal(transaction,V8.DbTrans);if(controls.failLog)return{Code:0,Msg:'日志故障'};tx.logs.push({...clone(row),CreateTime:row.CreateTime||tx.task.UpdateTime});return{Code:1}}
      }
    }
    const DateNow=()=>`2026-11-18 09:00:${String(controls.sameSecond?0:tick+1).padStart(2,'0')}`
    V8.ApiEngine={Run(key,args,transaction){assert.equal(key,'shouhoudd_payment_save');assert.equal(transaction,V8.DbTrans);return vm.runInNewContext(`(function(){${source}\n})()`,{V8:{...V8,Param:args},DateNow})}}
    const code=finishing?finishSource.slice(0,finishSource.indexOf('var typePolicyResult ='))+'\nreturn {Code:1};':source
    const result=vm.runInNewContext(`(function(){${code}\n})()`,{V8,DateNow})||V8.Result
    if(Number(result.Code)===1)db=tx
    return clone(result)
  }
  const readProgress=()=>run({Id:'task',Action:'Read'}).Data
  function save(values,version=readProgress().Version,id=paymentRequestId(),user=owner){return run({Id:'task',Action:'Save',ExpectedVersion:version,RequestId:id,Values:values},user)}
  function page(draft=null) {
    const calls={toasts:[],submitted:0,drafts:[],requests:[],modals:[],finishes:[],feedback:[]}
    let local=draft
    const descriptor=parse(pageSource).descriptor
    const script=descriptor.script.content.replace(/^import[^\n]+\n/gm,'').replace('export default','const component =')
    const component=vm.runInNewContext(`${script}\ncomponent`,{
      paymentValues,paymentForm,paymentRequestId,getUser:()=>owner,invalidateTask(){},themeMixin:{},V8:{},XjyTaskPaymentOrder:{},XjyTaskServiceDate:{},
      loadTask:async()=>({task:{...clone(db.task),type:'收款',result:db.task.Jieguo}}),loadTaskDevices:async()=>[],
      post:async(url,args)=>{calls.requests.push(args);if(controls.failTransport)throw new Error('网络失败');if(controls.failRead&&args.Action==='Read')throw new Error('读取失败');const result=run(args);if(controls.loseResponse){controls.loseResponse=false;throw new Error('响应丢失')}return result},
      readTaskDraft:()=>local,writeTaskDraft:(key,value)=>{local={...value,savedAt:Date.now()};calls.drafts.push(local);return local},removeTaskDraft:()=>{local=null},
      runTaskAction:async(action,task,values)=>{calls.finishes.push(clone(values));if(controls.failFinish)throw new Error('验收提交失败');const result=run({Id:'task',...values},owner,true);if(result.Code!==1)throw new Error(result.Msg);calls.submitted++;db.task.ZhuangtaiZ=11},
      // 按小程序原生约束校验按钮字数，不能用 H5 无条件确认掩盖平台参数错误。
      uni:{showToast(value){calls.toasts.push(value);calls.feedback.push(value.title)},showModal:args=>{
        calls.modals.push(args)
        if(String(args.confirmText||'确定').length>4){args.fail?.({errMsg:'showModal:fail confirmText length should not be larger than 4'});return}
        if(controls.modalMode==='throw')throw new Error('原生弹窗异常')
        if(controls.modalMode==='fail'){args.fail?.({errMsg:'showModal:fail unavailable'});return}
        if(controls.modalMode!=='pending')args.success({confirm:controls.modalMode!=='cancel'})
      },showLoading(){calls.feedback.push('loading')},hideLoading(){calls.feedback.push('hideLoading')}},setTimeout(){}
    })
    const instance={...component.data(),taskId:'task',taskType:'收款'}
    Object.entries(component.methods).forEach(([key,method])=>{instance[key]=method.bind(instance)})
    Object.entries(component.computed).forEach(([key,getter])=>Object.defineProperty(instance,key,{get:()=>getter.call(instance)}))
    instance.prepareTaskFileContexts=async()=>{}
    return {page:instance,calls,local:()=>local}
  }
  return {run,save,readProgress,page,controls,owner,get db(){return db}}
}

test('结果汇总完整时间顺序的跟进，旧累计快照去重，空暂存也能修复存量汇总',()=>{
  const f=fixture()
  f.save({Jieguo:'1.首次联系'});f.save({KaipiaoSJ:'2026-11-18'})
  f.save({Jieguo:'1.首次联系；\n2.二次沟通'});f.save({YujiSKSJ:'2026-11-26'})
  const save=Text=>f.run({Id:'task',Action:'Save',ExpectedVersion:f.readProgress().Version,RequestId:paymentRequestId(),Values:{},Followup:{Text,CorrectsId:''}})
  assert.equal(save('3.本次追款').Code,1)
  const lines=f.db.task.Jieguo.split('\n');assert.equal(lines.length,3)
  assert.match(lines[0],/^1\. \[2026-11-18 09:00:01\] 首次联系/)
  assert.match(lines[1],/^2\. \[2026-11-18 09:00:03\] 二次沟通/)
  assert.match(lines[2],/^3\. \[2026-11-18 09:00:05\] 本次追款/)
  f.db.task.Jieguo='3.本次追款'
  assert.equal(save('').Code,1);assert.equal(f.db.task.Jieguo,lines.join('\n'))
})

test('结果汇总超过五条和1500字后仍可保存日期、追加、更正并最终提交',async()=>{
  const f=fixture(),p=f.page();await p.page.loadData()
  for(let i=0;i<8;i++){p.page.paymentFollowupText=`第${i}次联系：`+'进展'.repeat(100);assert.equal(await p.page.savePaymentProgress(),true)}
  assert.ok(f.db.task.Jieguo.length>1500);assert.equal(f.db.task.Jieguo.split('\n').length,8)
  p.page.form.invoiceDate='2026-11-19';assert.equal(await p.page.savePaymentProgress(),true)
  const original=p.page.paymentEntries[0];await p.page.startPaymentCorrection(original);p.page.paymentFollowupText='财务确认下周付款'
  assert.equal(await p.page.savePaymentProgress(),true)
  assert.equal(f.db.task.Jieguo.split('\n').length,8)
  assert.match(f.db.task.Jieguo,/8\. .*财务确认下周付款/)
  await p.page.submit();assert.equal(p.calls.submitted,1)
})

test('完整汇总遇到损坏或超出读取边界的历史时失败回滚，不覆盖已有结果',()=>{
  for(const count of [1,1001]){
    const f=fixture();f.db.task.Jieguo='需要保护的原结果'
    f.db.logs=Array.from({length:count},(_,i)=>({Id:`history-${i}`,TaskId:'task',ActionKey:'paymentProgressSaved',CreateTime:'2026-11-17 08:00:00',ContextJson:count===1?'broken':JSON.stringify({SchemaVersion:2,Followup:{Text:`记录${i}`,Sequence:i+1}})}))
    const result=f.run({Id:'task',Action:'Save',ExpectedVersion:f.readProgress().Version,RequestId:paymentRequestId(),Values:{},Followup:{Text:'不能覆盖原结果'}})
    assert.equal(result.Code,0);assert.equal(f.db.task.Jieguo,'需要保护的原结果');assert.equal(f.db.logs.length,count)
  }
})

test('跟进正文中的日期和小数不能被当作序号删除',()=>{
  const f=fixture()
  for(const Text of ['2026.11.18 联系客户','1.5万元尚未到账'])assert.equal(f.run({Id:'task',Action:'Save',ExpectedVersion:f.readProgress().Version,RequestId:paymentRequestId(),Values:{},Followup:{Text}}).Code,1)
  assert.match(f.db.task.Jieguo,/2026\.11\.18 联系客户/);assert.match(f.db.task.Jieguo,/1\.5万元尚未到账/)
})

test('独立跟进保存带时间和人员，同秒同文仍有独立版本，重试不重复',()=>{
  const f=fixture();f.controls.sameSecond=true
  const request={Id:'task',Action:'Save',ExpectedVersion:f.readProgress().Version,RequestId:paymentRequestId(),Values:{},Followup:{Text:'已联系财务',CorrectsId:''}}
  const first=f.run(request);assert.equal(first.Code,1)
  assert.equal(first.Data.History[0].Entry.Text,'已联系财务');assert.equal(first.Data.History[0].OperatorName,'工程师');assert.ok(first.Data.History[0].SavedAt)
  assert.equal(f.run(request).Code,1);assert.equal(f.db.logs.length,1)
  const second=f.run({...request,ExpectedVersion:first.Data.Version,RequestId:paymentRequestId()})
  assert.equal(second.Code,1);assert.notEqual(first.Data.Version,second.Data.Version);assert.equal(f.db.logs.length,2)
})

test('重复更正更新原收款过程，保留原位置、操作人和审计日志',()=>{
  const f=fixture()
  const first=f.run({Id:'task',Action:'Save',ExpectedVersion:f.readProgress().Version,RequestId:paymentRequestId(),Values:{},Followup:{Text:'周五付款'}})
  assert.equal(first.Code,1)
  const original=first.Data.History[0],before=clone(f.db.logs[0])
  const correct=text=>f.run({Id:'task',Action:'Save',ExpectedVersion:f.readProgress().Version,RequestId:paymentRequestId(),Values:{},Followup:{Text:text,CorrectsId:original.Id}})
  assert.equal(correct('改为下周一付款').Code,1);assert.deepEqual(f.db.logs[0],before)
  assert.equal(correct('周二付款').Code,1)
  const history=f.readProgress().History
  assert.equal(history.length,1)
  assert.equal(history[0].Id,original.Id)
  assert.equal(history[0].SavedAt,original.SavedAt)
  assert.equal(history[0].OperatorName,original.OperatorName)
  assert.equal(history[0].Entry.Text,'周二付款')
  assert.equal(f.db.task.Jieguo,`1. [${original.SavedAt}] 周二付款`)
  assert.equal(f.db.logs.length,3)
  assert.equal(correct(' ').Code,0)
  f.db.logs[0].TaskId='another-task';assert.equal(correct('不应越权').Code,0)
})

test('临时保存先关闭加载提示，再显示成功或失败结果',async()=>{
  const f=fixture(),p=f.page()
  await p.page.loadData()
  p.page.paymentFollowupText='首次跟进'
  assert.equal(await p.page.savePaymentProgress(),true)
  assert.deepEqual(p.calls.feedback.slice(-2),['hideLoading','临时保存成功'])
  p.page.paymentFollowupText='未同步跟进'
  f.controls.failTransport=true
  assert.equal(await p.page.savePaymentProgress(),false)
  assert.deepEqual(p.calls.feedback.slice(-2),['hideLoading','网络失败'])
})

test('旧更正链在读取时合并，临时保存重建存量汇总且保留已有审计',()=>{
  const f=fixture()
  const times=['2026-11-18 16:38:02','2026-11-18 16:38:36','2026-11-18 16:39:30']
  f.db.task.Jieguo=`1. [${times[0]}] 原文（已由第2条更正）\n2. [${times[1]}] 更正[${times[0]}]记录：第一次更正（已由第3条更正）\n3. [${times[2]}] 更正[${times[1]}]记录：最终更正`
  f.db.logs=times.map((time,index)=>({
    Id:`audit-${index}`,TaskId:'task',ActionKey:'paymentProgressSaved',CreateTime:time,
    ContextJson:JSON.stringify({
      SchemaVersion:2,Values:{Jieguo:f.db.task.Jieguo},
      Followup:{Text:['原文','第一次更正','最终更正'][index],Sequence:index+1,CorrectsId:index?`audit-${index-1}`:''}
    })
  }))
  const before=clone(f.db.logs)
  const data=f.readProgress()
  assert.deepEqual(data.History.map(row=>[row.Id,row.Entry.Text]),[['audit-0','最终更正']])
  const request={Id:'task',Action:'Save',ExpectedVersion:data.Version,RequestId:paymentRequestId(),Values:{},Followup:{Text:'再次更正',CorrectsId:'audit-2'}}
  const result=f.run(request)
  assert.equal(result.Code,1)
  assert.equal(f.db.task.Jieguo,`1. [${times[0]}] 再次更正`)
  assert.deepEqual(f.db.logs.slice(0,3),before)
  assert.equal(f.run(request).Code,1)
  assert.equal(f.db.logs.length,4)
})

test('分页取回超过五条跟进，日期保存不造跟进，已有文字保留且不编造时间',()=>{
  const f=fixture();f.db.task.Jieguo='原有未留痕说明'
  assert.equal(f.readProgress().OriginalContent,'原有未留痕说明')
  for(let i=0;i<8;i++)assert.equal(f.run({Id:'task',Action:'Save',ExpectedVersion:f.readProgress().Version,RequestId:paymentRequestId(),Values:{},Followup:{Text:`第${i+1}次联系`}}).Code,1)
  const data=f.readProgress();assert.equal(data.OriginalContent,'原有未留痕说明');assert.equal(data.History.length,5);assert.equal(data.HistoryHasMore,true)
  const older=f.run({Id:'task',Action:'History',HistoryPage:2});assert.equal(older.Code,1);assert.equal(older.Data.History.length,3);assert.equal(older.Data.HistoryHasMore,false)
  assert.equal(f.run({Id:'task',Action:'Save',ExpectedVersion:f.readProgress().Version,RequestId:paymentRequestId(),Values:{KaipiaoSJ:'2026-11-18'},Followup:{Text:'',CorrectsId:''}}).Code,1);assert.equal(f.readProgress().History[0].Entry,null)
})

test('独立跟进拒绝伪造作者、时间、非法编号和超长正文，日志失败整体回滚',()=>{
  const f=fixture(),save=Followup=>f.run({Id:'task',Action:'Save',ExpectedVersion:f.readProgress().Version,RequestId:paymentRequestId(),Values:{},Followup})
  for(const note of [{Text:'进展',OperatorName:'他人'},{Text:'进展',SavedAt:'2020-01-01'},{Text:'进展',CorrectsId:0},{Text:'x'.repeat(1501)},null,[]])assert.equal(save(note).Code,0)
  f.controls.failLog=true;assert.equal(save({Text:'不应保存'}).Code,0);assert.equal(f.db.task.Jieguo,'');assert.equal(f.db.logs.length,0)
  assert.equal(f.run({Id:'task',Action:'History',HistoryPage:0}).Code,0)
  assert.equal(f.run({Id:'task',Action:'History',HistoryPage:'2'}).Code,0)
})

test('页面可更正、分页和恢复未保存输入，保存失败不清空；空保存不生成记录',async()=>{
  const f=fixture(),p=f.page();await p.page.loadData()
  assert.equal(await p.page.savePaymentProgress(),true);assert.equal(f.db.logs.length,0)
  for(let i=0;i<7;i++){p.page.paymentFollowupText=`跟进${i}`;assert.equal(await p.page.savePaymentProgress(),true)}
  assert.equal(p.page.paymentEntries.length,5);await p.page.loadMorePaymentHistory();assert.equal(p.page.paymentEntries.length,7)
  assert.equal(p.page.paymentHistoryMore,false);assert.equal(p.page.paymentHistoryExpanded,true)
  const historyReads=p.calls.requests.filter(request=>request.Action==='History').length
  p.page.paymentFollowupText='收起期间尚未保存的联系';p.page.collapsePaymentHistory()
  assert.equal(p.page.paymentEntries.length,5);assert.equal(p.page.paymentHistoryCanExpand,true)
  assert.equal(p.page.paymentHistory.length,7);assert.equal(p.page.paymentFollowupText,'收起期间尚未保存的联系')
  await p.page.loadMorePaymentHistory();assert.equal(p.page.paymentEntries.length,7)
  assert.equal(p.calls.requests.filter(request=>request.Action==='History').length,historyReads)
  p.page.paymentFollowupText=''
  const original=p.page.paymentEntries[6];await p.page.startPaymentCorrection(original);assert.equal(p.page.paymentFollowupText,'跟进0')
  p.page.paymentFollowupText='更正首次沟通';assert.equal(await p.page.savePaymentProgress(),true)
  assert.equal(p.page.paymentEntries.some(item=>item.Id===original.Id),false)
  await p.page.loadMorePaymentHistory()
  assert.equal(p.page.paymentEntries.length,7)
  assert.equal(p.page.paymentEntries[6].Id,original.Id)
  assert.equal(p.page.paymentEntries[6].Entry.Text,'更正首次沟通')
  p.page.paymentFollowupText='未同步的最新联系';f.controls.failTransport=true
  assert.equal(await p.page.savePaymentProgress(),false);assert.equal(p.page.paymentFollowupText,'未同步的最新联系')
  f.controls.failTransport=false;const recovered=f.page(p.local());await recovered.page.loadData();assert.equal(recovered.page.paymentFollowupText,'未同步的最新联系')
  assert.equal(await recovered.page.savePaymentProgress(),true);assert.equal(f.db.logs.length,9);assert.equal(recovered.page.paymentFollowupText,'')
})

test('一次点击读完全部收款历史，取消、失败重试和缓存重开保持一致',async()=>{
  const f=fixture(),p=f.page();await p.page.loadData()
  for(let i=0;i<12;i++){p.page.paymentFollowupText=`历史${i}`;await p.page.savePaymentProgress()}
  const request=p.page.paymentCall
  let finishRead
  p.page.paymentCall=payload=>new Promise(resolve=>{finishRead=async()=>resolve(await request(payload))})
  const pending=p.page.loadMorePaymentHistory();assert.equal(p.page.paymentHistoryLoading,true)
  p.page.collapsePaymentHistory();await finishRead();await pending
  assert.equal(p.page.paymentHistoryExpanded,false);assert.equal(p.page.paymentEntries.length,5)
  p.page.paymentCall=request;f.controls.failTransport=true;await p.page.loadMorePaymentHistory()
  assert.equal(p.page.paymentHistoryExpanded,false);assert.equal(p.page.paymentHistoryMore,true)
  assert.equal(p.page.paymentHistoryError,'网络失败');p.page.collapsePaymentHistory()
  assert.equal(p.page.paymentEntries.length,5);assert.equal(p.page.paymentHistoryPage,2)
  f.controls.failTransport=false;await p.page.loadMorePaymentHistory();assert.equal(p.page.paymentEntries.length,12)
  p.page.collapsePaymentHistory();assert.equal(p.page.paymentEntries.length,5)
  await p.page.loadMorePaymentHistory();assert.equal(p.page.paymentEntries.length,12)
  p.page.applyPaymentProgress(f.readProgress())
  assert.equal(p.page.paymentHistoryExpanded,false);assert.equal(p.page.paymentEntries.length,5)
  const historyReads=p.calls.requests.filter(request=>request.Action==='History').length
  await p.page.loadMorePaymentHistory()
  assert.equal(p.page.paymentEntries.length,12);assert.equal(p.page.paymentHistoryCanExpand,false)
  assert.equal(p.page.paymentHistoryMore,false)
  assert.equal(p.calls.requests.filter(request=>request.Action==='History').length,historyReads+2)
})

test('自动展开遇到异常分页立即停止并保留输入，不循环请求或冒充完整记录',async()=>{
  for(const invalid of [{HistoryPage:1},{HistoryHasMore:'true'},{History:[],HistoryHasMore:true}]){
    const f=fixture(),p=f.page();await p.page.loadData();const data=f.readProgress()
    p.page.applyPaymentProgress({...data,HistoryHasMore:true});p.page.paymentFollowupText='尚未保存的跟进'
    let reads=0;p.page.paymentCall=async()=>{reads++;return{...data,HistoryPage:2,HistoryHasMore:false,...invalid}}
    await p.page.loadMorePaymentHistory()
    assert.equal(reads,1);assert.equal(p.page.paymentHistoryExpanded,false)
    assert.equal(p.page.paymentHistoryMore,true);assert.equal(p.page.paymentHistoryPage,1)
    assert.ok(p.page.paymentHistoryError);assert.equal(p.page.paymentFollowupText,'尚未保存的跟进')
  }
})

test('历史翻页遇到并发修改拒绝混页，旧客户端整段历史保持可见',()=>{
  const f=fixture();f.save({Jieguo:'旧版整段过程'})
  const before=f.readProgress();assert.equal(before.History[0].Entry.Legacy,true)
  f.save({KaipiaoSJ:'2026-11-18'})
  assert.equal(f.run({Id:'task',Action:'History',HistoryPage:2,ExpectedVersion:before.Version}).Data.Reason,'Conflict')
})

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
test('收款页面模板可编译，移除顶部整栏，保存后清空本次输入，历史保留',async()=>{
  const f=fixture(),p=f.page();await p.page.loadData();p.page.paymentFollowupText='初次上门未收到款'
  assert.equal(await p.page.savePageProgress(),true);assert.equal(f.db.task.ZhuangtaiZ,2);assert.equal(p.calls.submitted,0)
  assert.equal(p.page.paymentFollowupText,'');assert.equal(p.page.paymentEntries[0].Entry.Text,'初次上门未收到款')
  const next=f.page();await next.page.loadData();assert.match(next.page.form.result,/^1\. .*初次上门未收到款/)
  assert.equal(next.page.paymentFollowupText,'');next.page.paymentFollowupText='已到账，申请验收'
  await next.page.submit();assert.equal(next.calls.submitted,1);assert.equal(f.db.task.ZhuangtaiZ,11)
  assert.equal(f.db.logs.length,2);assert.match(f.db.task.Jieguo,/^1\. .*初次上门未收到款\n2\. .*已到账，申请验收/)
  assert.doesNotMatch(pageSource,/payment-progress-note|payment-progress-discard|>放弃修改</)
  const {descriptor}=parse(pageSource);assert.deepEqual(compileTemplate({source:descriptor.template.content,filename:'task-feedback.vue',id:'payment-progress'}).errors,[])
})
test('收款完成使用原生允许的确认文案，最后一次输入先保存再带新版本提交',async()=>{
  const f=fixture(),p=f.page();await p.page.loadData()
  p.page.paymentFollowupText='最后一次沟通，确认款项到账';const oldVersion=p.page.paymentVersion
  await p.page.submit()
  assert.equal(p.calls.modals[0].confirmText,'确认提交');assert.ok(p.calls.modals[0].confirmText.length<=4)
  assert.equal(p.calls.submitted,1);assert.equal(p.calls.finishes.length,1)
  assert.equal(f.db.logs.length,1);assert.match(f.db.task.Jieguo,/最后一次沟通，确认款项到账/)
  assert.notEqual(p.calls.finishes[0].PaymentProgressVersion,oldVersion)
  assert.equal(p.calls.finishes[0].PaymentProgressVersion,p.page.paymentVersion)
  assert.equal(p.calls.finishes[0].Jieguo,f.db.task.Jieguo);assert.equal(f.db.task.ZhuangtaiZ,11)
})

for(const modalMode of ['cancel','fail','throw'])test(`收款提交确认 ${modalMode} 不写接口、不丢输入且释放锁`,async()=>{
  const f=fixture(),p=f.page();await p.page.loadData();f.controls.modalMode=modalMode
  p.page.paymentFollowupText='尚未确认的最后一次联系';const readCount=p.calls.requests.length
  await p.page.submit()
  assert.equal(p.calls.requests.length,readCount);assert.equal(p.calls.submitted,0)
  assert.equal(p.page.paymentFollowupText,'尚未确认的最后一次联系');assert.equal(p.page.submitting,false)
  if(modalMode==='cancel')assert.equal(p.calls.toasts.length,0)
  else assert.equal(p.calls.toasts.at(-1).title,'提交确认未打开，请重试')
  f.controls.modalMode='confirm';await p.page.submit();assert.equal(p.calls.submitted,1)
})

test('收款提交连点只打开一次确认；保存失败不提交，提交失败重试不重复跟进',async()=>{
  const f=fixture(),p=f.page();await p.page.loadData();p.page.paymentFollowupText='最后一次待提交'
  f.controls.modalMode='pending';const submitting=p.page.submit();await p.page.submit()
  assert.equal(p.calls.modals.length,1);assert.equal(p.page.submitting,true)
  f.controls.failTransport=true;p.calls.modals[0].success({confirm:true});await submitting
  assert.equal(p.calls.submitted,0);assert.equal(p.page.paymentFollowupText,'最后一次待提交')
  assert.equal(p.page.submitting,false);assert.equal(p.page.savingPayment,false)
  f.controls.modalMode='confirm';f.controls.failTransport=false;f.controls.failFinish=true
  await p.page.submit();assert.equal(p.calls.submitted,0);assert.equal(f.db.logs.length,1)
  assert.match(f.db.task.Jieguo,/最后一次待提交/);assert.equal(p.page.submitting,false)
  f.controls.failFinish=false;await p.page.submit()
  assert.equal(p.calls.submitted,1);assert.equal(f.db.logs.length,1)
})

test('读取失败禁止保存和提交；跨账号或旧版本本机草稿不得覆盖服务器',async()=>{
  const f=fixture();f.controls.failRead=true;const p=f.page();await p.page.loadData();assert.equal(await p.page.savePageProgress(),false);await p.page.submit();assert.equal(p.calls.submitted,0)
  f.controls.failRead=false;f.save({Jieguo:'服务器新内容'});const old=f.page({savedAt:1,form:{result:'本机旧内容'},paymentVersion:'old',paymentOwner:'owner:merchant'})
  await old.page.loadData();assert.equal(old.page.form.result,'服务器新内容');assert.ok(old.page.paymentLocalDraft)
  const other=f.page({savedAt:1,form:{result:'其他账号'},paymentOwner:'other:merchant'});await other.page.loadData();assert.equal(other.page.paymentLocalDraft,null)
})
test('响应丢失后恢复原请求编号重试，留痕一次；附件处理中不提交',async()=>{
  const f=fixture(),p=f.page();await p.page.loadData();p.page.paymentFollowupText='已联系财务';f.controls.loseResponse=true
  assert.equal(await p.page.savePageProgress(),false);assert.equal(f.db.logs.length,1);const id=p.page.paymentPending.RequestId
  assert.equal(await p.page.savePageProgress(),true);assert.equal(p.calls.requests.filter(r=>r.RequestId===id).length,2);assert.equal(f.db.logs.length,1)
  assert.equal(p.page.paymentFollowupText,'')
  p.page.paymentUploadStates.photos={pendingCount:1};assert.equal(await p.page.savePageProgress(),false);await p.page.submit();assert.equal(p.calls.submitted,0)
})
