import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { orderCustomerSourceValues, orderInitialCustomerDefaults } from '../src/tenants/xjy/order-contract.mjs'
import { CUSTOMER_FOLLOW_FIELDS, customerFollowScopeValues } from '../src/tenants/xjy/customer-follow-scope.mjs'
import { isReusedInstallationPosition } from '../src/tenants/xjy/order-renewal.mjs'

const source = fs.readFileSync(new URL('../src/tenants/xjy/form.js', import.meta.url), 'utf8')
  .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '')
  .replace(/export default/g, 'const exported =')
  .replace(/export (?=(?:async )?function|const)/g, '')
const customer = {
  Id: 'customer-a', KehuMC: '客户甲', LianxiR: '普通联系人', LianxiDH: 'ordinary-phone',
  AnzhuangLXR: '安装联系人甲', AnzhuangLXRDH: 'installation-phone',
  Chengshi: '["浙江省","宁波市","鄞州区"]', XiangxiDZ: '客户详细地址',
  ZhuanxiangYSR: '专项验收人甲', ZhuanxiangYSRID: 'inspector-a', ZhuanxiangYSRDH: 'inspector-phone'
}
function setup(tableName = 'diy_shouhoudd', { mode = 'Add', defaults = {}, read } = {}) {
  const reads = []
  const messages = []
  const hooks = vm.runInNewContext(`${source}; ({ ...exported, initializeOrder })`, {
    getUser: () => ({ Id: 'current-user', Name: '当前账号人员' }),
    CUSTOMER_FOLLOW_FIELDS, customerFollowScopeValues, orderCustomerSourceValues, orderInitialCustomerDefaults, isReusedInstallationPosition,
    isRenewalOrder: () => false, isInitializedRenewalOrder: () => false,
    normalizeUploadItems: () => [], resolveOrderStatus: () => ({}), emptyOrderAmountValues: () => ({}),
    V8: { FormEngine: { GetFormData: async (table, query) => {
      assert.equal(table, 'diy_kehu')
      reads.push(query)
      return read ? read(query) : { Code: 1, Data: customer }
    } } }, uni: { showToast: message => messages.push(message.title) }, console, setTimeout, clearTimeout
  })
  const ctx = { tableName, mode, rowId: mode === 'Add' ? '' : 'saved-row',
    draftRowId: 'draft-row', definition: { fields: [] }, defaultValues: defaults,
    form: { ...defaults }, state: hooks.createState() }
  ctx.patchForm = patch => Object.assign(ctx.form, patch)
  ctx.state.orderDraftLifecycle = { begin: async () => {}, touch: async () => {} }
  return { hooks, ctx, reads, messages }
}

