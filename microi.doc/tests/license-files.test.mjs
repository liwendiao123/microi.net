import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { licenseRecordStatus, toLicenseUtc, downloadLicenseContent } from '../docs/.vitepress/theme/utils/license-files.js';

test('only confirmed unlimited paid accounts can choose a permanent runtime license', async () => {
  const { canChoosePermanentLicense, formatLicenseExpiration, permanentLicenseExpiration } = await import('../docs/.vitepress/theme/utils/license-files.js');
  for (const ProductType of ['Personal', 'Enterprise']) {
    const unlimited = { CanGenerate: true, ProductType, LicenseExpirationDate: '' };
    assert.equal(canChoosePermanentLicense(unlimited), true);
    assert.equal(canChoosePermanentLicense({ ...unlimited, LicenseExpirationDate: '2036-11-21 00:00:00' }), false);
    assert.equal(canChoosePermanentLicense({ ...unlimited, LicenseExpirationDate: undefined }), false);
    assert.equal(canChoosePermanentLicense({ ...unlimited, CanGenerate: false }), false);
  }
  assert.equal(canChoosePermanentLicense({ CanGenerate: true, ProductType: 'OpenSource', LicenseExpirationDate: '' }), false);
  assert.equal(formatLicenseExpiration(permanentLicenseExpiration), '永久有效');
  assert.equal(formatLicenseExpiration('2036-11-21 00:00:00'), '2036-11-21 00:00:00');
});

test('license dates preserve an instant as UTC and invalid dates fail closed', () => {
  assert.equal(toLicenseUtc(''), null);
  assert.equal(toLicenseUtc('2026-11-17T15:00:00+08:00'), '2026-11-17T07:00:00.000Z');
  assert.throws(() => toLicenseUtc('invalid'));
  const now = Date.parse('2026-11-17T00:00:00Z');
  assert.equal(licenseRecordStatus({ Status: 'Issued', ExpirationDate: '2026-11-17 01:00:00' }, now), '已授权');
  for (const ExpirationDate of ['', 'broken', '2026-11-17 00:00:00']) assert.equal(licenseRecordStatus({ Status: 'Issued', ExpirationDate }, now), '已到期');
  assert.equal(licenseRecordStatus({ Status: 'Issued', Revoked: 1 }, now), '已撤销');
});

test('download uses exact signed bytes, a fixed filename and revokes its object URL', async () => {
  const calls = [];
  const browser = {
    URL: { createObjectURL(blob) { calls.push(blob); return 'blob:license'; }, revokeObjectURL(url) { calls.push(url); } },
    document: { createElement() { return { click() { calls.push(this.download); }, remove() { calls.push('removed'); } }; }, body: { appendChild() {} } },
    setTimeout(callback) { callback(); },
  };
  const content = '{"LicenseData":"signed bytes","Signature":"signature"}';
  downloadLicenseContent(content, browser);
  assert.equal(await calls[0].text(), content);
  assert.deepEqual(calls.slice(1), ['microi.net.lic', 'removed', 'blob:license']);
  assert.throws(() => downloadLicenseContent('', browser));
});

test('file page has server-controlled menu, password cleanup and an explicit upload handoff', () => {
  const profile = fs.readFileSync(new URL('../docs/.vitepress/theme/components/ProfilePage.vue', import.meta.url), 'utf8');
  const component = fs.readFileSync(new URL('../docs/.vitepress/theme/components/ProfileLicenseFiles.vue', import.meta.url), 'utf8');
  assert.ok(profile.includes("licenseFileAccess.value.CanGenerate ? [{ key: 'license-files'"));
  assert.ok(profile.includes("{ Action: 'Capabilities' }"));
  assert.ok(profile.includes("credentials: 'omit'"));
  assert.ok(component.includes('Account: props.capabilities.Account'));
  assert.ok(component.includes("password.value = ''"));
  assert.ok(component.includes("Action: 'Download', RecordId: record.Id"));
  assert.ok(component.includes('客户服务器'));
  assert.ok(component.includes("if (!alive) return"));
  assert.ok(!component.includes('localStorage'));
});
