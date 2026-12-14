import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import workspacePaths from '../scripts/lib/workspace-paths.js'
import { composeDetailPhoneRows, readDetailPhoneBindings } from '../src/platform/detail-contact-phone.mjs'
import * as fieldVisibility from '../src/platform/native-field-visibility.mjs'
import * as treeOptions from '../src/platform/native-tree-options.mjs'
import { paymentResultForDisplay } from '../src/pages/task/utils/payment-progress.mjs'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const engine = key => new Function('V8', fs.readFileSync(workspacePaths.findSyncedXjyEngine(appRoot, key), 'utf8'))
const acceptance = engine('task_acceptance')
const legacy = engine('shouhou_yanshou')
const pcButton = new Function('V8', fs.readFileSync(new URL('../../Microi-V8-Engine/集福鲤平台 (api.jifulii.com)/xjy.Product.Internal/模块引擎/订单管理（26011406-298b-44f8-b7c9-32975fb4d447）/售后任务（aab7df97-4009-4d9f-89f7-ed30e5eba3fb）/[表单]更多按钮（FormBtns）/商家验收通过（a5e16b3d-c542-4f0c-9685-71b1c8aed403）.js', import.meta.url), 'utf8'))
const detailSource = fs.readFileSync(new URL('../src/pages/task/detail.vue', import.meta.url), 'utf8')
const { descriptor } = parse(detailSource)
const stripImports = source => source.replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '')
// 使用真实元数据归一化和分组链路；预先拼好的 groups 无法复现 AppVisible=0 被提前过滤的问题。
const nativeFormSource = stripImports(fs.readFileSync(new URL('../src/platform/native-form.js', import.meta.url), 'utf8'))
  .replace(/export default/, 'const exported =').replace(/export (?=(?:async )?function|const)/g, '')
const { createNativeFormDefinition } = vm.runInNewContext(nativeFormSource + ';({createNativeFormDefinition})', {
  ...fieldVisibility, ...treeOptions, getUser: () => ({}),
  nativeControls: JSON.parse(fs.readFileSync(new URL('../src/config/mci-native-controls.json', import.meta.url), 'utf8'))
})
const paymentDates = ['YujiSKSJ', 'KaipiaoSJ', 'ShoukuanDZSJ']
function paymentDefinition({ resultGroupFirst = false, dateRole = '', groupRole = '' } = {}) {
  const group = (Name, Label, BindRole = '') => ({ Name, Label, Component: 'CollapseGroup', Visible: 1, AppVisible: 1, BindRole, Config: '{"CollapseGroup":{"ScopeMode":"UntilNextGroup","ShowFieldCount":false}}' })
  const dates = paymentDates.map((Name, index) => ({ Name, Label: ['预计收款时间', '开票时间', '收款到账时间'][index], Component: 'DateTime', Visible: 0, AppVisible: 0, BindRole: dateRole, Config: '{"DateTimeType":"date"}' }))
  return createNativeFormDefinition({}, [
    group('Service', '服务信息', groupRole),
    { Name: 'TenantName', Label: '所属商家', Component: 'Text', Visible: 1, AppVisible: 1 },
    ...(resultGroupFirst ? [group('Result', '处理结果')] : []),
    ...dates,
    { Name: 'InternalMemo', Label: '内部字段', Component: 'Text', Visible: 0, AppVisible: 0 },
    ...(!resultGroupFirst ? [group('Result', '处理结果')] : []),
    { Name: 'Jieguo', Label: '收款过程', Component: 'Textarea', Visible: 1, AppVisible: 1 }
  ])
}

