import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { supportCandidateSql, supportEligibilitySql, supportSelectionV8, supportInFormV8, supportFieldPatches } from '../src/tenants/xjy/form-config/after-sales-support.mjs'

const formSource = fs.readFileSync(new URL('../src/tenants/xjy/form.js', import.meta.url), 'utf8')
  .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '')
  .replace(/export default/g, 'const exported =')
  .replace(/export (?=(?:async )?function|const)/g, '')
const hooks = vm.runInNewContext(`${formSource}; exported`, {
  console, setTimeout, clearTimeout, renewalFieldPresentation: () => ({}), proposalCostFieldPresentation: () => null
})
const eventPath = new URL('../src/tenants/xjy/api-engines/after-sales-submit-before.js', import.meta.url)
const submit = new Function('V8', fs.readFileSync(eventPath, 'utf8'))

function context(mode = 'Add') {
  const ctx = { tableName: 'Diy_ShouhouDD', mode, rowId: mode === 'Add' ? '' : 'task', form: {}, state: {}, definition: { fields: [] } }
  ctx.patchForm = values => Object.assign(ctx.form, values)
  return ctx
}

test('新增客服按 ID 选择，同名、换人、无电话和清空都同步三项提交值', async () => {
  const ctx = context()
  for (const person of [{ Id: 'a', Name: '同名', Phone: 'phone-a' }, { Id: 'b', Name: '同名', Phone: null }]) {
    await hooks.handleFieldSelect(ctx, { field: { Name: 'HouxuFZRID' }, value: person.Id, option: { raw: person } })
    assert.equal(ctx.form.HouxuFZRID, person.Id)
    assert.equal(ctx.form.HouxuFZR, person.Name)
    assert.equal(ctx.form.HouxuFZRDH, person.Phone || '')
    assert.equal((await hooks.beforeSubmit(ctx)).HouxuFZRID, person.Id)
  }
  await hooks.handleFieldSelect(ctx, { field: { Name: 'HouxuFZRID' }, cleared: true, raw: { Id: 'stale', Phone: 'stale' } })
  for (const name of ['HouxuFZRID', 'HouxuFZR', 'HouxuFZRDH']) assert.equal((await hooks.beforeSubmit(ctx))[name], '')
})

test('仅新增显示客服选择器，编辑/详情展示姓名快照，客服电话只读', async () => {
  for (const mode of ['Add', 'Edit', 'View']) {
    const ctx = context(mode)
    assert.equal(hooks.getFieldPresentation(ctx, { Name: 'HouxuFZRID' }).visible, mode === 'Add')
    assert.equal(hooks.getFieldPresentation(ctx, { Name: 'HouxuFZR' }).visible, mode !== 'Add')
    assert.equal(hooks.getFieldPresentation(ctx, { Name: 'HouxuFZRDH' }).readonly, true)
    if (mode !== 'Add') {
      await assert.rejects(hooks.handleFieldSelect(ctx, { field: { Name: 'HouxuFZRID' }, raw: { Id: 'other' } }), /转交客服/)
    }
  }
})

test('无合格客服的新增清空伪造姓名、电话和分配来源，保留待分配', () => {
  const form = { TenantId: 'tenant', HouxuFZR: '伪造姓名', HouxuFZRDH: 'stale', HouxuFPLY: '伪造来源', HouxuFPSJ: 'stale' }
  assert.equal(submit({ FormSubmitAction: 'Add', Form: form }), undefined)
  for (const name of ['HouxuFZRID', 'HouxuFZR', 'HouxuFZRDH', 'HouxuFPLY', 'HouxuFPSJ']) assert.equal(form[name], '')
})

test('普通编辑拒绝改客服 ID/姓名/电话/分配来源，省略或原值可保存', () => {
  for (const field of ['HouxuFZRID', 'HouxuFZR', 'HouxuFZRDH', 'HouxuFPLY', 'HouxuFPSJ']) {
    const old = { [field]: 'original' }
    assert.equal(submit({ FormSubmitAction: 'Upt', Form: { [field]: 'changed' }, OldForm: old })?.Code, 0)
    assert.equal(submit({ FormSubmitAction: 'Upt', Form: { ...old }, OldForm: old }), undefined)
    assert.equal(submit({ FormSubmitAction: 'Upt', Form: { Beizhu: '允许修改' }, OldForm: old }), undefined)
  }
})

