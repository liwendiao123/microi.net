const path = require('node:path')
const { createRequire } = require('node:module')

// HBuilderX 启动项目 CLI 时，平台插件可能来自 UNI_CLI_CONTEXT 指向的内置编译器。
// CLI 扫描的是项目依赖中的 easycom 缓存，需要同时初始化平台插件实际使用的缓存。
function hbuilderEasycomCompat({ env = process.env, loadShared } = {}) {
  let scanner
  return {
    name: 'microi-hbuilder-easycom-compat',
    configResolved() {
      if (!env.UNI_CLI_CONTEXT || !env.UNI_INPUT_DIR ||
          !(env.HX_PLUGIN_PATHS || env.UNI_HBUILDERX_PLUGINS)) return
      const compilerRequire = createRequire(path.resolve(env.UNI_CLI_CONTEXT, 'package.json'))
      const shared = loadShared ? loadShared(compilerRequire) : compilerRequire('@dcloudio/uni-cli-shared')
      scanner = shared.initEasycomsOnce(env.UNI_INPUT_DIR, {
        dirs: shared.resolveComponentsLibDirs(),
        platform: env.UNI_PLATFORM,
        isX: env.UNI_APP_X === 'true'
      })
    },
    buildStart() {
      // App/小程序 watch 每轮编译前更新，新增或删除组件也能正确注册。
      scanner?.refresh()
    },
    configureServer(server) {
      if (!scanner) return
      const refresh = (event, file) => {
        if (['add', 'unlink'].includes(event) && scanner.filter(file)) scanner.refresh()
      }
      server.watcher.on('all', refresh)
      server.httpServer?.once('close', () => server.watcher.off('all', refresh))
    }
  }
}

module.exports = { hbuilderEasycomCompat }
