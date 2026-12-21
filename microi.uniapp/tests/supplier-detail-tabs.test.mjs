import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import { followupContactQuery, followupParty, followupPartyValues, followupPartnerContact } from '../src/tenants/xjy/followup-party.mjs'

const manifest = JSON.parse(readFileSync(new URL('../resources/xjy/supplier-detail/manifest.json', import.meta.url)))
const partyManifest = JSON.parse(readFileSync(new URL('../resources/xjy/party-followup-detail/manifest.json', import.meta.url)))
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

test('商家跟进使用独立的拜访对象 ID，切换对象不影响所属商家', () => {
  const form = { TenantId: 'owning-merchant', ...followupPartyValues('商家', 'visited-merchant') }
  const merchant = followupParty(form)
  assert.equal(merchant.type, '商家')
  assert.equal(merchant.id, 'visited-merchant')
  assert.equal(merchant.table, 'Diy_Tenant')
  const contacts = followupContactQuery(merchant)
  assert.equal(contacts.table, 'Diy_ShangjiaLXR')
  assert.equal(contacts.parentField, 'ShangjiaLXR')
  assert.deepEqual(contacts.query._Where, [['ShangjiaID', '=', 'visited-merchant']])
  assert.equal(form.TenantId, 'owning-merchant')
  assert.equal(followupParty({ ...form, ...followupPartyValues('供应商', 'supplier') }).id, 'supplier')
  assert.equal(followupParty({ TenantId: 'owning-merchant', BaifangDXLX: '商家' }).id, '')
})

test('商家页签只显示文字，联系人独占页签并通过隐藏菜单关联商家', () => {
  const merchant = partyManifest.tables.find(item => item.name === 'Diy_Tenant')
  const contact = partyManifest.tables.find(item => item.name === 'Diy_ShangjiaLXR')
  const child = merchant.fields.find(item => item.relation.targetTable === contact.name)
  const menu = partyManifest.modules.find(item => item.name === child.relation.childModule)
  assert.ok(merchant.tabs.every(tab => !tab.Icon))
  assert.deepEqual(merchant.tabs.slice(0, 4).map(tab => tab.Name), ['基本信息', '跟进记录', '联系人', '客户列表'])
  assert.equal(merchant.tabs.find(tab => tab.Name === '联系人').Id, child.tab)
  assert.equal(child.relation.childForeignKey, 'ShangjiaID')
  assert.equal(contact.indexes[0].columns[0], 'ShangjiaID')
  assert.deepEqual([menu.table, menu.display, menu.appDisplay, menu.hasChild], [contact.name, 0, 0, 0])
})

function runFollowupBefore(form, oldForm = {}, currentUser = { TenantId: 'merchant-a' }) {
  const source = readFileSync(new URL('../src/tenants/xjy/api-engines/followup-submit-before.js', import.meta.url), 'utf8')
  const transaction = {}
  const V8 = {
    Form: form, OldForm: oldForm, CurrentUser: currentUser, FormSubmitAction: oldForm.Id ? 'Upt' : 'Add', DbTrans: transaction,
    FormEngine: {
      GetFormData(table, query, trans) {
        assert.equal(trans, transaction)
        if (table === 'diy_waibuxzr' && query.Id === 'partner-a') {
          assert.ok(query._SelectFields.includes('Dianhua'))
          return { Code: 1, Data: { Id: query.Id, Xingming: '陈经理', Dianhua: '13800000000', TenantId: 'merchant-a' } }
        }
        if (table === 'Diy_Tenant') return { Code: 1, Data: { Id: query.Id, TenantName: '甲商家' } }
        return { Code: 2 }
      },
      GetTableData(table, query, trans) {
        assert.equal(trans, transaction)
        assert.equal(table, 'Diy_ShangjiaLXR')
        assert.deepEqual(JSON.parse(JSON.stringify(query._Where[0])), ['ShangjiaID', '=', 'merchant-a'])
        const rows = [{ Id: 'contact-a', Xingming: '王经理', ShoujiH: '13900000000', GuanjianJCR: '关键决策人' }]
        return { Code: 1, Data: rows.filter(row => query._Where[1][2].includes(row.Id)) }
      }
    }
  }
  return vm.runInNewContext(`(function () { ${source}\n })()`, { V8 })
}

