import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { compactRegionData, mpCompactRegionData } from './lib/compact-region-data.cjs'

const require = createRequire(import.meta.url)
const levels = ['province', 'city', 'area']
const data = Object.fromEntries(levels.map(level => [level, require(`@province-city-china/${level}`)]))
const importSource = source => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)

for (const level of levels) {
  test(`${level} 全部记录压缩后逐字段、逐类型、逐顺序还原`, async () => {
    const source = compactRegionData(data[level], level)
    const restored = (await importSource(source)).default
    assert.deepEqual(restored, data[level])
    assert(Buffer.byteLength(source) < Buffer.byteLength(JSON.stringify(data[level])) * 0.65)
  })
}

test('依赖数据变化无法无损还原时阻止构建', () => {
  const sample = data.area[0]
  for (const row of [
    { ...sample, newField: '不能丢失' },
    { ...sample, province: '99' },
    { ...sample, city: '99' },
    { ...sample, area: '99' },
    { ...sample, code: 110101 },
    { ...sample, name: '含|分隔符' }
  ]) assert.throws(() => compactRegionData([row], 'area'))
  assert.throws(() => compactRegionData([], 'area'))
})

test('压缩仅用于微信，H5/App 与其它依赖保持原解析', () => {
  assert.equal(mpCompactRegionData('mp-weixin').apply(), true)
  for (const platform of ['h5', 'app', 'mp-alipay']) assert.equal(mpCompactRegionData(platform).apply(), false)
  assert.equal(mpCompactRegionData('mp-weixin').resolveId('vue'), undefined)
  assert.equal(mpCompactRegionData('mp-weixin').resolveId('@province-city-china/area/area.json'), undefined)
})

for (const entry of ['../src/platform/region-picker.mjs', '../profiles/microi/overrides/src/platform/region-picker.mjs']) {
  test(`${entry} 真实 Vite 编译后全国联动与原实现一致`, async () => {
    const compile = async (plugins) => {
      const result = await build({
        configFile: false,
        logLevel: 'silent',
        plugins,
        // Profile 覆盖层共享基础文件；在内存中解析，不激活真实 src 的文件覆盖。
        resolve: { alias: { './region-value.mjs': fileURLToPath(new URL('../src/platform/region-value.mjs', import.meta.url)) } },
        build: { write: false, minify: 'esbuild', lib: { entry: fileURLToPath(new URL(entry, import.meta.url)), formats: ['es'] } }
      })
      return importSource(result[0].output.find(item => item.type === 'chunk' && item.isEntry).code)
    }
    const original = entry.startsWith('../src/') ? await import(entry) : await compile([])
    const optimized = await compile([mpCompactRegionData('mp-weixin')])
    const compare = (selection, defaults = [], allowAll = false) => {
      const before = original.createRegionPickerState(selection, defaults, allowAll)
      const after = optimized.createRegionPickerState(selection, defaults, allowAll)
      assert.deepEqual(after, before)
      assert.deepEqual(optimized.regionPickerSelection(after), original.regionPickerSelection(before))
      return { before, after }
    }
    compare([], ['浙江省', '杭州市', '余杭区'])
    compare(['已撤销地区', '不存在', '不存在'])
    compare(['全部', '全部', '全部'], [], true)
    let checked = 0
    for (let provinceIndex = 0; provinceIndex < data.province.length; provinceIndex += 1) {
      const province = data.province[provinceIndex]
      const state = compare([province.name])
      for (let cityIndex = 0; cityIndex < state.before.columns[1].length; cityIndex += 1) {
        const beforeCity = original.updateRegionPickerState(state.before, 1, cityIndex)
        const afterCity = optimized.updateRegionPickerState(state.after, 1, cityIndex)
        assert.deepEqual(afterCity, beforeCity)
        for (let areaIndex = 0; areaIndex < beforeCity.columns[2].length; areaIndex += 1) {
          const indexes = [provinceIndex, cityIndex, areaIndex]
          assert.deepEqual(optimized.regionPickerSelection(afterCity, indexes), original.regionPickerSelection(beforeCity, indexes))
          checked += 1
        }
      }
      for (const [column, index] of [[0, -1], [0, 9999], [1, -1], [1, 9999], [2, -1], [2, 9999]]) {
        assert.deepEqual(optimized.updateRegionPickerState(state.after, column, index), original.updateRegionPickerState(state.before, column, index))
      }
    }
    assert(checked > 3285, '必须遍历全部区县及“全部”选项')
  })
}
