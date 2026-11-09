const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { fixture } = require('./helpers/periodic-task-fixture.cjs');

const eventPath = path.resolve(__dirname, '../../Microi-V8-Engine/集福鲤平台 (api.jifulii.com)/xjy.Product.Internal/表单引擎/售后订单（Diy_ShouhouDD）/表单V8事件/后端数据处理V8事件（ServerDataV8）.js');
const eventCode = fs.readFileSync(eventPath, 'utf8');
const cyclesOff = { BaoyangZQ: 0, DanganCXZQ: 0, HuifangZQ: 0, ShuizhiJCZQ: 0, ShoukuanZQ: 0 };

// 只提供查询能力，确保历史详情补全不会写回任务或触发业务动作。
function readDetail(patch = {}, devices = [], products = [], param) {
  const task = { Id: 'task-1', Leixing: '换芯', ShifouZQXSH: 1, ShangpinMC: null, ShebeiSL: null, ShebeiHC: null, ...patch };
  const calls = [];
  const db = { FromSql(sql) {
    const args = {};
    return {
      AddInParameter(key, value) { args[key] = value; return this; },
      ToArray() {
        assert.equal(args['@task'], task.Id);
        calls.push({ sql, args });
        return structuredClone(sql.includes('FROM Diy_DingdanSP') ? products : devices);
      }
    };
  } };
  vm.runInNewContext(eventCode, { V8: { Form: task, Param: param || { Id: task.Id }, Db: db } });
  return { task, calls };
}

test('历史周期换芯从本任务设备补齐名称，去重并保持数量、耗材和金额不变', () => {
  const { task, calls } = readDetail({ ShouhouFY: '120.00' }, [{ Name: ' 设备甲 ' }, { Name: '设备乙' }, { Name: '设备甲' }]);
  assert.equal(task.ShangpinMC, '设备甲、设备乙');
  assert.equal(task.ShebeiSL, null);
  assert.equal(task.ShebeiHC, null);
  assert.equal(task.ShouhouFY, '120.00');
  assert.equal(calls.length, 1);
});

test('历史周期收款无任务设备时只从本合同商品补齐名称', () => {
  const { task, calls } = readDetail({ Leixing: '收款', DingdanID: 'order-1' }, [], [{ Name: '合同设备甲' }, { Name: '合同设备乙' }]);
  assert.equal(task.ShangpinMC, '合同设备甲、合同设备乙');
  assert.equal(calls.length, 2);
  assert.match(calls[1].sql, /p\.DingdanID\s*=\s*t\.DingdanID/);
  assert.match(calls[1].sql, /p\.KehuID\s*=\s*t\.KehuID/);
  assert.match(calls[1].sql, /p\.TenantId/);
  assert.match(calls[1].sql, /p\.IsDeleted/);
});

test('已有名称、列表读取、投影外字段和非周期维修均不扩张读取', () => {
  for (const [patch, param] of [
    [{ ShangpinMC: '已保存名称' }], [{ ShangpinMC: undefined }],
    [{}, {}], [{}, { Id: 'other-task' }], [{ Leixing: '维修', ShifouZQXSH: 0 }]
  ]) {
    if (Object.hasOwn(patch, 'ShangpinMC') && patch.ShangpinMC === undefined) {
      // 精确验证字段投影，不用值为 undefined 的自有属性代替字段缺失。
      const code = eventCode;
      const task = { Id: 'task-1', Leixing: '换芯', ShifouZQXSH: 1 };
      vm.runInNewContext(code, { V8: { Form: task, Param: { Id: task.Id }, Db: { FromSql() { assert.fail('投影外不能查名称'); } } } });
      assert.equal(Object.hasOwn(task, 'ShangpinMC'), false);
    } else assert.equal(readDetail(patch, [], [], param).calls.length, 0);
  }
});

test('周期名称兼容 Switch 布尔值，长名称按既有50字符限制省略', () => {
  const name = '甲'.repeat(50) + '乙';
  const { task } = readDetail({ ShifouZQXSH: true }, [{ Name: name }]);
  assert.equal(task.ShangpinMC, '甲'.repeat(49) + '…');
});

test('缺少商品来源保持空值，设备明细存在时不混入合同的其他商品', () => {
  assert.equal(readDetail().task.ShangpinMC, null);
  const { task, calls } = readDetail({}, [{ Name: '' }], [{ Name: '不属于任务范围的合同商品' }]);
  assert.equal(task.ShangpinMC, null);
  assert.equal(calls.length, 1);
});

