import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const source = fs.readFileSync(new URL('./platform-user-update-preferences.js', import.meta.url), 'utf8');
const execute = new Function('V8', source);
function run(Param, CurrentUser = { Id: 'signed-user' }, behavior = {}) {
  const writes = [], hooks = [], refreshes = [];
  const result = execute({ Param, CurrentUser, OsClient: 'signed-tenant',
    ApiEngine: { Run(key, body) { hooks.push({key, body}); return behavior.hook || { Code: 1 }; } },
    FormEngine: { UptFormData(table, model) { writes.push({table, model}); return behavior.save || {Code:1}; } },
    Method: { RefreshLoginUser(id, tenant) { refreshes.push({id, tenant}); return behavior.refresh || {Code:1, Data:{...CurrentUser,...writes[0]?.model}}; } },
  });
  return { result, writes, hooks, refreshes };
}

test('材质白名单正规化且只更新当前DiyToken用户，不接受参数中的账号与租户', () => {
  for (const [input, expected] of [['Solid','Solid'], ['glass','Glass'], [' FROSTED ','Frosted'], ['Liquid','Liquid'], ['System','System'], ['', 'System'], [null,'System']]) {
    const {result,writes,refreshes,hooks} = run({ThemeMaterial:input,Id:'someone-else',OsClient:'other-tenant',Level:9999,ThemeMode:'dark',ThemeColor:'#123456'});
    assert.equal(result.Code,1);
    assert.deepEqual(writes, [{table:'sys_user', model:{Id:'signed-user',ThemeMode:'dark',ThemeColor:'#123456',ThemeMaterial:expected}}]);
    assert.deepEqual(refreshes,[{id:'signed-user',tenant:'signed-tenant'}]);
    assert.equal(result.Data.ThemeMaterial,expected);
    assert.ok(hooks.every(item=>item.body.ChangedFields.includes('ThemeMaterial')));
    assert.ok(hooks.every(item=>!Object.hasOwn(item.body,'ThemeMaterial')));
  }
});

test('材质不接受任意CSS、复杂值或未知枚举，失败前不写库不运行Hook', () => {
  for (const input of ['blur(12px)', 'url(https://bad.example/a)', '<style>', 'true', true, 0, 1, [], {}, ['Glass'], {toString(){return 'Glass';}}, 'Glass\u0000']) {
    const {result,writes,hooks,refreshes} = run({ThemeMaterial:input});
    assert.equal(result.Code,0,String(input));
    assert.deepEqual(writes,[]);assert.deepEqual(hooks,[]);assert.deepEqual(refreshes,[]);
  }
});

test('匿名材质写入仍被拒绝，相同偏好幂等，省略字段保留旧个人值', () => {
  assert.equal(run({ThemeMaterial:'Glass'},{}).result.Code,1001);
  const unchanged=run({ThemeMaterial:'gLaSs'},{Id:'signed-user',ThemeMaterial:'Glass'});
  assert.equal(unchanged.result.Changed,false);assert.deepEqual(unchanged.writes,[]);
  const omitted=run({ThemeMode:'dark'},{Id:'signed-user',ThemeMaterial:'Liquid'});
  assert.equal(omitted.result.Code,1);assert.equal(Object.hasOwn(omitted.writes[0].model,'ThemeMaterial'),false);
  const reset=run({ThemeMaterial:null},{Id:'signed-user',ThemeMaterial:'Liquid'});
  assert.equal(reset.writes[0].model.ThemeMaterial,'System');
});

test('材质保存继续尊重租户Hook、数据库与登录缓存刷新失败，不虚报成功', () => {
  const blocked=run({ThemeMaterial:'Glass'},{Id:'signed-user'},{hook:{Code:0,Msg:'blocked'}});
  assert.equal(blocked.result.Code,0);assert.deepEqual(blocked.writes,[]);
  assert.equal(run({ThemeMaterial:'Glass'},undefined,{save:{Code:0,Msg:'failed'}}).result.Code,0);
  assert.equal(run({ThemeMaterial:'Glass'},undefined,{refresh:{Code:0,Msg:'refresh failed'}}).result.Code,0);
});
