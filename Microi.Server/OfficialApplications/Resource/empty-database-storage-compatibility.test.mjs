import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { configureEmptyDatabaseStorageCompatibility } from './configure-empty-database-storage-compatibility.mjs';

const pkg = JSON.parse(readFileSync(new URL('./app.microi.saas-engine.json', import.meta.url), 'utf8'));
const current = pkg.SysApiEngines.find(engine => engine.ApiEngineKey === 'admin_build_sanitized_empty_database').ApiV8Code;
const candidate = configureEmptyDatabaseStorageCompatibility(current);

test('storage compatibility only prefixes the temporary database sanitation input', () => {
  let prepared, query;
  const execute = new Function('V8', 'DateNow', candidate);
  const V8 = { CurrentUser: { Id: 'admin', Level: 9999 }, OsClient: 'iTdos',
    Param: { _BackgroundTaskId: 'fixture' }, Method: {
      PrepareEmptyDatabaseRelease(param) { prepared = param; return { Code: 1, Data: {} }; },
      ApplyEmptyDatabaseSanitization() {}, PublishEmptyDatabaseRelease() {}, CleanupEmptyDatabaseRelease() {},
      AddSysLog() {}, UpdateBackgroundTask() {},
    }, Db: { FromSql(sql) {
      query = sql;
      return { ToArray: () => [{ TABLE_NAME: 'mci_ai_gpu_claim' }] };
    } }, ApiEngine: { Run: () => ({ Code: 1, Data: { Sql: 'DELETE FROM `runtime_log`;' } }) } };
  assert.equal(execute(V8, () => '2026-11-17 12:00:00').Code, 1);
  assert.match(query, /^SELECT TABLE_NAME FROM information_schema\.tables/);
  assert.equal(prepared.SanitizationSql, 'ALTER TABLE `mci_ai_gpu_claim` ROW_FORMAT=DEFAULT;\nDELETE FROM `runtime_log`;');
  assert.doesNotMatch(prepared.SanitizationSql, /\bitdos[.`]/i);
});

test('same storage candidate is idempotent and unknown worker versions fail closed', () => {
  assert.equal(configureEmptyDatabaseStorageCompatibility(candidate), candidate);
  assert.throws(() => configureEmptyDatabaseStorageCompatibility('Version: v7.0.0'));
});