test('安装详情继续补齐名称、设备数及耗材，保留既有行为', () => {
  const { task } = readDetail({ Leixing: '安装', ShifouZQXSH: 0 }, [{ DeviceId: 'd1', ShebeiMC: '安装设备', ShebeiXH: 'X1', ShebeiHCNR: '滤芯甲' }]);
  assert.equal(task.ShangpinMC, '安装设备');
  assert.equal(task.ShebeiSL, '1');
  assert.equal(task.ShebeiHC, '安装设备-X1-滤芯甲');
});

test('新生成的设备周期任务保存设备名称，无设备的收款和回访保存本合同商品名称', () => {
  const f = fixture({ tables: { diy_dingdansp: [{ Id: 'product-1', DingdanID: 'order-1', KehuID: 'customer-1', TenantId: 'tenant-1', ShangpinMC: '合同商品甲' }] } });
  const result = f.run();
  assert.equal(result.result.Code, 1, result.result.Msg);
  assert.ok(f.state.diy_shouhoudd.length > 0);
  for (const task of f.state.diy_shouhoudd) {
    const children = f.state.diy_shouhousp.filter(row => row.ShouhouDDID === task.Id);
    assert.equal(task.ShangpinMC, children.length ? '设备甲' : '合同商品甲', task.Leixing);
  }
});

test('无设备也能生成带名称的周期收款，多合同与商家商品不串用', () => {
  const product = { Id: 'p1', DingdanID: 'order-1', KehuID: 'customer-1', TenantId: 'tenant-1', ShangpinMC: '合同设备' };
  const f = fixture({ customer: cyclesOff, order: { ShoukuanZQ: 3 }, tables: {
    diy_kehusb: [], diy_dingdansphc: [],
    diy_dingdansp: [product, { ...product, Id: 'p2', DingdanID: 'other-order', ShangpinMC: '其他合同设备' },
      { ...product, Id: 'p3', TenantId: 'other-tenant', ShangpinMC: '其他商家设备' }]
  } });
  assert.equal(f.run().result.Code, 1);
  assert.ok(f.state.diy_shouhoudd.length > 0);
  assert.ok(f.state.diy_shouhoudd.every(task => task.ShangpinMC === '合同设备'));
});

test('续签收款也保存名称，名称改变使旧预览失效且不产生写入', () => {
  const product = { Id: 'p1', DingdanID: 'order-1', KehuID: 'customer-1', TenantId: 'tenant-1', ShangpinMC: '续签商品甲' };
  const f = fixture({ customer: cyclesOff, order: { RenewalInitialized: 1, DingdanZTZ: 7, ShoukuanZQ: 3 }, tables: { diy_kehusb: [], diy_dingdansphc: [], diy_dingdansp: [product] } });
  const preview = f.run({ Action: 'Preview', RenewalOrderId: 'order-1' });
  assert.equal(preview.result.Code, 1);
  product.ShangpinMC = '已变更名称';
  assert.equal(f.run({ RenewalOrderId: 'order-1', PreviewToken: preview.result.Data.PreviewToken }).result.Code, 0);
  assert.equal(f.calls.filter(call => call.add || call.delete || call.engine).length, 0);
  assert.equal(f.run({ RenewalOrderId: 'order-1' }).result.Code, 1);
  assert.ok(f.state.diy_shouhoudd.every(task => task.ShangpinMC === '已变更名称'));
});

test('同合同不同服务区间的任务只保存自身设备名称，长名称摘要不超过字段容量', () => {
  const f = fixture({ customer: cyclesOff, order: { BaoyangZQ: 1 }, tables: { diy_dingdansphc: [] } });
  const device = f.state.diy_kehusb[0];
  device.FuwuJSSJ = '2027-03-01';
  f.state.diy_kehusb.push({ ...device, Id: 'device-2', ShangpinMC: '设备乙', FuwuKSSJ: '2027-04-01', FuwuJSSJ: '2027-06-01' });
  assert.equal(f.run().result.Code, 1);
  assert.equal(f.state.diy_shouhoudd.find(task => task.YujiSHSJ.startsWith('2027-02-')).ShangpinMC, '设备甲');
  assert.equal(f.state.diy_shouhoudd.find(task => task.YujiSHSJ.startsWith('2027-05-')).ShangpinMC, '设备乙');
  device.ShangpinMC = '甲'.repeat(50);
  f.state.diy_kehusb.push({ ...device, Id: 'device-3', ShangpinMC: '设备丙' });
  assert.equal(f.run().result.Code, 1);
  assert.equal(f.state.diy_shouhoudd.find(task => task.YujiSHSJ.startsWith('2027-02-')).ShangpinMC, '甲'.repeat(49) + '…');
});