for (const table of ['Diy_Kehu', 'diy_dingdan']) {
  for (const mode of ['Add', 'Edit']) {
    test(`${table}/${mode}: 专项验收人员选择与清空同步隐藏ID及电话并纳入提交`, async () => {
      const { hooks, ctx } = setup(table, { mode })
      ctx.state.orderDraftReady = true
      ctx.state.orderDraftId = 'draft-row'
      const raw = { Id: 'inspector-b', Name: '专项验收人乙', Phone: 'inspector-b-phone' }
      await hooks.handleFieldSelect(ctx, { field: { Name: 'ZhuanxiangYSR', Label: '专项验收人员' }, value: raw.Name, raw })
      assert.equal(ctx.form.ZhuanxiangYSRID, raw.Id)
      assert.equal(ctx.form.ZhuanxiangYSRDH, raw.Phone)
      assert.equal((await hooks.beforeSubmit(ctx)).ZhuanxiangYSRID, raw.Id)
      await hooks.handleFieldSelect(ctx, { field: { Name: 'ZhuanxiangYSR' }, cleared: true, raw })
      assert.equal(ctx.form.ZhuanxiangYSRID, '')
      assert.equal(ctx.form.ZhuanxiangYSRDH, '')
    })
  }
}
async function select(hooks, ctx, raw = customer, wrapped = false) {
  ctx.form.KehuMC = raw.KehuMC
  await hooks.handleFieldChange(ctx, { field: { Name: 'KehuMC' }, value: raw.KehuMC })
  return hooks.handleFieldSelect(ctx, { field: { Name: 'KehuMC' }, value: raw.KehuMC,
    ...(wrapped ? { option: { raw } } : { raw }) })
}
for (const table of ['diy_dingdan', 'diy_shouhoudd']) {
  for (const wrapped of [false, true]) {
    test(`${table}: 首页新增选择客户，薄选项回读安装联系人和地址 (${wrapped ? 'option.raw' : 'raw'})`, async () => {
      const { hooks, ctx, reads } = setup(table)
      await select(hooks, ctx, { Id: customer.Id, KehuMC: customer.KehuMC }, wrapped)
      assert.equal(ctx.form.AnzhuangLXR, customer.AnzhuangLXR)
      assert.equal(ctx.form.AnzhuangLXRDH, customer.AnzhuangLXRDH)
      assert.equal(ctx.form.Chengshi, customer.Chengshi)
      assert.equal(ctx.form[table === 'diy_dingdan' ? 'XiangxiDZ' : 'Dizhi'], customer.XiangxiDZ)
      assert.equal(ctx.form.KehuID, customer.Id)
      assert.ok(reads[0]._SelectFields.includes('AnzhuangLXR'))
      assert.ok(reads[0]._SelectFields.includes('AnzhuangLXRDH'))
      if (table === 'diy_dingdan') {
        assert.equal(ctx.form.ZhuanxiangYSR, customer.ZhuanxiangYSR)
        assert.equal(ctx.form.ZhuanxiangYSRID, customer.ZhuanxiangYSRID)
        assert.equal(ctx.form.ZhuanxiangYSRDH, customer.ZhuanxiangYSRDH)
      }
    })
  }
  test(`${table}: 客户详情新增仅传客户 Id/名称时自动补齐；显式默认值优先`, async () => {
    const { hooks, ctx } = setup(table, { defaults: { KehuID: customer.Id, KehuMC: customer.KehuMC,
      AnzhuangLXR: '入口指定安装联系人' } })
    await (table === 'diy_dingdan' ? hooks.initializeOrder(ctx) : hooks.initialize(ctx))
    assert.equal(ctx.form.AnzhuangLXR, '入口指定安装联系人')
    assert.equal(ctx.form.AnzhuangLXRDH, customer.AnzhuangLXRDH)
    if (table === 'diy_dingdan') {
      assert.equal(ctx.form.ZhuanxiangYSRID, customer.ZhuanxiangYSRID)
      assert.equal(ctx.form.ZhuanxiangYSRDH, customer.ZhuanxiangYSRDH)
    }
    assert.equal(ctx.form.Chengshi, customer.Chengshi)
    assert.equal(ctx.form[table === 'diy_dingdan' ? 'XiangxiDZ' : 'Dizhi'], customer.XiangxiDZ)
    ctx.form.AnzhuangLXR = '手动修改的安装联系人'
    assert.equal((await hooks.beforeSubmit(ctx)).AnzhuangLXRDH, customer.AnzhuangLXRDH)
    // 入口明确传值不会进入派生字段集合，真实表单原始提交仍保留手动修改值。
    assert.equal({ ...ctx.form, ...await hooks.beforeSubmit(ctx) }.AnzhuangLXR, '手动修改的安装联系人')
  })
  test(`${table}: 客户详情原始入口未传安装字段时完整回填`, async () => {
    const { hooks, ctx } = setup(table, { defaults: { KehuID: customer.Id, KehuMC: customer.KehuMC } })
    await (table === 'diy_dingdan' ? hooks.initializeOrder(ctx) : hooks.initialize(ctx))
    assert.equal(ctx.form.AnzhuangLXR, customer.AnzhuangLXR)
    assert.equal(ctx.form.AnzhuangLXRDH, customer.AnzhuangLXRDH)
    assert.equal(ctx.form[table === 'diy_dingdan' ? 'XiangxiDZ' : 'Dizhi'], customer.XiangxiDZ)
  })
  test(`${table}: 空安装字段不借用普通联系人，清空客户不残留旧资料`, async () => {
    const { hooks, ctx } = setup(table, { read: async () => ({ Code: 1, Data: {
      Id: 'customer-b', KehuMC: '客户乙', LianxiR: '普通联系人', LianxiDH: 'ordinary-phone' } }) })
    ctx.form.AnzhuangLXR = '旧安装联系人'
    await select(hooks, ctx)
    assert.equal(ctx.form.AnzhuangLXR, '')
    assert.equal(ctx.form.AnzhuangLXRDH, '')
    await hooks.handleFieldChange(ctx, { field: { Name: 'KehuMC' }, value: '' })
    assert.equal(ctx.form.KehuID, '')
    assert.equal(ctx.form.Chengshi, '')
  })
}
test('售后任务编辑初始化保留历史快照，新增初始化只读取一次', async () => {
  for (const mode of ['Edit', 'View', 'Add']) {
    const { hooks, ctx, reads } = setup('diy_shouhoudd', { mode,
      defaults: { KehuID: customer.Id, AnzhuangLXR: '任务原联系人', Dizhi: '任务原地址' } })
    await hooks.initialize(ctx)
    await hooks.initialize(ctx)
    assert.equal(reads.length, mode === 'Add' ? 1 : 0)
    assert.equal(ctx.form.AnzhuangLXR, '任务原联系人')
    assert.equal(ctx.form.Dizhi, '任务原地址')
  }
})
test('售后任务换客户后清除旧定位覆盖值，提交使用用户最后修改的字段', async () => {
  const { hooks, ctx } = setup()
  ctx.state.businessLocationValues = { Dizhi: '上一客户定位地址' }
  await select(hooks, ctx)
  ctx.form.Dizhi = '本次手动地址'
  ctx.form.AnzhuangLXRDH = '本次电话'
  const values = await hooks.beforeSubmit(ctx)
  assert.equal(values.Dizhi, '本次手动地址')
  assert.equal(values.AnzhuangLXRDH, '本次电话')
  assert.equal(values.KehuID, customer.Id)
})
test('售后任务清空或切换客户后忽略迟到响应；加载时阻止保存', async () => {
  let resolve
  const { hooks, ctx } = setup('diy_shouhoudd', { read: () => new Promise(r => { resolve = r }) })
  const pending = hooks.handleFieldSelect(ctx, { field: { Name: 'KehuMC' }, raw: customer })
  await assert.rejects(hooks.beforeSubmit(ctx), /正在读取客户资料/)
  await hooks.handleFieldChange(ctx, { field: { Name: 'KehuMC' }, value: '' })
  resolve({ Code: 1, Data: customer })
  await pending
  assert.equal(ctx.form.KehuID, '')
  assert.equal(ctx.form.AnzhuangLXR, '')
  assert.equal(ctx.state.afterSalesCustomerLoading, false)
})
test('售后客户读取失败保留错误且不残留上一客户资料，允许重试', async () => {
  let failed = true
  const { hooks, ctx, messages } = setup('diy_shouhoudd', { read: async () => failed
    ? { Code: 0, Msg: '无权读取该客户' } : { Code: 1, Data: customer } })
  ctx.form.AnzhuangLXR = '旧安装联系人'
  await select(hooks, ctx)
  assert.equal(messages.at(-1), '无权读取该客户')
  await assert.rejects(hooks.beforeSubmit(ctx), /无权读取该客户/)
  assert.equal(ctx.form.AnzhuangLXR, '')
  assert.equal(ctx.state.afterSalesCustomerLoading, false)
  failed = false
  await select(hooks, ctx)
  assert.equal(ctx.form.AnzhuangLXR, customer.AnzhuangLXR)
})

