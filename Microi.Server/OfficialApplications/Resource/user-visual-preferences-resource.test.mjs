import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { projectNavigationFieldDefinition, reconcileNavigationDefaults } from './configure-navigation-layout-resource.mjs';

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
    assert.equal(config.DefaultCollapsed, ['UserExternalIdentityGroup', 'PersonalDesktopGroup'].includes(group.Name));
    assert.equal(config.ScopeMode, 'FieldCount');
    assert.ok(Number.isSafeInteger(config.FieldCount) && config.FieldCount > 0);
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
    assert.equal(JSON.parse(fields.find(f => f.Name === 'UserAccountSecurityGroup').Config).CollapseGroup.DefaultCollapsed, false);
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

// Execute the real generators with only their filesystem writes held in memory.
// Inputs and supporting definitions are the actual responsible package files.
async function memoryGenerator(filename, models) {
  const directory = path.dirname(fileURLToPath(import.meta.url));
  const source = await readFile(new URL(filename, import.meta.url), 'utf8');
  const executable = source.replace(/^import .*;\r?\n/gm, '')
    .replace(/const (directory|resourceDir)\s*=\s*path\.dirname\(fileURLToPath\(import\.meta\.url\)\);/, (_all, name) => `const ${name} = ROOT;`);
  const support = new Map(await Promise.all(['framework-appearance-fields.json', 'platform-user-update-preferences.js']
    .map(async name => [name, await readFile(new URL(name, import.meta.url), 'utf8')])));
  let writes = 0;
  const writtenText = new Map();
  const current = new Map([...models].map(([name, model]) => [name, structuredClone(model)]));
  function run(argv = []) {
    vm.runInNewContext(executable, {
      ROOT: directory, path, process: { argv }, structuredClone, console: { log() {} },
      projectNavigationFieldDefinition, reconcileNavigationDefaults,
      fs: {
        readFileSync(file) {
          assert.equal(path.dirname(file), directory, 'generator reads only its responsible directory');
          const key = path.basename(file);
          if (current.has(key)) return JSON.stringify(current.get(key));
          assert.ok(support.has(key), `unexpected dependency ${key}`);
          return support.get(key);
        },
        writeFileSync(file, text) {
          assert.equal(path.dirname(file), directory);
          const key = path.basename(file);
          assert.ok(current.has(key), 'cannot write a shared baseline or another package');
          current.set(key, JSON.parse(text));
          writtenText.set(key, text);
          writes++;
        },
      },
    });
    return current;
  }
  return { run, current, writtenText, writes: () => writes };
}
async function appearancePackages() {
  return new Map(await Promise.all(['module-engine', 'sys-config', 'sys_user', 'saas-engine'].map(async name => {
    const file = `app.microi.${name}.json`;
    return [file, JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'))];
  })));
}
const packageText = models => JSON.stringify([...models]);
function assertJsonEqual(actual, expected, label = 'package must remain exact') {
  function first(a, b, at = '$') {
    if (Object.is(a, b)) return null;
    if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const difference = first(a[key], b[key], `${at}.${key}`); if (difference) return difference;
      }
      return null;
    }
    return at;
  }
  assert.equal(JSON.stringify(actual) === JSON.stringify(expected), true, `${label}; first changed path: ${first(actual, expected)}`);
}

test('appearance regeneration preserves all current package resources and is byte-stable on repeat', async () => {
  const packages = await appearancePackages(), before = packageText(packages);
  const generator = await memoryGenerator('configure-framework-appearance-resource.mjs', packages);
  for (let pass = 0; pass < 2; pass++) {
    generator.run();
    assert.equal(packageText(generator.current), before, 'metadata, Config, roles, events, DDL and tenant datasets must remain exact');
  }
  assert.equal(generator.writes(), 0, 'unchanged audited packages must not receive empty release versions');
});

