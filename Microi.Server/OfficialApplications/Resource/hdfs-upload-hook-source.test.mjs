import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { synchronizeHdfsUploadHookSource } from './configure-hdfs-upload-compatibility-resource.mjs';
import { applyOfficialNotice } from './official-api-engine-notice.mjs';

const source = fs.readFileSync(new URL('platform-hdfs-upload-hook.js', import.meta.url), 'utf8');
const official = JSON.parse(fs.readFileSync(new URL('app.microi.sys-config.json', import.meta.url), 'utf8'));
const key = 'platform-hdfs-upload-hook';

test('new-install Hook source projection preserves routes, permissions, tenant policy and all other content', () => {
  const input = structuredClone(official), original = structuredClone(input);
  const row = input.SysApiEngines.find(x => x.ApiEngineKey === key);
  row.FutureMetadata = { retained: true }; row.ApiV8Code = 'old example'; row.Version = 'v1.0.6';
  const expected = structuredClone(input), result = synchronizeHdfsUploadHookSource(input, source);
  const projected = result.SysApiEngines.find(x => x.ApiEngineKey === key);
  const policy = input.ResourcePolicies.ApiEngines[key];
  assert.equal(projected.ApiV8Code, applyOfficialNotice(source, { appName: input.PackageInfo.Name, key, policy }));
  assert.equal(projected.Version, source.match(/Version:\s*(v\d+\.\d+\.\d+)/)[1]);
  assert.match(projected.ApiV8Code, /JSON\.parse\(JSON\.stringify\(V8\.Param\.Result\)\)/);
  expected.SysApiEngines.find(x => x.ApiEngineKey === key).ApiV8Code = projected.ApiV8Code;
  expected.SysApiEngines.find(x => x.ApiEngineKey === key).Version = projected.Version;
  assert.deepEqual(result, expected);
  assert.equal(original.PackageInfo.Version, result.PackageInfo.Version);
  assert.deepEqual(synchronizeHdfsUploadHookSource(result, source), result);
});

test('source projection refuses missing, duplicate or managed Hook definitions', () => {
  for (const mutate of [
    p => { p.SysApiEngines = p.SysApiEngines.filter(x => x.ApiEngineKey !== key); },
    p => p.SysApiEngines.push(structuredClone(p.SysApiEngines.find(x => x.ApiEngineKey === key))),
    p => { p.ResourcePolicies.ApiEngines[key].UpgradePolicy = 'Managed'; },
  ]) { const input = structuredClone(official); mutate(input); assert.throws(() => synchronizeHdfsUploadHookSource(input, source)); }
});
