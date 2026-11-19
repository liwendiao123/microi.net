import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import * as Vue from 'vue'
import { parse } from '@vue/compiler-sfc'
import { compile } from '@vue/compiler-dom'

const source = fs.readFileSync(new URL('../src/tenants/xjy/components/task-service-date.vue', import.meta.url), 'utf8')
const { descriptor } = parse(source)
const component = vm.runInNewContext(descriptor.script.content.replace('export default', 'globalThis.component ='))
const { code } = compile(descriptor.template.content, { mode: 'function', isCustomElement: () => true })
const render = vm.runInNewContext(`(function(){${code}})()`, { Vue })

function fixture(props = {}) {
  const events = []
  const context = { date: '', time: '', showTime: false, disabled: false, label: '时间', placeholder: '选择日期', ...props,
    $emit: (...args) => events.push(args) }
  context.clear = component.methods.clear.bind(context)
  return { events, context, tree: render(context, []) }
}

const children = tree => tree.children.filter(child => typeof child === 'object')

test('只读日期禁用 picker 和清除操作', () => {
  const { context, events } = fixture({ date: '2026-11-17', disabled: true })
  context.clear(); assert.equal(events.length, 0)
})

test('日期和时分由原生 picker 分别选择，保留旧草稿分存格式', () => {
  const { events, tree } = fixture({ date: '2026-11-13', time: '14:47', showTime: true })
  const pickers = children(tree).filter(child => child.type === 'picker')
  assert.deepEqual(Array.from(pickers, node => node.props.mode), ['date', 'time', 'date'])
  pickers[0].props.onChange({ detail: { value: '2026-11-14' } })
  pickers[1].props.onChange({ detail: { value: '09:30' } })
  assert.deepEqual(events, [['update:date', '2026-11-14'], ['update:time', '09:30']])
  assert.equal(pickers[0].props.value, '2026-11-13')
  assert.equal(pickers[1].props.value, '14:47')
})

test('叉号位于箭头前且独立于 picker，点击清空日期和时分并阻止冒泡', () => {
  const { events, tree } = fixture({ date: '2026-11-13', time: '14:47', showTime: true, label: '跟进时间' })
  const nodes = children(tree)
  const button = nodes.find(node => node.type === 'button')
  assert.equal(button.props['aria-label'], '清除跟进时间')
  assert.equal(nodes.at(-1).props.class, 'mci-service-date__arrow')
  assert.equal(nodes.indexOf(button), nodes.length - 2)
  let stopped = false
  button.props.onTap({ stopPropagation() { stopped = true } })
  assert.equal(stopped, true)
  assert.deepEqual(events, [['update:date', ''], ['update:time', '']])
})

test('空值隐藏清除按钮；只有时分的历史半填草稿仍可整体清空', () => {
  assert.equal(children(fixture({ showTime: true }).tree).some(node => node.type === 'button'), false)
  const { events, context, tree } = fixture({ time: '14:47', showTime: true })
  assert.ok(children(tree).some(node => node.type === 'button'))
  context.clear()
  assert.deepEqual(events, [['update:date', ''], ['update:time', '']])
})

test('收款日期保持仅日期精度，清除不额外写入时分', () => {
  const { events, tree, context } = fixture({ date: '2026-11-13', label: '预计收款时间' })
  assert.ok(children(tree).filter(node => node.type === 'picker').every(node => node.props.mode === 'date'))
  context.clear()
  assert.deepEqual(events, [['update:date', '']])
})
