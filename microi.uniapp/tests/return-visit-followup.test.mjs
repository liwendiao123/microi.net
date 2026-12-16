import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { createHash } from 'node:crypto'

const source = fs.readFileSync(new URL('../src/tenants/xjy/api-engines/shouhoudd_finish.js', import.meta.url), 'utf8')
const planSource = fs.readFileSync(new URL('../src/tenants/xjy/api-engines/shouhoudd_next_return_visit.js', import.meta.url), 'utf8')
function execute({ params = {}, taskPatch = {}, userPatch = {}, existing, failFollowup = false, nextTask = null,
  needMerchantAcceptance = 0, orderPatch = {}, assignees = {} } = {}) {
  const task = { Id: 'task-1', Leixing: '回访', LeixingZ: 7, ZhuangtaiZ: 2, KehuID: 'customer', TenantId: 'tenant', ShouhouRYID: 'owner', ShouhouFWBH: 'SH1', ...taskPatch }
  const writes = []
  const notifications = []
  const V8 = {
    Param: { Id: task.Id, Jieguo: '回访设备运行情况正常', GenjinFS: '电话', GenjinFSZ: 'forged', GenjinSJ: '2026-11-05 17:30:00', ...params },
    CurrentUser: { Id: 'owner', TenantId: 'tenant', Level: 1, ...userPatch },
    DbTrans: { FromSql: sql => ({ AddInParameter() { return this }, First: () => sql.includes('FOR UPDATE') ? { Id: task.Id } : nextTask }) },
    Db: { FromSql: () => ({ AddInParameter() { return this }, First: () => null }) },
    Action: { GetDateTimeNow: () => '2026-11-05 18:00:00' },
    EncryptHelper: { SHA256: value => createHash('sha256').update(value).digest('hex') },
    ApiEngine: { Run(key, params, transaction) {
      assert.equal(transaction, V8.DbTrans)
      if (key === 'msg_event') {
        notifications.push(params)
        return { Code: 1 }
      }
      assert.equal(key, 'shouhoudd_next_return_visit')
      return vm.runInNewContext(`(function(){${planSource}\n})()`, { V8: { ...V8, Param: params } })
    } },
    FormEngine: {
      GetFormData(...args) {
        const table = typeof args[0] === 'object' ? args[0].FormEngineKey : args[0]
        if (table === 'Diy_ShouhouDD') return { Code: 1, Data: task }
        if (table === 'Diy_Dingdan') return { Code: 1, Data: { Id: task.DingdanID, KehuID: task.KehuID, TenantId: task.TenantId, ...orderPatch } }
        if (table === 'Diy_ShouhouTypePolicy') return { Code: 1, Data: { Enabled: 1, NeedMerchantAcceptance: needMerchantAcceptance, NeedCustomerAcceptance: 0, NeedEvaluation: 0, AllowTaskOverride: 0 } }
        if (table === 'Sys_BaseData') return V8.Param.GenjinFS === '电话' ? { Code: 1, Data: { Key: '1', Value: '电话' } } : { Code: 2 }
        if (table === 'Diy_Kehu') return { Code: 1, Data: { Id: 'customer', KehuMC: '客户', TenantId: 'tenant', ZuijinGJSJ: '2026-11-04 09:00:00' } }
        if (table === 'Sys_User') {
          const id = typeof args[0] === 'object' ? args[0].Id : args[1].Id
          if (id === 'owner') return { Code: 1, Data: { Id: id, Name: '负责人', TenantId: 'tenant', State: 1 } }
          return assignees[id] ? { Code: 1, Data: { Id: id, ...assignees[id] } } : { Code: 2 }
        }
        if (table === 'Diy_GenjinJL') return existing ? { Code: 1, Data: existing } : { Code: 2 }
        if (table === 'Diy_KehuSB') return { Code: 2 }
        throw new Error(`Unexpected table ${table}`)
      },
      AddFormData(table, row, transaction) {
        if (typeof table === 'object') {
          writes.push({ action: 'add', table: table.FormEngineKey, row: table, transaction: row })
        } else {
          writes.push({ action: 'add', table, row, transaction })
        }
        return { Code: failFollowup ? 0 : 1, Msg: '同步失败' }
      },
      UptFormData(table, row, transaction) { writes.push({ action: 'update', table, row, transaction }); return { Code: 1 } }
    }
  }
  const result = vm.runInNewContext(`(function(){${source}\n})()`, { V8 }) || V8.Result
  return { result, writes, notifications, V8 }
}

