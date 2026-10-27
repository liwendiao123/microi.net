import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../src/pages/business/detail.vue', import.meta.url), 'utf8')
const methodsSource = source.slice(source.indexOf('clearRelatedViewportMeasureTimers() {'), source.indexOf('tenantDetailFormContext() {'))

function createPage() {
  const pending = []
  const uni = {
    createSelectorQuery() {
      const selections = []
      let selector
      const query = {
        in() { return query },
        select(value) { selector = value; return query },
        boundingClientRect(callback) { selections.push({ selector, callback }); return query },
        exec(callback) {
          pending.push(rects => {
            const results = selections.map(item => rects[item.selector] || null)
            selections.forEach((item, index) => item.callback?.(results[index]))
            callback?.(results)
          })
        }
      }
      return query
    }
  }
  const methods = vm.runInNewContext(`({ ${methodsSource} })`, { uni, setTimeout, clearTimeout })
  const page = {
    ...methods, standaloneListMode: true, activeFormTabKey: 'orders',
    relatedViewportMeasureId: 0, relatedViewportMeasureTimers: [], relatedListViewportHeight: 0,
    $nextTick(callback) { callback() }
  }
  const respond = (panelHeight = 0, bottom = 820) => pending.shift()({
    '.detail-scroll': { top: 88, bottom, height: bottom - 88 },
    '.related-tab-panel': { top: 300, bottom: 300 + panelHeight, height: panelHeight }
  })
  return { page, pending, respond }
}

test('zero-height first layout recovers the child viewport from the available page space', () => {
  const { page, respond } = createPage()
  page.measureRelatedViewport()
  respond(0)
  assert.equal(page.relatedListViewportHeight, 520)
})

test('remaining viewport excludes bottom actions and corrects an outdated child height', () => {
  const { page, respond } = createPage()
  page.measureRelatedViewport()
  respond(700, 760)
  assert.equal(page.relatedListViewportHeight, 460)
})

test('a measurement from the previous tab cannot resize the current tab', () => {
  const { page, respond } = createPage()
  page.measureRelatedViewport()
  page.activeFormTabKey = 'proposals'
  respond(520)
  assert.equal(page.relatedListViewportHeight, 0)
})

test('cancelled measurements cannot update a hidden or unloaded page', () => {
  const { page, respond } = createPage()
  page.measureRelatedViewport()
  page.clearRelatedViewportMeasureTimers()
  respond(520)
  assert.equal(page.relatedListViewportHeight, 0)
})

test('leaving standalone mode ignores in-flight measurements', () => {
  const { page, respond } = createPage()
  page.measureRelatedViewport()
  page.standaloneListMode = false
  respond(520)
  assert.equal(page.relatedListViewportHeight, 0)
})

test('missing layout nodes do not erase the last valid viewport', () => {
  const { page, pending } = createPage()
  page.relatedListViewportHeight = 520
  page.measureRelatedViewport()
  pending.shift()({})
  assert.equal(page.relatedListViewportHeight, 520)
})
