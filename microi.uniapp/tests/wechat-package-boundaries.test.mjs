import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findCrossPackageRequires, findIncompatibleWechatScripts } from '../scripts/lib/wechat-package-boundaries.cjs'
import { localizeRelatedList } from '../scripts/lib/wechat-local-components.cjs'
import { wechatSubpackageChunks } from '../scripts/lib/wechat-subpackage-chunks.cjs'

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

test('rejects unsupported upload syntax in vendor and subpackage scripts', () => {
  const issues = findIncompatibleWechatScripts(new Map([
    ['common/vendor.js', 'const value = runtime ?? fallback'],
    ['pages/native/checkin.js', 'const id = row?.Id'],
    ['app.js', 'const id = row ? row.Id : ""']
  ]))
  assert.deepEqual(issues.map(issue => issue.split(':')[0]), ['common/vendor.js', 'pages/native/checkin.js'])
})

test('keeps the Microi home page reminder dependency available in its main package', () => {
  const input = new URL('../src/', import.meta.url)
  const env = { UNI_INPUT_DIR: fileURLToPath(input), UNI_PLATFORM: 'mp-weixin', MICROI_PROFILE: 'xjy' }
  const plugin = wechatSubpackageChunks(env)
  assert.equal(plugin.apply(null, { command: 'build' }), true)
  const nativeChunks = source => source.includes('reminders') ? 'pages/native/utils/reminders' : 'common/vendor'
  const options = { manualChunks: nativeChunks }
  assert.equal(plugin.outputOptions.handler(options), undefined)
  env.MICROI_PROFILE = 'microi'
  assert.equal(plugin.apply(null, { command: 'build' }), true)
  const { manualChunks } = plugin.outputOptions.handler(options)
  assert.equal(manualChunks(fileURLToPath(new URL('pages/native/utils/reminders.js', input))), 'platform/reminders')
  assert.equal(manualChunks(fileURLToPath(new URL('platform/business-runtime.js', input))), 'common/vendor')
  env.MICROI_PROFILE = 'standard'
  assert.equal(plugin.apply(null, { command: 'build' }), false)
})

const relatedList = 'components/mci-business-related-list/mci-business-related-list'

test('微信通用包仅清理无引用的扫码空模块，保留客户实现和被引用的文件', t => {
  const output = mkdtempSync(join(tmpdir(), 'microi-scan-module-'))
  t.after(() => rmSync(output, { recursive: true }))
  const script = fileURLToPath(new URL('../scripts/finalize-wechat-build.js', import.meta.url))
  const finalize = profile => spawnSync(process.execPath, [script, profile], {
    env: { ...process.env, UNI_OUTPUT_DIR: output }, windowsHide: true, encoding: 'utf8'
  })
  const taskDir = join(output, 'tenants', 'xjy')
  mkdirSync(taskDir, { recursive: true })
  const target = join(taskDir, 'task-device-scan.js')
  writeFileSync(join(output, 'project.config.json'), '{}')
  writeFileSync(target, '"use strict";')
  assert.equal(finalize('microi').status, 0)
  assert.equal(existsSync(target), false)
  writeFileSync(target, 'exports.scan = () => true')
  assert.equal(finalize('xjy').status, 0)
  assert.equal(existsSync(target), true)
  assert.match(finalize('standard').stderr, /not empty/)
  assert.equal(existsSync(target), true)
  writeFileSync(target, '"use strict";')
  writeFileSync(join(output, 'app.js'), 'require("./tenants/xjy/task-device-scan.js")')
  assert.match(finalize('microi').stderr, /is referenced/)
  assert.equal(existsSync(target), true)
})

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

test('keeps the relocated related list when an incremental build omits unchanged component metadata', () => {
  const input = fileURLToPath(new URL('../src/', import.meta.url))
  const plugin = wechatSubpackageChunks({ UNI_INPUT_DIR: input, UNI_PLATFORM: 'mp-weixin' })
  assert.equal(plugin.apply(null, { command: 'build', mode: 'development' }), true)

  const relatedFiles = relatedListFiles()
  const pageFile = 'pages/business/detail.json'
  relatedFiles.set('app.json', JSON.stringify({ subPackages: [{ root: 'pages/business' }] }))
  relatedFiles.set(pageFile, JSON.stringify({ usingComponents: { list: `/${relatedList}` } }))
  relatedFiles.set('pages/business/detail.js', `const createList=()=>"../../${relatedList}.js"`)

  for (const changedFilesOnly of [false, true]) {
    const bundle = Object.fromEntries([...relatedFiles].flatMap(([file, source]) => {
      if (file.endsWith('.js')) return [[file, { type: 'chunk', code: source }]]
      return changedFilesOnly ? [] : [[file, { type: 'asset', source }]]
    }))
    plugin.generateBundle.handler.call({
      emitFile(asset) { bundle[asset.fileName] = asset },
      error(message) { throw new Error(message) }
    }, {}, bundle)
    assert.equal(bundle[`${relatedList}.js`], undefined)
    assert.ok(bundle[`pages/business/${relatedList}.js`])
    assert.equal(JSON.parse(bundle[pageFile].source).usingComponents.list, `./${relatedList}`)
    assert.equal(bundle[`pages/business/${relatedList}.wxss`].source, relatedFiles.get(`${relatedList}.wxss`))
  }
})
