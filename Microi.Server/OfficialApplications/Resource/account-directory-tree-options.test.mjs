import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {validateOfficialLeftTreeOptionsPackage} from './configure-official-left-tree-resource.mjs';

const source = name => fs.readFileSync(new URL(name, import.meta.url), 'utf8');
const init = source('./sys_user.left-tree-init.js');
const options = source('./platform-account-directory-tree-options.js');
const plain = value => JSON.parse(JSON.stringify(value));
function runOptions(hook, user = { Id: 'current' }) {
  return plain(vm.runInNewContext(`(function(){${options}\n})()`, { V8: { CurrentUser: user, ApiEngine: { Run: () => hook } } }));
}
async function runTree(rows, config = {}, form = {}) {
  const requests = [];
  const V8 = { Form: form, ApiEngine: { Run: async key => { assert.equal(key, 'platform-account-directory-tree-options'); return { Code: 1, Data: config }; } },
    FormEngine: {
      GetTableTree: async () => ({ Code: 1, Data: [{ Id: 'parent', _HasChild: true }], DataCount: 1 }),
      GetTableData: async (key, query) => {
        requests.push(plain(query));
        assert.equal(key, 'sys_dept');
        return { Code: 1, Data: rows.slice((query._PageIndex - 1) * 100, query._PageIndex * 100), DataCount: rows.length };
      }
    }
  };
  await vm.runInNewContext(`(async function(){${init}\n})()`, { V8 });
  return { result: plain(V8.Result), requests };
}
test('选项只调用租户Hook，默认空规则；匿名、Hook失败、畸形配置均失败关闭', () => {
  assert.deepEqual(runOptions({ Code: 1 }), { Code: 1, Data: { ExcludedNodeIds: [], IncludeInactive: false } });
  assert.equal(runOptions({ Code: 1 }, null).Code, 1001);
  for (const hook of [{ Code: 0 }, { Code: 1, Data: { ExcludedNodeIds: 'ids' } }, { Code: 1, Data: { ExcludedNodeIds: ['a', 'a'] } },
    { Code: 1, Data: { ExcludedNodeIds: ['../secret'] } }, { Code: 1, Data: { IncludeInactive: 'true' } }]) assert.equal(runOptions(hook).Code, 0);
  assert.deepEqual(runOptions({ Code: 1, Data: { ExcludedNodeIds: ['legacy'], IncludeInactive: true } }).Data, { ExcludedNodeIds: ['legacy'], IncludeInactive: true });
});
test('树接口切换自动懒加载时，从同一授权菜单重建完整部门树', async () => {
  const rows = [
    { Id: 'child', ParentId: 'parent', Name: '质量管理部' },
    { Id: 'parent', ParentId: null, Name: '管理中心' },
    { Id: 'legacy', ParentId: '00000000-0000-0000-0000-000000000000', Name: '旧部门' },
    { Id: 'unlinked', ParentId: 'hidden-parent', Name: '质量部门' }
  ];
  const { result, requests } = await runTree(rows, { ExcludedNodeIds: ['legacy'], IncludeInactive: true }, { inputText: '质量' });
  assert.equal(result.DataCount, 1); assert.equal(result.Data[0].Id, 'parent'); assert.equal(result.Data[0]._Child[0].Id, 'child');
  assert.equal(result.Data[0].AccountDeptScopeIdsJson, '["child","parent"]');
  assert.deepEqual(requests[0]._Where, []); assert.equal(requests[0]._SysMenuId, '03ef7890-35a8-4428-86ba-0622a0f1c0a3');
});
test('超过1000条时逐页读取，根节点分页前纳入后续页的后代', async () => {
  const rows = Array.from({ length: 1001 }, (_, index) => ({ Id: 'dept' + index, ParentId: '', Name: '部门' + index }));
  rows.push({ Id: 'last-child', ParentId: 'dept20', Name: '末页子部门' });
  const { result, requests } = await runTree(rows, {}, { _PageIndex: 2, _PageSize: 20 });
  assert.equal(requests.length, 11); assert.equal(result.DataCount, 1001); assert.equal(result.Data.length, 20); assert.equal(result.Data[0].Id, 'dept20');
  assert.equal(result.Data[0]._Child[0].Id, 'last-child');
  for (const request of requests) {
    assert.equal(request._OrderBy, 'Sort');
    assert.deepEqual(request._OrderBys, { Sort: 'ASC', Id: 'ASC' });
    assert.deepEqual(request._Where, [['State', '=', 1]]);
  }
});
test('重复节点或缺失父级字段时失败，禁止将不可核验的节点提升为根', async () => {
  await assert.rejects(runTree([{ Id: 'same', ParentId: '' }, { Id: 'same', ParentId: '' }]), /结构异常/);
  await assert.rejects(runTree([{ Id: 'parent' }]), /结构异常/);
});

test('存量系统账号包与 SaaS 开通包使用同一部门树脚本', () => {
  for (const name of ['app.microi.sys_user.json', 'app.microi.saas-engine.json']) {
    const model = JSON.parse(source(`./${name}`));
    const rows = model.DataSets.flatMap(set => set.Rows || [])
      .filter(row => row.Id === '01M6Q977R5PJZCCZPN8499P8MN');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].ChushiHDM, init);
  }
});

test('本地与真正发布控制面一致拒绝树扩展的源码、身份、匿名和Hook策略漂移', () => {
  const control = source('./official-resource-api.js');
  const live = new Function('V8', control.slice(0, control.indexOf('var action = text(PARAM.Action)')) + '\nreturn validateAccountDirectoryTreeOptions;')({
    Param: {}, EncryptHelper: { Sha256Hex: value => createHash('sha256').update(value).digest('hex') }
  });
  const original = JSON.parse(source('./app.microi.sys_user.json'));
  for (const validate of [validateOfficialLeftTreeOptionsPackage, live]) {
    assert.equal(validate(original).length, 2);
    for (const mutate of [
      model => model.SysApiEngines.find(row => row.ApiEngineKey === 'platform-account-directory-tree-options').Id = 'forged',
      model => model.SysApiEngines.find(row => row.ApiEngineKey === 'platform-account-directory-tree-options').ApiV8Code += '\nforged();',
      model => model.SysApiEngines.find(row => row.ApiEngineKey === 'platform-account-directory-tree-options').AllowAnonymous = 1,
      model => model.ResourcePolicies.ApiEngines['platform-account-directory-tree-hook'].UpgradePolicy = 'Managed',
      model => model.SysApiEngines = model.SysApiEngines.filter(row => row.ApiEngineKey !== 'platform-account-directory-tree-hook')
    ]) { const model = structuredClone(original); mutate(model); assert.throws(() => validate(model)); }
  }
});