test('合伙人跟进从权威记录回填本人姓名、电话及 ID，且不接受跨商家关联', () => {
  const form = { XiangmuHHRID: 'partner-a', BeibaiFR: [{ Id: 'other' }], GuanjianJCR: true }
  assert.equal(runFollowupBefore(form), undefined)
  const partner = { Id: 'partner-a', Xingming: '陈经理', Dianhua: '13800000000' }
  const expected = [{ Id: 'partner-a', Xingming: '陈经理', ShoujiH: '13800000000' }]
  assert.deepEqual([followupPartnerContact(partner)], expected)
  assert.deepEqual(JSON.parse(form.BeibaiFR), expected)
  assert.equal(form.GuanjianJCR, false)
  assert.equal(runFollowupBefore({ XiangmuHHRID: 'partner-a' }, {}, { TenantId: 'merchant-b' }).Code, 0)
  assert.equal(runFollowupBefore({ BaifangDXLX: '项目合伙人', KehuMC: '陈经理' }).Code, 0)
})

test('商家跟进必选当前商家的联系人，重复 ID 去重并保存可信快照', () => {
  const form = { ShangjiaID: 'merchant-a', BeibaiFR: '[{"Id":"contact-a","Xingming":"伪造姓名"},"contact-a"]' }
  assert.equal(runFollowupBefore(form), undefined)
  assert.deepEqual(JSON.parse(form.BeibaiFR), [
    { Id: 'contact-a', Xingming: '王经理', ShoujiH: '13900000000', GuanjianJCR: '关键决策人' }
  ])
  assert.equal(form.GuanjianJCR, true)
  for (const selection of [[], ['foreign-contact'], ['contact-a', 'foreign-contact']]) {
    assert.equal(runFollowupBefore({ ShangjiaID: 'merchant-a', BeibaiFR: selection }).Code, 0)
  }
  const edit = { GenjinJL: '继续跟进' }
  assert.equal(runFollowupBefore(edit, { Id: 'followup', ShangjiaID: 'merchant-a', BeibaiFR: form.BeibaiFR }), undefined)
  assert.equal(edit.BeibaiFR, form.BeibaiFR)
})

for (const [tableName, nameField, foreignKey] of [
  ['Diy_Tenant', 'TenantName', 'ShangjiaID'],
  ['diy_waibuxzr', 'Xingming', 'XiangmuHHRID']
]) {
  test(`${tableName} 的跟进子表进入独立页签并使用当前记录外键`, () => {
    const parent = partyManifest.tables.find(table => table.name === tableName)
    const followups = partyManifest.tables.find(table => table.name === 'Diy_GenjinJL')
    const [child] = parent.fields
    const fields = [{ Name: nameField }, { Name: child.name, Tab: child.tab }]
    vm.runInNewContext(`${tabsSource}\nassignFieldFormTabs(fields, normalizeTableTabs(model))`, {
      fields, model: { Tabs: JSON.stringify(parent.tabs) }, parseJson: JSON.parse,
      configBoolean: value => value !== false
    })
    assert.deepEqual(fields.map(field => field.formTabName), ['基本信息', '跟进记录'])
    assert.equal(child.relation.childForeignKey, foreignKey)
    assert.equal(child.relation.targetTable, followups.name)
    assert.deepEqual(child.config.TableChild.FieldRelations, [[nameField, 'KehuMC'], [nameField, 'BaifangDX']])
    assert.ok(followups.indexes.some(index => index.columns[0] === foreignKey))
    const module = partyManifest.modules.find(item => item.name === child.relation.childModule)
    assert.deepEqual([module.display, module.appDisplay, module.hasChild], [0, 0, 0])
    assert.equal(module.table, followups.name)
    assert.ok(module.sqlWhere.includes(`A.${foreignKey} IS NOT NULL`))
  })
}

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
    setLocalFieldOptions: vm.runInNewContext('(' + source.slice(source.indexOf('function setLocalFieldOptions('),
      source.indexOf('function setCustomerCareContactOptions(')).trim() + ')', { normalizeOptions: field => field.Data }),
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
  const pending = load(context, followupParty({ GongyingSID: 'c' }))
  await load(context, null, true)
  requests[2].resolve({ Code: 1, Data: [{ Id: 'c-contact' }] })
  await pending
  assert.equal(field.options.length, 0)
  assert.equal(field.optionsLoading, false)
  assert.equal(field.optionError, '')
})