test('visual regeneration preserves complete 91/89-field layouts and stable enterprise identity metadata on repeat', async () => {
  const packages = await appearancePackages();
  for (const [filename, expectedCount] of [['app.microi.sys_user.json', 91], ['app.microi.saas-engine.json', 89]]) {
    const input = packages.get(filename), target = input.DiyTables.find(t => t.Name.toLowerCase() === 'sys_user');
    const exactOriginalText = await readFile(new URL(filename, import.meta.url), 'utf8');
    assert.equal(input.DiyFields.filter(f => f.TableId === target.Id).length, expectedCount);
    {
      const directoryOnly = input.DiyFields.filter(f => f.TableId === target.Id && f.Name === 'EnterpriseDirectoryOnly');
      assert.equal(directoryOnly.length, 1);
      assert.equal(directoryOnly[0].Id, '01M7JRRXAMKRAZ6NSGJNDCDPBW');
      assert.equal(directoryOnly[0].Type, 'int');
      assert.equal(directoryOnly[0].Visible, 0);
      assert.equal(directoryOnly[0].Readonly, 1);
      assert.equal(input.DiyFields.filter(f => f.TableId === target.Id && f.Name !== 'EnterpriseDirectoryOnly').length,
        filename === 'app.microi.sys_user.json' ? 90 : 88);
      const column = input.PhysicalColumns.filter(c => String(c.TABLE_NAME).toLowerCase() === 'sys_user'
        && c.COLUMN_NAME === 'EnterpriseDirectoryOnly');
      assert.equal(column.length, 1);
      assert.match(String(column[0].DATA_TYPE || column[0].COLUMN_TYPE), /int/i);
      assert.ok(input.DDLStatements.some(d => String(d.TableName).toLowerCase() === 'sys_user'
        && /`EnterpriseDirectoryOnly`\s+int/i.test(d.DDL)));
    }
    const generator = await memoryGenerator('configure-user-visual-preferences-resource.mjs', new Map([['app.microi.saas-engine.json', input]]));
    for (let pass = 0; pass < 2; pass++) {
      generator.run();
      assertJsonEqual(generator.current.get('app.microi.saas-engine.json'), input);
      assert.equal(generator.writtenText.get('app.microi.saas-engine.json') === exactOriginalText, true, 'full emitted package bytes must equal the exact responsible snapshot');
    }
  }
});

test('appearance overlays retain existing Config, layout and field permissions instead of restoring the snapshot', async () => {
  const inputs = await appearancePackages(), input = inputs.get('app.microi.sys_user.json');
  const target = input.DiyTables.find(t => t.Name.toLowerCase() === 'sys_user');
  const field = input.DiyFields.find(f => f.TableId === target.Id && f.Name === 'LoginStyle');
  field.Config = JSON.stringify({ Existing: { PermissionHook: 'return { Code: 1 };' } });
  field.Readonly = 1; field.BindRole = '["existing-only-role"]'; field.Sort = 8107;
  const before = packageText(inputs), generator = await memoryGenerator('configure-framework-appearance-resource.mjs', inputs);
  generator.run(); assert.equal(packageText(generator.current), before); assert.equal(generator.writes(), 0);
});

test('visual crop upgrade changes only Enabled and retains existing metadata and upload security', async () => {
  const input = structuredClone(packageModel), target = input.DiyTables.find(t => t.Name.toLowerCase() === 'sys_user');
  const avatar = input.DiyFields.find(f => f.TableId === target.Id && f.Name === 'Avatar');
  const custom = JSON.parse(avatar.Config);
  custom.ImgUpload.Crop = { Enabled: false, Mode: 'fixed', Ratio: '1:1', AllowRotate: false };
  custom.Upload.BeforeUploadV8 = 'return { Code: 1 };';
  avatar.Config = JSON.stringify(custom);
  avatar.Readonly = 1; avatar.BindRole = '["existing-role"]';
  const expected = structuredClone(input), wanted = expected.DiyFields.find(f => f.Id === avatar.Id), changed = JSON.parse(wanted.Config);
  changed.ImgUpload.Crop.Enabled = true; wanted.Config = JSON.stringify(changed);
  const generator = await memoryGenerator('configure-user-visual-preferences-resource.mjs', new Map([['app.microi.saas-engine.json', input]]));
  generator.run();
  assertJsonEqual(generator.current.get('app.microi.saas-engine.json'), expected);
  const first = packageText(generator.current); generator.run(); assert.equal(packageText(generator.current), first);
});

