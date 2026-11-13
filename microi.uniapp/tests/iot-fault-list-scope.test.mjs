import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const scope = fs.readFileSync(new URL('../src/tenants/xjy/notifications/iot-fault-list-scope.sql', import.meta.url), 'utf8')
const before = fs.readFileSync(new URL('../src/tenants/xjy/table-events/iot-fault-submit-before.js', import.meta.url), 'utf8')

test('列表权限 SQL 可执行，售后及客服可见，管理角色也不能越商家', () => {
  // 内存 SQLite 执行真实条件；补齐 MySQL JSON 函数，不连接或写入生产数据库。
  const db = new DatabaseSync(':memory:')
  try {
    db.function('IF', (c, a, b) => c ? a : b)
    db.function('JSON_VALID', v => { try { JSON.parse(v); return 1 } catch { return 0 } })
    db.function('JSON_QUOTE', v => JSON.stringify(v))
    db.function('JSON_CONTAINS', (a, v) => Number(JSON.parse(a).includes(JSON.parse(v))))
    db.exec(`CREATE TABLE faults(Id TEXT,TenantId TEXT,RecipientId TEXT,SupportUserId TEXT);
      CREATE TABLE sys_role(Id TEXT,IsDeleted INT);
      CREATE TABLE sys_rolelimit(RoleId TEXT,FkId TEXT,Type TEXT,IsDeleted INT,Permission TEXT);
      INSERT INTO faults VALUES ('own-tech','merchant','viewer','other'),('own-support','merchant','other','viewer'),('unrelated','merchant','other','other'),('cross-tenant','other','viewer','viewer');`)
    const query = overrides => {
      const user = { Level:1, TenantId:'merchant', Id:'viewer', RoleIds:"'ordinary-role'", ...overrides }
      // 回调替换保留原始占位符字节，避免 String.replace 的 $' 后缀展开破坏 SQL。
      const condition = scope.replace(/\$CurrentUser\.(Level|TenantId|Id|RoleIds)\$/g, (_, key) => String(user[key]))
      assert.doesNotMatch(condition, /\$CurrentUser/)
      return db.prepare(`SELECT Id FROM faults A WHERE ${condition} ORDER BY Id`).all().map(r => r.Id)
    }
    assert.deepEqual(query(), ['own-support', 'own-tech'])
    assert.deepEqual(query({ TenantId:'' }), [])
    assert.deepEqual(query({ Level:9998 }), ['own-support', 'own-tech', 'unrelated'])
    assert.deepEqual(query({ RoleIds:"'e757d4f5-e204-4039-9624-960bc3c60cbf'" }), ['own-support', 'own-tech', 'unrelated'])
    assert.equal(query({ Level:9999 }).length, 4)
    db.exec(`INSERT INTO sys_role VALUES ('ordinary-role',0);
      INSERT INTO sys_rolelimit VALUES ('ordinary-role','01M6D9BGBVYEA0BF6EBJ9W1GTS','Menu',0,'["iotfault-assign"]');`)
    assert.deepEqual(query(), ['own-support', 'own-tech', 'unrelated'])
    db.exec('UPDATE sys_role SET IsDeleted=1')
    assert.deepEqual(query(), ['own-support', 'own-tech'])
  } finally { db.close() }
})

test('普通编辑不能修改收件客服或重开通知，但原有业务字段仍能编辑', () => {
  const run = (Form, OldForm = {}, FormSubmitAction = 'Upt') => new Function('V8', before)({ Form, OldForm, FormSubmitAction })
  for (const field of ['SupportUserId','SupportName','SupportSource','WxNotifyState','WxNextCheckAt']) {
    assert.equal(run({ [field]:'new' }, { [field]:'old' }).Code, 0)
    assert.equal(run({ [field]:'old' }, { [field]:'old' }).Code, 1)
  }
  assert.equal(run({ Remark:'业务备注' }).Code, 1)
  assert.equal(run({}, {}, 'Add').Code, 0)
  // 删除的菜单/角色/行权限由原生 FormEngine 先校验，业务事件不再一律拒绝。
  assert.equal(run({}, {}, 'Del').Code, 1)
  assert.equal(run({}, {}, 'Delete').Code, 1)
  assert.equal(run({}, {}, 'unknown').Code, 0)
})