// 内存业务行模拟事务回读；权限仍交给统一授权入口，覆盖拒绝及重复点击时的无写入边界。
function server({ type = 1, date, taskPatch = {}, denied = false, failWrite = false } = {}) {
  const task = { Id: 'task', LeixingZ: 10, ZhuangtaiZ: type === 1 || type === 3 ? 11 : 12, YujiSKSJ: '2026-11-20', ShoukuanDZSJ: '', ...taskPatch }
  const calls = []
  const writes = []
  const V8 = {
    Param: { Id: task.Id, type, ShoukuanDZSJ: date, YujiSKSJ: 'forged', ShangjiaYSYJ: '退回', KehuYSYJ: '退回' },
    CurrentUser: { Id: 'acceptor' },
    DbTrans: { FromSql(sql) { calls.push('lock'); assert.match(sql, /FOR UPDATE$/); return { AddInParameter(key, value) { assert.equal(key, '@taskId'); assert.equal(value, task.Id); return this }, First: () => ({ Id: task.Id }) } } },
    Action: { GetDateTimeNow: () => '2026-11-09 16:30:00' },
    ApiEngine: { Run(key, params, transaction) {
      assert.equal(transaction, V8.DbTrans)
      if (key !== 'shouhoudd_authorize_flow_action') return { Code: 1, Data: {} }
      calls.push('authorize')
      assert.equal(params.OperatorUserId, 'acceptor')
      if (denied || (type === 1 && task.ZhuangtaiZ !== 11)) return { Code: 0, Msg: '无权验收或状态已变化' }
      return { Code: 1, Data: { Task: { ...task }, Operator: { Id: 'acceptor' } } }
    } },
    FormEngine: {
      GetFormData: () => ({ Code: 2 }),
      UptFormData(query, transaction) {
        if (failWrite) return { Code: 0, Msg: '保存失败' }
        writes.push({ row: query._RowModel, transaction }); Object.assign(task, query._RowModel)
        return { Code: 1 }
      },
      AddFormData: () => ({ Code: 1 })
    }
  }
  return { V8, task, writes, calls, run: () => acceptance(V8) }
}

test('商家收款验收将到账日期和状态一次写入同一事务，保留预计日期，重复点击不覆盖', () => {
  const f = server({ date: '2024-02-29' })
  assert.equal(f.run().Code, 1)
  assert.deepEqual(f.calls.slice(0, 2), ['lock', 'authorize'])
  assert.equal(f.writes.length, 1)
  assert.equal(f.writes[0].transaction, f.V8.DbTrans)
  assert.equal(f.writes[0].row.ShoukuanDZSJ, '2024-02-29')
  assert.equal(f.writes[0].row.ShangjiaYSZT, '通过')
  assert.equal(f.writes[0].row.ZhuangtaiZ, 3)
  assert.equal(f.task.YujiSKSJ, '2026-11-20')
  f.V8.Param.ShoukuanDZSJ = '2026-11-25'
  assert.equal(f.run().Code, 0)
  assert.equal(f.writes.length, 1)
  assert.equal(f.task.ShoukuanDZSJ, '2024-02-29')
})

for (const date of [undefined, null, '', ' ', '2026-02-29', '2026-02-30', '2026-13-01', '2026-11-21 12:00:00', 'abc']) {
  test(`收款验收拒绝缺失或无效日期且不推进状态：${String(date)}`, () => {
    const f = server({ date })
    assert.equal(f.run().Code, 0)
    assert.equal(f.writes.length, 0)
    assert.equal(f.task.ZhuangtaiZ, 11)
  })
}

test('授权或保存失败均不更新到账日期及状态', () => {
  for (const option of [{ denied: true }, { failWrite: true }, { taskPatch: { ZhuangtaiZ: 3 } }]) {
    const f = server({ date: '2026-11-21', ...option })
    assert.equal(f.run().Code, 0)
    assert.equal(f.writes.length, 0)
    assert.equal(f.task.ShoukuanDZSJ, '')
  }
})

test('其它任务商家通过、客户通过及退回不写入伪造的到账日期', () => {
  for (const options of [{ taskPatch: { LeixingZ: 4 } }, { type: 2 }, { type: 3 }, { type: 4 }]) {
    const f = server({ date: 'abc', ...options })
    assert.equal(f.run().Code, 1)
    assert.equal(Object.hasOwn(f.writes[0].row, 'ShoukuanDZSJ'), false)
    assert.equal(f.task.YujiSKSJ, '2026-11-20')
  }
})

test('旧 PC 验收入口仅在商家通过转发到账日期，保留统一授权和共享事务', () => {
  for (const type of [1, 2, 3, 4]) {
    const transaction = {}
    const V8 = { Param: { Id: 'task', type, ShoukuanDZSJ: ' 2026-11-21 ', YujiSKSJ: 'forged' }, DbTrans: transaction,
      ApiEngine: { Run(key, params, tx) {
        assert.equal(key, 'task_acceptance'); assert.equal(tx, transaction)
        assert.equal(params.ShoukuanDZSJ, type === 1 ? '2026-11-21' : undefined)
        assert.equal(Object.hasOwn(params, 'YujiSKSJ'), false)
        return { Code: 1 }
      } }, FormEngine: { GetFormData: () => ({ Code: 1, Data: { Leixing: '收款' } }) }
    }
    assert.equal(legacy(V8).Code, 1)
  }
})

