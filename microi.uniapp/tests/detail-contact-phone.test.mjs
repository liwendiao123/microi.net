import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { compileTemplate, parse } from '@vue/compiler-sfc'
import { composeDetailPhoneRows, detailDialNumber, readDetailPhoneBindings } from '../src/platform/detail-contact-phone.mjs'
import { buildRenderManifest, compileDetailPreset, selectViewDefinition } from '../src/platform/view-schema-core.mjs'

const pair = { PersonField: 'Agent', PhoneField: 'AgentPhone', Enabled: true, ShowNumber: true, EnableDial: true, HidePhoneRow: true }
const schema = { Views: [], MobileDetail: { PhoneBindings: [pair] } }
const rows = [
  { name: 'Agent', label: '服务人员', nativeField: { Name: 'Agent', visible: true } },
  { name: 'AgentPhone', label: '服务电话', nativeField: { Name: 'AgentPhone', visible: true } },
  { name: 'CustomerPhone', label: '客户电话' }
]
const read = bindings => readDetailPhoneBindings({ MobileDetail: { PhoneBindings: bindings } })

test('unconfigured rows preserve their exact existing objects', () => {
  assert.equal(composeDetailPhoneRows(rows, [], { AgentPhone: '13800008001' }), rows)
  for (const raw of [undefined, '', '{', null, [], { Views: [] }]) assert.deepEqual(readDetailPhoneBindings(raw), [])
})

test('only explicit mobile detail configuration is exposed, independently of custom form enablement', () => {
  const menu = { Id: 'menu-a', Name: '档案', EnableViewSchema: 0, ViewSchema: JSON.stringify(schema) }
  const detail = buildRenderManifest(menu, { scene: 'Detail', device: 'Mobile' })
  assert.equal(detail.MobileDetail.PhoneBindings[0].PhoneField, 'AgentPhone')
  for (const [scene, device] of [['Detail', 'PC'], ['Edit', 'Mobile'], ['List', 'Mobile'], ['Card', 'Mobile']]) {
    assert.equal(buildRenderManifest(menu, { scene, device })?.MobileDetail, undefined)
  }
  const previous = buildRenderManifest({ ...menu, ViewSchema: '{"Views":[]}' }, { scene: 'Detail', device: 'Mobile' })
  assert.equal(previous, null)
  assert.equal(detail.View, null)
  assert.equal(compileDetailPreset(detail), null)
  assert.equal(selectViewDefinition(menu, { scene: 'Detail', device: 'Mobile' }), null)
  assert.deepEqual(detail.Actions, [])
})

test('four explicit pairs become four rows while other phones stay unchanged', () => {
  const pairs = Array.from({ length: 4 }, (_, i) => ({ ...pair, PersonField: `Name${i}`, PhoneField: `Phone${i}` }))
  const source = pairs.flatMap(item => [{ name: item.PersonField }, { name: item.PhoneField }]).concat(rows[2])
  const form = Object.fromEntries(pairs.map((item, i) => [item.PhoneField, `1380000800${i}`]))
  const result = composeDetailPhoneRows(source, read(pairs), form)
  assert.equal(result.length, 5)
  assert.equal(result[4], rows[2])
  assert.ok(result.slice(0, 4).every(row => row.contactPhone.dialNumber))
  assert.ok(source.every(row => !row.contactPhone))
})

test('configured pairs retain the name renderer and the original record', () => {
  const record = Object.freeze({ Agent: '王师傅（安装服务中心）', AgentPhone: '13800008001' })
  const result = composeDetailPhoneRows(rows, read([pair]), record)
  assert.equal(result[0].nativeField, rows[0].nativeField)
  assert.equal(result[0].contactPhone.value, record.AgentPhone)
  assert.equal(result.length, 2)
})

test('existing custom detail Hero and actions remain identical after adding phone composition', () => {
  const view = { Scene: 'Detail', Device: 'Mobile', Layout: { Hero: { TitleField: 'Name' }, Actions: [{ Key: 'refresh', ActionType: 'Refresh' }] } }
  const menu = { Id: 'configured', EnableViewSchema: 1, ViewSchema: { Views: [view] } }
  const original = buildRenderManifest(menu, { scene: 'Detail', device: 'Mobile' })
  const updated = buildRenderManifest({ ...menu, ViewSchema: { Views: [view], MobileDetail: schema.MobileDetail } }, { scene: 'Detail', device: 'Mobile' })
  assert.deepEqual(updated.View, original.View)
  assert.deepEqual(updated.Actions, original.Actions)
})

