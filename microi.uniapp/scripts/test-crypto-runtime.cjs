const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { generateKeyPairSync, privateDecrypt, constants, webcrypto } = require('node:crypto')
const { encryptlongRuntimeCompat } = require('./lib/encryptlong-compat.cjs')

const dependencyPath = require.resolve('encryptlong')
const keys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
})

function loadRuntime(globals = {}, moduleId = dependencyPath) {
  const exports = {}
  const context = vm.createContext({ exports, module: { exports }, navigator: undefined, window: undefined, ...globals })
  const watched = []
  const result = encryptlongRuntimeCompat().load.call({ addWatchFile: file => watched.push(file) }, moduleId)
  assert(result, '真实依赖入口必须应用无浏览器兼容处理')
  vm.runInContext(result.code, context, { timeout: 5000 })
  assert.deepEqual(watched, [dependencyPath])
  return { Encrypt: exports.default, context }
}

function decryptPassword(ciphertext) {
  const bytes = Buffer.from(ciphertext, 'base64')
  // 直接验证 PKCS#1 v1.5 编码，避免 Node 版本对该旧协议私钥解密接口的开关差异。
  const padded = privateDecrypt({ key: keys.privateKey, padding: constants.RSA_NO_PADDING },
    Buffer.concat([Buffer.alloc(256 - bytes.length), bytes]))
  assert.equal(padded[0], 0)
  assert.equal(padded[1], 2)
  const separator = padded.indexOf(0, 2)
  assert(separator >= 10, 'RSA 随机填充至少包含 8 字节')
  return padded.subarray(separator + 1).toString('utf8')
}

test('原始依赖在 App 的无浏览器环境中复现启动崩溃', () => {
  const exports = {}
  assert.throws(() => vm.runInNewContext(fs.readFileSync(dependencyPath, 'utf8'), {
    exports, module: { exports }, navigator: undefined, window: undefined
  }), /appName/)
})

test('兼容模块可在没有 DOM 的 App/小程序中启动且不污染全局', () => {
  const { Encrypt, context } = loadRuntime()
  assert.equal(typeof Encrypt, 'function')
  assert.equal(context.window, undefined)
  assert.equal(context.navigator, undefined)
  assert.equal(context.JSEncrypt, undefined)
})

test('Windows 路径与 Vite 正斜杠模块 ID 均能启动并完成真实密码加密', () => {
  // require.resolve 在 Windows 返回反斜杠，Vite load 却传正斜杠；只测原路径会漏掉真实编译故障。
  for (const moduleId of new Set([dependencyPath.replace(/\\/g, '/'), dependencyPath.replace(/\//g, '\\')])) {
    const { Encrypt, context } = loadRuntime({ crypto: webcrypto }, moduleId)
    const encrypt = new Encrypt()
    encrypt.setPublicKey(keys.publicKey)
    assert.equal(decryptPassword(encrypt.encryptLong('小程序密码123')), '小程序密码123')
    assert.equal(context.window, undefined)
    assert.equal(context.navigator, undefined)
  }
})

test('实际 Vite 打包产物在无浏览器的小程序环境中仍能初始化和加密', async () => {
  // 不写磁盘、不切换 Profile；走真实模块解析及 CommonJS 转换，覆盖仅直调 load 无法发现的问题。
  const { build } = await import('vite')
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [encryptlongRuntimeCompat()],
    build: {
      write: false,
      minify: false,
      lib: { entry: dependencyPath, formats: ['cjs'] }
    }
  })
  const chunk = [result].flat().flatMap(bundle => bundle.output).find(output => output.type === 'chunk')
  assert(chunk, '必须生成实际依赖代码')
  const exports = {}
  const context = vm.createContext({ exports, module: { exports }, crypto: webcrypto })
  vm.runInContext(chunk.code, context, { timeout: 5000 })
  const encrypt = new context.module.exports()
  encrypt.setPublicKey(keys.publicKey)
  assert.equal(decryptPassword(encrypt.encryptLong('打包密码123')), '打包密码123')
  assert.equal(context.window, undefined)
  assert.equal(context.navigator, undefined)
})

test('保留密码加密协议，ASCII 和中文密文均可由真实私钥还原', () => {
  const { Encrypt } = loadRuntime({ crypto: webcrypto })
  const encrypt = new Encrypt()
  encrypt.setPublicKey(keys.publicKey)
  for (const password of ['correct-horse-battery-staple', '吾码密码123']) {
    const ciphertext = encrypt.encryptLong(password)
    assert.equal(typeof ciphertext, 'string')
    assert.notEqual(ciphertext, password)
    assert.equal(decryptPassword(ciphertext), password)
  }
})

test('浏览器与原生提供的安全随机数接口保持可用', () => {
  let randomCalls = 0
  const browserWindow = { crypto: { getRandomValues: values => { randomCalls++; return webcrypto.getRandomValues(values) } } }
  const { Encrypt, context } = loadRuntime({ window: browserWindow, navigator: { appName: 'Netscape', userAgent: 'Test' } })
  const encrypt = new Encrypt()
  encrypt.setPublicKey(keys.publicKey)
  assert.equal(decryptPassword(encrypt.encryptLong('browser-password')), 'browser-password')
  assert(randomCalls > 0)
  assert.equal(context.window, browserWindow)
})

test('无效公钥保持加密失败，不返回明文', () => {
  const { Encrypt } = loadRuntime()
  const encrypt = new Encrypt()
  encrypt.setPublicKey('invalid-public-key')
  assert(!encrypt.encryptLong('private-password'))
})

test('兼容加载只处理 encryptlong 的真实入口，不改动其他模块', () => {
  assert.equal(encryptlongRuntimeCompat().load('src/config.js'), undefined)
  assert.equal(encryptlongRuntimeCompat().load('\0commonjsHelpers.js'), undefined)
  assert.equal(encryptlongRuntimeCompat().load(dependencyPath + '?commonjs-proxy'), undefined)
})

test('HBuilderX 配置发现实际选择项目 src 入口，避免绕过项目兼容插件', () => {
  const root = path.resolve(__dirname, '..')
  const result = spawnSync(process.execPath, ['-e',
    "const { addConfigFile } = require('@dcloudio/vite-plugin-uni/dist/cli/utils.js'); console.log(addConfigFile({}).configFile)"
  ], {
    cwd: root,
    env: {
      ...process.env,
      // 锁定版本的 DCloud 编译器通过 HX_APP_ROOT 识别 HBuilderX，不能只模拟插件路径。
      HX_APP_ROOT: path.join(root, '.test-hbuilder'),
      HX_PLUGIN_PATHS: '{}',
      VITE_CJS_IGNORE_WARNING: 'true',
      UNI_HBUILDERX_PLUGINS: path.join(root, '.test-hbuilder-plugins'),
      UNI_CLI_CONTEXT: path.join(root, '.test-hbuilder-builtin'),
      UNI_INPUT_DIR: path.join(root, 'src')
    },
    encoding: 'utf8'
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), path.join(root, 'src', 'vite.config.js'))
})
