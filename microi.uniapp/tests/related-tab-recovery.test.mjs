import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const source = fs.readFileSync(new URL('../src/pages/business/utils/related-tab-recovery.js', import.meta.url), 'utf8')
function setup() {
  const timers = new Map()
  let serial = 0
  const sandbox = {
    console: { error() {} },
    setTimeout(fn) { timers.set(++serial, fn); return serial },
    clearTimeout(id) { timers.delete(id) }
  }
  vm.runInNewContext(source.replace('export default', 'globalThis.mixin ='), sandbox)
  const mixin = sandbox.mixin
  const page = {
    ...mixin.data(), ...mixin.methods, loading: false,
    activeFormTabKey: 'orders', standaloneChildTab: { key: 'orders-field', field: { Id: 'orders' } },
    $refs: {}, $nextTick(fn) { fn() }, scheduleRelatedViewportMeasure() {}
  }
  return { page, mixin, timers, fire: () => [...timers.values()].forEach(fn => fn()) }
}

test('missing component produces a page-level retry state', () => {
  const { page, fire } = setup()
  page.scheduleRelatedMountCheck()
  fire()
  assert.equal(page.relatedTabFailure.key, 'orders-field')
  assert.match(page.relatedTabFailure.message, /重试/)
})

test('a mounted component may wait for a slow API without being mistaken for a failed mount', () => {
  const { page, fire } = setup()
  page.$refs.standaloneRelatedList = [{ field: { Id: 'orders' }, loading: true }]
  page.scheduleRelatedMountCheck()
  fire()
  assert.equal(page.relatedTabFailure.key, '')
})

test('rapid switching ignores callbacks from earlier tabs, including returning to the same tab', () => {
  const { page, mixin, timers } = setup()
  page.scheduleRelatedMountCheck()
  const stale = [...timers.values()][0]
  page.activeFormTabKey = 'proposal'
  mixin.watch.activeFormTabKey.call(page)
  page.activeFormTabKey = 'orders'
  mixin.watch.activeFormTabKey.call(page)
  stale()
  assert.equal(page.relatedTabFailure.key, '')
})

for (const hook of ['onHide', 'onUnload']) {
  test(`${hook} invalidates timers and ignores late callbacks`, () => {
    const { page, mixin, timers } = setup()
    page.scheduleRelatedMountCheck()
    const stale = [...timers.values()][0]
    mixin[hook].call(page)
    stale()
    assert.equal(timers.size, 0)
    assert.equal(page.relatedTabFailure.key, '')
  })
}

test('only current related-list render failures are captured; retry remounts the component', () => {
  const { page, mixin, timers } = setup()
  const list = { $options: { name: 'MciBusinessRelatedList' }, field: { Id: 'orders' }, $parent: page }
  const card = { $parent: list }
  assert.equal(mixin.errorCaptured.call(page, new Error('render failure'), card), false)
  assert.equal(page.relatedTabFailure.key, 'orders-field')
  page.retryRelatedTab()
  assert.equal(page.relatedTabRenderKey, 1)
  assert.equal(page.relatedTabFailure.key, '')
  assert.equal(timers.size, 1)
  list.componentDisposed = true
  assert.equal(mixin.errorCaptured.call(page, new Error('late error'), card), undefined)
  assert.equal(page.relatedTabFailure.key, '')
  assert.equal(mixin.errorCaptured.call(page, new Error('unrelated'), { $parent: page }), undefined)
})
