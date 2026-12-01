import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { configureOfficialPackageChangeLogs, officialPackageChangeLogDefinitions } from './configure-official-package-changelogs.mjs';

test('发行预检在最低版本漂移时保留原包字节', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-package-log-preflight-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const name = 'app.microi.saas-engine.json';
  const file = path.join(root, name);
  fs.copyFileSync(new URL(name, import.meta.url), file);
  const check = () => configureOfficialPackageChangeLogs(root, { fileNames: [name], checkOnly: true });
  assert.doesNotThrow(check);
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  pkg.PackageInfo.ServerMinVersion = '1.0.0';
  const edited = JSON.stringify(pkg, null, 2) + '\n';
  fs.writeFileSync(file, edited);
  assert.throws(check, /最低要求/);
  assert.equal(fs.readFileSync(file, 'utf8'), edited);
});

test('completed presentation and management releases regenerate exact current logs without changing package resources', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-current-release-log-'));
  const names = ['form-engine', 'store', 'saas-engine', 'sys_user', 'sys-config', 'message-notification', 'sys-log']
    .map(name => `app.microi.${name}.json`);
  const original = new Map();
  try {
    for (const name of names) {
      const model = JSON.parse(fs.readFileSync(new URL(name, import.meta.url), 'utf8'));
      original.set(name, model);
      const release = officialPackageChangeLogDefinitions[name];
      assert.deepEqual(model.PackageInfo.ChangeLog, {
        Version: release.version, Title: release.title, ChangeType: release.changeType,
        Content: release.content, ReleaseTime: release.releaseTime,
      });
      assert.equal(model.PackageInfo.ChangeHistory.split(/\r?\n/)[0],
        `${release.releaseTime.slice(0, 10)} ${release.version} ${release.content}`);
      fs.writeFileSync(path.join(root, name), JSON.stringify(model));
    }
    for (let run = 0; run < 2; run++) {
      configureOfficialPackageChangeLogs(root, { fileNames: names });
      for (const name of names) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')), original.get(name),
        `${name}: logs, history and all existing buttons/Tabs/ApiReplace/resources must be idempotent`);
    }
  } finally { fs.rmSync(root, { recursive: true }); }
});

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

test('the three completed mother releases advance their logs once, preserve all previous Chinese history, and reject version rollback', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-mother-release-log-'));
  try {
    for (const name of ['form-engine', 'sys_user', 'saas-engine'].map(name => `app.microi.${name}.json`)) {
      const current = JSON.parse(fs.readFileSync(new URL(name, import.meta.url), 'utf8'));
      const release = officialPackageChangeLogDefinitions[name];
      const earlier = structuredClone(current);
      const history = current.PackageInfo.ChangeHistory.split(/\r?\n/).slice(1).join('\n');
      const previousVersion = /^\S+ (v[\d.]+) /.exec(history)?.[1];
      assert.ok(previousVersion, `${name}: prior release history must exist`);
      earlier.PackageInfo.Version = previousVersion; earlier.PackageInfo.ChangeHistory = history;
      delete earlier.PackageInfo.ChangeLog;
      const file = path.join(root, name); fs.writeFileSync(file, JSON.stringify(earlier));
      configureOfficialPackageChangeLogs(root, { fileNames: [name] });
      const updated = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.equal(updated.PackageInfo.ChangeHistory,
        `${release.releaseTime.slice(0, 10)} ${release.version} ${release.content}\n${history}`);
      assert.deepEqual(updated, current, `${name}: only the completed current release log may be restored`);
      const higher = structuredClone(current); higher.PackageInfo.Version = 'v999.0.0';
      const higherBytes = JSON.stringify(higher); fs.writeFileSync(file, higherBytes);
      assert.throws(() => configureOfficialPackageChangeLogs(root, { fileNames: [name] }), /高于日志生成器定义/);
      assert.equal(fs.readFileSync(file, 'utf8'), higherBytes, '拒绝回退时不得改写候选正文');
    }
  } finally { fs.rmSync(root, { recursive: true }); }
});

test('the form engine release declares the required API and PC versions for physical table import', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-form-min-version-'));
  try {
    fs.writeFileSync(path.join(root, 'app.microi.form-engine.json'), JSON.stringify({ PackageInfo: { Version: 'v7.7.8' }, DataSets: [] }));
    configureOfficialPackageChangeLogs(root, { fileNames: ['app.microi.form-engine.json'] });
    const info = JSON.parse(fs.readFileSync(path.join(root, 'app.microi.form-engine.json'), 'utf8')).PackageInfo;
    assert.equal(info.ServerMinVersion, 'v9.2.6'); assert.equal(info.ClientMinVersion, 'v9.2.5');
    assert.equal(info.ChangeLog.Version, info.Version);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
