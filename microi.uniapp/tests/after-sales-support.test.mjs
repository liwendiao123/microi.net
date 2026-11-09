import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { supportCandidateSql, supportEligibilitySql, supportSelectionV8, supportInFormV8, supportFieldPatches } from '../src/tenants/xjy/form-config/after-sales-support.mjs'
import { composeDetailPhoneRows, readDetailPhoneBindings } from '../src/platform/detail-contact-phone.mjs'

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

test('两个收款日期在新增、编辑、查看均仅收款显示，类型切换不沿用旧类型值', () => {
  for (const mode of ['Add', 'Edit', 'View']) {
    const ctx = context(mode)
    for (const [form, visible] of [
      [{ Leixing: '收款', LeixingZ: 10 }, true],
      [{ LeixingZ: '10' }, true],
      [{ Leixing: '维修', LeixingZ: 10 }, false],
      [{ Leixing: '回访', LeixingZ: 7 }, false],
      [{}, false]
    ]) {
      ctx.form = { YujiSKSJ: '2026-11-20', ShoukuanDZSJ: '2026-11-21', ...form }
      for (const name of ['YujiSKSJ', 'ShoukuanDZSJ']) {
        assert.equal(hooks.getFieldPresentation(ctx, { Name: name }).visible, visible)
        assert.ok(ctx.form[name])
      }
    }
  }
})

test('新增客服按姓名选择并联动隐藏 ID，换人、无电话和清空都同步三项提交值', async () => {
  const ctx = context()
  for (const person of [{ Id: 'a', Name: '同名', Phone: 'phone-a' }, { Id: 'b', Name: '同名', Phone: null }]) {
    await hooks.handleFieldSelect(ctx, { field: { Name: 'HouxuFZR' }, value: person.Name, option: { raw: person } })
    assert.equal(ctx.form.HouxuFZRID, person.Id)
    assert.equal(ctx.form.HouxuFZR, person.Name)
    assert.equal(ctx.form.HouxuFZRDH, person.Phone || '')
    assert.equal((await hooks.beforeSubmit(ctx)).HouxuFZRID, person.Id)
  }
  await hooks.handleFieldSelect(ctx, { field: { Name: 'HouxuFZR' }, cleared: true, raw: { Id: 'stale', Phone: 'stale' } })
  for (const name of ['HouxuFZRID', 'HouxuFZR', 'HouxuFZRDH']) assert.equal((await hooks.beforeSubmit(ctx))[name], '')
})