test('the actual business-detail computed groups consume only the configured phone rows', () => {
  const source = readFileSync(new URL('../src/pages/business/detail.vue', import.meta.url), 'utf8')
  const body = source.slice(source.indexOf('visibleSections() {'), source.indexOf('deviceActionSectionKey() {'))
  const computed = vm.runInNewContext(`({${body}})`, {
    composeDetailPhoneRows, detailFieldFormat: () => 'text', DETAIL_EXCLUDED_FIELDS: new Set()
  })
  const pairs = Array.from({ length: 4 }, (_, i) => ({ ...pair, PersonField: `Person${i}`, PhoneField: `Phone${i}` }))
  const fields = pairs.flatMap(item => [{ Name: item.PersonField, Label: '人员' }, { Name: item.PhoneField, Label: '电话' }])
  const page = {
    key: 'customers', unboundDeviceIoTTab: false, definition: { groups: [{ key: 'service', name: '服务人员', fields }] },
    formTabs: [], activeRelatedTabs: [], detail: Object.fromEntries(pairs.map(item => [item.PhoneField, '13800008001'])),
    tenantDetailFieldPresentation: () => ({}), isTenantMapCoordinateHelper: () => false,
    viewManifest: { MobileDetail: { PhoneBindings: read(pairs) } }
  }
  const configured = computed.visibleSections.call(page)
  assert.equal(configured[0].fields.length, 4)
  assert.equal(configured[0].fieldCount, 4)
  assert.equal(configured[0].fields[0].nativeField, fields[0])
  assert.equal(fields.length, 8)
  page.viewManifest = null
  assert.equal(computed.visibleSections.call(page)[0].fields.length, 8)
})

const taskSource = readFileSync(new URL('../src/pages/task/detail.vue', import.meta.url), 'utf8')
const taskComputed = vm.runInNewContext(`({${taskSource.slice(taskSource.indexOf('metadataGroups() {'), taskSource.indexOf('timeline() {'))}})`, {
  composeDetailPhoneRows, readDetailPhoneBindings, CUSTOM_DETAIL_FIELDS: new Set(['ShouhouRYID'])
})
const taskPairs = [
  { ...pair, PersonField: 'ShouhouRY', PhoneField: 'ShouhouRYDH' },
  { ...pair, PersonField: 'HouxuFZR', PhoneField: 'HouxuFZRDH' },
  { ...pair, PersonField: 'AnzhuangLXR', PhoneField: 'AnzhuangLXRDH' }
]
function taskPage(bindings = taskPairs) {
  const fields = taskPairs.flatMap(item => [
    { Name: item.PersonField, Label: '人员', visible: true },
    { Name: item.PhoneField, Label: '电话', visible: true }
  ])
  return {
    taskMenu: { EnableViewSchema: 0, ViewSchema: JSON.stringify({ MobileDetail: { PhoneBindings: bindings } }) },
    metadataDefinition: { groups: [{ name: '指派信息', showFieldCount: false, fields: fields.slice(0, 4) }, { name: '客户信息', fields: fields.slice(4) }] },
    task: Object.freeze(Object.fromEntries(taskPairs.flatMap(item => [[item.PersonField, '服务人员'], [item.PhoneField, '13800008001']])))
  }
}
const taskGroups = page => taskComputed.metadataGroups.call(page)

test('task detail applies all configured pairs within their original groups without enabling custom forms', () => {
  const page = taskPage()
  const groups = taskGroups(page)
  assert.equal(groups[0].fields.length, 2)
  assert.equal(groups[1].fields.length, 1)
  assert.equal(groups[0].showFieldCount, false)
  assert.equal(groups[0].fields[0].Name, 'ShouhouRY')
  assert.equal(groups[0].fields[0].contactPhone.dialNumber, '13800008001')
  assert.equal(groups[1].fields[0].contactPhone.phoneField, 'AnzhuangLXRDH')
  assert.equal(page.metadataDefinition.groups[0].fields.length, 4)
  assert.ok(page.metadataDefinition.groups.flatMap(group => group.fields).every(field => !field.contactPhone))
})

