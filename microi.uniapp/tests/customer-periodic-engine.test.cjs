const assert=require('node:assert/strict');
const {test}=require('node:test');
const {fixture}=require('./helpers/periodic-task-fixture.cjs');
const empty={BaoyangZQ:null,DanganCXZQ:null,HuifangZQ:null,ShuizhiJCZQ:null,ShoukuanZQ:null};
const noDevices={diy_kehusb:[],diy_dingdansp:[],diy_dingdansphc:[]};
const quiet=o=>fixture({customer:empty,tables:noDevices,...o});
const success=r=>assert.equal(r.result.Code,1,r.result.Msg);
const writes=f=>f.calls.filter(c=>c.add||c.delete||c.engine);

test('客户周期和日期全空，已审批订单独立生成回访；无设备/滤芯也成功',()=>{
  const f=quiet({customer:{...empty,FuwuKSSJ:null,FuwuJSSJ:null},order:{HuifangZQ:2}});
  const p=f.run({Action:'Preview'});success(p);assert.equal(p.result.Data.CanGenerate,true);assert.equal(p.result.Data.Orders[0].Sources.HuifangZQ,'Order');assert.equal(writes(f).length,0);
  const r=f.run({Action:'Generate',OrderIds:p.result.Data.OrderIds,PreviewToken:p.result.Data.PreviewToken});success(r);assert.equal(r.tasks.length,3);assert.ok(r.tasks.every(t=>t.DingdanID==='order-1'&&t.Leixing==='回访'));
});
test('订单逐字段优先、空白才回退客户、显式0不被客户周期覆盖',()=>{
  const f=fixture({order:{BaoyangZQ:'0',DanganCXZQ:' ',HuifangZQ:'2',ShuizhiJCZQ:0,ShoukuanZQ:0},tables:{diy_dingdansphc:[]}});
  const r=f.run();success(r);assert.ok(!r.tasks.some(t=>['保养','水质检测','收款'].includes(t.Leixing)));assert.equal(r.result.Data.Orders[0].Cycles.DanganCXZQ,3);assert.equal(r.result.Data.Orders[0].Cycles.HuifangZQ,2);
});
test('无同期独立保养时，周期换芯任务仍保存为换芯+保养并保留设备明细', () => {
  const f = fixture({ order: { BaoyangZQ: 0 } });
  const generated = f.run();
  success(generated);
  const combined = generated.tasks.filter(task => task.Leixing === '换芯+保养');
  assert.ok(combined.length > 0);
  assert.ok(generated.tasks.every(task => task.Leixing !== '换芯' && Number(task.LeixingZ) !== 3));
  assert.ok(combined.every(task => Number(task.LeixingZ) === 11));
  assert.ok(combined.every(task => f.state.diy_shouhousp.some(child => child.ShouhouDDID === task.Id)));
});
test('前端伪造周期、日期、指派人不改变数据库合同计划',()=>{
  const f=quiet({order:{HuifangZQ:3}}),r=f.run({HuifangZQ:1,FuwuKSSJ:'2020-01-01',FuwuJSSJ:'2099-01-01',ZhipaiRID:'forged'});success(r);
  assert.deepEqual(r.tasks.map(t=>t.YujiSHSJ.slice(0,10)),['2027-01-01','2027-04-30']);assert.ok(r.tasks.every(t=>t.ZhipaiRID==='operator-1'));
});
test('待审批及作废合同解释原因，预览与生成都不改数据',()=>{
  for(const status of [1,4]){const f=quiet({order:{HuifangZQ:1,DingdanZTZ:status}});const p=f.run({Action:'Preview'});success(p);assert.equal(p.result.Data.CanGenerate,false);assert.match(p.result.Data.Reason,status===1?/待审批/:/状态/);assert.equal(writes(f).length,0);assert.equal(f.run().result.Code,0);assert.equal(writes(f).length,0);}
});
test('无合同或无周期不触发任何清理',()=>{
  for(const opt of [{orders:[]},{}]){const f=quiet(opt);assert.equal(f.run().result.Code,0);assert.equal(writes(f).length,0);}
});
test('非法周期、无效日期及超长区间不能先删除旧任务',()=>{
  for(const order of [{HuifangZQ:-1},{HuifangZQ:'abc'},{HuifangZQ:1.5},{HuifangZQ:121},{HuifangZQ:1,FuwuKSSJ:'2027-02-30'},{HuifangZQ:1,FuwuJSSJ:'2040-01-01'}]){const f=quiet({order});assert.equal(f.run().result.Code,0);assert.equal(writes(f).length,0);}
});
test('多份合同使用各自周期和服务日期，待审批不妨碍确认可用合同',()=>{
  const f=quiet({order:{HuifangZQ:3}});f.state.diy_dingdan.push({...f.order,Id:'order-2',DingdanBH:'HT-2',HuifangZQ:1,FuwuKSSJ:'2028-02-01',FuwuJSSJ:'2028-05-31'},{...f.order,Id:'pending',DingdanZTZ:1});
  const p=f.run({Action:'Preview'});success(p);assert.equal(p.result.Data.Skipped.length,1);
  const r=f.run({OrderIds:p.result.Data.OrderIds,PreviewToken:p.result.Data.PreviewToken});success(r);assert.ok(r.tasks.filter(t=>t.DingdanID==='order-1').every(t=>t.YujiSHSJ.startsWith('2027')));assert.equal(r.tasks.filter(t=>t.DingdanID==='order-2').length,4);assert.ok(!r.tasks.some(t=>t.DingdanID==='pending'));
});
test('只选一份合同时保留其他合同、未关联历史任务及其设备明细',()=>{
  const f=quiet({order:{HuifangZQ:2}});f.state.diy_dingdan.push({...f.order,Id:'order-2'});
  f.state.diy_shouhoudd.push({Id:'other',KehuID:'customer-1',TenantId:'tenant-1',DingdanID:'order-2',ShifouZQXSH:1,ZhuangtaiZ:1},{Id:'legacy',KehuID:'customer-1',TenantId:'tenant-1',ShifouZQXSH:1,ZhuangtaiZ:1});
  f.state.diy_shouhousp.push({Id:'other-child',ShouhouDDID:'other'});
  success(f.run({OrderIds:['order-1']}));assert.ok(f.state.diy_shouhoudd.some(t=>t.Id==='other'));assert.ok(f.state.diy_shouhoudd.some(t=>t.Id==='legacy'));assert.ok(f.state.diy_shouhousp.some(t=>t.Id==='other-child'));
});
test('重复生成保持任务、设备明细、换芯统计的数量和计划一致，无孤儿',()=>{
  const f=fixture();success(f.run());const before=structuredClone(f.state);success(f.run());
  for(const name of ['diy_shouhoudd','diy_shouhousp','diy_huanxinlb'])assert.equal(f.state[name].length,before[name].length,name);
  assert.deepEqual(f.state.diy_shouhoudd.map(t=>[t.DingdanID,t.Leixing,t.YujiSHSJ,t.ShouhouFY]),before.diy_shouhoudd.map(t=>[t.DingdanID,t.Leixing,t.YujiSHSJ,t.ShouhouFY]));
  assert.ok(f.state.diy_shouhousp.every(c=>f.state.diy_shouhoudd.some(t=>t.Id===c.ShouhouDDID)));
  assert.ok(f.calls.some(c=>c.sql?.includes('FROM Diy_Dingdan ')&&c.sql.endsWith('FOR UPDATE')));assert.ok(f.calls.some(c=>c.sql?.includes('FROM Diy_ShouhouDD ')&&c.sql.endsWith('FOR UPDATE')));
});
test('已执行换芯保养任务、明细和对应统计保持不动，重建不再生成同一任务',()=>{
  const f=fixture();success(f.run());const done=f.state.diy_shouhoudd.find(t=>t.Leixing==='换芯+保养');done.ZhuangtaiZ=3;
  const saved=structuredClone(done),children=f.state.diy_shouhousp.filter(c=>c.ShouhouDDID===done.Id),count=f.state.diy_shouhoudd.length;
  const oldStats=f.state.diy_huanxinlb.filter(s=>s.YujiFWSJ===done.YujiSHSJ);success(f.run());assert.equal(f.state.diy_shouhoudd.length,count);assert.deepEqual(f.state.diy_shouhoudd.find(t=>t.Id===done.Id),saved);assert.ok(children.every(c=>f.state.diy_shouhousp.some(x=>x.Id===c.Id)));assert.ok(oldStats.every(c=>f.state.diy_huanxinlb.some(x=>x.Id===c.Id)));
});
test('预览后周期或任务状态变化拒绝提交，必须重新预览',()=>{
  const f=quiet({order:{HuifangZQ:2}});const p=f.run({Action:'Preview'});f.order.HuifangZQ=1;const r=f.run({PreviewToken:p.result.Data.PreviewToken});assert.equal(r.result.Code,0);assert.match(r.result.Msg,/重新预览/);assert.equal(writes(f).length,0);
});
test('客户隔离、权限撤销、停用用户和缺失身份均在写入前拒绝',()=>{
  for(const options of [{user:{TenantId:'other'}},{bindRoles:['sales']},{user:{State:2}},{missingUser:true},{roles:[]},{missingField:true}]){const f=quiet({order:{HuifangZQ:2},...options});assert.equal(f.run().result.Code,0);assert.equal(writes(f).length,0);}
  const f=quiet({order:{HuifangZQ:2}});assert.equal(f.run({},null).result.Code,0);assert.equal(writes(f).length,0);
});
test('伪造其他客户/商家合同范围不能生成',()=>{
  const f=quiet({order:{HuifangZQ:1}});f.state.diy_dingdan.push({...f.order,Id:'foreign',TenantId:'other'});
  assert.equal(f.run({OrderIds:['foreign']}).result.Code,0);assert.equal(writes(f).length,0);
});
test('设备服务按合同展开并取交集，不把其他合同设备带入',()=>{
  const f=fixture({customer:empty,order:{BaoyangZQ:1}});
  f.state.diy_dingdan.push({...f.order,Id:'order-2',DingdanBH:'HT-2',FuwuKSSJ:'2028-01-01',FuwuJSSJ:'2028-04-15'});
  f.state.diy_dingdansp.push({Id:'product-2',DingdanID:'order-2',KehuID:'customer-1',TenantId:'tenant-1'});
  f.state.diy_order_device_service.push({Id:'period',CustomerId:'customer-1',TenantId:'tenant-1',Status:'Approved',DeviceId:'device-1',OrderId:'order-2',ProductId:'product-2',StartDate:'2028-02-01',EndDate:'2028-06-30'});
  success(f.run({OrderIds:['order-2']}));assert.ok(f.state.diy_shouhoudd.length>0);assert.ok(f.state.diy_shouhoudd.every(t=>t.DingdanID==='order-2'&&t.YujiSHSJ.slice(0,10)>='2028-02-01'&&t.YujiSHSJ.slice(0,10)<='2028-04-15'));assert.ok(f.state.diy_shouhousp.every(c=>c.DingdanSPID==='product-2'));
});
test('续签审批后可生成，保持本合同金额分摊与订单状态7兼容',()=>{
  const f=quiet({order:{RenewalInitialized:1,DingdanZTZ:7,ShoukuanZQ:3,DingdanJE:100.01}});success(f.run({RenewalOrderId:'order-1'}));assert.equal(f.state.diy_shouhoudd.reduce((n,t)=>n+Math.round(t.ShouhouFY*100),0),10001);assert.ok(!f.calls.some(c=>c.engine==='xjy-order-draft-context'));
});
test('续签入口不能对普通订单或未审批订单绕过检查',()=>{
  for(const order of [{HuifangZQ:1},{HuifangZQ:1,RenewalInitialized:1,DingdanZTZ:1}]){const f=quiet({order});assert.equal(f.run({RenewalOrderId:'order-1'}).result.Code,0);assert.equal(writes(f).length,0);}
});
test('写入失败回滚旧任务、明细及统计',()=>{
  const f=fixture({failTable:'diy_shouhousp'});f.state.diy_shouhoudd.push({Id:'old',KehuID:'customer-1',TenantId:'tenant-1',DingdanID:'order-1',ShifouZQXSH:1,ZhuangtaiZ:1});const before=structuredClone(f.state);const r=f.run();assert.equal(r.result.Code,0);assert.match(r.result.Msg,/模拟写入失败/);assert.deepEqual(f.state,before);
});
test('月末排程不越过合同结束日；2月日期不会滚到3月',()=>{
  const f=quiet({order:{HuifangZQ:1,FuwuKSSJ:'2028-01-31',FuwuJSSJ:'2028-04-15'}});success(f.run());assert.deepEqual(f.state.diy_shouhoudd.map(t=>t.YujiSHSJ.slice(0,10)),['2028-01-31','2028-02-29','2028-03-31']);
});
test('已执行任务金额变化时拒绝重复生成收款，并保持原记录',()=>{
  const f=quiet({order:{ShoukuanZQ:3}});success(f.run());f.state.diy_shouhoudd[0].ZhuangtaiZ=3;const before=structuredClone(f.state.diy_shouhoudd);f.order.DingdanJE=1500;
  const r=f.run();assert.equal(r.result.Code,0);assert.match(r.result.Msg,/已执行任务冲突/);assert.equal(writes(f).length,0);assert.deepEqual(f.state.diy_shouhoudd,before);
});
test('历史私有客户状态未填写仍可生成，明确公海状态2拒绝',()=>{
  const f=quiet({customer:{...empty,KehuGJZTZ:null},order:{HuifangZQ:3}});success(f.run());f.customer.KehuGJZTZ=2;assert.equal(f.run().result.Code,0);assert.equal(writes(f).length,0);
});
