import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { officialPackageChangeLogDefinitions } from './configure-official-package-changelogs.mjs';
import { compareSemanticVersions } from './application-store-replica-sync.mjs';

const resourceRoot = path.dirname(fileURLToPath(import.meta.url));
const packageModel = JSON.parse(fs.readFileSync(
  path.join(resourceRoot, 'app.microi.module-engine.json'),
  'utf8',
));

test('module engine package advertises the NotShowFields runtime contract', () => {
  const packageInfo = packageModel.PackageInfo;
  const release = officialPackageChangeLogDefinitions['app.microi.module-engine.json'];
  assert.equal(packageInfo.Version, release.version);
  assert.ok(compareSemanticVersions(packageInfo.Version, 'v8.4.8') >= 0);
  assert.equal(packageInfo.ChangeLog.Version, packageInfo.Version);
  assert.equal(packageInfo.ChangeLog.ChangeType, release.changeType);
  assert.match(String(packageInfo.ChangeHistory), /v7\.6\.2[^\n]*NotShowFields/);
  assert.ok(packageInfo.RequiredPlatformCapabilities.includes(
    'ClientFeature:NotShowFieldsNullSafeV1',
  ));
  assert.ok(packageInfo.RequiredPlatformCapabilities.includes(
    'ServerFeature:SysMenuNotShowFieldsNormalizationV1',
  ));
});
