import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { configureOfficialPackageChangeLogs, officialPackageChangeLogDefinitions } from './configure-official-package-changelogs.mjs';

test('final observability log remains reproducible from its mother source and retains history and business content', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-changelog-'));
  try {
    const input = { PackageInfo: { Version: 'v8.8.2', ChangeHistory: [{ Version: 'v8.8.2', Description: '保留历史' }] },
      SysApiEngines: [{ ApiEngineKey: 'kept', ApiV8Code: 'return 1;' }], DataSets: [{ Data: [{ Keep: true }] }], ApplicationBundles: [{ VersionNo: 'v2.0.43' }] };
    for (const name of ['app.microi.sys-log.json', 'system-observability-package-source.json']) fs.writeFileSync(path.join(root, name), JSON.stringify(input));
    const summaries = configureOfficialPackageChangeLogs(root, { fileNames: ['app.microi.sys-log.json'] });
    const packageModel = JSON.parse(fs.readFileSync(path.join(root, summaries[0].fileName), 'utf8'));
    const source = JSON.parse(fs.readFileSync(path.join(root, 'system-observability-package-source.json'), 'utf8'));
    assert.deepEqual(source, packageModel);
    assert.equal(source.PackageInfo.Version, officialPackageChangeLogDefinitions['app.microi.sys-log.json'].version);
    assert.deepEqual(source.PackageInfo.ChangeHistory[1], input.PackageInfo.ChangeHistory[0]);
    for (const key of ['SysApiEngines', 'DataSets', 'ApplicationBundles']) assert.deepEqual(source[key], input[key]);
    configureOfficialPackageChangeLogs(root, { fileNames: ['app.microi.sys-log.json'] });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'system-observability-package-source.json'), 'utf8')), source);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('form event and request-hash metadata declares the real required API and PC framework versions', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-form-min-version-'));
  try {
    fs.writeFileSync(path.join(root, 'app.microi.form-engine.json'), JSON.stringify({ PackageInfo: { Version: 'v7.7.8' }, DataSets: [] }));
    configureOfficialPackageChangeLogs(root, { fileNames: ['app.microi.form-engine.json'] });
    const info = JSON.parse(fs.readFileSync(path.join(root, 'app.microi.form-engine.json'), 'utf8')).PackageInfo;
    assert.equal(info.ServerMinVersion, '8.9.3'); assert.equal(info.ClientMinVersion, '8.9.3');
    assert.equal(info.ChangeLog.Version, info.Version);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
