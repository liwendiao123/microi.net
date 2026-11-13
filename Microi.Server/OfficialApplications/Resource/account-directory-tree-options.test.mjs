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
    FormEngine: { GetTableTree: async (key, query) => { requests.push(plain(query)); assert.equal(key, 'sys_dept'); return { Code: 1, Data: rows.slice((query._PageIndex - 1) * 100, query._PageIndex * 100), DataCount: rows.length }; } } };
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
test('原客户隐藏节点、完整子树、父级搜索与账号范围属性在标准初始化中保留', async () => {
  const rows = [{ Id: 'parent', Name: '管理中心', _Child: [{ Id: 'child', Name: '质量管理部' }] }, { Id: 'legacy', Name: '旧部门' }];
  const { result, requests } = await runTree(rows, { ExcludedNodeIds: ['legacy'], IncludeInactive: true }, { inputText: '质量' });
  assert.equal(result.DataCount, 1); assert.equal(result.Data[0].Id, 'parent'); assert.equal(result.Data[0]._Child[0].Id, 'child');
  assert.equal(result.Data[0].AccountDeptScopeIdsJson, '["child","parent"]');
  assert.deepEqual(requests[0]._Where, []); assert.equal(requests[0]._SysMenuId, '03ef7890-35a8-4428-86ba-0622a0f1c0a3');
});
test('超过100根节点按服务端分页取完整快照，呈现页仍20条且排序保留', async () => {
  const rows = Array.from({ length: 101 }, (_, index) => ({ Id: 'dept' + index, Name: '部门' + index }));
  const { result, requests } = await runTree(rows, {}, { _PageIndex: 2, _PageSize: 20 });
  assert.equal(requests.length, 2); assert.equal(result.DataCount, 101); assert.equal(result.Data.length, 20); assert.equal(result.Data[0].Id, 'dept20');
  for (const request of requests) { assert.equal(request._OrderBy, 'Sort'); assert.deepEqual(request._Where, [['State', '=', 1]]); }
});
test('重复节点与未加载的后代拒绝，失败不会被伪装成空树', async () => {
  await assert.rejects(runTree([{ Id: 'same' }, { Id: 'same' }]), /结构异常/);
  await assert.rejects(runTree([{ Id: 'parent', _HasChild: true }]), /未完整加载/);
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