test('回访生成真实客户/负责人/来源并重算方式Key，所有写入共用事务', () => {
  const { result, writes, V8 } = execute()
  assert.equal(result.Code, 1)
  const row = writes.find(x => x.table === 'Diy_GenjinJL').row
  assert.equal(row.Id, 'task-1'); assert.equal(row.SourceTaskId, 'task-1')
  assert.equal(row.RecordType, 'return_visit'); assert.equal(row.GenjinFSZ, '1')
  assert.equal(row.KehuID, 'customer'); assert.equal(JSON.parse(row.BaifangR)[0].Id, 'owner')
  assert.equal(row.BaifangDXLX, '客户')
  assert.equal(row.GenjinJL, '回访设备运行情况正常')
  assert.equal(writes.at(-1).row.Jieguo, row.GenjinJL)
  assert.equal(row.ShenpiZT, '待审批'); assert.equal(row.ShifouYHFSC, 1)
  assert.ok(writes.every(x => x.transaction === V8.DbTrans))
  assert.equal(writes.at(-1).table, 'Diy_ShouhouDD')
})
test('周期回访以服务端下一期计划覆盖伪造时间，支持旧客户端与逾期补录，并同步三个业务表', () => {
  const r = execute({ taskPatch: { ShifouZQXSH: 1, DingdanID: 'order', YujiSHSJ: '2025-10-01 16:00' },
    nextTask: { Id: 'next', ShouhouFWBH: 'SH2', YujiSHSJ: '2026-10-01 16:00:45' }, params: { XiaciGJRQ: '2099-01-01 12:00:00' } })
  assert.equal(r.result.Code, 1)
  for (const table of ['Diy_GenjinJL', 'Diy_Kehu', 'Diy_ShouhouDD']) assert.equal(r.writes.find(x => x.table === table).row.XiaciGJRQ, '2026-10-01 16:00:45')
})
test('最后一期清空任务及来源记录的旧下次时间，计划变更则拒绝任何写入', () => {
  const taskPatch = { ShifouZQXSH: 1, DingdanID: 'order', YujiSHSJ: '2026-10-01 16:00' }
  const last = execute({ taskPatch, params: { XiaciGJRQ: '2099-01-01 12:00' } })
  assert.equal(last.result.Code, 1)
  assert.equal(last.writes.find(x => x.table === 'Diy_GenjinJL').row.XiaciGJRQ, '')
  assert.equal(last.writes.at(-1).row.XiaciGJRQ, '')
  const stale = execute({ taskPatch, params: { FollowupPlanToken: 'stale' } })
  assert.equal(stale.result.Code, 0); assert.match(stale.result.Msg, /计划已变更/); assert.equal(stale.writes.length, 0)
})
for (const [name, params] of [['伪造方式', { GenjinFS: '未知' }], ['超长汇总', { Jieguo: '字'.repeat(1501) }], ['非法日期', { GenjinSJ: '2026-02-30 12:00:00' }], ['倒序时间', { XiaciGJRQ: '2026-11-04 12:00:00' }]]) {
  test(`${name}阻止完成且无写入`, () => { const r = execute({ params }); assert.equal(r.result.Code, 0); assert.equal(r.writes.length, 0) })
}
for (const value of ['', null, ' ']) test(`可选回访字段留空（${JSON.stringify(value)}）可同步，空时间使用服务完成时间`, () => {
  const { result, writes } = execute({ params: { Jieguo: value, GenjinFS: value, GenjinSJ: value, XiaciGJRQ: value, BaifangDXLX: '供应商', KehuID: 'forged' } })
  assert.equal(result.Code, 1)
  const row = writes.find(x => x.table === 'Diy_GenjinJL').row
  assert.equal(row.GenjinJL, '')
  assert.equal(row.GenjinFS, '')
  assert.equal(row.GenjinFSZ, null)
  assert.equal(row.GenjinSJ, '2026-11-05 18:00:00')
  assert.equal(row.BaifangDXLX, '客户')
  assert.equal(row.KehuID, 'customer')
  assert.equal(row.RecordType, 'return_visit')
})
test('其他负责人和跨商家拒绝直调', () => {
  for (const userPatch of [{ Id: 'other' }, { TenantId: 'other', Level: 999 }]) {
    const r = execute({ userPatch }); assert.equal(r.result.Code, 0); assert.equal(r.writes.length, 0)
  }
})
test('记录写入失败时不推进任务', () => { const r = execute({ failFollowup: true }); assert.equal(r.result.Code, 0); assert.ok(!r.writes.some(x => x.table === 'Diy_ShouhouDD')) })
test('PC分钟精度和移动秒精度的同一时间可正常保存', () => {
  const r = execute({ params: { XiaciGJRQ: '2026-11-05 17:30' } })
  assert.equal(r.result.Code, 1)
  assert.equal(r.writes.find(x => x.table === 'Diy_GenjinJL').row.XiaciGJRQ, '2026-11-05 17:30:00')
})
test('退回重提更新同一记录，冲突来源拒绝覆盖', () => {
  const r = execute({ existing: { Id: 'task-1', SourceTaskId: 'task-1' } })
  assert.equal(r.result.Code, 1); assert.equal(r.writes[0].action, 'update')
  const conflict = execute({ existing: { Id: 'task-1', SourceTaskId: 'other' } })
  assert.equal(conflict.result.Code, 0); assert.equal(conflict.writes.length, 0)
})
test('非回访保持原有选填和状态流程', () => {
  const r = execute({ taskPatch: { Leixing: '维修', LeixingZ: 4 }, params: { Jieguo: '', GenjinFS: '', GenjinSJ: '' } })
  assert.equal(r.result.Code, 1); assert.ok(!r.writes.some(x => x.table === 'Diy_GenjinJL'))
})

