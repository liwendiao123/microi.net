import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import * as Vue from 'vue'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import { compile } from '@vue/compiler-dom'

const source = fs.readFileSync(new URL('../src/components/mci-native-field/mci-native-field.vue', import.meta.url), 'utf8')
const { descriptor } = parse(source)
const script = descriptor.script.content.replace(/^import[\s\S]*?from ['"][^'"]+['"]\s*$/gm, '').replace('export default', 'const component =')
const component = vm.runInNewContext(`${script}\ncomponent`)
const { code } = compile(descriptor.template.content, { mode: 'function', isCustomElement: () => true })
const render = vm.runInNewContext(`(function(){${code}})()`, { Vue })

function fixture(type = 'date', value = '', readonly = false) {
  const events = []
  const context = { field: { Name: 'Time', Label: '业务时间', component: 'DateTime', config: { DateTimeType: type }, placeholder: '请选择业务时间' },
    modelValue: value, readonly, selectorOpen: false, isAvatar: false, timelineConfig: null,
    isImage: false, isFile: false, isPhoneField: false, readonlyScrollable: false, isRichDisplay: false,
    displayText: value || '-', $emit: (name, value) => { events.push([name, value]); if (name === 'update:modelValue') context.modelValue = value } }
  for (const name of ['component', 'hasModelValue', 'dateMode', 'dateHasTime', 'dateFields', 'datePart', 'timePart']) {
    Object.defineProperty(context, name, { get: () => component.computed[name].call(context) })
  }
  for (const [name, method] of Object.entries(component.methods)) context[name] = method.bind(context)
  return { events, context, tree: () => render(context, []) }
}

function nodes(tree) {
  const result = []
  function walk(node) {
    if (!node || typeof node !== 'object') return
    result.push(node)
    if (Array.isArray(node.children)) node.children.forEach(walk)
  }
  walk(tree)
  return result
}

const clearButton = tree => nodes(tree).find(node => node.type === 'button' && node.props?.['aria-label'] === '清除业务时间')

test('编辑日期出现独立叉号，清空同步 model 和 change，且不打开 picker', () => {
  const { events, context, tree } = fixture('date', '2026-11-13')
  const button = clearButton(tree())
  assert.ok(button, '已有日期应提供清除入口')
  let stopped = false
  button.props.onTap({ stopPropagation() { stopped = true } })
  assert.equal(stopped, true)
  assert.deepEqual(events, [['update:modelValue', ''], ['change', '']])
  assert.equal(context.modelValue, '')
  assert.equal(clearButton(tree()), undefined)
})

test('清除整个日期时间，不保留隐藏的时分，重新选日期沿用既有默认时分', () => {
  const { events, context, tree } = fixture('datetime_HHmm', '2026-11-13 14:47')
  assert.ok(clearButton(tree()), '日期时间也应提供清除入口')
  context.clearDateValue()
  assert.equal(context.datePart, '')
  assert.equal(context.timePart, '')
  context.changeDate({ detail: { value: '2026-11-14' } })
  assert.equal(context.modelValue, '2026-11-14 00:00')
  context.changeTime({ detail: { value: '09:30' } })
  assert.equal(context.modelValue, '2026-11-14 09:30')
  assert.deepEqual(events.at(-1), ['change', '2026-11-14 09:30'])
})

for (const [type, value, fields] of [['year', '2026', 'year'], ['month', '2026-11', 'month'], ['date', '2026-11-13', 'day'], ['HH:mm', '14:47', null]]) {
  test(`${type} 保持原精度并能清空`, () => {
    const { context, tree } = fixture(type, value)
    const pickers = nodes(tree()).filter(node => node.type === 'picker')
    assert.ok(clearButton(tree()))
    assert.ok(pickers.every(node => node.props.mode === (fields ? 'date' : 'time')))
    if (fields) assert.ok(pickers.every(node => node.props.fields === fields))
    context.clearDateValue()
    assert.equal(context.modelValue, '')
  })
}

for (const value of ['', null, undefined]) test(`空值 ${String(value)} 不显示清除按钮`, () => {
  assert.equal(clearButton(fixture('date', value).tree()), undefined)
})

test('只读日期不渲染选择器或清除按钮，迟到的清除动作不改变模型', () => {
  const { context, events, tree } = fixture('datetime', '2026-11-13 14:47:30', true)
  assert.equal(clearButton(tree()), undefined)
  assert.equal(nodes(tree()).some(node => node.type === 'picker'), false)
  context.clearDateValue()
  assert.equal(context.modelValue, '2026-11-13 14:47:30')
  assert.deepEqual(events, [])
})

test('通用控件模板仍可编译', () => {
  assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: 'mci-native-field.vue', id: 'native-date' }).errors, [])
})
