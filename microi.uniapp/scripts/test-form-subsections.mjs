import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { test } from 'node:test'
import { buildFormSubsections } from '../src/pages/native-form/utils/form-subsections.mjs'
import { proposalCostFieldPresentation } from '../src/tenants/xjy/proposal-cost-presentation.mjs'

const field = (Name, component = 'Text', Label = Name) => ({ Name, component, Label })
const source = readFileSync(new URL('../src/pages/native-form/index.vue', import.meta.url), 'utf8')
const require = createRequire(import.meta.url)
const { compile } = require('@dcloudio/uni-mp-compiler')
const { parse: parseSfc } = require('@vue/compiler-sfc')
const { parse: parseTemplate } = require('@vue/compiler-dom')
const methodBlock = (start, end) => source.slice(source.indexOf(`\t\t\t${start}(`), source.indexOf(`\t\t\t${end}(`))
const methods = vm.runInNewContext(`({
  ${methodBlock('groupKey', 'initializeFormTabs')}
  ${methodBlock('expandFirstInvalidGroup', 'handleRelatedChange')}
})`, {
  buildFormSubsections,
  validateNativeForm: (form, fields) => fields.some(item => item.required && !form[item.Name]) ? '请填写必填项' : ''
})

function fixture(table = 'diy_kehufaxx') {
  const fields = [
    field('ShebeiDJ'),
    ...(table === 'diy_kehufaxx' ? [field('HezuoQCB', 'Divider', '合作前成本'), field('DangqianYDCB')] : []),
    field('HezuoHCB', 'Divider', '合作后成本（租赁）'), field('HezuoHYDCB'),
    field('HezuoHCBMD', 'Divider', '合作后成本（买断）'), field('HezuoHYDCBMD')
  ]
  const group = { key: 'price', source: 'CollapseGroup', tabKey: 'basic', fields }
  const presentation = item => proposalCostFieldPresentation(table, item)
  group.subsectionByField = buildFormSubsections(group, presentation)
  const page = {
    ...methods,
    collapsedSubsectionKeys: [], expandedGroupKeys: ['price'],
    form: { HezuoHYDCB: 1500, HezuoHYDCBMD: 1500 },
    definition: { groups: [group] },
    tenantFieldPresentation: presentation,
    isSelectorGroupOpen: item => item.fields.some(row => row.Name === page.openSelectorField)
  }
  return { group, page, fields: Object.fromEntries(fields.map(item => [item.Name, item])) }
}

test('需求方案三个成本面板默认展开，当前成本仅更改移动展示标题', () => {
  const { group, page, fields } = fixture()
  assert.equal(new Set(Object.values(group.subsectionByField)).size, 3)
  assert.equal(group.subsectionByField.HezuoQCB.title, '当前成本')
  assert.equal(fields.HezuoQCB.Label, '合作前成本')
  assert.ok(group.fields.every(item => page.isSubsectionFieldVisible(group, item)))
})

test('点位租赁和买断独立收展，报价不被折叠，编辑值保留', () => {
  const { group, page, fields } = fixture('diy_anzhuang_dw')
  assert.equal(new Set(Object.values(group.subsectionByField)).size, 2)
  page.toggleSubsection(group, fields.HezuoHCB)
  assert.equal(page.isSubsectionFieldVisible(group, fields.HezuoHYDCB), false)
  assert.equal(page.isSubsectionFieldVisible(group, fields.HezuoHCB), true)
  assert.equal(page.isSubsectionFieldVisible(group, fields.HezuoHYDCBMD), true)
  assert.equal(page.isSubsectionFieldVisible(group, fields.ShebeiDJ), true)
  assert.equal(page.form.HezuoHYDCB, 1500)
  page.toggleSubsection(group, fields.HezuoHCBMD)
  page.toggleSubsection(group, fields.HezuoHCB)
  assert.equal(page.isSubsectionFieldVisible(group, fields.HezuoHYDCB), true)
  assert.equal(page.isSubsectionFieldVisible(group, fields.HezuoHYDCBMD), false)
})

test('收展外层保持内层选择，内层点击不修改外层状态', () => {
  const { group, page, fields } = fixture()
  page.toggleSubsection(group, fields.HezuoQCB)
  assert.equal(page.isGroupExpanded(group, 0), true)
  page.toggleGroup(group, 0)
  assert.equal(page.isGroupExpanded(group, 0), false)
  page.toggleGroup(group, 0)
  assert.equal(page.isSubsectionFieldVisible(group, fields.DangqianYDCB), false)
  assert.equal(page.isSubsectionFieldVisible(group, fields.HezuoHYDCB), true)
})

test('动态新增字段归入当前标题，普通 Divider 和外层分组结束折叠范围', () => {
  const { group } = fixture('diy_anzhuang_dw')
  const newer = field('FutureCost')
  const regular = field('Notes', 'Divider')
  group.fields.push(newer, regular, field('Remark'))
  const byField = buildFormSubsections(group, item => proposalCostFieldPresentation('diy_anzhuang_dw', item))
  assert.equal(byField.FutureCost, byField.HezuoHCBMD)
  assert.equal(byField.Notes, undefined)
  assert.equal(byField.Remark, undefined)
  assert.deepEqual(buildFormSubsections({ key: 'next', fields: [field('NextCost')] }), {})
  const other = buildFormSubsections({ ...group, key: 'other' }, item => ({ collapsible: item.component === 'Divider' }))
  assert.notEqual(other.HezuoHCB.key, byField.HezuoHCB.key)
})

