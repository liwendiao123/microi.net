import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import { SUPPLIER_CONTACT_TABLE, followupParty, followupContactQuery, followupPartyValues } from '../src/tenants/xjy/followup-party.mjs'

const source = fs.readFileSync(new URL('../src/tenants/xjy/form.js', import.meta.url), 'utf8')
  .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '')
  .replace(/export default/g, 'const exported =').replace(/export (?=(?:async )?function|const)/g, '')
const opens = []
const navigations = []
let allowed = true
let navigationFails = false
const hooks = vm.runInNewContext(`${source}; exported`, {
  SUPPLIER_CONTACT_TABLE, followupParty, followupContactQuery, followupPartyValues,
  findMenu: async () => allowed ? { Id: 'customer-menu' } : null,
  openForm: async values => opens.push(values),
  uni: { navigateTo: options => { navigations.push(options.url); navigationFails ? options.fail?.() : options.success?.({}) } }
})
const listSource = fs.readFileSync(new URL('../src/pages/business/list.vue', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const listMethod = listSource.match(/    openDetail\(row\) \{([\s\S]*?)\n    \},\n    onMciListDetailReturned/)
assert.ok(listMethod, '必须找到客户列表的真实详情入口')
const openListDetail = vm.runInNewContext(`({openDetail(row){${listMethod[1]}\n}}).openDetail`)
function ctx(tableName, name, form = {}) {
  const field = { Name: name, Label: name === 'SuoshuKH' ? '所属客户' : '拜访对象' }
  return { tableName, mode: 'View', form, definition: { fields: [field] }, state: {}, field }
}

for (const [table, field] of [['Diy_GenjinJL', 'KehuMC'], ['Diy_LianxiR', 'SuoshuKH']]) {
  test(`${table}在label右侧提供紧凑按钮并按真实Id和客户菜单跳转`, async () => {
    const context = ctx(table, field, { KehuID: 'customer-1', BaifangDXLX: '客户' })
    const action = hooks.getFieldActions(context, context.field)[0]
    assert.equal(action.label, '查看客户详情'); assert.equal(action.position, 'label'); assert.equal(action.disabled, false)
    await hooks.runFieldAction(context, context.field, action)
    let listUrl
    openListDetail.call({ key: 'customers', config: {}, menuId: 'customer-menu', mciNavigateToDetail: url => { listUrl = url } }, { Id: 'customer-1' })
    assert.equal(navigations.at(-1), listUrl, '按钮与客户列表必须复用同一个详情页面和参数')
    const url = new URL(navigations.at(-1), 'https://local.invalid')
    assert.equal(url.pathname, '/pages/business/detail'); assert.equal(url.searchParams.get('key'), 'customers')
    assert.equal(url.searchParams.get('id'), 'customer-1'); assert.equal(url.searchParams.get('menuId'), 'customer-menu')
    assert.equal(opens.length, 0, '不得回到缺少客户统计面板的通用表单详情')
  })
}
test('缺少关联 ID 时入口禁用，未定义的对象类型没有跳转入口', () => {
  const empty = ctx('Diy_GenjinJL', 'KehuMC', { KehuMC: '同名客户', BaifangDXLX: '客户' })
  assert.equal(hooks.getFieldActions(empty, empty.field)[0].disabled, true)
  empty.form.BaifangDXLX = '商家'
  assert.equal(hooks.getFieldActions(empty, empty.field)[0].disabled, true)
  empty.form.BaifangDXLX = '其他对象'
  assert.equal(hooks.getFieldActions(empty, empty.field).length, 0)
})
for (const [table, field, form, label, targetTable, id] of [
  [SUPPLIER_CONTACT_TABLE, 'SuoshuGYS', { GongyingSID: 'supplier-1' }, '供应商', 'Diy_ShangpinGYS', 'supplier-1'],
  ['Diy_GenjinJL', 'KehuMC', { BaifangDXLX: '供应商', GongyingSID: 'supplier-2' }, '供应商', 'Diy_ShangpinGYS', 'supplier-2'],
  ['Diy_GenjinJL', 'KehuMC', { BaifangDXLX: '项目合伙人', XiangmuHHRID: 'partner-1' }, '合伙人', 'diy_waibuxzr', 'partner-1'],
  ['Diy_GenjinJL', 'KehuMC', { BaifangDXLX: '商家', ShangjiaID: 'merchant-1' }, '商家', 'Diy_Tenant', 'merchant-1']
]) {
  test(`${table} 的${label}入口使用对应类型和真实记录`, async () => {
    const context = ctx(table, field, form)
    const action = hooks.getFieldActions(context, context.field)[0]
    assert.equal(action.label, `查看${label}详情`)
    assert.equal(action.disabled, false)
    await hooks.runFieldAction(context, context.field, action)
    assert.equal(opens.at(-1).table, targetTable)
    assert.equal(opens.at(-1).rowId, id)
  })
}

test('撤销客户菜单权限拒绝打开', async () => {
  const context = ctx('Diy_LianxiR', 'SuoshuKH', { KehuID: 'customer-1' })
  const action = hooks.getFieldActions(context, context.field)[0]
  allowed = false
  try { await assert.rejects(hooks.runFieldAction(context, context.field, action), /没有客户查看权限/) } finally { allowed = true }
})
test('客户Id中的特殊字符正确编码，页面打开失败向原表单反馈', async () => {
  const context = ctx('Diy_LianxiR', 'SuoshuKH', { KehuID: '客户/编号?x=1&y=2' })
  const action = hooks.getFieldActions(context, context.field)[0]
  await hooks.runFieldAction(context, context.field, action)
  assert.equal(new URL(navigations.at(-1), 'https://local.invalid').searchParams.get('id'), context.form.KehuID)
  navigationFails = true
  try { await assert.rejects(hooks.runFieldAction(context, context.field, action), /客户详情页面打开失败/) } finally { navigationFails = false }
})
test('组合拜访控件和原生表单均编译通过，组合控件将目标label动作接入真实字段', () => {
  for (const file of ['../src/pages/native-form/index.vue', '../src/components/mci-visit-target-fields/mci-visit-target-fields.vue']) {
    const raw = fs.readFileSync(new URL(file, import.meta.url), 'utf8'), { descriptor } = parse(raw)
    assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: file, id: 'customer-action' }).errors, [])
  }
})
