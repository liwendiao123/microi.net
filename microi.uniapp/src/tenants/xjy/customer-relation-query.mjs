// 统计沿用客户表单中真实的子表绑定，交由服务端复核父客户可见性、字段和外键。
// 元数据缺失时不退回“我的设备/订单”范围，避免把权限失败误报为客户的零值。
export function customerRelationQuery(definition, menuId, customerId, moduleKey) {
  const fieldName = { orders: 'DingdanLB', devices: 'Shebei' }[moduleKey]
  const fields = definition?.childFields || []
  const matches = fields.filter(field => {
    const config = typeof field.Config === 'string' ? JSON.parse(field.Config) : (field.Config || {})
    return field.Name === fieldName && Boolean(config.TableChildTableId) &&
      config.TableChildFkFieldName === 'KehuID'
  })
  if (!menuId || !customerId || !definition?.table?.Id || !fieldName || matches.length !== 1 || !matches[0].Id) {
    throw new Error('客户关联统计缺少有效子表授权配置')
  }
  const field = matches[0]
  const config = typeof field.Config === 'string' ? JSON.parse(field.Config) : field.Config
  if (!config.TableChildSysMenuId) throw new Error('客户关联统计缺少子表菜单')
  return {
    tableChildAuth: {
      ParentFieldId: field.Id, ParentTableId: definition.table.Id,
      ParentSysMenuId: menuId, ParentRowId: String(customerId), ParentValue: String(customerId), ParentFormMode: 'View'
    }
  }
}