test('其它表、普通字段及普通分隔标题保持原状', () => {
  assert.equal(proposalCostFieldPresentation('another_table', field('HezuoHCB', 'Divider')), null)
  assert.equal(proposalCostFieldPresentation('diy_kehufaxx', field('HezuoHCB')), null)
  assert.equal(proposalCostFieldPresentation('diy_kehufaxx', field('FanganSJ', 'Divider')), null)
  assert.deepEqual(buildFormSubsections({ fields: [field('Header', 'Divider'), field('Value')] }), {})
})

test('只清理被收起区域的选择器，必填失败同时展开内外层', () => {
  const { group, page, fields } = fixture()
  page.openSelectorField = 'HezuoHYDCBMD'
  page.toggleSubsection(group, fields.HezuoHCB)
  assert.equal(page.openSelectorField, 'HezuoHYDCBMD')
  page.toggleSubsection(group, fields.HezuoHCBMD)
  assert.equal(page.openSelectorField, '')
  page.toggleGroup(group, 0)
  fields.HezuoHYDCB.required = true
  page.form.HezuoHYDCB = ''
  page.expandFirstInvalidGroup()
  assert.equal(page.isGroupExpanded(group, 0), true)
  assert.equal(page.isSubsectionFieldVisible(group, fields.HezuoHYDCB), true)
  assert.equal(page.isSubsectionFieldVisible(group, fields.HezuoHYDCBMD), false)
})

for (const mode of ['View', 'Add', 'Edit']) {
  test(`${mode}：小程序展开客户关怀不会冒泡误触编辑、保存或校验`, () => {
    const template = parseSfc(source).descriptor.template.content
    const compiled = compile(template, { filename: 'native-form.vue', prefixIdentifiers: true, mode: 'module' })
    const findHeader = node => {
      if (node.props?.some(prop => prop.name === 'class' && prop.value?.content === 'form-section__header')) return node
      return (node.children || []).map(findHeader).find(Boolean)
    }
    const header = findHeader(parseTemplate(template))
    const click = header.props.find(prop => prop.type === 7 && prop.name === 'on' && prop.arg?.content === 'tap')
    const stopsPropagation = click.modifiers.some(modifier => (modifier.content || modifier) === 'stop')
    const events = new Map()
    let eventIndex = 0
    // 沿用 uni-mp-vue 的事件编号规则：展开时新增子表监听会重排页面事件，
    // 原生视图尚未更新的外层冒泡事件可能仍携带旧编号，不能只直接调用 toggleGroup 验证。
    const helpers = {
      _o: (handler, key) => {
        const name = `e${eventIndex++}${key === undefined ? '' : `_${key}`}`
        events.set(name, handler)
        return name
      },
      _e: Object.assign, _f: (rows, render) => (rows || []).map(render),
      _t: String, _s: () => '', _p: value => value, _sr: () => '', _ge: () => ''
    }
    const render = vm.runInNewContext(compiled.code.replace(/^import.*$/gm, '')
      .replace('export function render', 'function render') + ';render', helpers)
    const actions = []
    const group = { key: 'care', name: '客户关怀', source: 'CollapseGroup', fields: [] }
    const state = {
      ...methods, loading: false, error: '', mode, rowId: mode === 'Add' ? '' : 'followup-1',
      tenantFormPresentation: {}, formTabs: [], groups: [group], expandedGroupKeys: [],
      embeddedRelatedMore: {}, openSelectorField: '', canEditRecord: true, isEditableMode: mode !== 'View',
      standaloneRelatedTabs: [], form: { Content: '' }, definition: { table: { Id: 'followup-table' } },
      tableName: 'followup', profileAssets: {}, tenantFloatingActionStyle: {},
      isSelectorGroupOpen: () => false, relatedGroupBlockedReason: () => '',
      embeddedChildRelatedForGroup: () => [{ key: 'care-list', field: {} }],
      embeddedOpenTableRelatedForGroup: () => [], relatedPresentation: () => ({}),
      switchToEdit: () => actions.push('edit'), submit: () => actions.push('save'),
      closeOpenVisitTarget: () => actions.push('close'), goBack() {}, handleRelatedCount() {},
      updateEmbeddedRelatedMore() {}, closeCustomerPicker() {}, selectCustomerFromPicker() {}
    }
    const context = new Proxy(state, { get: (target, key) => key in target ? target[key] : '' })
    const rerender = () => { eventIndex = 0; render(context, []) }
    rerender()
    for (let tap = 0; tap < 4; tap += 1) {
      const oldRootEvent = [...events].find(([, handler]) => handler === state.closeOpenVisitTarget)[0]
      const before = state.isGroupExpanded(group, 0)
      state.toggleGroup(group, 0)
      rerender()
      if (!stopsPropagation) events.get(oldRootEvent)({ type: 'tap' })
      assert.equal(state.isGroupExpanded(group, 0), !before)
      assert.deepEqual(actions, [], '折叠操作只能收展，不能触发页面外层或底部命令')
      assert.equal(state.mode, mode)
      assert.equal(state.form.Content, '')
    }
    // 真正点击底部按钮仍走原动作，不能靠禁用编辑或必填校验掩盖误触。
    const command = mode === 'View' ? 'switchToEdit' : 'submit'
    const footer = [...events.values()].find(handler => handler === state[command])
    footer({ type: 'tap' })
    assert.deepEqual(actions, [mode === 'View' ? 'edit' : 'save'])
  })
}
