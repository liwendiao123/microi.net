import test from 'node:test'
import assert from 'node:assert/strict'
import { buildRecordTimeline, recordTimelineConfig } from '../src/platform/record-timeline.mjs'

const config = { Type: 'Timeline', TitleField: 'result', TimeField: 'at', Fields: [{ Name: 'name', Label: '人员' }, { Name: 'note', Label: '说明' }], ToneMap: { '已送达': 'success' } }
test('元数据选择时间线，按时间倒序且仅展示声明字段', () => {
  const rows = [{ result: '已送达', at: '2026-11-02 10:00:00', name: '张三', userId: 'secret-user', eventId: 'secret-event' }, { result: '已指派', at: '2026-11-02 11:00:00', name: '李四' }]
  const result = buildRecordTimeline(JSON.stringify(rows), config)
  assert.equal(result.items[0].title, '已指派')
  assert.equal(result.items[1].tone, 'success')
  assert.equal(JSON.stringify(result).includes('secret'), false)
  assert.deepEqual(recordTimelineConfig({ Config: JSON.stringify({ ReadonlyView: config }) }), config)
  assert.equal(recordTimelineConfig({ config: {} }), null)
})
test('空值与旧的损坏JSON均安全展示，不泄露原值', () => {
  for (const value of ['', null, undefined, '[]']) assert.deepEqual(buildRecordTimeline(value, config), { items: [], invalid: false })
  for (const value of ['secret-token{', '{}', 'null', '[1,2]']) assert.deepEqual(buildRecordTimeline(value, config), { items: [], invalid: true })
})
test('说明保留换行和文字，嵌套对象及未映射字段不展示', () => {
  const result = buildRecordTimeline([{ result: '已指派', note: '<script>text</script>\n下一行', name: { id: 'internal' } }], config)
  assert.deepEqual(result.items[0].fields, [{ label: '说明', value: '<script>text</script>\n下一行' }])
})
test('同一时刻稳定排序，长记录可分段展示而不截断数据', () => {
  const rows = Array.from({ length: 125 }, (_, i) => ({ result: '记录', name: String(i), at: '2026-11-02 10:00:00' }))
  assert.equal(buildRecordTimeline(rows, config).items.length, 125)
  assert.equal(buildRecordTimeline(rows, config).items[124].fields[0].value, '124')
})
