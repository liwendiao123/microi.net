import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { createHash } from 'node:crypto'
import { parse, compileTemplate, compileStyle } from '@vue/compiler-sfc'

const source = fs.readFileSync(new URL('../src/tenants/xjy/api-engines/shouhoudd_next_return_visit.js', import.meta.url), 'utf8')
const pageSource = fs.readFileSync(new URL('../src/pages/native/task-feedback.vue', import.meta.url), 'utf8')
const task = { Id: 'task', DingdanID: 'order', KehuID: 'customer', TenantId: 'merchant', ShouhouRYID: 'owner', LeixingZ: 7, ShifouZQXSH: 1, YujiSHSJ: '2026-11-01 16:00' }
function execute({ taskPatch = {}, userPatch = {}, orderPatch = {}, next = null, params = {}, noTask = false } = {}) {
  const queries = []
  const current = { ...task, ...taskPatch }
  const V8 = {
    Param: { Id: task.Id, ...params }, CurrentUser: { Id: 'owner', TenantId: 'merchant', Level: 1, ...userPatch },
    EncryptHelper: { SHA256: value => createHash('sha256').update(value).digest('hex') },
    FormEngine: { GetFormData(table, query, tx) {
      assert.equal(tx, V8.DbTrans)
      queries.push({ table, query })
      if (table === 'Diy_ShouhouDD') return noTask ? { Code: 2 } : { Code: 1, Data: current }
      if (table === 'Diy_Dingdan') return { Code: 1, Data: { Id: 'order', KehuID: 'customer', TenantId: 'merchant', ...orderPatch } }
      throw new Error(table)
    } },
    DbTrans: { FromSql(sql) {
      const query = { sql, params: {} }; queries.push(query)
      return { AddInParameter(key, value) { query.params[key] = value; return this }, First: () => next }
    } }
  }
  return { result: vm.runInNewContext(`(function(){${source}\n})()`, { V8 }), queries }
}

test('只读下一期查询以真实任务的订单、客户、商家为准，排除删除/取消但不按人员或执行状态截断', () => {
  const { result, queries } = execute({ params: { DingdanID: 'forged', KehuID: 'forged', sql: 'DROP TABLE anything' },
    next: { Id: 'next-owner-task', ShouhouFWBH: 'SH2', YujiSHSJ: '2027-11-01 16:00' } })
  assert.equal(result.Code, 1); assert.equal(result.Data.Mode, 'auto')
  assert.equal(result.Data.NextTime, '2027-11-01 16:00:00')
  assert.equal(result.Data.NextTaskNo, 'SH2')
  const query = queries.at(-1)
  assert.deepEqual(query.params, { '@orderId': 'order', '@customerId': 'customer', '@tenantId': 'merchant', '@taskId': 'task', '@currentTime': '2026-11-01 16:00:00' })
  for (const clause of ['DingdanID=@orderId', 'KehuID=@customerId', 'TenantId=@tenantId', 'ShifouZQXSH=1', 'LeixingZ=7', 'IFNULL(IsDeleted,0)<>1', 'IFNULL(ZhuangtaiZ,0)<>5', 'CAST(YujiSHSJ AS DATETIME)>CAST(@currentTime AS DATETIME)', 'ORDER BY CAST(YujiSHSJ AS DATETIME),Id LIMIT 1']) assert.ok(query.sql.includes(clause), clause)
  assert.doesNotMatch(query.sql, /forged|DROP|ShouhouRYID|ZhuangtaiZ IN/)
})
test('末期为空；下一期时间、任务或当前计划变化都会使摘要失效', () => {
  const last = execute().result.Data
  assert.equal(last.Mode, 'auto'); assert.equal(last.NextTime, '')
  const a = execute({ next: { Id: 'next', YujiSHSJ: '2027-01-01 12:00' } }).result.Data
  const b = execute({ next: { Id: 'next', YujiSHSJ: '2027-02-01 12:00' } }).result.Data
  const c = execute({ next: { Id: 'other', YujiSHSJ: '2027-01-01 12:00' } }).result.Data
  const d = execute({ taskPatch: { YujiSHSJ: '2026-11-02 12:00' }, next: { Id: 'next', YujiSHSJ: '2027-01-01 12:00' } }).result.Data
  assert.equal(new Set([last, a, b, c, d].map(x => x.PlanToken)).size, 5)
})
for (const taskPatch of [{ DingdanID: null }, { ShifouZQXSH: 0 }]) test(`历史或非周期任务手填，不按客户猜测：${JSON.stringify(taskPatch)}`, () => {
  const r = execute({ taskPatch }); assert.equal(r.result.Data.Mode, 'manual'); assert.equal(r.queries.length, 1)
})
for (const options of [
  { userPatch: { Id: null } }, { userPatch: { Id: 'other' } }, { userPatch: { TenantId: 'other', Level: 999 } },
  { noTask: true }, { taskPatch: { LeixingZ: 4 } }, { orderPatch: { KehuID: 'other' } }, { orderPatch: { TenantId: 'other' } },
  { taskPatch: { YujiSHSJ: '2026-02-30 16:00' } }, { taskPatch: { YujiSHSJ: '2026-11' } },
  { next: { Id: 'next', YujiSHSJ: '2027-02-30 16:00' } }, { params: { Id: {} } }
]) test(`无效归属、权限或时间拒绝：${JSON.stringify(options)}`, () => assert.equal(execute(options).result.Code, 0))
test('同商家管理员及平台管理员可读取；分钟与秒的同一计划摘要相同', () => {
  assert.equal(execute({ userPatch: { Id: 'manager', Level: 999 } }).result.Code, 1)
  assert.equal(execute({ userPatch: { Id: 'admin', TenantId: 'other', Level: 9999 } }).result.Code, 1)
  assert.equal(execute().result.Data.PlanToken, execute({ taskPatch: { YujiSHSJ: '2026-11-01 16:00:00' } }).result.Data.PlanToken)
})

