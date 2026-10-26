const fs = require('node:fs');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const plan = JSON.parse(fs.readFileSync(path.join(__dirname, 'plan.json'), 'utf8'));
const remote = JSON.parse(fs.readFileSync(path.join(__dirname, 'remote-after.json'), 'utf8'));
for (const module of plan.after) assert.equal(remote.find(row => row.Id === module.Id)?.SqlWhere, module.SqlWhere, '线上回读与验收正文一致');
const db = new DatabaseSync(':memory:');
const columns = ['Id','TenantId','UserId','KehuID','KehuZHID','ShouhouRYID','ZhaunshuKFID','YewuYID','AnzhuangRID','BaifangR','WaibuXZR','KehuGLZH','FuzeRID','ZhuanshuKFID','XiezuoR','KehuGJZTZ','Level','IsDeleted'];
for (const alias of ['A','B','C']) db.exec(`CREATE TABLE ${alias} (${columns.map(c => `${c} ${['Level','IsDeleted','KehuGJZTZ'].includes(c) ? 'INTEGER' : 'TEXT'}`).join(',')})`);
function allowed(sql, user, overrides = {}) {
  // 只在内存数据库执行远端回读的查询条件，不模拟或签发真实用户会话。
  for (const alias of ['A','B','C']) {
    db.exec(`DELETE FROM ${alias}`);
    const row = Object.fromEntries(columns.map(c => [c, ['Level','IsDeleted','KehuGJZTZ'].includes(c) ? 0 : '']));
    Object.assign(row, {Id:'customer',TenantId:'merchant-a',UserId:'other-creator',KehuID:'customer',Level:99}, overrides[alias]);
    db.prepare(`INSERT INTO ${alias} VALUES (${columns.map(() => '?').join(',')})`).run(...columns.map(c => row[c]));
  }
  const rendered = sql.replace(/\$CurrentUser\.([A-Za-z]+)\$/g, (_, key) => String(user[key] ?? '').replaceAll("'", "''"));
  return !!db.prepare(`SELECT 1 FROM A CROSS JOIN B CROSS JOIN C WHERE ${rendered}\n LIMIT 1`).get();
}
const baseUser = {Id:'support-user',Account:'support-account',Name:'Support',TenantId:'merchant-a',Level:1,RoleIds:'[]',RoleIdsString:'[]'};
let assertions = 0;
const result = [];
try {
  for (const after of plan.after) {
    const before = plan.before.find(m => m.Id === after.Id);
    // 模拟历史子记录商家字段未同步，专属客服仍应按权威客户关系可见。
    const assigned = {A:{TenantId:'legacy-merchant'},[after.alias]:{ZhuanshuKFID:baseUser.Id}};
    assert.equal(allowed(after.SqlWhere, baseUser, assigned), true, after.Name + ': 专属客服应可见'); assertions++;
    if (after.addedDedicated) {
      assert.equal(allowed(before.SqlWhere, baseUser, assigned), false, after.Name + ': 旧规则应复现缺失'); assertions++;
    }
    const noAssignment = allowed(before.SqlWhere, baseUser);
    assert.equal(allowed(after.SqlWhere, baseUser), noAssignment, after.Name + ': 普通未分配用户权限保持原样'); assertions++;
    for (const role of plan.roles) {
      const manager = {...baseUser,Id:'manager',RoleIds:JSON.stringify([{Id:role,Name:'Role'}])};
      assert.equal(allowed(after.SqlWhere, manager), true, after.Name + ': 同商家管理角色应可见'); assertions++;
      const foreign = {...manager,TenantId:'merchant-b'};
      assert.equal(allowed(after.SqlWhere, foreign), allowed(before.SqlWhere, foreign), after.Name + ': 新增管理授权不得扩大到其他商家'); assertions++;
      const emptyTenant = {...manager,TenantId:''};
      assert.equal(allowed(after.SqlWhere, emptyTenant), allowed(before.SqlWhere, emptyTenant), after.Name + ': 空商家不新增权限'); assertions++;
    }
    assert.equal(allowed(after.SqlWhere, {...baseUser,Level:9999}), true, after.Name + ': 原管理员能力保留'); assertions++;
    result.push({Id:after.Id,Name:after.Name,dedicated:true,managerRoleCount:plan.roles.length,existingAccessPreserved:true});
  }
  console.log(JSON.stringify({passed:true,assertions,modules:result},null,2));
} finally { db.close(); }