// 在内存 SQL 库执行真实筛选表达式；补齐 MySQL 标量函数，仅验证筛选逻辑，不冒充线上 MySQL 验收。
function directory() {
  const db = new DatabaseSync(':memory:')
  db.function('CONCAT', { varargs: true }, (...args) => args.join(''))
  db.function('LOCATE', (part, text) => String(text || '').indexOf(part) + 1)
  db.exec(`CREATE TABLE sys_user (Id TEXT,Name TEXT,Phone TEXT,Account TEXT,TenantId TEXT,RoleIds TEXT,State INTEGER,IsDeleted INTEGER);
    CREATE TABLE sys_role (Id TEXT,IsDeleted INTEGER);
    CREATE TABLE sys_rolelimit (RoleId TEXT,FkId TEXT,Type TEXT,Permission TEXT,IsDeleted INTEGER);
    CREATE TABLE Diy_ShouhouFlowRule (RoleId TEXT,ActionKey TEXT,ScopeMode TEXT,FlowKey TEXT,StateValue INTEGER,Enabled INTEGER,IsDeleted INTEGER);`)
  const role = 'e757d4f5-e204-4039-9624-960bc3c60cbf'
  const roles = JSON.stringify([{ Id: role, Name: '客服' }])
  db.prepare('INSERT INTO sys_role VALUES (?,0)').run(role)
  db.prepare('INSERT INTO sys_rolelimit VALUES (?,?,?, ?,0)').run(role, 'aab7df97-4009-4d9f-89f7-ed30e5eba3fb', 'Menu', JSON.stringify(['Read', '56b9d9f5-667d-45d4-a4d4-17d9bf541172', '7e9589d9-e7b3-4870-a4d9-a614a48bfee9']))
  for (const action of ['merchantPass', 'merchantReject']) db.prepare("INSERT INTO Diy_ShouhouFlowRule VALUES (?,?,'AssignedPostServiceUser','AfterSaleTask',11,1,0)").run(role, action)
  const rows = [
    ['manual', '同名', 'phone-m', 'account-m', 'tenant', roles, 1, 0],
    ['order', '同名', 'phone-o', 'account-o', 'tenant', roles, 1, 0],
    ['customer', '客户默认客服', null, 'account-c', 'tenant', roles, 1, 0],
    ['disabled', '停用', 'x', 'x', 'tenant', roles, 0, 0],
    ['deleted', '删除', 'x', 'x', 'tenant', roles, 1, 1],
    ['foreign', '跨商家', 'x', 'x', 'foreign', roles, 1, 0],
    ['wrong-role', '服务人员', 'x', 'x', 'tenant', '[]', 1, 0]
  ]
  for (const row of rows) db.prepare('INSERT INTO sys_user VALUES (?,?,?,?,?,?,?,?)').run(...row)
  return db
}

function runAdd(db, overrides = {}, relations = {}) {
  const form = { TenantId: 'tenant', HouxuFZRID: 'manual', HouxuFZR: '伪造', HouxuFZRDH: '伪造', ...overrides }
  let queryCount = 0
  const result = submit({ FormSubmitAction: 'Add', Form: form,
    Action: { GetDateTimeNow: () => '2026-10-27 16:30:00' },
    DbTrans: { FromSql(sql) {
      assert.ok(sql.includes(supportEligibilitySql), '保存与候选应使用相同的权限条件')
      queryCount++
      const params = {}
      return { AddInParameter(key, value) { params[key] = value; return this },
        ToArray() { return db.prepare(sql).all(params) } }
    } },
    FormEngine: { GetFormData(query) {
      const row = query.FormEngineKey === 'Sys_User'
        ? db.prepare('SELECT * FROM sys_user WHERE Id = ? AND IsDeleted = 0').get(query.Id)
        : relations[query.FormEngineKey]
      return { Code: row ? 1 : 2, Data: row }
    } }
  })
  return { form, result, queryCount }
}

test('SQL 按账号搜索、保留同名 ID，排除停用/删除/跨商家/非客服且未改分页上限', () => {
  const db = directory()
  try {
    const sql = supportCandidateSql.replaceAll('$CurrentUser.TenantId$', 'tenant').replaceAll('$Keyword$', '')
    const rows = db.prepare(sql).all()
    assert.equal(rows.length, 3)
    assert.equal(rows.filter(row => row.Name === '同名').length, 2)
    assert.equal(db.prepare(supportCandidateSql.replaceAll('$CurrentUser.TenantId$', 'tenant').replaceAll('$Keyword$', 'account-o')).get().Id, 'order')
    assert.match(sql, /LIMIT 0,20$/)
  } finally { db.close() }
})

test('保存按手动 > 订单 > 客户解析，以档案覆盖伪造姓名电话，清空恢复自动分配', () => {
  const db = directory()
  try {
    const relations = { Diy_Dingdan: { TenantId: 'tenant', ZhaunshuKFID: 'order' }, Diy_Kehu: { TenantId: 'tenant', ZhuanshuKFID: 'customer' } }
    for (const [manual, order, expected] of [['manual', 'order-row', 'manual'], ['', 'order-row', 'order'], ['', '', 'customer']]) {
      const { form, result, queryCount } = runAdd(db, { HouxuFZRID: manual, DingdanID: order, KehuID: 'customer-row' }, relations)
      assert.equal(result, undefined)
      assert.equal(form.HouxuFZRID, expected)
      const person = db.prepare('SELECT * FROM sys_user WHERE Id = ?').get(expected)
      assert.equal(form.HouxuFZR, person.Name)
      assert.equal(form.HouxuFZRDH, person.Phone || '')
      assert.equal(queryCount, 1)
      assert.equal(form.HouxuFPSJ, '2026-10-27 16:30:00')
    }
  } finally { db.close() }
})

