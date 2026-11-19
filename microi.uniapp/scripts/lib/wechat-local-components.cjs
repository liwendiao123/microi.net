const path = require('node:path').posix

const relatedList = 'components/mci-business-related-list/mci-business-related-list'
const extensions = ['.js', '.json', '.wxml', '.wxss']

function resolveRequest(from, request) {
  return request.startsWith('/')
    ? path.normalize(request.slice(1))
    : path.join(path.dirname(from), request)
}

function relativeRequest(from, target) {
  const request = path.relative(path.dirname(from), target)
  return request.startsWith('.') ? request : `./${request}`
}

function localizeRelatedList(files, subpackages) {
  const originals = extensions.map(extension => `${relatedList}${extension}`)
  if (!originals.some(file => files.has(file))) return { writes: new Map(), removes: [] }
  if (!originals.every(file => files.has(file))) throw new Error(`Incomplete WeChat component: ${relatedList}`)

  const packageOf = file => subpackages.find(pack => file.startsWith(`${pack.root}/`))
  const references = []
  for (const [file, source] of files) {
    if (file.endsWith('.json') && source.includes(relatedList)) {
      const config = JSON.parse(source)
      const aliases = Object.keys(config.usingComponents || {}).filter(alias =>
        resolveRequest(file, config.usingComponents[alias]) === relatedList)
      if (aliases.length) references.push({ file, config, aliases })
    } else if (file.endsWith('.js') && source.includes(`${relatedList}.js`)) {
      const requests = [...source.matchAll(/(['"])((?:\.{1,2}\/|\/)[^'"\\\s]+)\1/g)]
        .filter(([, , request]) => resolveRequest(file, request) === `${relatedList}.js`)
      if (requests.length) references.push({ file, source, requests })
    }
  }

  // 主包及独立分包不能使用此重排。出现这类调用方时保留原组件，由原有包体门禁判断。
  if (!references.length || references.some(({ file }) => {
    const pack = packageOf(file)
    return !pack || pack.independent
  })) return { writes: new Map(), removes: [] }

  const template = files.get(`${relatedList}.wxml`)
  const style = files.get(`${relatedList}.wxss`)
  if (/<(?:include|import|wxs)\b[^>]*\bsrc\s*=|\bsrc\s*=\s*['"]\.{1,2}\//.test(template) ||
      /@import\b|url\(\s*['"]?\.{1,2}\//.test(style)) {
    throw new Error(`Review relative WXSS/WXML resources before relocating ${relatedList}`)
  }

  const writes = new Map()
  const destinations = new Set(references.map(({ file }) => `${packageOf(file).root}/${relatedList}`))
  for (const destination of destinations) {
    for (const extension of extensions) {
      const original = `${relatedList}${extension}`
      const target = `${destination}${extension}`
      if (files.has(target)) throw new Error(`WeChat component destination already exists: ${target}`)
      let source = files.get(original)
      if (extension === '.js') {
        source = source.replace(/(\brequire\(\s*)(['"])(\.{1,2}\/[^'"]+)\2/g, (match, prefix, quote, request) =>
          `${prefix}${quote}${relativeRequest(target, resolveRequest(original, request))}${quote}`)
      } else if (extension === '.json') {
        const config = JSON.parse(source)
        for (const [alias, request] of Object.entries(config.usingComponents || {})) {
          if (request.startsWith('.')) config.usingComponents[alias] = relativeRequest(target, resolveRequest(original, request))
        }
        source = JSON.stringify(config)
      }
      writes.set(target, source)
    }
  }

  // 同时更新微信的组件声明和 uni-app 生成的 JS 组件路径，保留页面路由与组件名。
  for (const { file, config, aliases, source, requests } of references) {
    const destination = `${packageOf(file).root}/${relatedList}`
    if (config) {
      for (const alias of aliases) config.usingComponents[alias] = relativeRequest(file, destination)
      writes.set(file, JSON.stringify(config))
    } else {
      let rewritten = source
      for (const [literal, quote] of requests) {
        rewritten = rewritten.replaceAll(literal, `${quote}${relativeRequest(file, `${destination}.js`)}${quote}`)
      }
      writes.set(file, rewritten)
    }
  }
  return { writes, removes: originals }
}

module.exports = { localizeRelatedList }
