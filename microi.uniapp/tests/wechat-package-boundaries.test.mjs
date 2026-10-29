import test from 'node:test'
import assert from 'node:assert/strict'
import { findCrossPackageRequires } from '../scripts/lib/wechat-package-boundaries.cjs'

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
