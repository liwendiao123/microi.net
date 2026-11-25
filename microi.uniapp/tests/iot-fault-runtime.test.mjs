import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const compile=key=>new Function('V8','DateNow','DateAdd',fs.readFileSync(new URL('../src/tenants/xjy/api-engines/'+key+'.js',import.meta.url),'utf8'));
const runtime=compile('xjy-iot-fault-runtime'), actions=compile('xjy-iot-fault-action');
const clone=x=>JSON.parse(JSON.stringify(x));
const supervisorRole='1c4283aa-68c4-4680-a066-f931f593435e';
const supportRole='e757d4f5-e204-4039-9624-960bc3c60cbf';
function fixture(){
  let clock='2026-11-02 10:00:00',seq=0;
  const db={Diy_KehuSB:[{Id:'device',TenantId:'tenant',DingdanID:'order',KehuID:'customer',ShangpinMC:'饮水机',ShebeiBH:'D1',AnzhuangWZ:'三楼'}],Diy_Dingdan:[{Id:'order',TenantId:'tenant',ShouhouRYID:'contract',ZhaunshuKFID:'support'}],Diy_Kehu:[{Id:'customer',TenantId:'tenant',ShouhouRYID:'customer',ZhuanshuKFID:'support'}],Sys_User:['contract','customer','support','outsider','admin'].map(Id=>({Id,Name:Id,State:1,TenantId:Id==='outsider'?'other':'tenant',Level:Id==='admin'?9999:1})),diy_yuelong_device:[{XjySBID:'device',OrgId:'tenant',Remark:'{}'}],diy_xjy_iot_fault:[],mic_msg_event_log:[],mic_msgset:[{Key:'xjy_iot_fault_assigned',IsEnable:1,Type:'["平台内部"]',Receivers:'[]',ReceiversRoles:'[]'}]};
  db.Diy_ShouhouDD=[];db.diy_shouhousp=[];db.Diy_ShouhouFlowLog=[];
  db.Sys_User.forEach(u=>u.RoleIds='["e0d8e90e-de93-4937-9988-176095377d32"]');
  db.Sys_User.push({Id:'dispatcher',Name:'客服主管',State:1,TenantId:'tenant',Level:1,RoleIds:JSON.stringify([{Id:supervisorRole}])});
  db.Sys_User.push({Id:'ordinary',Name:'客服',State:1,TenantId:'tenant',Level:1,RoleIds:JSON.stringify([{Id:supportRole}])});
  db.Diy_Dingdan[0].KehuID='customer';
  db.sys_role=[{Id:'e0d8e90e-de93-4937-9988-176095377d32',Level:1},{Id:supportRole,Level:1},{Id:supervisorRole,Level:5},{Id:'admin-role-0000000000000000',Level:9999}];
  db.Sys_User.find(u=>u.Id==='admin').RoleIds='[\"admin-role-0000000000000000\"]';
  db.sys_rolelimit=[{RoleId:supervisorRole,Permission:'["iotfault-assign"]'},{RoleId:supportRole,Permission:'["iotfault-assign"]'}];
  const sent=[],failUsers=new Set(),failTables=new Set();
  function query(sql){
    const args={};
    const api={AddInParameter(k,v){args[k]=v;return api},First(){return clone(api.ToArray()[0]||null)},ToArray(){
      let table=/FROM\s+(\w+)/i.exec(sql)?.[1];
      let rows=clone(db[table]||[]);
      if(table==='sys_role') rows=rows.filter(r=>!r.IsDeleted&&Object.values(args).includes(r.Id));
      else if(table==='sys_rolelimit') rows=rows.filter(r=>Object.values(args).includes(r.RoleId));
      else if(table==='diy_xjy_iot_fault'){
        if(sql.includes('LEFT JOIN Diy_ShouhouDD'))return rows.filter(r=>r.Status==='处理中'&&r.TaskId&&db.Diy_ShouhouDD.some(t=>t.Id===r.TaskId&&(t.Zhuangtai!==r.TaskStatus||(t.ZhuangtaiZ===9&&r.DeviceStatus!=='故障中'))));
        if(sql.includes('OpenKey=@id')) rows=rows.filter(r=>r.OpenKey===args['@id']);
        else if('@id' in args)rows=rows.filter(r=>r.Id===args['@id']);
        if(args['@status']) rows=rows.filter(r=>r.Status===args['@status']&&r.NextActionAt&&r.NextActionAt<=args['@now']);
        const supportId=db.Diy_Dingdan[0].ZhaunshuKFID?.trim()||db.Diy_Kehu[0].ZhuanshuKFID?.trim();
        if('@admin' in args)rows=rows.filter(r=>args['@admin']===1||(r.TenantId===args['@tenant']&&args['@tenant']&&(args['@supervisor']===1||r.RecipientId===args['@user']||supportId===args['@user'])));
        if(sql.includes('GROUP BY fault.Status')){const map={};rows.forEach(r=>map[r.Status]=(map[r.Status]||0)+1);rows=Object.entries(map).map(([Status,Total])=>({Status,Total}));}
      }else if(table==='Sys_User' && sql.includes('RoleIds LIKE')) {
        const keyword=String(args['@keyword']||'').slice(1,-1);
        const roles=Object.entries(args).filter(([k])=>k.startsWith('@role')).map(([,v])=>v.slice(1,-1));
        rows=rows.filter(r=>r.State===1&&!r.IsDeleted&&r.TenantId===args['@tenant']&&roles.some(role=>r.RoleIds.includes(role))&&(r.Name.includes(keyword)||String(r.Phone||'').includes(keyword))).slice(0,50);
      }else if(table==='Diy_Dingdan' && '@order' in args) rows=rows.filter(r=>r.Id===args['@order']&&r.TenantId===args['@tenant']&&r.KehuID===args['@customer']&&!r.IsDeleted)
        .map(r=>({OrderSupportId:r.ZhaunshuKFID?.trim()||null,CustomerSupportId:db.Diy_Kehu[0].ZhuanshuKFID?.trim()||null}));
      else if(table==='diy_yuelong_device') rows=rows.filter(r=>r.XjySBID===args['@id']);
      else if(table==='mic_msg_event_log') rows=rows.filter(r=>r.EventId===args['@event']&&r.ReceiverUserId===args['@user']&&r.ChannelType===args['@channel']);
      else if(args['@id']) rows=rows.filter(r=>r.Id===args['@id']);
      return rows;
    }};return api;
  }
  const V8={InvokeType:'Server',CurrentUser:db.Sys_User.at(-1),Param:{},Db:{FromSql:query},DbTrans:{FromSql:query},Method:{NewUlid(){return 'alarm'+(++seq)}},FormEngine:{
    GetFormData(table,p){const r=(db[table]||[]).find(row=>p.Id?row.Id===p.Id:p._Where&&row[p._Where[0][0]]===p._Where[0][2]);return {Code:r?1:2,Data:clone(r||null)}},
    AddFormData(table,row){if(failTables.has(table))return {Code:0,Msg:'模拟保存失败'};if(row.OpenKey&&db[table].some(r=>r.OpenKey===row.OpenKey))return {Code:0,Msg:'unique'};const added={Id:'row'+(++seq),...clone(row)};if(table==='Diy_ShouhouDD')added.ShouhouFWBH='SH'+seq;db[table].push(added);return {Code:1,Data:clone(added)}},
    UptFormData(table,patch){const row=db[table].find(r=>r.Id===patch.Id);if(!row)return {Code:0};Object.assign(row,clone(patch));return {Code:1}}
  },ApiEngine:{Run(key,p){
    if(key==='xjy-iot-fault-runtime')return invoke(runtime,p);
    if(key!=='msg_event')throw Error(key);
    const existing=db.mic_msg_event_log.find(r=>r.EventId===p.EventId&&r.ReceiverUserId===p.ReceiverUserIds[0]);
    if(existing)return {Code:1,Data:{SkippedDuplicate:1}};
    const failed=failUsers.has(p.ReceiverUserIds[0]);
    db.mic_msg_event_log.push({EventId:p.EventId,ChannelType:'平台内部',ReceiverUserId:p.ReceiverUserIds[0],IsSuccess:failed?0:1,MsgResult:JSON.stringify({State:failed?'Failed':'Succeeded'})});
    if(!failed)sent.push(clone(p));return {Code:1,Data:{Succeeded:failed?0:1,Failed:failed?1:0}};
  }}};
  function invoke(fn,p){const old=V8.Param,before=clone(db);V8.Param=p;try{return fn(V8,()=>clock,(date,unit,n)=>{const d=new Date(date.replace(' ','T')+'Z');d.setTime(d.getTime()+n*(unit==='m'?60000:1000));return d.toISOString().slice(0,19).replace('T',' ');});}catch(e){Object.keys(before).filter(k=>k!=='mic_msg_event_log').forEach(k=>db[k]=before[k]);throw e;}finally{V8.Param=old;}}
  return {db,V8,sent,failUsers,failTables,setTime(v){clock=v},report(bits){db.diy_yuelong_device[0].Remark=JSON.stringify({Provider:'xinjiyuan',Command:'0004',FaultBits:bits});return invoke(runtime,{Action:'Ingest',ParentId:'device'});},tick(){return invoke(runtime,{Action:'Tick'})},run(p){return invoke(runtime,p)},act(Action,user='contract',extra={}){V8.CurrentUser=db.Sys_User.find(u=>u.Id===user);return invoke(actions,{Action,Id:db.diy_xjy_iot_fault[0].Id,...(Action==='Assign'?{PlannedServiceAt:'2026-11-03 09:30:00'}:{}),...extra})}};
}
test('持续重复报警仅一个周期且仅通知合同售后一次',()=>{const f=fixture();for(let i=0;i<100;i++)assert.equal(f.report('001000').Code,1);f.tick();f.tick();assert.equal(f.db.diy_xjy_iot_fault.length,1);assert.deepEqual(f.sent.map(m=>m.ReceiverUserIds[0]),['contract']);});
test('恢复保留人工状态，再次发生建立新周期',()=>{const f=fixture();f.report('001000');f.tick();f.report('000000');assert.equal(f.db.diy_xjy_iot_fault[0].DeviceStatus,'已恢复');assert.equal(f.db.diy_xjy_iot_fault[0].Status,'待接单');f.report('001000');f.tick();assert.equal(f.sent.length,2);assert.notEqual(f.sent[0].EventId,f.sent[1].EventId);});
test('故障位变化 A→B→A 不被去重吞掉',()=>{const f=fixture();for(const b of ['001000','002000','001000'])f.report(b);assert.equal(f.db.diy_xjy_iot_fault.length,3);assert.equal(f.db.diy_xjy_iot_fault.filter(r=>r.OpenKey).length,1);});
for(const reason of ['missing','disabled','foreign'])test(`合同售后 ${reason} 时由客户售后负责，专属客服独立保留`,()=>{const f=fixture();if(reason==='missing')f.db.Diy_Dingdan[0].ShouhouRYID=null;if(reason==='disabled')f.db.Sys_User[0].State=0;if(reason==='foreign')f.db.Sys_User[0].TenantId='other';f.report('001000');f.tick();assert.deepEqual(f.sent.map(m=>m.ReceiverUserIds[0]),['customer']);assert.equal(f.db.diy_xjy_iot_fault[0].SupportUserId,'support');});
test('合同两类人员均未配置时才通知客户售后',()=>{const f=fixture();Object.assign(f.db.Diy_Dingdan[0],{ShouhouRYID:null,ZhaunshuKFID:null});f.report('001000');f.tick();assert.deepEqual(f.sent.map(m=>m.ReceiverUserIds[0]),['customer']);});
test('未配置售后仍等待人工分派，订单未配置客服时保存客户专属客服',()=>{const f=fixture();Object.assign(f.db.Diy_Dingdan[0],{ShouhouRYID:null,ZhaunshuKFID:null});f.db.Diy_Kehu[0].ShouhouRYID=null;f.report('001000');f.tick();assert.deepEqual(f.sent,[]);assert.equal(f.db.diy_xjy_iot_fault[0].Status,'待人工分派');assert.equal(f.db.diy_xjy_iot_fault[0].SupportUserId,'support');assert.equal(f.db.diy_xjy_iot_fault[0].SupportSource,'客户专属客服');});
test('首页统计只计算本人负责的故障，客服主管可看本商家全量',()=>{
  const f=fixture();
  f.report('001000');
  assert.equal(f.act('Metrics','ordinary').Data.Value,0);
  assert.equal(f.act('Metrics','support').Data.Value,1);
  assert.equal(f.act('Metrics','dispatcher').Data.Value,1);
  assert.equal(f.act('Metrics','outsider').Data.Value,0);
  f.db.Diy_Dingdan[0].ZhaunshuKFID='ordinary';
  assert.equal(f.act('Metrics','support').Data.Value,0);
  assert.equal(f.act('Metrics','ordinary').Data.Value,1);
  f.db.Diy_Dingdan[0].ZhaunshuKFID='';
  assert.equal(f.act('Metrics','support').Data.Value,1);
  assert.equal(f.act('Metrics','ordinary').Data.Value,0);
  f.db.sys_role.find(role=>role.Id===supervisorRole).IsDeleted=1;
  assert.equal(f.act('Metrics','dispatcher').Data.Value,0);
});
test('30分钟乃至次日未接单均不自动转交，旧调度只清空',()=>{const f=fixture();f.report('001000');f.tick();assert.equal(f.db.diy_xjy_iot_fault[0].NextActionAt,null);f.db.diy_xjy_iot_fault[0].NextActionAt='2026-11-02 10:30:00';f.setTime('2026-11-03 10:30:00');f.tick();assert.deepEqual(f.sent.map(m=>m.ReceiverUserIds[0]),['contract']);assert.equal(f.db.diy_xjy_iot_fault[0].NextActionAt,null);assert.equal(f.db.diy_xjy_iot_fault[0].RecipientId,'contract');});
test('通知接口 Code=1 但渠道失败时保留固定人员并记录异常',()=>{const f=fixture();f.failUsers.add('contract');f.report('001000');f.tick();assert.equal(f.db.diy_xjy_iot_fault[0].RecipientId,'contract');assert.equal(f.db.diy_xjy_iot_fault[0].Status,'待人工分派');assert.deepEqual(f.sent,[]);});
test('接单创建唯一维修任务与设备明细，阻止超时转交和重复建单',()=>{const f=fixture();f.report('001000');f.tick();for(let i=0;i<4;i++)assert.equal(f.act('Acknowledge').Code,1);f.setTime('2026-11-02 11:00:00');f.tick();assert.equal(f.sent.length,1);assert.equal(f.act('Unavailable').Code,0);assert.equal(f.db.Diy_ShouhouDD.length,1);assert.equal(f.db.diy_shouhousp.length,1);assert.equal(f.db.Diy_ShouhouDD[0].LeixingZ,4);assert.equal(f.db.Diy_ShouhouDD[0].ShouhouRYID,'contract');assert.equal(f.db.diy_shouhousp[0].KehuSBID,'device');});
test('设备恢复不能绕过维修及验收；任务结束后同步关闭',()=>{const f=fixture();f.report('001000');f.tick();f.act('Acknowledge');assert.equal(f.act('Complete').Code,0);f.report('000000');assert.equal(f.act('Complete').Code,0);Object.assign(f.db.Diy_ShouhouDD[0],{Zhuangtai:'待客服验收',ZhuangtaiZ:11});f.tick();assert.equal(f.db.diy_xjy_iot_fault[0].TaskStatus,'待客服验收');assert.equal(f.db.diy_xjy_iot_fault[0].Status,'处理中');Object.assign(f.db.Diy_ShouhouDD[0],{Zhuangtai:'已结束',ZhuangtaiZ:9});f.tick();assert.equal(f.db.diy_xjy_iot_fault[0].Status,'已完成');});
test('跨商家和未被指派帐号不能接单',()=>{const f=fixture();f.report('001000');f.tick();assert.equal(f.act('Acknowledge','outsider').Code,0);assert.equal(f.act('Acknowledge','customer').Code,0);});
test('全部候选人不可用进入人工分派，不广播其他员工',()=>{const f=fixture();f.db.Sys_User.forEach(u=>u.State=0);f.report('001000');f.tick();assert.equal(f.db.diy_xjy_iot_fault[0].Status,'待人工分派');assert.equal(f.sent.length,0);});
test('消息已经提交但报警事务回滚时相同事件重放不重复发送',()=>{const f=fixture();f.report('001000');const before=clone(f.db.diy_xjy_iot_fault);f.tick();f.db.diy_xjy_iot_fault=before;f.tick();assert.equal(f.sent.length,1);assert.equal(f.db.diy_xjy_iot_fault[0].NotifyState,'已送达平台');});
test('通知规则添加固定接收人时拒绝扩大发送范围',()=>{const f=fixture();f.db.mic_msgset[0].Receivers='["outsider"]';f.report('001000');f.tick();assert.equal(f.sent.length,0);assert.equal(f.db.diy_xjy_iot_fault[0].NotifyState,'通知配置待检查');});
test('客户端不能直接执行内部生成和调度',()=>{const f=fixture();f.V8.InvokeType='Client';assert.equal(f.run({Action:'Tick'}).Code,0);assert.equal(f.report('001000').Code,0);assert.equal(f.db.diy_xjy_iot_fault.length,0);});
test('普通售后不可指派，客服可指派同商家售后，外商家和停用帐号被拒绝',()=>{const f=fixture();f.report('001000');f.tick();assert.equal(f.act('Assign','contract',{AssignUserId:'customer'}).Code,0);assert.equal(f.act('Assign','dispatcher',{AssignUserId:'outsider'}).Code,0);f.db.Sys_User.find(u=>u.Id==='customer').State=0;assert.equal(f.act('Assign','dispatcher',{AssignUserId:'customer'}).Code,0);f.db.Sys_User.find(u=>u.Id==='customer').State=1;assert.equal(f.act('Assign','dispatcher',{AssignUserId:'customer'}).Code,1);assert.equal(f.db.Diy_ShouhouDD.length,0);f.tick();assert.equal(f.db.diy_xjy_iot_fault[0].RecipientId,'customer');assert.equal(f.act('Acknowledge','contract').Code,0);assert.equal(f.act('Acknowledge','customer').Code,1);assert.equal(f.db.Diy_ShouhouDD[0].ShouhouRYID,'customer');});
test('人工指派重复提交不重发，30分钟后仍保持指定人员',()=>{const f=fixture();f.report('001000');f.act('Assign','dispatcher',{AssignUserId:'customer'});f.tick();f.act('Assign','dispatcher',{AssignUserId:'customer'});f.tick();assert.equal(f.sent.length,1);f.setTime('2026-11-02 10:30:00');f.tick();assert.deepEqual(f.sent.map(x=>x.ReceiverUserIds[0]),['customer']);});
test('旧客户端手动转交入口被后端拒绝且不改变接收人',()=>{const f=fixture();f.report('001000');f.act('Assign','dispatcher',{AssignUserId:'customer'});const before=clone(f.db.diy_xjy_iot_fault[0]);assert.equal(f.act('Unavailable','customer').Code,0);assert.deepEqual(f.db.diy_xjy_iot_fault[0],before);f.tick();assert.deepEqual(f.sent.map(x=>x.ReceiverUserIds[0]),['customer']);});
test('通知服务重试期间合同负责人改变也不换接收人',()=>{const f=fixture();f.report('001000');const dispatch=f.V8.ApiEngine.Run;f.V8.ApiEngine.Run=(key,p)=>key==='msg_event'?{Code:0}:dispatch(key,p);f.tick();assert.equal(f.db.diy_xjy_iot_fault[0].RecipientId,'contract');f.db.Diy_Dingdan[0].ShouhouRYID='customer';f.V8.ApiEngine.Run=dispatch;f.setTime('2026-11-02 10:01:00');f.tick();assert.deepEqual(f.sent.map(x=>x.ReceiverUserIds[0]),['contract']);});
test('固定人员停用后不会偷偷改为下一人',()=>{const f=fixture();f.report('001000');f.act('Assign','dispatcher',{AssignUserId:'customer'});f.db.Sys_User.find(u=>u.Id==='customer').State=0;f.tick();assert.equal(f.db.diy_xjy_iot_fault[0].RecipientId,'customer');assert.equal(f.db.diy_xjy_iot_fault[0].Status,'待人工分派');assert.equal(f.sent.length,0);});
test('设备明细保存失败时任务与报警同时回滚，可安全重新接单',()=>{const f=fixture();f.report('001000');f.tick();f.failTables.add('diy_shouhousp');assert.throws(()=>f.act('Acknowledge'),/模拟保存失败/);assert.equal(f.db.Diy_ShouhouDD.length,0);assert.equal(f.db.diy_xjy_iot_fault[0].Status,'待接单');f.failTables.clear();assert.equal(f.act('Acknowledge').Code,1);assert.equal(f.db.Diy_ShouhouDD.length,1);});
test('同一人工指派对象再次被明确换回时生成新的通知轮次',()=>{const f=fixture();f.report('001000');for(const target of ['contract','customer','contract']){assert.equal(f.act('Assign','dispatcher',{AssignUserId:target}).Code,1);f.tick();}assert.equal(f.sent.length,3);assert.equal(new Set(f.sent.map(x=>x.EventId)).size,3);});
test('人工指派必须选择真实日期时间，非法日期不会修改报警',()=>{
  const f=fixture();f.report('001000');const before=clone(f.db.diy_xjy_iot_fault[0]);
  for(const planned of ['', '2026-11-03', '2026-02-30 12:00:00', '2026-11-03 25:00:00', 'broken']){
    assert.equal(f.act('Assign','dispatcher',{AssignUserId:'customer',PlannedServiceAt:planned}).Code,0);
    assert.deepEqual(f.db.diy_xjy_iot_fault[0],before);
  }
});
test('计划时间进入审计和维修任务，指派身份及时间不可由客户端伪造',()=>{
  const f=fixture();f.report('001000');
  assert.equal(f.act('Assign','dispatcher',{AssignUserId:'customer',PlannedServiceAt:'2026-11-03 09:30',AssignedBy:'outsider',AssignedName:'伪造',AssignedAt:'2000-01-01 00:00:00'}).Code,1);
  const alarm=f.db.diy_xjy_iot_fault[0];assert.equal(alarm.PlannedServiceAt,'2026-11-03 09:30:00');
  assert.equal(alarm.AssignedBy,'dispatcher');assert.equal(alarm.AssignedName,'客服主管');assert.equal(alarm.AssignedAt,'2026-11-02 10:00:00');
  assert.equal(JSON.parse(alarm.AttemptsJson).at(-1).PlannedServiceAt,alarm.PlannedServiceAt);
  f.tick();assert.equal(f.act('Acknowledge','customer').Code,1);
  assert.equal(f.db.Diy_ShouhouDD[0].YujiSHSJ,alarm.PlannedServiceAt);
  assert.equal(f.db.Diy_ShouhouDD[0].ZhipaiRID,'dispatcher');
});
test('同人改计划保持通知幂等，接单使用最新安排；已建任务拒绝再次指派',()=>{
  const f=fixture();f.report('001000');f.act('Assign','dispatcher',{AssignUserId:'customer'});f.tick();
  const alarm=f.db.diy_xjy_iot_fault[0],revision=alarm.AssignmentRevision;
  assert.equal(f.act('Assign','dispatcher',{AssignUserId:'customer',PlannedServiceAt:'2026-11-04 15:00:00',AssignmentReason:'客户要求下午上门'}).Code,1);f.tick();
  assert.equal(f.sent.length,1);assert.equal(alarm.AssignmentRevision,revision);assert.equal(JSON.parse(alarm.AttemptsJson).at(-1).Result,'调整服务计划');
  f.act('Acknowledge','customer');assert.equal(f.db.Diy_ShouhouDD[0].YujiSHSJ,'2026-11-04 15:00:00');
  assert.equal(f.act('Assign','dispatcher',{AssignUserId:'contract'}).Code,0);
});

