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
    db.exec(`CREATE TABLE faults(Id TEXT,TenantId TEXT,RecipientId TEXT,SupportUserId TEXT,ParentId TEXT);
      CREATE TABLE sys_role(Id TEXT,IsDeleted INT);
      CREATE TABLE Diy_KehuSB(Id TEXT,TenantId TEXT,DingdanID TEXT,KehuID TEXT,IsDeleted INT);
      CREATE TABLE Diy_Dingdan(Id TEXT,TenantId TEXT,KehuID TEXT,ZhaunshuKFID TEXT,IsDeleted INT);
      CREATE TABLE Diy_Kehu(Id TEXT,TenantId TEXT,ZhuanshuKFID TEXT,IsDeleted INT);
      INSERT INTO sys_role VALUES ('1c4283aa-68c4-4680-a066-f931f593435e',0);
      INSERT INTO faults VALUES ('own-tech','merchant','viewer','other','missing'),('own-support','merchant','other','other','device'),('unrelated','merchant','other','viewer','missing'),('cross-tenant','other','viewer','viewer','device');
      INSERT INTO Diy_KehuSB VALUES ('device','merchant','order','customer',0);
      INSERT INTO Diy_Dingdan VALUES ('order','merchant','customer','viewer',0);
      INSERT INTO Diy_Kehu VALUES ('customer','merchant','customer-support',0);`)
    const query = overrides => {
      const user = { Level:1, TenantId:'merchant', Id:'viewer', RoleIds:"'ordinary-role'", ...overrides }
      // 回调替换保留原始占位符字节，避免 String.replace 的 $' 后缀展开破坏 SQL。
      const condition = scope.replace(/\$CurrentUser\.(Level|TenantId|Id|RoleIds)\$/g, (_, key) => String(user[key]))
      assert.doesNotMatch(condition, /\$CurrentUser/)
      return db.prepare(`SELECT Id FROM faults A WHERE ${condition} ORDER BY Id`).all().map(r => r.Id)
    }
    assert.deepEqual(query(), ['own-support', 'own-tech'])
    assert.deepEqual(query({ Id:'customer-support' }), [])
    assert.deepEqual(query({ TenantId:'' }), [])
    assert.deepEqual(query({ Level:9998 }), ['own-support', 'own-tech'])
    for (const role of ['e757d4f5-e204-4039-9624-960bc3c60cbf', 'db047458-c721-40f7-8191-bf46ee090d6e', '18b082ac-b146-4175-a64c-3ada653bcbea']) {
      assert.deepEqual(query({ RoleIds:`'${role}'` }), ['own-support', 'own-tech'])
    }
    const supervisor = { RoleIds:"'1c4283aa-68c4-4680-a066-f931f593435e'" }
    assert.deepEqual(query(supervisor), ['own-support', 'own-tech', 'unrelated'])
    assert.equal(query({ Level:9999 }).length, 4)
    db.exec('UPDATE sys_role SET IsDeleted=1')
    assert.deepEqual(query(supervisor), ['own-support', 'own-tech'])
    db.exec("UPDATE Diy_Dingdan SET ZhaunshuKFID='incoming'")
    assert.deepEqual(query(), ['own-tech'])
    assert.deepEqual(query({ Id:'incoming' }), ['own-support'])
    db.exec("UPDATE Diy_Dingdan SET ZhaunshuKFID='   '")
    assert.deepEqual(query({ Id:'customer-support' }), ['own-support'])
    db.exec("UPDATE Diy_Kehu SET TenantId='another'")
    assert.deepEqual(query({ Id:'customer-support' }), [])
    db.exec("UPDATE Diy_Kehu SET TenantId='merchant',IsDeleted=1")
    assert.deepEqual(query({ Id:'customer-support' }), [])
    db.exec("UPDATE Diy_Kehu SET IsDeleted=0")
    db.exec("UPDATE Diy_Dingdan SET KehuID='another-customer'")
    assert.deepEqual(query({ Id:'customer-support' }), [])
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
