import assert from 'node:assert/strict'
import test from 'node:test'
import { createPhysicalTableBrowser, filterPhysicalTables, tableIdentity } from '../src/physical-table-browser.js'

const success = Data => ({ Code: 1, Data })
const deferred = () => {
  let resolve
  const promise = new Promise(callback => { resolve = callback })
  return { promise, resolve }
}

test('物理身份区分数据库，同库名称匹配兼容大小写', () => {
  assert.notEqual(tableIdentity('', 'orders'), tableIdentity('extension', 'orders'))
  assert.equal(tableIdentity('EXTENSION', 'Orders'), tableIdentity('extension', 'orders'))
})

test('搜索与已加载筛选保留原始表项', () => {
  const rows = [{ Name: 'orders', Description: '销售订单', IsLoaded: true }, { Name: 'customer', IsLoaded: false }]
  assert.deepEqual(filterPhysicalTables(rows, '销售'), [rows[0]])
  assert.deepEqual(filterPhysicalTables(rows, '', 'loaded'), [rows[0]])
  assert.deepEqual(filterPhysicalTables(rows, 'CUSTOM', 'unloaded'), [rows[1]])
  assert.deepEqual(filterPhysicalTables(rows, '不存在'), [])
})

test('切换数据库后丢弃上一数据库迟到的表清单', async () => {
  const first = deferred()
  const model = createPhysicalTableBrowser(parameters => parameters.DataBaseId === 'first' ? first.promise : Promise.resolve(success([{ Name: 'new_table' }])))
  const pending = model.selectDatabase('first')
  await model.selectDatabase('second')
  first.resolve(success([{ Name: 'old_table' }]))
  await pending
  assert.equal(model.state.databaseId, 'second')
  assert.deepEqual(model.state.tables.map(row => row.Name), ['new_table'])
  assert.equal(model.state.loadingTables, false)
})

test('切换物理表后丢弃上一张表迟到的字段', async () => {
  const first = deferred()
  const model = createPhysicalTableBrowser(parameters => parameters.Name === 'first' ? first.promise : Promise.resolve(success({ Table: { Name: 'second' }, Columns: [{ Name: 'SecondField' }] })))
  const pending = model.selectTable({ Name: 'first' })
  await model.selectTable({ Name: 'second' })
  first.resolve(success({ Table: { Name: 'first' }, Columns: [{ Name: 'FirstField' }] }))
  await pending
  assert.equal(model.state.selected.Name, 'second')
  assert.deepEqual(model.state.columns, [{ Name: 'SecondField' }])
})

test('切库立即清除旧字段，旧字段响应不能恢复确认状态', async () => {
  const preview = deferred()
  const model = createPhysicalTableBrowser(parameters => parameters.Action === 'Columns' ? preview.promise : Promise.resolve(success([])))
  const pending = model.selectTable({ Name: 'orders' })
  model.state.confirmed = true
  await model.selectDatabase('another')
  preview.resolve(success({ Columns: [{ Name: 'old' }] }))
  await pending
  assert.equal(model.state.selected, null)
  assert.deepEqual(model.state.columns, [])
  assert.equal(model.state.confirmed, false)
})

async function readyModel(run) {
  const model = createPhysicalTableBrowser(run)
  Object.assign(model.state, { databaseId: 'extension', selected: { Name: 'orders' }, tables: [{ Name: 'orders' }], columns: [{ Name: 'Id' }], confirmed: true })
  return model
}

test('加载固定已预览的数据库和表，双击期间只提交一次', async () => {
  const load = deferred()
  const calls = []
  const model = await readyModel(parameters => { calls.push(parameters); return load.promise })
  const pending = model.loadSelected()
  await model.loadSelected()
  await model.selectDatabase('another')
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], { Action: 'Load', DataBaseId: 'extension', Name: 'orders', ConfirmTableName: 'orders' })
  load.resolve(success({ Id: 'form-id', AlreadyLoaded: false }))
  await pending
  assert.equal(model.state.selected.FormId, 'form-id')
  assert.equal(model.state.tables[0].IsLoaded, true)
  assert.equal(model.state.imported.length, 1)
  assert.equal(model.state.confirmed, false)
  assert.equal(model.state.saving, false)
})

test('写响应丢失先回读，已加载时确认成功而不再次提交', async () => {
  const calls = []
  const model = await readyModel(async parameters => {
    calls.push(parameters.Action)
    if (parameters.Action === 'Load') throw new Error('响应超时')
    return success([{ Name: 'orders', IsLoaded: true, FormId: 'existing-id' }])
  })
  const result = await model.loadSelected()
  assert.deepEqual(calls, ['Load', 'Tables'])
  assert.equal(result.Id, 'existing-id')
  assert.equal(model.state.imported.length, 1)
  assert.equal(model.state.error, '')
})

test('未确认的失败不伪装为成功，并保留当前字段供重试', async () => {
  const model = await readyModel(async parameters => parameters.Action === 'Load' ? { Code: 0, Msg: '导入事务失败' } : success([{ Name: 'orders', IsLoaded: false }]))
  await model.loadSelected()
  assert.equal(model.state.error, '导入事务失败')
  assert.equal(model.state.imported.length, 0)
  assert.equal(model.state.selected.Name, 'orders')
  assert.equal(model.state.columns.length, 1)
  assert.equal(model.state.saving, false)
})

test('已加载表、未预览字段和未确认操作均不发起写请求', async () => {
  let calls = 0
  const model = await readyModel(async () => { calls++; return success({}) })
  model.state.selected.IsLoaded = true
  await model.loadSelected()
  model.state.selected.IsLoaded = false
  model.state.confirmed = false
  await model.loadSelected()
  model.state.confirmed = true
  model.state.columns = []
  await model.loadSelected()
  assert.equal(calls, 0)
})

test('权限失败结束骨架且不生成默认数据库或假表数据', async () => {
  const model = createPhysicalTableBrowser(async () => ({ Code: 1002, Msg: '没有管理员权限' }))
  await model.initialize()
  assert.equal(model.state.error, '没有管理员权限')
  assert.equal(model.state.loadingDatabases, false)
  assert.deepEqual(model.state.databases, [])
  assert.deepEqual(model.state.tables, [])
})

test('成功码但缺少结构清单仍按失败处理', async () => {
  const model = createPhysicalTableBrowser(async () => success(null))
  await model.initialize()
  assert.match(model.state.error, /不完整/)
  assert.equal(model.state.loadingDatabases, false)
})

test('服务端返回另一张表的预览时不允许确认加载', async () => {
  const model = createPhysicalTableBrowser(async () => success({ Table: { Name: 'other_table' }, Columns: [{ Name: 'Id' }] }))
  await model.selectTable({ Name: 'orders' })
  assert.match(model.state.error, /不一致/)
  assert.deepEqual(model.state.columns, [])
  assert.equal(model.state.confirmed, false)
})

test('卸载后迟到请求不再改写可见状态', async () => {
  const request = deferred()
  const model = createPhysicalTableBrowser(() => request.promise)
  const pending = model.selectDatabase('extension')
  model.dispose()
  request.resolve(success([{ Name: 'orders' }]))
  await pending
  assert.deepEqual(model.state.tables, [])
})
