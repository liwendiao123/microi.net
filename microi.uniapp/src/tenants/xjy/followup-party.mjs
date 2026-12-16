export const SUPPLIER_CONTACT_TABLE = 'Diy_GongyingsLXR'

const parties = {
  客户: {
    idField: 'KehuID', label: '客户', table: 'Diy_Kehu',
    menus: ['客户管理', '客户列表', '我的客户'], detailKey: 'customers',
    contacts: { table: 'Diy_LianxiR', foreignKey: 'KehuID' }
  },
  供应商: {
    idField: 'GongyingSID', label: '供应商', table: 'Diy_ShangpinGYS',
    menus: ['商品供应商', '供应商'],
    contacts: { table: SUPPLIER_CONTACT_TABLE, foreignKey: 'GongyingSID', menuId: '01M9YG3D4XY1FE7VKPNZAK812R' }
  },
  项目合伙人: {
    idField: 'XiangmuHHRID', label: '合伙人', table: 'diy_waibuxzr',
    menus: ['项目合伙人', '外部协作人']
  }
}

export function followupParty(form = {}, type = form.GongyingSID ? '供应商'
  : form.XiangmuHHRID ? '项目合伙人' : form.BaifangDXLX || '客户') {
  const binding = Object.prototype.hasOwnProperty.call(parties, type) ? parties[type] : null
  return binding ? { ...binding, type, id: String(form[binding.idField] || '').trim() } : null
}

export function followupPartyValues(type, id) {
  const binding = followupParty({}, type)
  return {
    KehuID: '',
    GongyingSID: '',
    XiangmuHHRID: '',
    ...(binding ? { [binding.idField]: String(id || '').trim() } : {})
  }
}

export function followupContactQuery(party) {
  if (!party?.id || !party.contacts) return null
  const { table, foreignKey, menuId } = party.contacts
  return {
    table,
    query: {
      ...(menuId ? { _SysMenuId: menuId } : {}),
      _Where: [[foreignKey, '=', party.id]],
      _SelectFields: ['Id', 'Xingming', 'ShoujiH', 'Zhiwu', 'Bumen', 'GuanjianJCR', foreignKey]
    }
  }
}
