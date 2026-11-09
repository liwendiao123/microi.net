const fs = require('node:fs')

function wrapEncryptlongRuntime(source) {
  // 仅为第三方模块提供局部浏览器变量，避免向 App/小程序全局伪造 window 后改变平台判断。
  // 保留原 RSA 算法、长文本协议和浏览器 crypto；无 DOM 时也能完成模块初始化。
  return `;(function (navigator, window) {\n${source}\n})(
  typeof navigator === 'object' && navigator ? navigator : { appName: 'Netscape', userAgent: '' },
  typeof window === 'object' && window ? window : {
    crypto: typeof globalThis === 'object' ? globalThis.crypto : undefined
  }
);\n`
}

function encryptlongRuntimeCompat() {
  const dependencyPath = require.resolve('encryptlong')
  // Windows 的 require.resolve 使用反斜杠，Vite 模块 ID 使用正斜杠，须统一后才能命中真实入口。
  const dependencyId = dependencyPath.replace(/\\/g, '/')
  return {
    name: 'microi-encryptlong-runtime-compat',
    enforce: 'pre',
    load(id) {
      if (id.replace(/\\/g, '/') !== dependencyId) return
      this.addWatchFile(dependencyPath)
      // 在 CommonJS 转换前建立模块局部环境，让依赖分析和最终执行采用同一份兼容源码。
      return {
        code: wrapEncryptlongRuntime(fs.readFileSync(dependencyPath, 'utf8')),
        map: null
      }
    }
  }
}

module.exports = { encryptlongRuntimeCompat, wrapEncryptlongRuntime }