const assignedInspector = { Name: '专项验收人', TenantId: 'tenant', State: 1, IsDeleted: 0, RoleIds: '[{"Id":"finance"}]' }
const supportEmployee = { Name: '订单客服', TenantId: 'tenant', State: 1, IsDeleted: 0, RoleIds: '[{"Id":"e757d4f5-e204-4039-9624-960bc3c60cbf"}]' }
const assignment = {
  DingdanID: 'order',
  ShifouZQXSH: 1,
  YujiSHSJ: '2026-11-05 17:00:00',
  HouxuFZRID: 'inspector',
  HouxuFZR: '专项验收人',
  HouxuFZRDH: '合同专项电话',
  HouxuFPLY: '合同订单专项验收人员'
}

for (const [type, code] of [['收款', 10], ['回访', 7]]) {
  test(`周期${type}完成保留财务专项验收人及其分配来源`, () => {
    const { result, writes, notifications } = execute({
      taskPatch: { ...assignment, Leixing: type, LeixingZ: code },
      orderPatch: { ZhaunshuKFID: 'support' },
      assignees: { inspector: assignedInspector, support: supportEmployee },
      needMerchantAcceptance: 1,
      params: { HouxuFZRID: 'support' }
    })
    assert.equal(result.Code, 1, result.Msg)
    const update = writes.find(write => write.table === 'Diy_ShouhouDD').row
    assert.equal(update.ZhuangtaiZ, 11)
    assert.equal(update.HouxuFPSJ, update.FinishTime)
    for (const field of ['HouxuFZRID', 'HouxuFZR', 'HouxuFZRDH', 'HouxuFPLY']) {
      assert.equal(update[field] ?? assignment[field], assignment[field])
    }
    const flowLog = writes.find(write => write.table === 'Diy_ShouhouFlowLog').row
    assert.equal(flowLog.ActionKey, 'supportAssigned')
    assert.deepEqual(JSON.parse(flowLog.ContextJson), { SupportUserId: 'inspector', Source: assignment.HouxuFPLY })
    assert.equal(notifications.length, 1)
    assert.deepEqual(Array.from(notifications[0].ReceiverUserIds), ['inspector'])
  })
}

