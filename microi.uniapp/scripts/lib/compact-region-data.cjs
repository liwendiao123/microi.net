const assert = require('node:assert/strict')
const fs = require('node:fs')

const levels = ['province', 'city', 'area']
const packagePrefix = '@province-city-china/'
const virtualPrefix = '\0microi:compact-region/'

function compactRegionData(rows, level) {
  const depth = levels.indexOf(level)
  assert(depth >= 0, `未知行政区层级: ${level}`)
  assert(Array.isArray(rows) && rows.length > 0, `${level} 行政区数据不能为空`)
  const fields = levels.slice(0, depth + 1)
  const keys = ['code', 'name', ...fields].sort()
  const packed = rows.map((row) => {
    // 依赖升级时先验证可逆性；新增字段或编码规则变化必须报错，不能静默丢数据。
    assert.deepEqual(Object.keys(row).sort(), keys, `${level} 行政区字段发生变化`)
    assert(typeof row.code === 'string' && /^\d{6}$/.test(row.code), `${level} 行政区代码无效`)
    assert(typeof row.name === 'string' && row.name && !row.name.includes('|'), `${level} 行政区名称无法无损编码`)
    fields.forEach((field, index) => {
      assert.equal(row[field], row.code.slice(index * 2, index * 2 + 2), `${row.code} 的 ${field} 不能由代码还原`)
    })
    return row.code + row.name
  }).join('|')
  const properties = fields.map((field, index) => `${field}: code.slice(${index * 2}, ${index * 2 + 2})`)
  // 只压缩存储形式，启动时还原原对象、字段类型及顺序；不删地区、不请求网络。
  return `export default ${JSON.stringify(packed)}.split('|').map((entry) => {
    const code = entry.slice(0, 6)
    return { code, name: entry.slice(6), ${properties.join(', ')} }
  })\n`
}

function mpCompactRegionData(platform = process.env.UNI_PLATFORM) {
  return {
    name: 'mp-compact-region-data',
    enforce: 'pre',
    apply: () => platform === 'mp-weixin',
    resolveId(source) {
      const level = source.startsWith(packagePrefix) ? source.slice(packagePrefix.length) : ''
      if (levels.includes(level)) return virtualPrefix + level
    },
    load(id) {
      if (!id.startsWith(virtualPrefix)) return
      const level = id.slice(virtualPrefix.length)
      if (!levels.includes(level)) return
      const file = require.resolve(`${packagePrefix}${level}/${level}.json`)
      this.addWatchFile(file)
      return compactRegionData(JSON.parse(fs.readFileSync(file, 'utf8')), level)
    }
  }
}

module.exports = { compactRegionData, mpCompactRegionData }