function pageFixture({ post = async () => ({ Code: 1, Data: { Mode: 'auto', PlanToken: 'token', NextTime: '2027-11-01 16:00:45' } }), draft = null, finish = async () => {} } = {}) {
  const descriptor = parse(pageSource).descriptor
  const script = descriptor.script.content.replace(/^import[^\n]+\n/gm, '').replace('export default', 'const component =')
  const calls = []
  const component = vm.runInNewContext(`${script}\ncomponent`, {
    themeMixin: {}, XjyTaskPaymentOrder: {}, XjyTaskServiceDate: {}, post,
    loadTask: async () => ({ task: { ...task, type: '回访', result: '' } }), readTaskDraft: () => draft,
    runTaskAction: async (...args) => { calls.push(args); return finish(...args) }, writeTaskDraft() {}, removeTaskDraft() {}, setTimeout() {},
    uni: { showToast: value => calls.push(['toast', value.title]), showLoading() {}, hideLoading() {} }
  })
  const page = { ...component.data(), taskId: 'task', taskType: '回访' }
  Object.entries(component.methods).forEach(([key, fn]) => { page[key] = fn.bind(page) })
  Object.entries(component.computed).forEach(([key, fn]) => Object.defineProperty(page, key, { get: () => fn.call(page), configurable: true }))
  page.prepareTaskFileContexts = page.loadDevices = page.loadFollowTypeOptions = async () => {}
  return { component, page, calls, descriptor }
}
test('页面恢复草稿后覆盖自动时间，保留其他服务信息；末期清空旧草稿时间', async () => {
  const { page } = pageFixture({ draft: { savedAt: 1, form: { result: '草稿', nextDate: '2099-01-01', nextTime: '08:00' } } })
  await page.loadData()
  assert.equal(page.form.result, '草稿'); assert.equal(page.form.nextDate, '2027-11-01'); assert.equal(page.form.nextTime, '16:00')
  assert.equal(page.automaticNextFollowup, true)
  const last = pageFixture({ post: async () => ({ Code: 1, Data: { Mode: 'auto', PlanToken: 'last', NextTime: '' } }), draft: { savedAt: 1, form: { nextDate: '2099-01-01', nextTime: '08:00' } } }).page
  await last.loadData(); assert.equal(last.form.nextDate, ''); assert.equal(last.form.nextTime, '')
})
test('未关联订单保留手填；读取失败拦截提交，重试成功后提交原始秒精度和摘要', async () => {
  const manual = pageFixture({ post: async () => ({ Code: 1, Data: { Mode: 'manual', PlanToken: 'manual', Reason: '未关联订单' } }), draft: { savedAt: 1, form: { nextDate: '2099-01-01', nextTime: '08:00' } } }).page
  await manual.loadData(); assert.equal(manual.automaticNextFollowup, false); assert.equal(manual.form.nextDate, '2099-01-01')
  let fail = true
  const { page, calls } = pageFixture({ post: async () => { if (fail) throw new Error('网络失败'); return { Code: 1, Data: { Mode: 'auto', PlanToken: 'new', NextTime: '2027-11-01 16:00:45' } } } })
  await page.loadData(); await page.submit(); assert.equal(calls.some(x => x[0] === 'finish'), false)
  fail = false; await page.loadFollowupPlan(); await page.submit()
  const values = calls.find(x => x[0] === 'finish')[2]
  assert.equal(values.XiaciGJRQ, '2027-11-01 16:00:45'); assert.equal(values.FollowupPlanToken, 'new')
})
test('异步迟到、页面销毁与返回刷新不覆盖当前输入；计划冲突保留内容并重读', async () => {
  const pending = []
  const { page, component } = pageFixture({ post: () => new Promise(resolve => pending.push(resolve)) })
  const first = page.loadFollowupPlan(), second = page.loadFollowupPlan()
  pending[1]({ Code: 1, Data: { Mode: 'auto', PlanToken: 'new', NextTime: '2028-01-01 10:00:00' } }); await second
  pending[0]({ Code: 1, Data: { Mode: 'auto', PlanToken: 'old', NextTime: '2027-01-01 10:00:00' } }); await first
  assert.equal(page.form.nextDate, '2028-01-01')
  const last = page.loadFollowupPlan(); component.onUnload.call(page)
  pending[2]({ Code: 1, Data: { Mode: 'auto', PlanToken: 'disposed', NextTime: '' } }); await last
  assert.equal(page.form.nextDate, '2028-01-01')
  let reads = 0
  const conflict = pageFixture({ post: async () => ({ Code: 1, Data: { Mode: 'auto', PlanToken: String(++reads), NextTime: '2027-11-01 16:00:00' } }), finish: async () => { throw new Error('计划已变更') } }).page
  await conflict.loadData(); conflict.form.result = '正在填写'; await conflict.submit()
  assert.equal(reads, 2); assert.equal(conflict.form.result, '正在填写'); assert.equal(conflict.followupPlan.PlanToken, '2')
  conflict.authInitialized = true
  component.onShow.call(conflict); await new Promise(resolve => setImmediate(resolve))
  assert.equal(reads, 3); assert.equal(conflict.form.result, '正在填写')
})
test('页面模板及样式通过编译', () => {
  const { descriptor } = pageFixture()
  assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: 'task-feedback.vue', id: 'feedback' }).errors, [])
  assert.deepEqual(compileStyle({ source: descriptor.styles[0].content, filename: 'task-feedback.vue', id: 'feedback', scoped: true }).errors, [])
})