test('保存拒绝失效手动候选，不静默替换；无效默认客服可回退下一来源', () => {
  const db = directory()
  try {
    for (const id of ['disabled', 'deleted', 'foreign', 'wrong-role', 'missing', "x' OR 1=1 --"]) {
      assert.equal(runAdd(db, { HouxuFZRID: id }).result.Code, 0)
    }
    const fallback = runAdd(db, { HouxuFZRID: '', DingdanID: 'order', KehuID: 'customer' }, {
      Diy_Dingdan: { TenantId: 'tenant', ZhaunshuKFID: 'disabled' },
      Diy_Kehu: { TenantId: 'tenant', ZhuanshuKFID: 'customer' }
    })
    assert.equal(fallback.result, undefined)
    assert.equal(fallback.form.HouxuFZRID, 'customer')
    db.exec("UPDATE sys_rolelimit SET Permission = '[\"Read\"]'")
    assert.equal(runAdd(db).result.Code, 0)
    assert.equal(db.prepare(supportCandidateSql.replaceAll('$CurrentUser.TenantId$', 'tenant').replaceAll('$Keyword$', '')).all().length, 0)
  } finally { db.close() }
})

test('PC 选中/清空联动、设计模式保护及新增编辑显隐与移动端一致', () => {
  const select = new Function('V8', supportSelectionV8)
  const enter = new Function('V8', supportInFormV8)
  const form = {}
  const V8 = { FormMode: 'Add', ThisValue: { Id: 'manual', Name: '客服甲', Phone: 'phone' }, FormSet: (key, value) => { form[key] = value } }
  select(V8)
  assert.deepEqual(form, { HouxuFZR: '客服甲', HouxuFZRDH: 'phone' })
  V8.ThisValue = null
  select(V8)
  assert.deepEqual(form, { HouxuFZR: '', HouxuFZRDH: '' })
  for (const mode of ['Add', 'Edit', 'View']) {
    const state = {}
    enter({ FormMode: mode, FieldSet: (key, prop, value) => { state[`${key}.${prop}`] = value } })
    assert.equal(state['HouxuFZRID.Visible'], mode === 'Add')
    assert.equal(state['HouxuFZR.Visible'], mode !== 'Add')
    assert.equal(state['HouxuFZRDH.Readonly'], true)
  }
  select({ ...V8, LoadMode: 'Design', FormSet: () => assert.fail('设计模式不得修改表单') })
})

test('字段补丁只改三项客服配置，保留其它属性并以稳定 ID 区分同名人员', () => {
  const fields = [
    { Id: 'id', Name: 'HouxuFZRID', Config: '{"UnrelatedSetting":true}' },
    { Id: 'name', Name: 'HouxuFZR', Sort: 2400 },
    { Id: 'phone', Name: 'HouxuFZRDH' },
    { Id: 'service', Name: 'ShouhouRY', Config: '{"Sql":"原有服务人员 SQL"}' }
  ]
  const patches = supportFieldPatches(fields)
  assert.deepEqual(patches.map(patch => patch.Id), ['id', 'name', 'phone'])
  const config = JSON.parse(patches[0].Config)
  assert.equal(config.SelectSaveField, 'Id')
  assert.equal(config.SelectLabel, 'DisplayName')
  assert.equal(config.UnrelatedSetting, true)
  assert.equal(config.Sql, supportCandidateSql)
  assert.equal(patches[0].Sort, 2399)
  assert.equal(patches[2].Readonly, 1)
})

test('线上进入表单完整交付脚本在原有异步查询前应用客服显隐', async () => {
  const source = fs.readFileSync(new URL('../src/tenants/xjy/form-config/after-sales-in-form.js', import.meta.url), 'utf8')
  assert.ok(source.includes(supportInFormV8))
  const state = {}
  const run = Object.getPrototypeOf(async function () {}).constructor('V8', 'window', '$', source)
  const V8 = {
    FormMode: 'Add', Form: {}, CurrentUser: { Name: '测试用户' },
    FormSet() {}, FieldSet: (key, prop, value) => { state[`${key}.${prop}`] = value },
    Extend: { GetDateTimeNow: () => '2026-10-27 16:30:00' },
    FormEngine: { async GetTableData() {
      assert.equal(state['HouxuFZRID.Visible'], true)
      assert.equal(state['HouxuFZR.Visible'], false)
      throw new Error('模拟无关联系人查询失败')
    } }
  }
  await assert.rejects(run(V8, {}, () => ({ text() {} })), /无关联系人查询失败/)
  assert.equal(state['HouxuFZRDH.Readonly'], true)
})
