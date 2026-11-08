const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { spawnSync } = require('node:child_process')
const { hbuilderEasycomCompat } = require('./lib/hbuilder-easycom-compat.cjs')

const root = path.resolve(__dirname, '..')
const env = {
  HX_PLUGIN_PATHS: '{}', UNI_CLI_CONTEXT: root,
  UNI_INPUT_DIR: path.join(root, 'src'), UNI_PLATFORM: 'app'
}

test('普通 CLI 不额外初始化 HBuilderX 缓存', () => {
  const plugin = hbuilderEasycomCompat({ env: {}, loadShared: () => assert.fail('不应加载') })
  plugin.configResolved()
  plugin.buildStart()
})

test('HBuilderX 扫描平台插件依赖，并在 watch 和 H5 新增组件时刷新', () => {
  let refreshCount = 0
  const plugin = hbuilderEasycomCompat({ env, loadShared: () => ({
    resolveComponentsLibDirs: () => ['/shared/components'],
    initEasycomsOnce(inputDir, options) {
      assert.equal(inputDir, env.UNI_INPUT_DIR)
      assert.deepEqual(options, { dirs: ['/shared/components'], platform: 'app', isX: false })
      return { refresh: () => refreshCount++, filter: file => file.endsWith('.vue') }
    }
  }) })
  plugin.configResolved()
  plugin.buildStart()
  const watcher = new EventEmitter()
  const httpServer = new EventEmitter()
  plugin.configureServer({ watcher, httpServer })
  watcher.emit('all', 'add', 'new-control.vue')
  watcher.emit('all', 'unlink', 'old-control.vue')
  watcher.emit('all', 'change', 'control.vue')
  watcher.emit('all', 'add', 'image.png')
  assert.equal(refreshCount, 3)
  httpServer.emit('close')
  assert.equal(watcher.listenerCount('all'), 0)
})

test('根配置和 src 入口均保留公共组件注册修复', () => {
  assert.match(fs.readFileSync(path.join(root, 'vite.config.js'), 'utf8'), /hbuilderEasycomCompat\(\)/)
  assert.match(fs.readFileSync(path.join(root, 'src/vite.config.js'), 'utf8'), /export \{ default \} from '\.\.\/vite.config\.js'/)
})

// 使用两份真实的 DCloud 缓存复现本机问题，不启动完整构建或真机运行。
const hbuilderCompiler = process.env.MICROI_TEST_HBUILDER_COMPILER ||
  '/Applications/HBuilderX-Alpha.app/Contents/HBuilderX/plugins/uniapp-cli-vite'
test('真实 HBuilderX 双缓存：导航、输入控件及整个表单的组件均可自动导入', {
  skip: !fs.existsSync(path.join(hbuilderCompiler, 'package.json'))
}, () => {
  const result = spawnSync(process.execPath, ['-e', `
    ;(async () => {
    const assert = require('node:assert/strict')
    const fs = require('node:fs')
    const path = require('node:path')
    const { createRequire } = require('node:module')
    const { parse, compileTemplate } = require('@vue/compiler-sfc')
    const root = process.cwd()
    const builtinRequire = createRequire(path.join(process.env.UNI_CLI_CONTEXT, 'package.json'))
    const local = require('@dcloudio/uni-cli-shared')
    const builtin = builtinRequire('@dcloudio/uni-cli-shared')
    assert.notEqual(local, builtin, '必须用两份真实缓存复现问题')
    local.initEasycomsOnce(process.env.UNI_INPUT_DIR, { dirs: [], platform: 'app', isX: false })
    const file = path.join(root, 'src/pages/native-form/index.vue')
    const { descriptor } = parse(fs.readFileSync(file, 'utf8'))
    const compiled = compileTemplate({ source: descriptor.template.content, filename: file, id: 'test-form' })
    assert.deepEqual(compiled.errors, [])
    const transform = builtin.uniEasycomPlugin({ exclude: builtin.UNI_EASYCOM_EXCLUDE }).transform
    const before = transform(compiled.code, file).code
    assert(before.includes('_resolveComponent("mci-page-shell")'), '修复前导航未导入')
    assert(before.includes('_resolveComponent("mci-native-field")'), '修复前输入控件未导入')
    assert(!before.includes('import __easycom_'))
    const { config } = await require('vite').loadConfigFromFile(
      { command: 'build', mode: 'development' }, path.join(root, 'src/vite.config.js'))
    const plugin = config.plugins.flat(Infinity).find(item => item.name === 'microi-hbuilder-easycom-compat')
    assert(plugin, 'HBuilderX 实际配置入口必须加载修复插件')
    plugin.configResolved()
    plugin.buildStart()
    const after = transform(compiled.code, file).code
    for (const name of ['mci-page-shell', 'mci-native-field', 'mci-skeleton', 'mci-related-tabs',
      'mci-table-selector', 'mci-business-related-list', 'mci-join-form', 'mci-related-table']) {
      assert(after.includes('/' + name + '/' + name + '.vue'), name + ' 必须导入真实组件')
      assert(!after.includes('_resolveComponent("' + name + '")'), name + ' 不得保持未解析状态')
    }
    })().catch(error => { console.error(error); process.exitCode = 1 })
  `], {
    cwd: root, encoding: 'utf8', timeout: 30000,
    env: { ...process.env, ...env, UNI_CLI_CONTEXT: hbuilderCompiler,
      HX_PLUGIN_PATHS: JSON.stringify({ 'uniapp-cli-vite': hbuilderCompiler }),
      UNI_HBUILDERX_PLUGINS: path.dirname(hbuilderCompiler), VITE_CJS_IGNORE_WARNING: 'true' }
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
})