test('visual initialization adds only missing fields with safe inherited defaults and no physical group columns', async () => {
  const input = structuredClone(packageModel), target = input.DiyTables.find(t => t.Name.toLowerCase() === 'sys_user');
  input.DiyFields = input.DiyFields.filter(f => !(f.TableId === target.Id && names.includes(f.Name)));
  const survivors = structuredClone(input.DiyFields), physical = JSON.stringify(input.PhysicalColumns), ddl = JSON.stringify(input.DDLStatements);
  const generator = await memoryGenerator('configure-user-visual-preferences-resource.mjs', new Map([['app.microi.saas-engine.json', input]]));
  generator.run(); const output = generator.current.get('app.microi.saas-engine.json');
  assert.deepEqual(output.DiyFields.slice(0, survivors.length), survivors);
  const added = output.DiyFields.slice(survivors.length);
  assert.deepEqual(added.map(f => f.Name), names);
  assert.deepEqual(added.map(f => f.DefaultValue), ['', 'System', 'System']);
  assert.deepEqual(JSON.parse(added.find(f => f.Name === 'ThemeMode').Data).map(o => o.Key), ['System', 'light', 'dark']);
  assert.equal(new Set(output.DiyFields.map(f => f.Id)).size, output.DiyFields.length);
  assert.equal(JSON.stringify(output.PhysicalColumns), physical); assert.equal(JSON.stringify(output.DDLStatements), ddl);
  assert.deepEqual(output.DataSets, input.DataSets); assert.deepEqual(output.SysApiEngines, input.SysApiEngines); assert.deepEqual(output.SysMenus, input.SysMenus);
  assert.equal(output.PhysicalColumns.some(c => c.COLUMN_NAME === 'PersonalThemeGroup'), false);
  const first = packageText(generator.current); generator.run(); assert.equal(packageText(generator.current), first);
});

test('appearance missing-field initialization is isolated and check rejects uncommitted changes', async () => {
  const inputs = await appearancePackages(), input = inputs.get('app.microi.sys_user.json');
  const target = input.DiyTables.find(t => t.Name.toLowerCase() === 'sys_user');
  const original = input.DiyFields.find(f => f.TableId === target.Id && f.Name === 'LoginWallpaper');
  input.DiyFields = input.DiyFields.filter(f => f.Id !== original.Id);
  const survivors = JSON.stringify(input.DiyFields), otherPackages = [...inputs].filter(([name]) => name !== 'app.microi.sys_user.json');
  const check = await memoryGenerator('configure-framework-appearance-resource.mjs', inputs);
  assert.throws(() => check.run(['--check']), /尚未同步框架外观母版/); assert.equal(check.writes(), 0);
  assert.equal(packageText(check.current), packageText(inputs));
  const generator = await memoryGenerator('configure-framework-appearance-resource.mjs', inputs); generator.run();
  const output = generator.current.get('app.microi.sys_user.json');
  assert.equal(JSON.stringify(output.DiyFields.slice(0, -1)), survivors);
  const definition = JSON.parse(await readFile(new URL('./framework-appearance-fields.json', import.meta.url), 'utf8'))
    .fields.find(f => f.TableName === 'sys_user' && f.Name === 'LoginWallpaper');
  assertJsonEqual(output.DiyFields.at(-1), { ...definition, TableId: target.Id, TableName: target.Name }, 'only the missing field uses the reviewed historical initialization definition');
  for (const [name, expected] of otherPackages) assert.equal(JSON.stringify(generator.current.get(name)), JSON.stringify(expected));
  for (const key of ['DiyTables', 'PhysicalColumns', 'DDLStatements', 'DataSets', 'SysApiEngines', 'SysMenus']) assert.deepEqual(output[key], input[key]);
  const first = packageText(generator.current); generator.run(); assert.equal(packageText(generator.current), first);
});

test('generators reject conflicting identities or invalid source metadata before writing', async () => {
  const inputs = await appearancePackages(), input = inputs.get('app.microi.sys_user.json');
  const target = input.DiyTables.find(t => t.Name.toLowerCase() === 'sys_user');
  input.DiyFields.find(f => f.TableId === target.Id && f.Name === 'LoginWallpaper').Component = 'Password';
  const appearance = await memoryGenerator('configure-framework-appearance-resource.mjs', inputs);
  assert.throws(() => appearance.run(), /现有字段身份或类型与责任母版冲突/); assert.equal(appearance.writes(), 0);
  for (const broken of ['missing-table', 'invalid-avatar-config']) {
    const model = structuredClone(packageModel);
    if (broken === 'missing-table') model.DiyTables = model.DiyTables.filter(t => t.Id !== table.Id);
    else model.DiyFields.find(f => f.TableId === table.Id && f.Name === 'Avatar').Config = '{broken';
    const visual = await memoryGenerator('configure-user-visual-preferences-resource.mjs', new Map([['app.microi.saas-engine.json', model]]));
    assert.throws(() => visual.run()); assert.equal(visual.writes(), 0);
    assert.equal(JSON.stringify(visual.current.get('app.microi.saas-engine.json')), JSON.stringify(model));
  }
});