test('周期收款专项验收账号找不到、已删除、停用或跨商家时拒绝改派和写入', () => {
  for (const inspector of [null, { ...assignedInspector, IsDeleted: 1 }, { ...assignedInspector, State: 0 }, { ...assignedInspector, TenantId: 'other' }]) {
    const { result, writes } = execute({
      taskPatch: { ...assignment, Leixing: '收款', LeixingZ: 10 },
      orderPatch: { ZhaunshuKFID: 'support' },
      assignees: { inspector, support: supportEmployee },
      needMerchantAcceptance: 1
    })
    assert.equal(result.Code, 0)
    assert.match(result.Msg, /专项验收/)
    assert.deepEqual(writes, [])
  }
})

test('非周期收款与未指定专项人员的历史任务沿用原客服分配', () => {
  for (const overrides of [{ ShifouZQXSH: 0 }, { HouxuFZRID: '' }]) {
    const { result, writes } = execute({
      taskPatch: { ...assignment, Leixing: '收款', LeixingZ: 10, ...overrides },
      orderPatch: { ZhaunshuKFID: 'support' },
      assignees: { inspector: assignedInspector, support: supportEmployee },
      needMerchantAcceptance: 1
    })
    assert.equal(result.Code, 1)
    assert.equal(writes.find(write => write.table === 'Diy_ShouhouDD').row.HouxuFZRID, 'support')
  }
})

test('仅真实收款任务可保存预计收款日期，省略保留原值，空串可清空', () => {
  for (const value of ['2026-11-20', '', undefined]) {
    const r = execute({ taskPatch: { Leixing: '收款', LeixingZ: 10, YujiSKSJ: '2026-11-10' }, params: { YujiSKSJ: value } })
    assert.equal(r.result.Code, 1)
    const row = r.writes.find(x => x.table === 'Diy_ShouhouDD').row
    if (value === undefined) assert.equal(Object.hasOwn(row, 'YujiSKSJ'), false)
    else assert.equal(row.YujiSKSJ, value)
    assert.equal(r.writes.find(x => x.table === 'Diy_ShouhouDD').transaction, r.V8.DbTrans)
  }
  const other = execute({ params: { YujiSKSJ: '2026-11-20' } })
  assert.equal(Object.hasOwn(other.writes.find(x => x.table === 'Diy_ShouhouDD').row, 'YujiSKSJ'), false)
})

for (const field of ['KaipiaoSJ', 'ShoukuanDZSJ']) test(`服务完成独立保存${field}，省略不覆盖且非收款忽略`, () => {
  for (const value of ['2026-11-21', '', undefined, null]) {
    const r = execute({ taskPatch: { Leixing: '收款', LeixingZ: 10, [field]: '2026-11-20' }, params: { [field]: value, YujiSKSJ: '2026-11-19' } })
    assert.equal(r.result.Code, 1)
    const row = r.writes.find(x => x.table === 'Diy_ShouhouDD').row
    if (value == null) assert.equal(Object.hasOwn(row, field), false)
    else assert.equal(row[field], value)
    assert.equal(row.YujiSKSJ, '2026-11-19')
    assert.equal(r.writes.find(x => x.table === 'Diy_ShouhouDD').transaction, r.V8.DbTrans)
  }
  const other = execute({ params: { [field]: '2026-11-20' } })
  assert.equal(Object.hasOwn(other.writes.at(-1).row, field), false)
  for (const value of ['2026-02-30', 'abc', '2026-11-20 12:00:00']) {
    const invalid = execute({ taskPatch: { Leixing: '收款', LeixingZ: 10 }, params: { [field]: value } })
    assert.equal(invalid.result.Code, 0)
    assert.equal(invalid.writes.length, 0)
  }
})

for (const value of ['2026-02-30', '2026-13-01', '2026-11-20 12:00:00', 'abc']) test(`预计收款日期拒绝非法日历值：${value}`, () => {
  const r = execute({ taskPatch: { Leixing: '收款', LeixingZ: 10 }, params: { YujiSKSJ: value } })
  assert.equal(r.result.Code, 0)
  assert.equal(r.writes.length, 0)
})