test('PC 收款按钮只弹出日期字段，取消无请求，日期无效或保存失败保持表单', async () => {
  let form
  const requests = [], results = [], refreshes = []
  const V8 = { FormMode: 'Edit', Form: { Id: 'task', Leixing: '收款', ZhuangtaiZ: 11 },
    OpenAnyForm: value => { form = value }, RefreshTable: value => refreshes.push(value),
    ApiEngine: { Run: async value => { requests.push(value); return { Code: 1 } } }
  }
  pcButton(V8)
  assert.deepEqual(form.SelectFields, ['ShoukuanDZSJ', 'Leixing', 'LeixingZ'])
  assert.deepEqual(form.HideFields, ['Leixing', 'LeixingZ'])
  assert.equal(requests.length, 0)
  const submit = date => form.EventReplace.Submit({ Form: { Id: 'forged', ShoukuanDZSJ: date, YujiSKSJ: 'forged' } }, {}, value => results.push(value))
  await submit('2026-02-30'); assert.equal(results.at(-1).Code, 0); assert.equal(requests.length, 0)
  await submit('2026-11-21')
  assert.deepEqual(requests[0], { ApiEngineKey: 'shouhou_yanshou', Id: 'task', type: 1, ShoukuanDZSJ: '2026-11-21' })
  assert.equal(refreshes.length, 1)
  V8.ApiEngine.Run = async () => { throw Error('网络失败') }
  await submit('2026-11-22'); assert.equal(results.at(-1).Code, 0); assert.equal(refreshes.length, 1)
  V8.Form.Leixing = '维修'
  let confirm
  V8.ConfirmTips = (message, action) => { confirm = { message, action } }
  V8.Tips = () => {}
  const previousForm = form
  pcButton(V8)
  assert.equal(form, previousForm)
  assert.match(confirm.message, /通过商家验收/)
  assert.equal(requests.length, 1)
  V8.ApiEngine.Run = async value => { requests.push(value); return { Code: 1 } }
  await confirm.action()
  assert.deepEqual(requests.at(-1), { ApiEngineKey: 'shouhou_yanshou', Id: 'task', type: 1 })
})

function pageFixture({ payment = true, fail = false, submit } = {}) {
  const calls = { submits: [], reloads: [], modals: [], toasts: [], navigation: [] }
  const component = vm.runInNewContext(stripImports(descriptor.script.content).replace('export default', 'const component =') + ';component', {
    themeMixin: {}, getUser: () => ({}), taskStateClass: () => '', formatDateTime: value => value, composeDetailPhoneRows, readDetailPhoneBindings, createNativeFormDefinition, paymentResultForDisplay,
    runTaskAction: async (...args) => { calls.submits.push(args); if (fail) throw Error('保存失败'); if (submit) await submit() },
    uni: { showToast: value => calls.toasts.push(value), showLoading() {}, hideLoading() {}, navigateTo: value => calls.navigation.push(value), showModal(value) { calls.modals.push(value); value.success({ confirm: true }) } },
    setTimeout, clearTimeout
  })
  const page = { ...component.data(), id: 'task', task: { Id: 'task', Leixing: payment ? '收款' : '维修', YujiSKSJ: '2026-11-20' }, taskCapabilities: ['merchantPass'] }
  for (const [name, method] of Object.entries(component.methods)) page[name] = method.bind(page)
  for (const [name, getter] of Object.entries(component.computed)) Object.defineProperty(page, name, { get: () => getter.call(page) })
  page.loadAll = async (...args) => calls.reloads.push(args)
  return { page, calls }
}

test('详情只显示旧更正链的最终内容，保留原时间、多行正文和其它跟进', () => {
  const { page } = pageFixture()
  const oldResult = [
    '1. [2026-11-18 16:38:02] 第一次联系（已由第3条更正）',
    '2. [2026-11-18 16:38:12] 第二次联系',
    '3. [2026-11-18 16:38:36] 更正[2026-11-18 16:38:02]记录：初次更新（已由第4条更正）',
    '4. [2026-11-18 16:39:30] 更正[2026-11-18 16:38:36]记录：更正后的内容\n保留第二行'
  ].join('\n')
  page.task.Jieguo = oldResult
  const field = { Name: 'Jieguo' }
  assert.equal(page.detailFieldValue(field), '1. [2026-11-18 16:38:02] 更正后的内容\n保留第二行\n2. [2026-11-18 16:38:12] 第二次联系')
  assert.equal(page.task.Jieguo, oldResult)
  const invalid = oldResult.replace('由第3条', '由第8条')
  assert.equal(paymentResultForDisplay(invalid), invalid)
  page.task.Leixing = '维修'
  assert.equal(page.detailFieldValue(field), oldResult)
})

