import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'

const source = fs.readFileSync(new URL('./platform-physical-tables.js', import.meta.url), 'utf8')
const execute = (parameters, methods) => new vm.Script(`(function(){${source}\n})()`).runInNewContext({
  V8: { Param: parameters, Method: methods }
})

test('四个固定动作只透传数据库身份、表名和确认，不透传SQL或连接串', () => {
  for (const Action of ['Databases', 'Tables', 'Columns', 'Load']) {
    let received
    const result = execute({ Action, DataBaseId: 'database-id', Name: 'orders', ConfirmTableName: 'orders', OsClient: 'other', Sql: 'DROP TABLE anything', ConnectionString: 'not forwarded' }, {
      IsCurrentPlatformAdministrator: () => true,
      ManagePhysicalTables: parameters => { received = parameters; return { Code: 1, Data: [] } }
    })
    assert.equal(result.Code, 1)
    assert.deepEqual(JSON.parse(JSON.stringify(received)), { Action, DataBaseId: 'database-id', Name: 'orders', ConfirmTableName: 'orders' })
  }
})

test('非当前有效管理员不能进入物理结构原子', () => {
  let called = false
  const result = execute({ Action: 'Load' }, {
    IsCurrentPlatformAdministrator: () => false,
    ManagePhysicalTables: () => { called = true }
  })
  assert.equal(result.Code, 1002)
  assert.equal(called, false)
})

test('未知动作不能到达权限以外的数据库执行能力', () => {
  const result = execute({ Action: 'ExecuteSql' }, {})
  assert.equal(result.Code, 0)
  assert.match(result.Msg, /不支持/)
})

test('旧节点缺少结构原子时明确要求升级，不伪造空表或成功加载', () => {
  const result = execute({}, { IsCurrentPlatformAdministrator: () => true })
  assert.equal(result.Code, 0)
  assert.match(result.Msg, /更新后端/)
})