test('PC新增、编辑、查看和动态切换均按收款类型显示日期，隐藏不清空原值', () => {
  const source = fs.readFileSync(new URL('../src/tenants/xjy/form-config/after-sales-in-form.js', import.meta.url), 'utf8')
  const start = source.indexOf('window.VisibleFunc = function()')
  const end = source.indexOf('window.VisibleFunc();', start)
  for (const mode of ['Add', 'Edit', 'View']) {
    const values = new Map()
    const V8 = { FormMode: mode, Form: { Leixing: '收款', YujiSKSJ: '2026-11-20', ShoukuanDZSJ: '2026-11-21' }, FieldSet: (name, property, value) => values.set(`${name}.${property}`, value) }
    const sandbox = { V8, window: {}, $: () => ({ text() {} }) }
    vm.runInNewContext(source.slice(start, end) + ';window.VisibleFunc();', sandbox)
    assert.equal(values.get('YujiSKSJ.Visible'), true)
    assert.equal(values.get('ShoukuanDZSJ.Visible'), true)
    assert.equal(values.get('KaipiaoSJ.Visible'), true)
    assert.equal(values.get('ShangmenSJ.Visible'), false)
    assert.equal(values.get('FinishTime.Visible'), false)
    V8.Form.Leixing = '维修'
    sandbox.window.VisibleFunc()
    assert.equal(values.get('YujiSKSJ.Visible'), false)
    assert.equal(values.get('ShoukuanDZSJ.Visible'), false)
    assert.equal(values.get('KaipiaoSJ.Visible'), false)
    assert.equal(values.get('ShangmenSJ.Visible'), true)
    assert.equal(values.get('FinishTime.Visible'), true)
    assert.equal(V8.Form.YujiSKSJ, '2026-11-20')
    assert.equal(V8.Form.ShoukuanDZSJ, '2026-11-21')
  }
})
test('普通跟进不能伪造来源，旧标记投影为正确类型', () => {
  const before = fs.readFileSync(new URL('../src/tenants/xjy/api-engines/followup-submit-before.js', import.meta.url), 'utf8')
  const V8 = { FormSubmitAction: 'Add', Form: { RecordType: 'return_visit', SourceTaskId: 'forged', ShifouYHFSC: 1 }, CurrentUser: { TenantId: 'tenant' } }
  vm.runInNewContext(`(function(){${before}\n})()`, { V8 })
  assert.equal(V8.Form.RecordType, 'manual'); assert.equal(V8.Form.SourceTaskId, null)
  const filter = fs.readFileSync(new URL('../src/tenants/xjy/api-engines/followup-data-filter.js', import.meta.url), 'utf8')
  for (const value of [0, 1]) { const V8 = { Form: { ShifouYHFSC: value } }; vm.runInNewContext(filter, { V8 }); assert.equal(V8.Form.RecordType, value ? 'return_visit' : 'manual') }
})
test('PC回访服务汇总、跟进方式和时间均选填，新增指派和其他服务类型也不被阻断', () => {
  const source = fs.readFileSync(new URL('../src/tenants/xjy/form-config/after-sales-in-form.js', import.meta.url), 'utf8')
  const start = source.indexOf('window.VisibleFunc = function()')
  const end = source.indexOf('window.VisibleFunc();', start)
  for (const [type, mode, state] of [['回访', 'Edit', 2], ['回访', 'Add', 1], ['回访', 'Edit', 1], ['回访', 'Edit', 10], ['维修', 'Edit', 2]]) {
    const values = new Map()
    const V8 = { FormMode: mode, Form: { Leixing: type, ZhuangtaiZ: state }, FieldSet: (name, property, value) => values.set(`${name}.${property}`, value) }
    vm.runInNewContext(source.slice(start, end) + ';window.VisibleFunc();', { V8, window: {}, $: () => ({ text() {} }) })
    for (const field of ['GenjinFS', 'GenjinSJ', 'Jieguo']) assert.equal(values.get(`${field}.Required`), false)
  }
})
