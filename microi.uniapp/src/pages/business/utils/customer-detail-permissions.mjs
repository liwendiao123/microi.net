import { hasExactMenuPermission, hasExactTablePermission } from '../../../platform/menu-permission.js'

function configOf(field) {
  try { return field?.config || (typeof field?.Config === 'string' ? JSON.parse(field.Config) : field?.Config) || {} } catch { return {} }
}

// 仅决定顶部设备/订单统计能否读取，不参与 Tab 显隐或新增、编辑、删除权限。
export function customerRelationPermissions(definition, moduleKey, user = {}) {
  const name = { orders: 'DingdanLB', devices: 'Shebei' }[moduleKey]
  const field = (definition?.childFields || []).find(field => field.Name === name)
  const config = configOf(field)
  const menuId = config.TableChildSysMenuId || ''
  const tableId = config.TableChildTableId || ''
  const allowed = names => hasExactMenuPermission(menuId, names, user) || hasExactTablePermission(tableId, names, user)
  const read = Boolean(menuId && tableId && allowed(['Read', '读取', '查看']))
  return { read }
}