test('task detail follows refreshed, removed and malformed menu configuration', () => {
  const page = taskPage()
  assert.equal(taskGroups(page)[0].fields.length, 2)
  for (const menu of [null, {}, { ViewSchema: '{' }, { ViewSchema: { MobileDetail: { PhoneBindings: [] } } }]) {
    page.taskMenu = menu
    const groups = taskGroups(page)
    assert.equal(groups[0].fields.length, 4)
    assert.equal(groups[0].fields[0], page.metadataDefinition.groups[0].fields[0])
  }
})

test('task detail honors enabled, number, dial and independent phone-row switches', () => {
  const page = taskPage(taskPairs.map(item => ({ ...item, ShowNumber: false, EnableDial: true, HidePhoneRow: false })))
  let fields = taskGroups(page)[0].fields
  assert.equal(fields.length, 4)
  assert.equal(fields[0].contactPhone.showNumber, false)
  assert.equal(fields[0].contactPhone.dialNumber, '13800008001')
  page.taskMenu.ViewSchema = { MobileDetail: { PhoneBindings: taskPairs.map(item => ({ ...item, EnableDial: false })) } }
  fields = taskGroups(page)[0].fields
  assert.equal(fields.length, 2)
  assert.equal(fields[0].contactPhone.showNumber, true)
  assert.equal(fields[0].contactPhone.dialNumber, '')
  page.taskMenu.ViewSchema.MobileDetail.PhoneBindings[0].Enabled = false
  assert.equal(taskGroups(page)[0].fields.length, 3)
})

test('task detail preserves missing, hidden and cross-group phone rows without exposing another field', () => {
  for (const change of ['missing-value', 'hidden-phone', 'cross-group', 'excluded-person']) {
    const page = taskPage()
    const fields = page.metadataDefinition.groups[0].fields
    if (change === 'missing-value') { page.task = { ...page.task }; delete page.task.ShouhouRYDH }
    if (change === 'hidden-phone') fields[1].visible = false
    if (change === 'cross-group') page.metadataDefinition.groups[1].fields.push(fields.splice(1, 1)[0])
    if (change === 'excluded-person') page.taskMenu.ViewSchema = { MobileDetail: { PhoneBindings: [{ ...pair, PersonField: 'ShouhouRYID', PhoneField: 'ShouhouRYDH' }] } }
    const groups = taskGroups(page)
    assert.ok(!groups.flatMap(group => group.fields).some(field => field.contactPhone?.phoneField === 'ShouhouRYDH'), change)
    assert.ok(groups.flatMap(group => group.fields).some(field => field.Name === 'ShouhouRYDH'), change)
  }
})

test('task detail keeps empty and masked phones safe and the actual template compiles', () => {
  const page = taskPage()
  for (const phone of ['', null, '138****8001']) {
    page.task = { ...page.task, ShouhouRYDH: phone }
    const contact = taskGroups(page)[0].fields[0].contactPhone
    assert.equal(contact.dialNumber, '')
    assert.equal(contact.value, phone || '')
  }
  const parsed = parse(taskSource)
  assert.deepEqual(parsed.errors, [])
  assert.deepEqual(compileTemplate({ source: parsed.descriptor.template.content, filename: 'task/detail.vue', id: 'task-contact-phone' }).errors, [])
})

test('task detail only sends a valid normalized phone to the native dialer', () => {
  const calls = []
  const method = taskSource.slice(taskSource.indexOf('callPhone(value) {'), taskSource.indexOf('toggleMetadataGroup(index) {'))
  const methods = vm.runInNewContext(`({${method}})`, { detailDialNumber, uni: { makePhoneCall: args => calls.push(args.phoneNumber) } })
  for (const value of ['', null, '138****8001', '暂无', '<script>']) methods.callPhone(value)
  assert.deepEqual(calls, [])
  methods.callPhone('+86 (138) 0000-8001')
  assert.deepEqual(calls, ['+8613800008001'])
})