test('跟进记录不能借已有商家归属迁移到其他租户，也不接受伪数组', () => {
  const valid = { ShangjiaID: 'merchant-a', BeibaiFR: ['contact-a'] }
  assert.equal(runFollowupBefore(valid, { Id: 'record', TenantId: 'merchant-b' })?.Code, 0)
  const fake = { length: 1, 0: 'contact-a' }
  assert.equal(runFollowupBefore({ ShangjiaID: 'merchant-a', BeibaiFR: fake })?.Code, 0)
})

test('商家联系人旧记录投影不完整时须在当前事务核验归属', () => {
  const source = readFileSync(new URL('../resources/xjy/party-followup-detail/merchant-contact-submit-before.js', import.meta.url), 'utf8')
  const transaction = {}
  function run(action, merchant) {
    const context = {
      FormSubmitAction: action, Form: { Id: 'contact', ShangjiaID: merchant }, OldForm: { Id: 'contact' },
      CurrentUser: { Level: 9999 }, DbTrans: transaction, FormEngine: {
        GetFormData(table, query, scope) {
          assert.equal(scope, transaction)
          if (table === 'Diy_ShangjiaLXR') return { Code: 1, Data: { Id: query.Id, ShangjiaID: 'original' } }
          return { Code: 1, Data: { Id: query.Id, TenantName: '商家' } }
        }
      }
    }
    return vm.runInNewContext(`(function () { ${source}\n })()`, { V8: context })
  }
  for (const action of ['Upt', 'Del']) {
    assert.equal(run(action, 'other')?.Code, 0)
    assert.equal(run(action, 'original'), undefined)
  }
})

test('PC 商家联系人沿用父菜单授权链，切换时丢弃旧客户的响应', async () => {
  const { buildManifest } = await import('../resources/xjy/party-followup-detail/build-manifest.cjs')
  const manifest = buildManifest()
  const change = manifest.tables.find(table => table.name === 'Diy_GenjinJL').fields.find(field => field.name === 'KehuMC').v8Code
  const calls = []
  let resolveCustomer
  const context = {
    Form: { BaifangDXLX: '客户', GongyingSID: 'stale' }, Field: { KehuMC: { Data: [] }, BeibaiFR: {} },
    ParentV8: { Form: { Id: 'merchant' }, TableModel: { Id: 'merchants', Name: 'Diy_Tenant' }, SysMenuId: 'merchant-menu',
      Field: { ShangjiaLXR: { Id: 'contacts-field' } }, FormMode: 'View' },
    FormSet(name, value) { this.Form[name] = value },
    FieldSet(name, key, value) { this.Field[name][key] = value },
    ThisValue: { Id: 'customer', KehuMC: '客户甲' },
    FormEngine: {
      GetFormData: () => new Promise(resolve => { resolveCustomer = resolve }),
      GetTableData(query) {
        calls.push(query)
        return { Code: 1, Data: [{ Id: 'merchant-contact', Xingming: '联系人' }] }
      }
    }
  }
  const run = () => vm.runInNewContext(`(async function () { ${change}\n })()`, { V8: context })
  const pending = run()
  context.Form.BaifangDXLX = '商家'
  context.ThisValue = { Id: 'merchant', KehuMC: '商家甲' }
  await run()
  resolveCustomer({ Code: 1, Data: { Id: 'customer', KehuMC: '客户甲' } })
  await pending
  assert.equal(context.Form.KehuID, '')
  assert.equal(context.Form.GongyingSID, '')
  assert.equal(context.Form.ShangjiaID, 'merchant')
  assert.equal(calls.length, 1)
  assert.equal(calls[0]._TableChildAuth.ParentFieldId, 'contacts-field')
  assert.equal(calls[0]._TableChildAuth.ParentSysMenuId, 'merchant-menu')
  assert.equal(calls[0]._TableChildAuth.ParentValue, 'merchant')
})
