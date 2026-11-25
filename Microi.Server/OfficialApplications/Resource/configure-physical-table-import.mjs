import fs from 'node:fs'
import { readOfficialApiSource } from './official-api-source.mjs'

export const physicalTableImportButtonId = '5c2facd3-6d3f-4b51-b495-d9c60f7c81ab'
export const physicalTableImportEngineKey = 'platform-physical-tables'

function keepHigherMinimum(existing, minimum) {
  if (!existing) return minimum
  const parts = value => {
    if (!/^v?\d+\.\d+\.\d+(?:\.\d+)?$/.test(String(value))) throw new Error('包的最低运行版本无效')
    return String(value).replace(/^v/, '').split('.').map(Number)
  }
  const current = parts(existing)
  const required = parts(minimum)
  for (let index = 0; index < 4; index++) {
    const difference = (current[index] || 0) - (required[index] || 0)
    if (difference) return difference > 0 ? existing : minimum
  }
  return existing
}

export function physicalTableImportButton() {
  return {
    Id: physicalTableImportButtonId, Name: '加载物理表至表单引擎', Sort: 40,
    Icon: 'fas fa-database', IsVisible: true,
    V8CodeShow: 'V8.Result = !!(V8.CurrentUser && Number(V8.CurrentUser.Level) >= 9999 && !V8.CurrentUser._AccessKeySession);',
    V8Code: fs.readFileSync(new URL('./form-engine-load-physical-table.js', import.meta.url), 'utf8').trimEnd()
  }
}

/** 只投影官方母版的目标按钮与受管接口；共享运行资产由统一嵌入器生成。 */
export function configurePhysicalTableImportPackage(input, mother) {
  const model = structuredClone(input)
  const sourceMenus = (mother.SysMenus || []).filter(menu => menu.Url === '/mic-form-engine')
  const sourceEngines = (mother.SysApiEngines || []).filter(engine => engine.ApiEngineKey === physicalTableImportEngineKey)
  if (sourceMenus.length !== 1 || sourceEngines.length !== 1) throw new Error('物理表加载母版资源不完整或身份有歧义')
  const menus = (model.SysMenus || []).filter(menu => menu.Url === '/mic-form-engine')
  if (menus.length !== 1 || menus[0].Id !== sourceMenus[0].Id) throw new Error('表单管理菜单身份漂移')
  const buttons = JSON.parse(sourceMenus[0].PageBtns || '[]')
  const own = buttons.filter(button => button.Id === physicalTableImportButtonId)
  const expected = physicalTableImportButton()
  if (own.length !== 1 || own[0].Name !== expected.Name || own[0].V8Code !== expected.V8Code
      || own[0].V8CodeShow !== expected.V8CodeShow) throw new Error('母版物理表按钮与发行源码不一致')
  const source = readOfficialApiSource(physicalTableImportEngineKey)
  const engine = sourceEngines[0]
  if (engine.Version !== 'v1.0.0' || engine.ApiAddress !== '/apiengine/' + physicalTableImportEngineKey
      || Number(engine.AllowAnonymous) !== 0 || Number(engine.IsEnable) !== 1 || Number(engine.StopHttp) !== 0
      || String(engine.ApiV8Code).trimEnd() !== source.trimEnd()) throw new Error('母版物理表接口与发行源码不一致')
  const packageButtons = JSON.parse(menus[0].PageBtns || '[]')
  const buttonIndex = packageButtons.findIndex(button => button.Id === physicalTableImportButtonId)
  if (buttonIndex === -1) packageButtons.push(own[0])
  else packageButtons[buttonIndex] = own[0]
  menus[0].PageBtns = JSON.stringify(packageButtons)
  model.SysApiEngines = (model.SysApiEngines || []).filter(row => row.ApiEngineKey !== physicalTableImportEngineKey)
  model.SysApiEngines.push({ ...structuredClone(engine), ApiV8Code: source })
  model.ResourcePolicies ||= {}
  model.ResourcePolicies.ApiEngines ||= {}
  model.ResourcePolicies.ApiEngines[physicalTableImportEngineKey] = { Ownership: 'Platform', UpgradePolicy: 'Managed' }
  const capabilities = model.PackageInfo.RequiredPlatformCapabilities ||= []
  for (const capability of ['V8.Method.ManagePhysicalTables', 'ApiEngine:platform-physical-tables@v1.0.0', 'MicroServiceRoute:microi-platform-service/physical-table-import'])
    if (!capabilities.includes(capability)) capabilities.push(capability)
  model.PackageInfo.ServerMinVersion = keepHigherMinimum(model.PackageInfo.ServerMinVersion, 'v9.2.6')
  model.PackageInfo.ClientMinVersion = keepHigherMinimum(model.PackageInfo.ClientMinVersion, 'v9.2.5')
  return model
}
