const path = require('node:path')
const fs = require('node:fs')
const { localizeRelatedList } = require('./wechat-local-components.cjs')
const { findCrossPackageRequires, findIncompatibleWechatScripts } = require('./wechat-package-boundaries.cjs')

const reminders = 'pages/native/utils/reminders'

function wechatSubpackageChunks(env = process.env) {
  const originalAssets = new Map()
  let profile
  return {
    name: 'microi-wechat-subpackage-chunks',
    apply: (_, { command }) => {
      if (command !== 'build' || env.UNI_PLATFORM !== 'mp-weixin' || !env.UNI_INPUT_DIR) return false
      const active = path.join(env.UNI_INPUT_DIR, 'generated', 'active-profile.js')
      profile = env.MICROI_PROFILE || (fs.existsSync(active)
        ? /^\/\/ Generated from profiles\/([^/]+)\/profile\.cjs\./.exec(fs.readFileSync(active, 'utf8'))?.[1]
        : undefined)
      return profile === 'xjy' || profile === 'microi'
    },
    outputOptions: {
      order: 'post',
      handler(output) {
        const defaultChunk = output.manualChunks
        if (profile !== 'microi' || typeof defaultChunk !== 'function') return
        return {
          ...output,
          manualChunks(id, graph) {
            const original = defaultChunk(id, graph)
            return original === reminders ? 'platform/reminders' : original
          }
        }
      }
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        if (profile !== 'xjy') return
        const files = new Map()
        for (const [file, output] of Object.entries(bundle)) {
          if (output.type === 'chunk' && file.endsWith('.js')) files.set(file, output.code)
          if (output.type === 'asset' && /\.(json|wxml|wxss)$/.test(file)) {
            originalAssets.set(file, Buffer.from(output.source).toString('utf8'))
          }
        }
        const appSource = originalAssets.get('app.json')
        if (!appSource) this.error('WeChat app.json missing from the compiler output')
        const app = JSON.parse(appSource)
        const subpackages = app.subPackages || app.subpackages || []
        for (const [file, source] of originalAssets) {
          if (file === 'app.json' || files.has(file.replace(/\.(json|wxml|wxss)$/, '.js'))) files.set(file, source)
        }
        const { writes, removes } = localizeRelatedList(files, subpackages)
        for (const file of removes) {
          files.delete(file)
          delete bundle[file]
        }
        for (const [file, source] of writes) {
          files.set(file, source)
          const output = bundle[file]
          if (output?.type === 'chunk') output.code = source
          else if (output?.type === 'asset') output.source = source
          else this.emitFile({ type: 'asset', fileName: file, source })
        }
        const crossPackage = findCrossPackageRequires(files, subpackages.map(pack => pack.root))
        if (crossPackage.length) this.error(`Invalid WeChat subpackage dependencies:\n${crossPackage.join('\n')}`)
        const incompatible = findIncompatibleWechatScripts(files)
        if (incompatible.length) this.error(`Incompatible WeChat upload JavaScript:\n${incompatible.join('\n')}`)
      }
    },
    writeBundle: {
      order: 'post',
      handler(output) {
        if (profile !== 'xjy') return
        const config = path.join(output.dir, 'project.config.json')
        if (!fs.existsSync(config)) return
        const project = JSON.parse(fs.readFileSync(config, 'utf8'))
        const settings = { es6: false, enhance: false, ignoreDevUnusedFiles: false, compileHotReLoad: false }
        if (Object.entries(settings).every(([key, value]) => project.setting?.[key] === value)) return
        project.setting = { ...project.setting, ...settings }
        fs.writeFileSync(config, `${JSON.stringify(project, null, 2)}\n`)
      }
    }
  }
}

module.exports = { wechatSubpackageChunks }
