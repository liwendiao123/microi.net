import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import { followupContactQuery, followupParty, followupPartyValues } from '../src/tenants/xjy/followup-party.mjs'

const manifest = JSON.parse(readFileSync(new URL('../resources/xjy/supplier-detail/manifest.json', import.meta.url)))
const nativeForm = readFileSync(new URL('../src/platform/native-form.js', import.meta.url), 'utf8')
const tabsSource = nativeForm.slice(
  nativeForm.indexOf('export function normalizeTableTabs('),
  nativeForm.indexOf('export function groupFields(')
).replace('export function', 'function')

test('供应商原生详情按页签分配联系人、跟进记录和原有关联订单', () => {
  const supplier = manifest.tables.find(table => table.name === 'Diy_ShangpinGYS')
  const fields = [
    { Name: 'Mingcheng', Tab: supplier.tabs[0].Id },
    { Name: 'TableChild97', Tab: '01KV502V1KAN288N95WDB2R6P7' },
    ...supplier.fields.map(field => ({ Name: field.name, Tab: field.tab }))
  ]
  const context = {
    model: { Tabs: JSON.stringify(supplier.tabs) },
    fields,
    parseJson: JSON.parse,
    configBoolean: value => value !== false
  }
  const order = vm.runInNewContext(`${tabsSource}
    const tabs = normalizeTableTabs(model)
    assignFieldFormTabs(fields, tabs)
    tabs.map(tab => tab.name).join(' / ')
  `, context)
  assert.equal(order, '基本信息 / 联系人 / 跟进记录 / 关联订单')
  assert.deepEqual(fields.map(field => field.formTabName), ['基本信息', '关联订单', '联系人', '跟进记录'])
  for (const field of supplier.fields) {
    const module = manifest.modules.find(item => item.name === field.relation.childModule)
    const table = manifest.tables.find(item => item.name === field.relation.targetTable)
    assert.equal(field.relation.childForeignKey, 'GongyingSID')
    assert.equal(table.indexes[0].columns[0], field.relation.childForeignKey)
    assert.equal(module.table, table.name)
    assert.deepEqual([module.display, module.appDisplay, module.hasChild], [0, 0, 0])
  }
})

test('右下角新增加号随编辑或保存栏上移，无底栏时沿用原来的位置', () => {
  const page = readFileSync(new URL('../src/pages/native-form/index.vue', import.meta.url), 'utf8')
  const related = readFileSync(new URL('../src/components/mci-business-related-list/mci-business-related-list.vue', import.meta.url), 'utf8')
  assert.match(page, /:floating-add-bottom="relatedAddBottom"/)
  assert.match(page, /v-if="showFormViewActions" class="form-view-actions"/)
  assert.match(page, /v-if="showFormSubmitActions" class="form-actions"/)
  assert.match(related, /v-if="showFloatingAdd && showFullAdd" class="floating-add"/)
  assert.doesNotMatch(related, /related-add-toolbar/)

  const actionsStart = page.indexOf('showFormViewActions() {')
  const actionsEnd = page.indexOf('\n\t\t\tdetailPosterPresentation()', actionsStart)
  const actions = vm.runInNewContext(`({${page.slice(actionsStart, actionsEnd)} })`)
  const styleBody = related.match(/floatingStyle\(\) \{\s*return \{([^}]+)\}/)[1]
  const computeStyle = vm.runInNewContext(`(function () { return { ${styleBody} } })`)
  const form = { loading: false, error: '', rowId: 'supplier', canEditRecord: true, moduleFormActions: [], tenantFormPresentation: {} }
  const expected = 'calc(var(--form-action-bar-height) + var(--mci-safe-bottom) + 24rpx)'
  for (const mode of ['View', 'Add', 'Edit']) {
    const context = { ...form, mode }
    context.showFormViewActions = actions.showFormViewActions.call(context)
    context.showFormSubmitActions = actions.showFormSubmitActions.call(context)
    assert.equal(computeStyle.call({ parentMode: mode, floatingAddBottom: actions.relatedAddBottom.call(context) }).bottom, expected)
  }
  const readonly = { ...form, mode: 'View', canEditRecord: false }
  assert.equal(actions.relatedAddBottom.call({
    showFormViewActions: actions.showFormViewActions.call(readonly),
    showFormSubmitActions: actions.showFormSubmitActions.call(readonly)
  }), '')
  assert.equal(computeStyle.call({ parentMode: 'View' }).bottom, 'calc(34rpx + var(--mci-safe-bottom))')
})

test('供应商跟进列表返回卡片标题、正文、标签和底部所需字段', () => {
  const module = manifest.modules.find(item => item.url === '/biz/supplier-followups')
  const returnedFields = new Set(['CreateTime', ...module.selectFields.map(field => field.Name)])
  assert.equal(module.mobileFields[0], 'KehuMC')
  for (const field of [...module.mobileFields, ...module.cardTitleFields, ...module.cardBottomFields]) {
    assert.ok(returnedFields.has(field), `供应商跟进列表缺少卡片字段 ${field}`)
  }
  assert.ok(module.selectFields.every(field => field.TableName === module.table))
})

test('跟进联系人查询根据实际对象选择表和外键，合伙人保留独立的关联 ID', () => {
  const supplier = followupParty({ GongyingSID: 'supplier-a' })
  const supplierQuery = followupContactQuery(supplier)
  assert.equal(supplierQuery.table, 'Diy_GongyingsLXR')
  assert.deepEqual(supplierQuery.query._Where, [['GongyingSID', '=', 'supplier-a']])
  const customerQuery = followupContactQuery(followupParty({ KehuID: 'customer-a' }))
  assert.equal(customerQuery.table, 'Diy_LianxiR')
  assert.deepEqual(customerQuery.query._Where, [['KehuID', '=', 'customer-a']])
  const partner = followupParty(followupPartyValues('项目合伙人', 'partner-a'), '项目合伙人')
  assert.equal(partner.id, 'partner-a')
  assert.equal(followupContactQuery(partner), null)
})

test('快速切换供应商时，旧请求不能覆盖当前联系人选项', async () => {
  const source = readFileSync(new URL('../src/tenants/xjy/form.js', import.meta.url), 'utf8')
  const start = source.indexOf('async function loadFollowupContacts(')
  const end = source.indexOf('\nfunction initializeFollowup(', start)
  assert.ok(start >= 0 && end > start)
  const requests = []
  const field = { Name: 'BeibaiFR' }
  const context = { state: {}, patchForm() {} }
  const load = vm.runInNewContext(`(${source.slice(start, end).trim()})`, {
    findFieldCopies: () => [field],
    FOLLOWUP_FIELDS: { contacts: 'BeibaiFR' },
    followupContactQuery,
    setLocalFieldOptions: (target, rows) => { target.options = rows },
    normalizeFollowupContactSelection: () => [],
    isFollowupAdd: () => false,
    V8: { FormEngine: { GetTableData: (table, query) => new Promise(resolve => requests.push({ table, query, resolve })) } },
    uni: { showToast: () => assert.fail('successful requests must not show an error') }
  })
  const first = load(context, followupParty({ GongyingSID: 'a' }))
  const second = load(context, followupParty({ GongyingSID: 'b' }))
  requests[1].resolve({ Code: 1, Data: [{ Id: 'b-contact' }] })
  await second
  requests[0].resolve({ Code: 1, Data: [{ Id: 'a-contact' }] })
  await first
  assert.equal(field.options[0].Id, 'b-contact')
  assert.equal(field.optionsLoading, false)
})
