import assert from 'node:assert/strict'
import test from 'node:test'
import { readCardPhoneBindings, composeCardPhoneLines, cardPhoneRequiredFields } from '../src/platform/card-contact-phone.mjs'
import { buildRenderManifest, compileListConfig } from '../src/platform/view-schema-core.mjs'

const pair = { PersonField: 'Agent', PhoneField: 'Phone', Enabled: true, ShowNumber: true, EnableDial: true, HidePhoneRow: true }
const schema = { MobileCard: { PhoneBindings: [pair] } }
const fields = [{ Name: 'Agent', visible: true }, { Name: 'Phone', visible: true }]
const lines = [{ field: 'Agent', label: '负责人', value: '张师傅' }, { field: 'Phone', label: '电话', value: '13800008001' }]
const row = { Agent: '张师傅', Phone: '13800008001' }
const bindings = () => readCardPhoneBindings(schema)

test('卡片配置独立于详情和自定义表单开关，兼容没有 Card 视图的旧菜单', () => {
  const menu = { EnableViewSchema: 0, ViewSchema: JSON.stringify(schema) }
  const manifest = buildRenderManifest(menu, { scene: 'Card', device: 'Mobile' })
  const config = compileListConfig(manifest, fields)
  assert.deepEqual(config.phoneBindings, bindings())
  assert.deepEqual(config.requiredFields, ['Agent', 'Phone'])
  assert.equal(config.statusFromViewSchema, undefined)
  for (const [scene, device] of [['Detail', 'Mobile'], ['Edit', 'Mobile'], ['Card', 'PC']]) {
    assert.equal(buildRenderManifest(menu, { scene, device })?.MobileCard, undefined)
  }
})
test('合并两行，保留人员格式、号码及原始对象；没有配置原样返回', () => {
  const result = composeCardPhoneLines(lines, bindings(), row, fields)
  assert.equal(result.length, 1)
  assert.equal(result[0].value, '张师傅')
  assert.equal(result[0].contactPhone.dialNumber, row.Phone)
  assert.equal(lines[0].contactPhone, undefined)
  assert.equal(composeCardPhoneLines(lines, [], row, fields), lines)
})
test('只有可见人员行允许追加已授权电话；隐藏、缺列和未知元数据不合并', () => {
  assert.equal(composeCardPhoneLines(lines.slice(0, 1), bindings(), row, fields)[0].contactPhone.value, row.Phone)
  for (const [data, definitions] of [[{ Agent: '张' }, fields], [row, []], [row, [fields[0], { ...fields[1], visible: false }]]]) {
    assert.equal(composeCardPhoneLines(lines, bindings(), data, definitions), lines)
  }
  assert.deepEqual(cardPhoneRequiredFields(bindings(), [fields[0]]), [])
})
test('掩码优先于原始值，空号/非法号不拨打；显示和隐藏开关生效', () => {
  const masked = composeCardPhoneLines([lines[0], { ...lines[1], value: '138****8001' }], bindings(), row, fields)
  assert.equal(masked[0].contactPhone.value, '138****8001')
  assert.equal(masked[0].contactPhone.dialNumber, '')
  for (const phone of ['', null, '138****8001', 'javascript:alert(1)']) {
    const result = composeCardPhoneLines([lines[0]], bindings(), { ...row, Phone: phone }, fields)
    assert.equal(result[0].contactPhone?.dialNumber || '', '')
  }
  const keep = readCardPhoneBindings({ MobileCard: { PhoneBindings: [{ ...pair, HidePhoneRow: false, EnableDial: false }] } })
  assert.equal(composeCardPhoneLines(lines, keep, row, fields).length, 2)
  assert.equal(composeCardPhoneLines(lines, keep, row, fields)[0].contactPhone.dialNumber, '')
})
test('配置损坏、重复、交叉绑定安全回退', () => {
  for (const value of [null, '{', { MobileDetail: { PhoneBindings: [pair] } }, { MobileCard: { PhoneBindings: [pair, pair] } }]) {
    assert.deepEqual(readCardPhoneBindings(value), [])
  }
})
