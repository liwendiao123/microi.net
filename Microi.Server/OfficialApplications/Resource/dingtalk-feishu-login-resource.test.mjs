import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { reconcileDingTalkFeishuLogin } from './configure-dingtalk-feishu-login-resource.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(`./app.microi.${name}.json`, import.meta.url), 'utf8'));
const bindingKey = 'platform-external-login-binding';
const source = fs.readFileSync(new URL(`./${bindingKey}.js`, import.meta.url), 'utf8');
const providers = ['DingTalk', 'Feishu'];
const fields = ['DingTalkLoginEnabled', 'DingTalkAppKey', 'DisableLoginDingTalk',
  'FeishuLoginEnabled', 'FeishuAppId', 'DisableLoginFeishu'];
const isConfig = name => name.toLowerCase() === 'sys_config';

test('系统设置和 SaaS 包完整交付六项公开配置，重复生成保持原字节含义', () => {
  const sys = read('sys-config');
  const saas = read('saas-engine');
  const binding = saas.SysApiEngines.find(row => row.ApiEngineKey === bindingKey);
  assert.equal(binding.ApiV8Code, source);
  assert.equal(binding.Version, 'v1.2.1');
  assert.equal(binding.StopHttp, 1);
  assert.equal(binding.AllowAnonymous, 0);
  assert.equal(binding.Lock, 1);
  assert.equal(saas.ResourcePolicies.ApiEngines[bindingKey].UpgradePolicy, 'Managed');
  assert.ok(!sys.SysApiEngines.some(row => row.ApiEngineKey === bindingKey));

  for (const pkg of [sys, saas]) {
    const table = pkg.DiyTables.find(row => isConfig(row.Name));
    for (const name of fields) {
      const matches = pkg.DiyFields.filter(row => row.TableId === table.Id && row.Name === name);
      assert.equal(matches.length, 1, name);
      assert.equal(matches[0].Visible, 1);
      assert.equal(matches[0].AppVisible, 1);
      assert.equal(matches[0].FormWidth, undefined);
      const cols = pkg.PhysicalColumns.filter(row => isConfig(row.TABLE_NAME) && row.COLUMN_NAME === name);
      assert.equal(cols.length, 1, name);
      assert.equal(cols[0].IS_NULLABLE, 'YES');
      const ddl = pkg.DDLStatements.find(row => isConfig(row.TableName) && /^CREATE TABLE/i.test(row.DDL));
      assert.ok(ddl.DDL.includes('`' + name + '`'));
    }
    const model = reconcileDingTalkFeishuLogin(pkg, { ...sys, SysApiEngines: [binding] }, '2026-12-07 13:00:00');
    assert.equal(model.changed, false);
    assert.ok(!pkg.DataSets.some(row => isConfig(row.TableName) && row.Rows?.some(data => fields.some(name => data[name]))));
    assert.ok(!pkg.DataSets.some(row => row.TableName.toLowerCase() === 'mci_user_external_identity' && row.Rows?.length));
  }

  const settings = saas.DataSets.find(row => row.TableName.toLowerCase() === 'mci_system_setting');
  assert.equal(settings.ConflictPolicy, 'InsertIfMissing');
  for (const provider of providers) {
    const templates = settings.Rows.filter(row => row.ConfigKey === `Login.${provider}.ClientSecret`);
    assert.equal(templates.length, 1);
    assert.equal(templates[0].ConfigValue, '');
    assert.equal(templates[0].IsSecret, 1);
    assert.equal(templates[0].IsPublic, 0);
    assert.equal(templates[0].IsEnabled, 0);
  }
});

test('钉钉和飞书复用可信主体绑定、拒绝抢绑与未绑定登录', () => {
  const run = (action, provider, { trusted = true, occupied = false } = {}) => {
    const writes = [], reads = [];
    const result = vm.runInNewContext(`(function(){${source}\n})()`, { DateNow: () => '2026-12-07 13:00:00', V8: {
      Param: { Action: action, ProviderKey: provider, ProviderSubject: 'app-scoped-digest', TrustedUserId: 'local-user' },
      Method: { RequireManagedProtocolContext: () => ({ Code: trusted ? 1 : 0 }), NewGuid: () => 'fixture-binding' },
      ApiEngine: { Run: () => ({ Code: 1 }) },
      FormEngine: {
        GetFormData(table, query) {
          reads.push({ table, query });
          if (table === 'sys_user') return { Code: 1, Data: { Id: 'local-user' } };
          return occupied ? { Code: 1, Data: { Id: 'owned', BoundUserId: 'other-user' } } : { Code: 2 };
        },
        AddFormData(table, row) {
          writes.push({ table, row });
          return { Code: 1 };
        },
      },
    } });
    return { result, writes, reads };
  };
  for (const provider of providers) {
    const rejected = run('Bind', provider, { trusted: false });
    assert.equal(rejected.result.Code, 0);
    assert.equal(rejected.reads.length, 0);
    assert.equal(run('Bind', provider, { occupied: true }).writes.length, 0);
    const accepted = run('Bind', provider);
    assert.equal(accepted.result.Code, 1);
    assert.equal(accepted.writes[0].row.ProviderKey, provider);
    assert.equal(accepted.writes[0].row.BoundUserId, 'local-user');
    const unbound = run('Resolve', provider);
    assert.equal(unbound.result.Code, 2);
    assert.equal(unbound.writes.length, 0);
    assert.deepEqual(Array.from(unbound.reads[0].query._Where[0]), ['ProviderKey', '=', provider]);
  }
});
