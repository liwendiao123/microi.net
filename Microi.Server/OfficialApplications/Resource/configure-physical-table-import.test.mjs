import assert from 'node:assert/strict'
import test from 'node:test'
import { configurePhysicalTableImportPackage, physicalTableImportButton } from './configure-physical-table-import.mjs'
import { readOfficialApiSource } from './official-api-source.mjs'

function fixture() {
  const button = physicalTableImportButton()
  const engine = {
    Id: 'official-engine-id', ApiEngineKey: 'platform-physical-tables', ApiName: '物理表目录与加载',
    Version: 'v1.0.0', ApiAddress: '/apiengine/platform-physical-tables', ApiV8Code: readOfficialApiSource('platform-physical-tables'),
    IsEnable: 1, AllowAnonymous: 0, StopHttp: 0
  }
  const input = {
    PackageInfo: { Version: 'v7.8.1', RequiredPlatformCapabilities: ['existing'] },
    SysMenus: [{ Id: 'menu-id', Url: '/mic-form-engine', PageBtns: '[{"Id":"other-button","Name":"保留功能"}]', ParentId: 'keep-parent' }],
    SysApiEngines: [{ ApiEngineKey: 'existing', ApiV8Code: 'keep existing code' }],
    DiyTables: [{ Id: 'keep-table', Name: 'diy_table' }], DataSets: [{ TableName: 'keep-seed', Rows: [{ Id: 'keep-row' }] }]
  }
  const mother = {
    SysMenus: [{ Id: 'menu-id', Url: '/mic-form-engine', PageBtns: JSON.stringify([button]) }],
    SysApiEngines: [engine]
  }
  return { input, mother }
}

test('母版投影保留其它菜单、按钮、接口、表和种子，重复配置不复制资源', () => {
  const { input, mother } = fixture()
  const before = structuredClone(input)
  const result = configurePhysicalTableImportPackage(input, mother)
  assert.deepEqual(input, before)
  assert.deepEqual(result.DiyTables, input.DiyTables)
  assert.deepEqual(result.DataSets, input.DataSets)
  assert.equal(result.SysMenus[0].ParentId, 'keep-parent')
  assert.equal(JSON.parse(result.SysMenus[0].PageBtns)[0].Id, 'other-button')
  assert.equal(result.SysApiEngines[0].ApiV8Code, 'keep existing code')
  assert.equal(result.ResourcePolicies.ApiEngines['platform-physical-tables'].UpgradePolicy, 'Managed')
  assert.equal(result.PackageInfo.ServerMinVersion, 'v9.2.6')
  assert.deepEqual(configurePhysicalTableImportPackage(result, mother), result)
})

test('来源缺失、菜单身份漂移、按钮或接口代码漂移均拒绝生成', () => {
  for (const mutate of [
    mother => { mother.SysMenus = [] },
    mother => { mother.SysMenus[0].Id = 'other-menu' },
    mother => { mother.SysMenus[0].PageBtns = '[]' },
    mother => { mother.SysApiEngines[0].ApiV8Code += ' changed' },
    mother => { mother.SysApiEngines[0].AllowAnonymous = 1 }
  ]) {
    const { input, mother } = fixture()
    mutate(mother)
    assert.throws(() => configurePhysicalTableImportPackage(input, mother))
  }
})

test('保留已经声明的更高运行版本', () => {
  const { input, mother } = fixture()
  input.PackageInfo.ServerMinVersion = 'v9.3.0.1'
  input.PackageInfo.ClientMinVersion = 'v9.3.0'
  const result = configurePhysicalTableImportPackage(input, mother)
  assert.equal(result.PackageInfo.ServerMinVersion, 'v9.3.0.1')
  assert.equal(result.PackageInfo.ClientMinVersion, 'v9.3.0')
})