test('turning off phone composition clears only its own old manifest when no custom view is selected', async () => {
  const source = readFileSync(new URL('../src/pages/business/detail.vue', import.meta.url), 'utf8')
  const method = source.match(/async loadViewManifest\(refresh = false\) \{[\s\S]*?\n\t\t\t},/)[0]
  const methods = vm.runInNewContext(`({${method}})`, { loadModuleViewManifest: async () => null })
  const page = { key: 'orders', menuId: 'menu-a', moduleConfig: {}, viewManifest: { MobileDetail: { PhoneBindings: read([pair]) } } }
  await methods.loadViewManifest.call(page)
  assert.equal(page.viewManifest, null)
  const original = { View: { Key: 'legacy' } }
  page.viewManifest = original
  await methods.loadViewManifest.call(page)
  assert.equal(page.viewManifest, original)
})

test('hidden or missing members and cross-group pairs never consume original rows', () => {
  for (const source of [rows.slice(1), rows.filter(row => row.name !== 'AgentPhone'),
    rows.map(row => row.name === 'AgentPhone' ? { ...row, nativeField: { visible: false } } : row)]) {
    assert.deepEqual(composeDetailPhoneRows(source, read([pair]), { AgentPhone: '13800008001' }), source)
  }
  assert.deepEqual(composeDetailPhoneRows(rows, read([pair]), {}), rows)
  assert.deepEqual(composeDetailPhoneRows(rows, read([pair]), Object.create({ AgentPhone: '13800008001' })), rows)
})

test('known empty phones merge without a call, and phone-only records remain reachable', () => {
  for (const value of ['', ' ', null, undefined]) {
    const result = composeDetailPhoneRows(rows, read([pair]), { AgentPhone: value })
    assert.equal(result.length, 2)
    assert.equal(result[0].contactPhone.value, '')
    assert.equal(result[0].contactPhone.dialNumber, '')
  }
  assert.equal(composeDetailPhoneRows(rows, read([pair]), { AgentPhone: '13800008001' })[0].contactPhone.dialNumber, '13800008001')
})

test('masked and invalid values remain display-only, without fetching or unmasking', () => {
  for (const value of ['138****8001', '138••••8001', '-', '暂无', '<script>', '123x456']) {
    const contact = composeDetailPhoneRows(rows, read([pair]), { AgentPhone: value })[0].contactPhone
    assert.equal(contact.value, value)
    assert.equal(contact.dialNumber, '')
  }
  assert.deepEqual(composeDetailPhoneRows(rows, read([pair]), { AgentPhone: { Phone: '13800008001' } }), rows)
  assert.equal(detailDialNumber('+86 (138) 0000-8001'), '+8613800008001')
  assert.equal(detailDialNumber('400-800-1234'), '4008001234')
})

test('disabled, incomplete, repeated and cross-linked bindings fall back safely', () => {
  for (const bindings of [[{ ...pair, Enabled: false }], [{ ...pair, PersonField: '' }],
    [{ ...pair, PhoneField: 'agent' }], [pair, pair], [pair, { ...pair, PersonField: 'agentphone', PhoneField: 'AnotherPhone' }],
    [{ ...pair, PersonField: '__proto__' }], [{ ...pair, PersonField: ' constructor ' }], [{ ...pair, ShowNumber: false, EnableDial: false }]]) {
    assert.deepEqual(read(bindings), [])
  }
})

test('display, dial, duplicate-row switches and case-insensitive field references work independently', () => {
  const binding = read([{ ...pair, PersonField: 'agent', PhoneField: 'agentphone', ShowNumber: false, EnableDial: false, HidePhoneRow: false }])
  assert.deepEqual(binding, [])
  const result = composeDetailPhoneRows(rows, read([{ ...pair, ShowNumber: false, HidePhoneRow: false }]), { AgentPhone: '13800008001' })
  assert.equal(result.length, 3)
  assert.equal(result[0].contactPhone.showNumber, false)
  assert.equal(result[0].contactPhone.dialNumber, '13800008001')
  const displayOnly = composeDetailPhoneRows(rows, read([{ ...pair, PersonField: 'agent', PhoneField: 'agentphone', EnableDial: 'false' }]), { AgentPhone: '13800008001' })
  assert.equal(displayOnly[0].contactPhone.dialNumber, '')
})