test('人员下拉兼容 JSON 表单上下文，搜索姓名和电话且不放宽商家权限',()=>{
  const f=fixture();f.report('001000');
  f.db.Sys_User.find(u=>u.Id==='customer').Phone='13800000001';
  const id=f.db.diy_xjy_iot_fault[0].Id;
  for(const form of [{Id:id},JSON.stringify({Id:id})]) {
    for(const keyword of ['customer','13800000001']) {
      const r=f.act(undefined,'dispatcher',{Id:undefined,_FieldId:'field',_FormData:form,_Keyword:keyword});
      assert.equal(r.Code,1);assert.deepEqual(r.Data.map(x=>x.Id),['customer']);assert.equal(r.Data[0].Phone,'13800000001');
    }
  }
  assert.equal(f.act('Candidates','contract').Code,0);
  assert.equal(f.act('Candidates','outsider').Code,0);
  assert.equal(f.act(undefined,'dispatcher',{Id:undefined,_FieldId:'field',_FormData:'{broken'}).Code,0);
});
test('指派兼容选中对象，电话只采用已校验账号的权威数据',()=>{
  for(const selected of ['customer',{Id:'customer',Phone:'forged'},JSON.stringify({Id:'customer',Phone:'forged'})]) {
    const f=fixture();f.report('001000');f.db.Sys_User.find(u=>u.Id==='customer').Phone='13800000002';
    assert.equal(f.act('Assign','dispatcher',{AssignUserId:selected,AssignUserPhone:'forged'}).Code,1);
    assert.equal(f.db.diy_xjy_iot_fault[0].AssignUserId,'customer');
    assert.equal(f.db.diy_xjy_iot_fault[0].AssignUserPhone,'13800000002');
  }
});
