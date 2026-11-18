import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { configureSelectedResourceProjection, selectedProjectionHelpers } from './configure-selected-resource-projection.mjs';
const allowed = ['app.microi.ai-engine.json', 'app.microi.saas-engine.json'];
const run = new Function('PARAM', 'officialApplicationResourceNames', 'asArray', 'text', 'projections',
  selectedProjectionHelpers + '; return { names: requiredProjectionResources(String(PARAM.ProjectionScope || "")), rows: selectPublishedProjections(projections) };');
const projection = key => ({ Engine: { ApiEngineKey: key }, Policy: 'Managed' });
function invoke(param, rows = [projection('selected'), projection('parallel-work')]) {
  return run(param, allowed, value => value || [], value => String(value ?? ''), rows);
}

test('default and system-log scopes retain their previous complete selection', () => {
  assert.equal(invoke({}).rows.length, 2);
  assert.deepEqual(invoke({}).names, allowed);
  assert.deepEqual(invoke({ ProjectionScope: 'SystemLog' }).names, ['app.microi.sys-log.json']);
});

test('selected scope cannot include unpublished packages, missing keys, duplicate identities or unknown owners', () => {
  const valid = { ProjectionScope: 'Selected', Resources: [{ Name: allowed[0] }], ApiEngineKeys: ['selected'] };
  const result = invoke(valid);
  assert.deepEqual(result.rows.map(row => row.Engine.ApiEngineKey), ['selected']);
  assert.deepEqual(result.names, [allowed[0]]);
  assert.throws(() => invoke({ ...valid, Resources: [{ Name: 'untrusted.json' }] }));
  assert.throws(() => invoke({ ...valid, ApiEngineKeys: [] }));
  assert.throws(() => invoke({ ...valid, ApiEngineKeys: ['selected', 'SELECTED'] }));
  assert.throws(() => invoke({ ...valid, ApiEngineKeys: ['unknown'] }));
  assert.throws(() => invoke(valid, [projection('selected'), projection('selected')]));
});

test('transformation preserves package SHA validation, ownership and transaction verification', () => {
  const source = readFileSync(new URL('./official-resource-api.js', import.meta.url), 'utf8');
  const candidate = configureSelectedResourceProjection(source);
  assert.equal(configureSelectedResourceProjection(candidate), candidate);
  assert.match(candidate, /actualSha !== item\.ExpectedSha256/);
  assert.match(candidate, /liveManagedEngineEquals/);
  assert.match(candidate, /projections = selectPublishedProjections\(projections\)/);
});