test('客服姓名字段始终显示、仅新增可选择，ID 始终隐藏，客服电话只读', async () => {
  for (const mode of ['Add', 'Edit', 'View']) {
    const ctx = context(mode)
    assert.equal(hooks.getFieldPresentation(ctx, { Name: 'HouxuFZRID' }).visible, false)
    assert.equal(hooks.getFieldPresentation(ctx, { Name: 'HouxuFZR' }).visible, true)
    assert.equal(hooks.getFieldPresentation(ctx, { Name: 'HouxuFZR' }).readonly, mode !== 'Add')
    assert.equal(hooks.getFieldPresentation(ctx, { Name: 'HouxuFZRDH' }).readonly, true)
    if (mode !== 'Add') {
      await assert.rejects(hooks.handleFieldSelect(ctx, { field: { Name: 'HouxuFZR' }, raw: { Id: 'other' } }), /转交客服/)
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

// 默认使用平台实际新增动作，避免只模拟 Add 别名而漏掉线上初始化分支。
function runAdd(db, overrides = {}, relations = {}, action = 'Insert') {
  const form = { TenantId: 'tenant', HouxuFZRID: 'manual', HouxuFZR: '伪造', HouxuFZRDH: '伪造', ...overrides }
  let queryCount = 0
  const result = submit({ FormSubmitAction: action, Form: form,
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

for (const action of ['Insert', 'Add']) {
  test(`${action}: 故障接单创建维修任务时立即保存合同客服、姓名、电话及客户联系信息`, () => {
    const db = directory()
    try {
      const { form, result } = runAdd(db, {
        HouxuFZRID: '', HouxuFZR: '', HouxuFZRDH: '',
        DingdanID: 'contract', KehuID: 'customer',
        Leixing: '维修', LeixingZ: 4, Zhuangtai: '待服务', ZhuangtaiZ: 2
      }, {
        Diy_Dingdan: { TenantId: 'tenant', ZhaunshuKFID: 'order' },
        Diy_Kehu: { TenantId: 'tenant', ZhuanshuKFID: 'customer', LianxiR: '客户联系人', LianxiDH: 'customer-phone' }
      }, action)
      assert.equal(result, undefined)
      assert.equal(form.HouxuFZRID, 'order')
      assert.equal(form.HouxuFZR, '同名')
      assert.equal(form.HouxuFZRDH, 'phone-o')
      assert.equal(form.HouxuFPLY, '合同订单专属客服')
      assert.equal(form.KehuLXRR, '客户联系人')
      assert.equal(form.KehuDH, 'customer-phone')
      assert.equal(form.ZhuangtaiZ, 2, '初始化责任人不得推进任务状态')
    } finally { db.close() }
  })
}

test('SQL 与服务人员一样只返回 Id/Name/Phone、按姓名搜索，保留客服资格限制和分页上限', () => {
  const db = directory()
  try {
    const sql = supportCandidateSql.replaceAll('$CurrentUser.TenantId$', 'tenant').replaceAll('$Keyword$', '')
    const rows = db.prepare(sql).all()
    assert.equal(rows.length, 3)
    assert.equal(rows.filter(row => row.Name === '同名').length, 2)
    assert.deepEqual(Object.keys(rows[0]).sort(), ['Id', 'Name', 'Phone'])
    assert.equal(db.prepare(supportCandidateSql.replaceAll('$CurrentUser.TenantId$', 'tenant').replaceAll('$Keyword$', '客户默认')).get().Id, 'customer')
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
  assert.deepEqual(form, { HouxuFZRID: 'manual', HouxuFZRDH: 'phone' })
  V8.ThisValue = null
  select(V8)
  assert.deepEqual(form, { HouxuFZRID: '', HouxuFZRDH: '' })
  for (const mode of ['Add', 'Edit', 'View']) {
    const state = {}
    enter({ FormMode: mode, FieldSet: (key, prop, value) => { state[`${key}.${prop}`] = value } })
    assert.equal(state['HouxuFZRID.Visible'], false)
    assert.equal(state['HouxuFZR.Visible'], true)
    assert.equal(state['HouxuFZR.Readonly'], mode !== 'Add')
    assert.equal(state['HouxuFZRDH.Readonly'], true)
  }
  select({ ...V8, LoadMode: 'Design', FormSet: () => assert.fail('设计模式不得修改表单') })
})

test('字段补丁仅展示一个姓名选择器，与服务人员采用 Name 显示/保存及隐藏 ID 联动', () => {
  const fields = [
    { Id: 'id', Name: 'HouxuFZRID', Config: '{"UnrelatedSetting":true}' },
    { Id: 'name', Name: 'HouxuFZR', Sort: 2400, Config: '{"UnrelatedSetting":true}' },
    { Id: 'phone', Name: 'HouxuFZRDH' },
    { Id: 'service', Name: 'ShouhouRY', Config: '{"Sql":"原有服务人员 SQL"}' }
  ]
  const patches = supportFieldPatches(fields)
  assert.deepEqual(patches.map(patch => patch.Id), ['id', 'name', 'phone'])
  assert.equal(patches[0].Visible, 0)
  assert.equal(patches[0].AppVisible, 0)
  assert.equal(patches[0].Component, 'Text')
  assert.equal(patches[0].V8Code, '')
  const config = JSON.parse(patches[1].Config)
  assert.equal(config.SelectSaveField, 'Name')
  assert.equal(config.SelectLabel, 'Name')
  assert.equal(config.UnrelatedSetting, true)
  assert.equal(config.Sql, supportCandidateSql)
  assert.equal(patches[1].Visible, 1)
  assert.equal(patches[1].AppVisible, 1)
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
      assert.equal(state['HouxuFZRID.Visible'], false)
      assert.equal(state['HouxuFZR.Visible'], true)
      throw new Error('模拟无关联系人查询失败')
    } }
  }
  await assert.rejects(run(V8, {}, () => ({ text() {} })), /无关联系人查询失败/)
  assert.equal(state['HouxuFZRDH.Readonly'], true)
})

test('真实任务详情计算分组过滤旧缓存中的客服 ID，只保留一行负责人姓名和客服电话', () => {
  const source = fs.readFileSync(new URL('../src/pages/task/detail.vue', import.meta.url), 'utf8')
    .match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '')
    .replace('export default', 'const component =')
  const page = vm.runInNewContext(`${source}; component`, { themeMixin: {}, taskStateClass() {}, formatDateTime() {}, composeDetailPhoneRows, readDetailPhoneBindings })
  const fields = ['ShouhouRY', 'ShouhouRYDH', 'HouxuFZRID', 'HouxuFZR', 'HouxuFZRDH'].map(Name => ({ Name, Label: Name.startsWith('HouxuFZR') ? '客服验收负责人' : Name }))
  const groups = page.computed.metadataGroups.call({ task: {}, taskMenu: {}, metadataDefinition: { groups: [{ name: '指派信息', fields }] } })
  assert.deepEqual(Array.from(groups[0].fields, field => field.Name), ['ShouhouRY', 'ShouhouRYDH', 'HouxuFZR', 'HouxuFZRDH'])
})

test('真实任务详情保留两个收款日期字段，非收款和旧缓存残值均隐藏', () => {
  const source = fs.readFileSync(new URL('../src/pages/task/detail.vue', import.meta.url), 'utf8')
    .match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '')
    .replace('export default', 'const component =')
  const page = vm.runInNewContext(`${source}; component`, { themeMixin: {}, taskStateClass() {}, formatDateTime() {}, composeDetailPhoneRows, readDetailPhoneBindings })
  for (const [task, visible] of [[{ Leixing: '收款' }, true], [{ LeixingZ: 10 }, true], [{ type: '收款' }, true], [{ Leixing: '维修', LeixingZ: 10 }, false], [{ Leixing: '回访' }, false], [{}, false]]) {
    const fields = [{ Name: 'YujiSKSJ', Label: '预计收款时间' }, { Name: 'ShoukuanDZSJ', Label: '收款到账时间' }]
    const groups = page.computed.metadataGroups.call({ task: { ...task, YujiSKSJ: '2026-11-20', ShoukuanDZSJ: '2026-11-21' }, taskMenu: {}, metadataDefinition: { groups: [{ name: '服务信息', fields }] } })
    assert.equal(groups.length > 0, visible)
    if (visible) assert.deepEqual(Array.from(groups[0].fields, field => field.Name), ['YujiSKSJ', 'ShoukuanDZSJ'])
  }
})