test('售后客户连续切换只回填最新客户，城市数组不修改客户原始行', async () => {
  let resolveOld
  const next = { ...customer, Id: 'customer-b', KehuMC: '客户乙', AnzhuangLXR: '安装联系人乙',
    Chengshi: ['江苏省', '南京市', '鼓楼区'] }
  const { hooks, ctx } = setup('diy_shouhoudd', { read: query => query.Id === customer.Id
    ? new Promise(resolve => { resolveOld = resolve }) : { Code: 1, Data: next } })
  const pending = hooks.handleFieldSelect(ctx, { field: { Name: 'KehuMC' }, raw: customer })
  await select(hooks, ctx, next)
  resolveOld({ Code: 1, Data: customer })
  await pending
  assert.equal(ctx.form.KehuID, next.Id)
  assert.equal(ctx.form.AnzhuangLXR, next.AnzhuangLXR)
  assert.deepEqual(ctx.form.Chengshi, next.Chengshi)
  assert.notEqual(ctx.form.Chengshi, next.Chengshi)
})

test('离开售后新增页后迟到的客户响应不再回填', async () => {
  let resolve
  const { hooks, ctx } = setup('diy_shouhoudd', { read: () => new Promise(r => { resolve = r }) })
  const pending = hooks.handleFieldSelect(ctx, { field: { Name: 'KehuMC' }, raw: customer })
  hooks.dispose(ctx)
  resolve({ Code: 1, Data: customer })
  await pending
  assert.equal(ctx.form.AnzhuangLXR, undefined)
  assert.equal(ctx.state.afterSalesCustomerLoading, false)
})