test('任务详情从完整元数据恢复收款日期，按平台服务信息分组和顺序显示，空日期也保留', () => {
  const { page } = pageFixture()
  page.metadataDefinition = paymentDefinition()
  const before = JSON.stringify(page.metadataDefinition)
  assert.equal(page.metadataDefinition.fields.some(field => paymentDates.includes(field.Name)), false)
  const service = page.metadataGroups.find(group => group.name === '服务信息')
  assert.deepEqual(Array.from(service.fields, field => field.Name), ['TenantName', ...paymentDates])
  assert.equal(service.showFieldCount, false)
  assert.equal(service.fields[2].config.DateTimeType, 'date')
  assert.equal(JSON.stringify(page.metadataDefinition), before, '不能将按记录显隐的结果写回共享元数据缓存')
  page.metadataDefinition = paymentDefinition({ resultGroupFirst: true })
  assert.deepEqual(Array.from(page.metadataGroups.find(group => group.name === '处理结果').fields, field => field.Name), [...paymentDates, 'Jieguo'])
})

test('详情日期仅收款可见，类型文字优先，字段和分组角色限制不能被显隐覆盖', () => {
  const { page } = pageFixture()
  const visibleDates = () => Array.from(page.metadataGroups.flatMap(group => group.fields), field => field.Name).filter(name => paymentDates.includes(name))
  page.metadataDefinition = paymentDefinition()
  for (const task of [{ Leixing: '维修', LeixingZ: 10 }, { type: '回访', LeixingZ: 10 }, { LeixingZ: 4 }, {}]) {
    page.task = task
    assert.deepEqual(visibleDates(), [])
  }
  for (const task of [{ Leixing: '收款' }, { type: '收款' }, { LeixingZ: 10 }]) {
    page.task = task
    assert.deepEqual(visibleDates(), paymentDates)
  }
  for (const restrictions of [{ dateRole: 'finance' }, { groupRole: 'finance' }]) {
    page.metadataDefinition = paymentDefinition(restrictions)
    page.currentUser = { RoleIds: ['service'] }
    assert.deepEqual(visibleDates(), [])
    page.currentUser = { RoleIds: ['finance'] }
    assert.deepEqual(visibleDates(), paymentDates)
  }
})

test('收款点击验收只打开日期框，取消不提交；其它类型沿用原确认流程', async () => {
  assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: 'task-detail.vue', id: 'payment-acceptance' }).errors, [])
  const { page, calls } = pageFixture()
  await page.runBottomAction('merchantPass')
  assert.equal(page.paymentAcceptanceVisible, true)
  assert.equal(calls.submits.length, 0)
  assert.equal(calls.modals.length, 0)
  page.closePaymentAcceptance()
  assert.equal(page.paymentAcceptanceVisible, false)
  assert.equal(calls.submits.length, 0)
  const other = pageFixture({ payment: false })
  await other.page.runBottomAction('merchantPass')
  assert.equal(other.calls.modals.length, 1)
  assert.equal(other.calls.submits[0][2], undefined)
})

test('到账日期必填且校验日历，提交后刷新详情，保持预计日期不变', async () => {
  const { page, calls } = pageFixture()
  await page.runBottomAction('merchantPass')
  for (const date of ['', '2026-02-30']) { page.paymentAcceptanceDate = date; await page.submitPaymentAcceptance() }
  assert.equal(calls.submits.length, 0)
  page.paymentAcceptanceDate = '2026-11-21'
  await page.submitPaymentAcceptance()
  assert.equal(calls.submits.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(calls.submits[0][2])), { ShoukuanDZSJ: '2026-11-21' })
  assert.equal(page.task.YujiSKSJ, '2026-11-20')
  assert.deepEqual(calls.reloads, [[true, false]])
  assert.equal(page.paymentAcceptanceVisible, false)
})

