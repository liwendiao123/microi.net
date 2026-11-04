const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { fixture } = require('./helpers/periodic-task-fixture.cjs');
const enginePath = path.resolve(__dirname, '../src/tenants/xjy/api-engines/shouhoudd_resolve_stage_owners.js');
const customer = { FuzeR:'客户负责人', FuzeRID:'customer-owner', FuzeRDH:'customer-owner-phone',
  ZhuanxiangYSR:'客户专项验收人', ZhuanxiangYSRID:'customer-inspector', ZhuanxiangYSRDH:'customer-inspector-phone' };
const order = { YewuY:'订单负责人', YewuYID:'order-owner', YewuYDH:'order-owner-phone',
  ZhuanxiangYSR:'订单专项验收人', ZhuanxiangYSRID:'order-inspector', ZhuanxiangYSRDH:'order-inspector-phone' };
const specialRows = rows => rows.filter(r => [7,10].includes(Number(r.LeixingZ)));
function checkOwners(row, owner='order', inspector='order') {
  assert.equal(row.ShouhouRYID, owner+'-owner');
  assert.equal(row.HouxuFZRID, inspector+'-inspector');
  assert.equal(row.HouxuFZRDH, inspector+'-inspector-phone');
}
// 执行完整解析引擎，数据库替身保留商家、启用状态与唯一匹配语义。
function resolve(params, state, users) {
  const execute = new Function('V8', fs.readFileSync(enginePath,'utf8'));
  const V8 = { Param:params, DbTrans:{}, Action:{GetDateTimeNow:()=> '2026-11-03 14:00:00'}, FormEngine:{} };
  V8.FormEngine.GetFormData = (name,q) => {
    if (typeof name === 'object') { q=name; name=q.FormEngineKey; }
    const data = (name.toLowerCase()==='sys_user'?users:state[name.toLowerCase()]||[]).find(r=>r.Id===q.Id);
    return {Code:data?1:2,Data:data};
  };
  V8.FormEngine.GetTableData = (name,q) => {
    const rows=users.filter(u=>q._Where.every(([k,,v])=>String(u[k])===String(v)));
    return {Code:1,Data:rows,DataCount:rows.length};
  };
  return execute(V8);
}
function setup(extra={}) {
  const users=['order-owner','customer-owner','order-inspector','customer-inspector','service-1','support-1'].map(Id=>({
    Id,Name:Id,Phone:'account-phone',TenantId:'tenant-1',State:1,IsDeleted:0,
    RoleIds:Id==='support-1'?'["e757d4f5-e204-4039-9624-960bc3c60cbf"]':'[]'
  }));
  return fixture({customer:{...customer,...extra.customer},order:{...order,...extra.order},
    resolveOwners:(p,s)=>resolve(p,s,extra.users||users),...extra,
    ...(extra.customer?{customer:{...customer,...extra.customer}}:{}),
    ...(extra.order?{order:{...order,...extra.order}}:{})});
}
test('普通与续签收款、回访采用订单负责人和订单专项验收人，日期金额规则不变',()=>{
  for(const renewal of [0,1]){
    const f=setup({order:{RenewalInitialized:renewal}}),r=f.run();
    assert.equal(r.result.Code,1,r.result.Msg);
    assert.ok(specialRows(r.tasks).length>0);
    specialRows(r.tasks).forEach(row=>checkOwners(row));
    assert.ok(r.tasks.filter(r=>Number(r.LeixingZ)===10).every(r=>Number(r.ShouhouFY)>=0));
    assert.ok(f.calls.filter(c=>c.engine&&[7,10].includes(Number(c.params.Row.LeixingZ))).every(c=>c.params.AssignmentMode==='CollectionFollowup'));
  }
});
test('订单未配置时分别回退客户，人员与电话保持同一来源',()=>{
  const f=setup({order:{YewuY:'',YewuYID:'',ZhuanxiangYSR:'',ZhuanxiangYSRID:''}}),r=f.run();
  assert.equal(r.result.Code,1,r.result.Msg);specialRows(r.tasks).forEach(row=>checkOwners(row,'customer','customer'));
});
test('订单专项电话为空不串用客户电话；未配置任何人员时留空，不回退旧客服/售后',()=>{
  let f=setup({order:{ZhuanxiangYSRDH:''}}),r=f.run();
  assert.equal(r.result.Code,1,r.result.Msg);specialRows(r.tasks).forEach(row=>assert.equal(row.HouxuFZRDH,''));
  const blank={ZhuanxiangYSR:'',ZhuanxiangYSRID:'',FuzeR:'',FuzeRID:''};
  f=setup({customer:blank,order:{YewuY:'',YewuYID:'',ZhuanxiangYSR:'',ZhuanxiangYSRID:''}});r=f.run();
  assert.equal(r.result.Code,1,r.result.Msg);specialRows(r.tasks).forEach(row=>{assert.equal(row.HouxuFZRID,'');assert.equal(row.ShouhouRYID,'');});
});
test('指定专项人员跨商家、停用或不存在时整体失败，旧任务不被清理',()=>{
  for(const props of [{TenantId:'other'},{State:0},{Id:'missing'}]){
    const users=['order-owner','order-inspector'].map(Id=>({Id,Name:Id,TenantId:'tenant-1',State:1,IsDeleted:0,...(Id==='order-inspector'?props:{})}));
    const f=setup({users}),r=f.run();assert.equal(r.result.Code,0);assert.equal(f.calls.filter(c=>c.delete).length,0);
  }
});
test('预览后负责人或专项电话变化必须重新预览；非收款回访仍走原客服逻辑',()=>{
  const f=setup(),p=f.run({Action:'Preview'});assert.equal(p.result.Code,1);
  f.order.ZhuanxiangYSRDH='changed';const r=f.run({PreviewToken:p.result.Data.PreviewToken});assert.equal(r.result.Code,0);
  assert.match(r.result.Msg,/重新预览/);
  const g=setup(),all=g.run();assert.equal(all.result.Code,1,all.result.Msg);
  assert.ok(g.calls.filter(c=>c.engine&&![7,10].includes(Number(c.params.Row.LeixingZ))).every(c=>!c.params.AssignmentMode));
});
