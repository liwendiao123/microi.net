const path = require('node:path').posix
const { parse } = require('acorn')

// 文件存在不等于能同步加载：主包只能引用主包，分包只能引用自身和主包。
// 使用产物中的实际 require 检查，避免源码别名或编译器搬移掩盖跨包依赖。
function findCrossPackageRequires(files, subRoots) {
  const roots = subRoots.map(root => root.replace(/^\/+|\/+$/g, ''))
  const packageOf = file => roots.find(root => file.startsWith(`${root}/`)) || ''
  const failures = []
  for (const [from, source] of files) {
    if (!from.endsWith('.js')) continue
    const fromPackage = packageOf(from)
    for (const match of source.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const request = match[1]
      if (!request.startsWith('.') && !request.startsWith('/')) continue
      const target = path.normalize(request.startsWith('/') ? request.slice(1) : path.join(path.dirname(from), request))
      const targetPackage = packageOf(target)
      if (targetPackage && targetPackage !== fromPackage) failures.push(`${from} -> ${target}`)
    }
  }
  return failures
}

function findIncompatibleWechatScripts(files) {
  const failures = []
  for (const [file, source] of files) {
    if (!file.endsWith('.js')) continue
    try {
      parse(source, { ecmaVersion: 2019, allowHashBang: true })
    } catch (error) {
      failures.push(`${file}: ${error.message}`)
    }
  }
  return failures
}

module.exports = { findCrossPackageRequires, findIncompatibleWechatScripts }
