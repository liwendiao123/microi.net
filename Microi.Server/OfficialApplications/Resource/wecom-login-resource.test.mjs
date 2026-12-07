import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { configureWeComLoginPackages, wecomFieldNames } from './configure-wecom-login-resource.mjs';
import { externalBindingVersion } from './configure-microi-login-resource.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(`./app.microi.${name}.json`, import.meta.url), 'utf8'));
const source = fs.readFileSync(new URL('./platform-external-login-binding.js', import.meta.url), 'utf8');

function runBinding(param, { trusted = true, existing = null } = {}) {
  const writes = [], reads = [];
  const result = vm.runInNewContext(`(function(){${source}\n})()`, {
    DateNow: () => '2026-11-17 14:00:00',
    V8: {
      Param: param, CurrentUser: { Id: 'local-user' },
      Method: { RequireManagedProtocolContext: () => ({ Code: trusted ? 1 : 0 }), NewGuid: () => 'binding-id' },
      ApiEngine: { Run: () => ({ Code: 1 }) },
      FormEngine: {
        GetTableData: () => ({ Code: 1, Data: [] }),
        GetFormData(table, query) {
          reads.push({ table, query });
          if (table === 'sys_user') return { Code: 1, Data: { Id: 'local-user' } };
          return existing ? { Code: 1, Data: existing } : { Code: 2 };
        },
        AddFormData(table, form) { writes.push({ table, form }); return { Code: 1 }; },
        UptFormData(table, form) { writes.push({ table, form }); return { Code: 1 }; },
      },
    },
  });
  return { result, writes, reads };
}

test('企业微信只允许可信协议绑定本人，并阻止外部主体抢绑', () => {
  const request = { Action: 'Bind', ProviderKey: 'WeCom', ProviderSubject: 'ww-company:member', TrustedUserId: 'local-user' };
  const accepted = runBinding(request);
  assert.equal(accepted.result.Code, 1);
  assert.equal(accepted.writes[0].form.ProviderKey, 'WeCom');
  assert.equal(accepted.writes[0].form.ProviderSubject, 'ww-company:member');
  assert.equal(accepted.writes[0].form.BoundUserId, 'local-user');
  const untrusted = runBinding(request, { trusted: false });
  assert.equal(untrusted.result.Code, 0);
  assert.equal(untrusted.reads.length, 0);
  const occupied = runBinding(request, { existing: { Id: 'owned', BoundUserId: 'other-user' } });
  assert.equal(occupied.result.Code, 0);
  assert.equal(occupied.writes.length, 0);
});

test('未绑定企业微信登录不创建账号，企业间同名成员按不同主体查找', () => {
  for (const subject of ['ww-company:member', 'ww-other:member']) {
    const attempt = runBinding({ Action: 'Resolve', ProviderKey: 'WeCom', ProviderSubject: subject });
    assert.equal(attempt.result.Code, 2);
    assert.equal(attempt.writes.length, 0);
    assert.deepEqual(Array.from(attempt.reads[0].query._Where[0]), ['ProviderKey', '=', 'WeCom']);
    assert.deepEqual(Array.from(attempt.reads[0].query._Where[1]), ['ProviderSubject', '=', subject]);
  }
  assert.equal(runBinding({ Action: 'Resolve', ProviderKey: 'Attacker', ProviderSubject: 'member' }).result.Code, 0);
});

test('系统设置与 SaaS 包交付公开配置和禁用的空 Secret，不分发真实企业与绑定', () => {
  for (const name of ['sys-config', 'saas-engine']) {
    const pkg = read(name);
    const table = pkg.DiyTables.find(item => item.Name.toLowerCase() === 'sys_config');
    for (const fieldName of wecomFieldNames) {
      const fields = pkg.DiyFields.filter(item => item.TableId === table.Id && item.Name === fieldName);
      assert.equal(fields.length, 1, `${name}:${fieldName}`);
      assert.equal(fields[0].Visible, 1);
      assert.equal(fields[0].AppVisible, 1);
      assert.equal(fields[0].FormWidth, undefined);
      const column = pkg.PhysicalColumns.filter(item => item.TABLE_NAME.toLowerCase() === 'sys_config' && item.COLUMN_NAME === fieldName);
      assert.equal(column.length, 1);
      assert.equal(column[0].IS_NULLABLE, 'YES');
      assert.equal(column[0].COLUMN_DEFAULT, null);
      assert.ok(pkg.DDLStatements.some(item => item.TableName.toLowerCase() === 'sys_config' && item.DDL.includes(`\`${fieldName}\``)));
    }
    const rows = pkg.DataSets.filter(item => item.TableName.toLowerCase() === 'sys_config').flatMap(item => item.Rows || []);
    assert.ok(rows.every(item => !item.WeComCorpId && !item.WeComAgentId));
    assert.ok(!pkg.DataSets.some(item => item.TableName.toLowerCase() === 'mci_user_external_identity' && item.Rows?.length));
  }
  const pkg = read('saas-engine');
  const settings = pkg.DataSets.find(item => item.TableName.toLowerCase() === 'mci_system_setting');
  assert.equal(settings.ConflictPolicy, 'InsertIfMissing');
  const template = settings.Rows.find(item => item.ConfigKey === 'Login.WeCom.ClientSecret');
  assert.equal(template.ConfigValue, '');
  assert.equal(template.IsSecret, 1);
  assert.equal(template.IsEnabled, 0);
  assert.equal(template.IsPublic, 0);
  const binding = pkg.SysApiEngines.find(item => item.ApiEngineKey === 'platform-external-login-binding');
  assert.equal(binding.ApiV8Code.trim(), source.trim());
  assert.equal(binding.Version, externalBindingVersion(source));
  assert.equal(binding.StopHttp, 1);
  assert.equal(pkg.ResourcePolicies.ApiEngines[binding.ApiEngineKey].UpgradePolicy, 'Managed');
});

test('企业微信资源重复生成不升版、不改租户 Secret 或其它并行资源', () => {
  const models = new Map(['sys-config', 'saas-engine'].map(name => [name, read(name)]));
  models.get('sys-config').UnrelatedWork = 'keep';
  const settings = models.get('saas-engine').DataSets.find(item => item.TableName.toLowerCase() === 'mci_system_setting');
  const secret = settings.Rows.find(item => item.ConfigKey === 'Login.WeCom.ClientSecret');
  secret.IsEnabled = 1;
  secret.ConfigValue = 'existing-fixture-value';
  configureWeComLoginPackages(models, source);
  const first = JSON.stringify([...models]);
  configureWeComLoginPackages(models, source);
  assert.equal(JSON.stringify([...models]), first);
  assert.equal(secret.ConfigValue, 'existing-fixture-value');
  assert.equal(secret.IsEnabled, 1);
  assert.equal(models.get('sys-config').UnrelatedWork, 'keep');
});