test('验收失败保留日期；撤销权限或切换任务后不提交；提交中重复点击无额外写入', async () => {
  const failed = pageFixture({ fail: true })
  await failed.page.runBottomAction('merchantPass')
  failed.page.paymentAcceptanceDate = '2026-11-21'
  await failed.page.submitPaymentAcceptance()
  assert.equal(failed.page.paymentAcceptanceVisible, true)
  assert.equal(failed.page.paymentAcceptanceDate, '2026-11-21')
  assert.equal(failed.calls.reloads.length, 0)
  for (const change of [p => { p.taskCapabilities = [] }, p => { p.id = 'other' }]) {
    const f = pageFixture(); await f.page.runBottomAction('merchantPass'); f.page.paymentAcceptanceDate = '2026-11-21'; change(f.page)
    await f.page.submitPaymentAcceptance(); assert.equal(f.calls.submits.length, 0)
  }
  let release
  const pending = pageFixture({ submit: () => new Promise(resolve => { release = resolve }) })
  await pending.page.runBottomAction('merchantPass'); pending.page.paymentAcceptanceDate = '2026-11-21'
  const first = pending.page.submitPaymentAcceptance(); await pending.page.submitPaymentAcceptance()
  assert.equal(pending.calls.submits.length, 1); release(); await first
})

test('服务提交事件只刷新原任务，返回详情仍强制读取服务器', async () => {
  const { page, calls } = pageFixture()
  page.openFeedback()
  const event = calls.navigation[0].events.taskFinished
  event({ taskId: 'other' }); assert.equal(calls.reloads.length, 0)
  await event({ taskId: 'task' }); assert.deepEqual(calls.reloads, [[true, false]])
  assert.match(detailSource, /onShow\(\)\s*\{[^\n]+loadAll\(true, false\)/)
})

// 执行真实客户端 DTO、失效缓存、loadTask 和详情分组，防止只验证字段在源码中出现。
test('完成页三个日期保存后回读，验收弹框预填到账日期，清空同步；验收DTO仅携带到账日期', async () => {
  const db = { Id: 'task', Leixing: '收款', LeixingZ: 10, YujiSKSJ: 'old', ShoukuanDZSJ: '' }
  const requests = [], invalidated = [], reads = []
  const source = stripImports(fs.readFileSync(new URL('../src/utils/xjy-task.js', import.meta.url), 'utf8')).replace(/export default/, 'const exported =').replace(/export (?=(?:async )?function|const)/g, '')
  const client = vm.runInNewContext(source + ';({runTaskAction,loadTask})', {
    PERIOD_OPTIONS: [], getUser: () => ({ Id: 'user' }), findMenu: async () => ({ Id: 'menu' }),
    callApiEngine: async (key, values) => { requests.push({ key, values }); if (key === 'shouhoudd_finish') for (const name of ['YujiSKSJ', 'KaipiaoSJ', 'ShoukuanDZSJ', 'Jieguo']) db[name] = values[name]; return { Code: 1 } },
    V8: { FormEngine: { GetFormData: async (table, query) => { reads.push(query); return { Code: 1, Data: { ...db } } } } },
    cachedRequest: async (key, request, options) => { assert.equal(options.refresh, true); return { data: await request() } },
    removeCachePrefix: key => invalidated.push(key), uni: { $emit() {} }, formatFieldValue: value => value || '', formatRegion: () => ''
  })
  const { page } = pageFixture()
  page.metadataDefinition = paymentDefinition()
  for (const value of ['2026-11-25', '']) {
    await client.runTaskAction('finish', db, { YujiSKSJ: value, KaipiaoSJ: value, ShoukuanDZSJ: value, Jieguo: '已联系收款' })
    page.task = (await client.loadTask('task', true)).task
    const group = page.metadataGroups.find(group => group.name === '服务信息')
    assert.equal(page.task[group.fields.find(field => field.Name === 'YujiSKSJ').Name], value)
    assert.equal(page.task.KaipiaoSJ, value)
    await page.runBottomAction('merchantPass')
    assert.equal(page.paymentAcceptanceDate, value)
    assert.equal(page.task.Jieguo, '已联系收款')
    page.closePaymentAcceptance()
    assert.equal(reads.at(-1)._SelectFields, undefined)
    assert.ok(invalidated.includes('task:'))
  }
  await client.runTaskAction('merchantPass', db, { ShoukuanDZSJ: '2026-11-26', YujiSKSJ: 'forged', LeixingZ: 4 })
  assert.deepEqual(JSON.parse(JSON.stringify(requests.at(-1))), { key: 'task_acceptance', values: { Id: 'task', ShangjiaYSZT: '通过', type: 1, ShoukuanDZSJ: '2026-11-26' } })
})
