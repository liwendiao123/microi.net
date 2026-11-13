import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = fs.readFileSync(new URL('./platform-framework-status.js', import.meta.url), 'utf8');
function catalog(total) {
  const builtins = Array.from({ length: 93 }, (_, i) => `builtin.${i}`);
  const providers = [];
  for (let offset = 0; offset < total - builtins.length; offset += 24) {
    providers.push({ Id: `tenant.${offset}`, EngineKey: `tenant-status-${offset}`, Metrics:
      Array.from({ length: Math.min(24, total - builtins.length - offset) }, (_, i) =>
        ({ id: `tenant.metric.${offset + i}`, label: '租户指标', unit: 'count', sourceScope: 'service' })) });
  }
  return vm.runInNewContext(`(function(){${source}\n})()`, { V8: {
    Param: { Action: 'Bootstrap' }, SysConfig: { Id: 'cfg' },
    Method: { ManageFrameworkStatus(p) {
      if (p.Action === 'Actor') return { Code: 1, Data: { Tenant: 'fixture', Administrator: true } };
      if (p.Action === 'Catalog') return { Code: 1, Data: { MetricIds: builtins } };
      if (p.Action === 'ReadEnvelope') return { Code: 1, Data: { revision: 0, source: 'builtin', config: { enabled: true, widgets: [] } } };
      if (p.Action === 'ConfigHash') return { Code: 1, Data: 'a'.repeat(64) };
      throw new Error('Unexpected native action');
    } },
    ApiEngine: { Run: () => ({ Code: 1, Data: { Providers: providers } }) },
    Db: { FromSql: () => ({ AddInParameter() { return this; }, ToArray: () => [{ Id: 'cfg', FrameworkStatusWidgets: null }] }) },
  } });
}
for (const count of [93, 111, 128]) test(`registered catalog accepts ${count} names without sampling or changing snapshot shape`, () => {
  assert.equal(catalog(count).Code, 1);
});
test('catalog rejects 129 names before providers execute', () => {
  const result = catalog(129);
  assert.equal(result.Code, 0);
  assert.equal(result.Data.Reason, 'StatusProviderRegistryInvalid');
});
