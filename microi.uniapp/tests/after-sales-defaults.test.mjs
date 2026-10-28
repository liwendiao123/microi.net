import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { isReusedInstallationPosition } from '../src/tenants/xjy/order-renewal.mjs'
import { orderCustomerSourceValues, orderInitialCustomerDefaults } from '../src/tenants/xjy/order-contract.mjs'

const source = fs.readFileSync(new URL('../src/tenants/xjy/form.js', import.meta.url), 'utf8')
  .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '')
  .replace(/export default/g, 'const exported =')
  .replace(/export (?=(?:async )?function|const)/g, '')
const statuses = [[1, '待接单'], [2, '待服务'], [11, '待客服验收'], [12, '待客户验收'],
  [3, '待评价'], [5, '已取消'], [9, '已结束'], [10, '暂停']]
class FormDate extends Date {
  constructor() { super(2026, 9, 27, 17, 42, 31) }
}
function setup({ mode = 'Add', form = {}, rowId = '', user = { Name: '登录人员甲' } } = {}) {
  const hooks = vm.runInNewContext(`${source}; exported`, {
    Date: FormDate, getUser: () => user, isReusedInstallationPosition, orderCustomerSourceValues, orderInitialCustomerDefaults,
    V8: { FormEngine: { GetFormData: async () => ({ Code: 1, Data: { Id: 'customer-1' } }) } },
    console, setTimeout, clearTimeout
  })
  let currentForm = { ...form }
  const state = hooks.createState()
  const field = { Name: 'Zhuangtai', options: statuses.map(([Key, Value]) => ({ value: Value, raw: { Key, Value } })) }
  // 与原生表单相同：patchForm 替换表单对象，每次钩子获得当前表单快照。
  const ctx = () => ({ tableName: 'Diy_ShouhouDD', mode, rowId, form: currentForm,
    state, defaultValues: form, definition: { fields: [field] },
    patchForm: patch => { currentForm = { ...currentForm, ...patch } } })
  return { hooks, ctx, field, user, patch: patch => ctx().patchForm(patch) }
}

for (const entry of [{}, { KehuID: 'customer-1' }]) {
  test(`新增默认值进入真实表单和提交值，入口${entry.KehuID ? '客户详情' : '任务列表'}`, async () => {
    const { hooks, ctx, field } = setup({ form: entry })
    field.options = [] // 默认值不能依赖并行加载的字典已经返回。
    await hooks.initialize(ctx())
    const expected = { Zhuangtai: '待接单', ZhuangtaiZ: 1, ZhipaiSJ: '2026-10-27 17:42:31', ZhipaiR: '登录人员甲' }
    const submitted = await hooks.beforeSubmit(ctx())
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(ctx().form[key], value)
      assert.equal(submitted[key], value)
    }
    assert.equal(ctx().form.ShouhouRY, undefined)
    assert.equal(ctx().form.HouxuFZRID, undefined)
  })
}

test('入口明确赋值优先；再次初始化和提交保留用户修改的指派人、时间及状态', async () => {
  const form = { Zhuangtai: '待服务', ZhuangtaiZ: 2, ZhipaiSJ: '2026-10-20 08:00:00', ZhipaiR: '指定人员' }
  const { hooks, ctx, patch } = setup({ form })
  await hooks.initialize(ctx())
  assert.deepEqual(ctx().form, form)
  patch({ ZhipaiSJ: '2026-10-29 09:00:00', ZhipaiR: '修订人员', Zhuangtai: '待客服验收' })
  await hooks.initialize(ctx())
  const submitted = await hooks.beforeSubmit(ctx())
  assert.equal(submitted.ZhipaiSJ, '2026-10-29 09:00:00')
  assert.equal(submitted.ZhipaiR, '修订人员')
  assert.equal(submitted.Zhuangtai, '待客服验收')
  assert.equal(Number(submitted.ZhuangtaiZ), 11)
})

test('手动切换或清空状态时隐藏状态值同步，不遗留默认的 1', async () => {
  const { hooks, ctx, patch, field } = setup()
  await hooks.initialize(ctx())
  for (const [key, value] of [...statuses, ['', '']]) {
    patch({ Zhuangtai: value })
    await hooks.handleFieldChange(ctx(), { field, value })
    assert.equal(String(ctx().form.ZhuangtaiZ), String(key))
    assert.equal(String((await hooks.beforeSubmit(ctx())).ZhuangtaiZ), String(key))
  }
})

for (const options of [{ mode: 'Edit' }, { mode: 'View' }, { rowId: 'existing-task' }]) {
  test(`已有记录不初始化、不补交默认值 ${JSON.stringify(options)}`, async () => {
    const { hooks, ctx } = setup(options)
    await hooks.initialize(ctx())
    assert.deepEqual(ctx().form, {})
    assert.deepEqual(Object.keys(await hooks.beforeSubmit(ctx())), [])
  })
}

test('重新打开新增页按当前登录人员赋值，不沿用上一账号', async () => {
  for (const Name of ['登录人员甲', '登录人员乙']) {
    const { hooks, ctx } = setup({ user: { Name } })
    await hooks.initialize(ctx())
    assert.equal(ctx().form.ZhipaiR, Name)
  }
})
