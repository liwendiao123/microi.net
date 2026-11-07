import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const packageModel = JSON.parse(await readFile(new URL('./app.microi.saas-engine.json', import.meta.url), 'utf8'));
const versionAtLeast = (actual, minimum) => {
  const left = String(actual || '').replace(/^v/i, '').split('.').map(value => Number.parseInt(value, 10) || 0);
  const right = String(minimum || '').replace(/^v/i, '').split('.').map(value => Number.parseInt(value, 10) || 0);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    if ((left[index] || 0) !== (right[index] || 0)) return (left[index] || 0) > (right[index] || 0);
  }
  return true;
};
const table = packageModel.DiyTables.find(item => String(item.Name || '').toLowerCase() === 'sys_user');
const names = ['ThemeColor', 'ThemeMode', 'MenuChildExpandMode'];
const fields = names.map(name => packageModel.DiyFields.find(item => item.TableId === table.Id && item.Name === name));

test('SaaS package delivers per-user visual preferences with safe legacy defaults', () => {
  assert.ok(versionAtLeast(packageModel.PackageInfo.Version, 'v7.5.28'));
  assert.ok(fields.every(Boolean));
  assert.ok(fields.every(field => field.Tab === '01KGFAYTX109WCP98XJZP395VY'));
  assert.equal(fields.find(field => field.Name === 'ThemeColor').DefaultValue, '');
  assert.equal(fields.find(field => field.Name === 'ThemeMode').DefaultValue, 'System', '新增账号继承租户显示模式，不能把浅色固化为个人覆盖');
  assert.equal(fields.find(field => field.Name === 'MenuChildExpandMode').DefaultValue, 'System');
  assert.deepEqual(
    JSON.parse(fields.find(field => field.Name === 'MenuChildExpandMode').Data).map(item => item.Key),
    ['System', 'Down', 'Right'],
  );
});

test('sys_user settings are grouped across account, organization and personal tabs without physical layout columns', () => {
  const groups = [
    'UserBasicProfileGroup',
    'UserAccountSecurityGroup',
    'UserOrganizationGroup',
    'UserExternalIdentityGroup',
    'UserAiUsageGroup',
    'PersonalHomeGroup',
    'PersonalThemeGroup',
    'PersonalDesktopGroup',
  ]
    .map(name => packageModel.DiyFields.find(item => item.TableId === table.Id && item.Name === name));
  assert.ok(groups.every(Boolean));
  for (const group of groups) {
    assert.equal(group.Component, 'CollapseGroup');
    assert.equal(group.Type, '');
    assert.equal(group.FormWidth, 24);
    const config = JSON.parse(group.Config).CollapseGroup;
    assert.equal(config.DefaultCollapsed, group.Name !== 'UserBasicProfileGroup');
    assert.equal(config.ShowFieldCount, true);
    assert.ok(config.Icon);
    assert.ok(group.Description);
  }
  const physical = new Set(packageModel.PhysicalColumns
    .filter(item => String(item.TABLE_NAME || '').toLowerCase() === 'sys_user')
    .map(item => item.COLUMN_NAME));
  for (const name of names) assert.ok(physical.has(name), `missing ${name}`);
  for (const group of groups) assert.equal(physical.has(group.Name), false, `${group.Name} must remain metadata-only`);
});

test('native user metadata preparation keeps basic expanded and avatar scopes/crop stable on repeat', async () => {
  const source = await readFile(new URL('./configure-user-visual-preferences-resource.mjs', import.meta.url), 'utf8');
  const directory = path.dirname(fileURLToPath(import.meta.url));
  const executable = source.replace(/^import .*;\r?\n/gm, '')
    .replace('const resourceDir = path.dirname(fileURLToPath(import.meta.url));', `const resourceDir = ${JSON.stringify(directory)};`);
  let current = structuredClone(packageModel);
  const userFields = model => model.DiyFields.filter(f => f.TableId === table.Id);
  const initialAvatar = userFields(current).find(f => f.Name === 'Avatar');
  const avatarConfig = JSON.parse(initialAvatar.Config);
  avatarConfig.ImgUpload.Crop = { Enabled: false, Mode: 'fixed', Ratio: '1:1', AllowRotate: false };
  avatarConfig.Upload.BeforeUploadV8 = 'return { Code: 1 };';
  initialAvatar.Config = JSON.stringify(avatarConfig);
  const initialPublic = userFields(current).find(f => f.Name === 'PublicAvatar');
  const scopeBefore = [JSON.parse(initialAvatar.Config).ImgUpload.Limit, JSON.parse(initialPublic.Config).ImgUpload.Limit];
  for (let pass = 0; pass < 2; pass++) {
    vm.runInNewContext(executable, {
      fs: { readFileSync: () => JSON.stringify(current), writeFileSync: (_file, text) => { current = JSON.parse(text); } },
      path, process: { argv: [] }, console: { log() {} },
    });
    const fields = userFields(current), a = fields.find(f => f.Name === 'Avatar'), b = fields.find(f => f.Name === 'PublicAvatar');
    assert.equal(JSON.parse(fields.find(f => f.Name === 'UserBasicProfileGroup').Config).CollapseGroup.DefaultCollapsed, false);
    assert.equal(JSON.parse(fields.find(f => f.Name === 'UserAccountSecurityGroup').Config).CollapseGroup.DefaultCollapsed, true);
    assert.equal(a.Label, '内部头像'); assert.equal(a.FormWidth, 12); assert.equal(b.FormWidth, 12);
    assert.equal(a.Tab, b.Tab); assert.ok(a.Sort < b.Sort);
    const crop = JSON.parse(a.Config).ImgUpload.Crop;
    assert.equal(crop.Enabled, true); assert.equal(crop.Mode, 'fixed'); assert.equal(crop.AllowRotate, false);
    assert.equal(JSON.parse(b.Config).ImgUpload.Crop.Enabled, true);
    assert.deepEqual([JSON.parse(a.Config).ImgUpload.Limit, JSON.parse(b.Config).ImgUpload.Limit], scopeBefore);
    assert.equal(JSON.parse(a.Config).Upload.BeforeUploadV8, 'return { Code: 1 };');
    assert.deepEqual(current.DataSets, packageModel.DataSets);
  }
});
