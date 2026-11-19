import test from 'node:test'
import assert from 'node:assert/strict'
import { findCrossPackageRequires } from '../scripts/lib/wechat-package-boundaries.cjs'
import { localizeRelatedList } from '../scripts/lib/wechat-local-components.cjs'

test('shared components cannot synchronously load a business subpackage', () => {
  const edges = findCrossPackageRequires(new Map([
    ['components/list/list.js', 'require("../../pages/business/utils/actions.js")']
  ]), ['pages/business'])
  assert.deepEqual(edges, ['components/list/list.js -> pages/business/utils/actions.js'])
})

test('both form and business packages may use shared tenant code, but not each other', () => {
  const edges = findCrossPackageRequires(new Map([
    ['components/list/list.js', 'require("../../tenants/example/row-actions.js")'],
    ['pages/business/detail.js', 'require("../../tenants/example/row-actions.js");require("./utils/query.js")'],
    ['pages/form/index.js', 'require("../business/utils/query.js")']
  ]), ['pages/business', 'pages/form'])
  assert.deepEqual(edges, ['pages/form/index.js -> pages/business/utils/query.js'])
})

test('explicit asynchronous subpackage requests are not treated as synchronous dependencies', () => {
  assert.deepEqual(findCrossPackageRequires(new Map([
    ['app.js', 'require.async("./pages/business/actions.js");require("./pages/business/actions.js", onReady, onError)']
  ]), ['pages/business']), [])
})

const relatedList = 'components/mci-business-related-list/mci-business-related-list'

function relatedListFiles() {
  return new Map([
    [`${relatedList}.js`, 'require("../../common/vendor.js")'],
    [`${relatedList}.json`, JSON.stringify({ component: true, usingComponents: { card: '../card/card' } })],
    [`${relatedList}.wxml`, '<view><card/></view>'],
    [`${relatedList}.wxss`, '.card{display:flex}']
  ])
}

test('relocates each related list to its consumer package and preserves shared dependencies', () => {
  const files = relatedListFiles()
  const packages = [{ root: 'pages/business' }, { root: 'pages/native-form' }]
  for (const { root } of packages) {
    files.set(`${root}/detail.json`, JSON.stringify({ usingComponents: { list: `/${relatedList}` } }))
    files.set(`${root}/detail.js`, `const labels=["can't"];const component=()=>"../../${relatedList}.js"`)
  }
  const { writes, removes } = localizeRelatedList(files, packages)
  assert.equal(removes.length, 4)
  for (const { root } of packages) {
    assert.equal(JSON.parse(writes.get(`${root}/detail.json`)).usingComponents.list, `./${relatedList}`)
    assert.equal(writes.get(`${root}/detail.js`), `const labels=["can't"];const component=()=>"./${relatedList}.js"`)
    assert.equal(writes.get(`${root}/${relatedList}.js`), 'require("../../../../common/vendor.js")')
    assert.equal(JSON.parse(writes.get(`${root}/${relatedList}.json`)).usingComponents.card, '../../../../components/card/card')
    for (const extension of ['.wxml', '.wxss']) {
      assert.equal(writes.get(`${root}/${relatedList}${extension}`), files.get(`${relatedList}${extension}`))
    }
  }
  assert.deepEqual(findCrossPackageRequires(writes, packages.map(pack => pack.root)), [])
})

test('preserves the main-package component when a main or independent consumer exists', () => {
  const files = relatedListFiles()
  const packages = [{ root: 'pages/business' }, { root: 'pages/independent', independent: true }]
  files.set('pages/business/detail.json', JSON.stringify({ usingComponents: { list: `/${relatedList}` } }))
  for (const consumer of ['app.json', 'pages/independent/detail.json']) {
    files.set(consumer, JSON.stringify({ usingComponents: { list: `/${relatedList}` } }))
    assert.deepEqual(localizeRelatedList(files, packages), { writes: new Map(), removes: [] })
    files.delete(consumer)
  }
})
