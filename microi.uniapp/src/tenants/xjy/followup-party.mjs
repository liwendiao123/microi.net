export const SUPPLIER_CONTACT_TABLE = 'Diy_GongyingsLXR'
export const MERCHANT_CONTACT_TABLE = 'Diy_ShangjiaLXR'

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
    menus: ['项目合伙人', '外部协作人'], selfContact: true
  },
  商家: {
    idField: 'ShangjiaID', label: '商家', table: 'Diy_Tenant',
    menus: ['商家列表', '商家', '商家管理'],
    contacts: { table: MERCHANT_CONTACT_TABLE, foreignKey: 'ShangjiaID', parentField: 'ShangjiaLXR' }
  }
}

export function linkedFollowupPartyType(form = {}) {
  if (form.GongyingSID) return '供应商'
  if (form.XiangmuHHRID) return '项目合伙人'
  if (form.ShangjiaID) return '商家'
  return ''
}

export function followupParty(form = {}, type = linkedFollowupPartyType(form) || form.BaifangDXLX || '客户') {
  const binding = Object.prototype.hasOwnProperty.call(parties, type) ? parties[type] : null
  return binding ? { ...binding, type, id: String(form[binding.idField] || '').trim() } : null
}

export function followupPartyValues(type, id) {
  const binding = followupParty({}, type)
  return {
    KehuID: '',
    GongyingSID: '',
    XiangmuHHRID: '',
    ShangjiaID: '',
    ...(binding ? { [binding.idField]: String(id || '').trim() } : {})
  }
}

export function followupContactQuery(party) {
  if (!party?.id || !party.contacts) return null
  const { table, foreignKey, menuId, parentField } = party.contacts
  return {
    table,
    ...(parentField ? { parentField } : {}),
    query: {
      ...(menuId ? { _SysMenuId: menuId } : {}),
      _Where: [[foreignKey, '=', party.id]],
      _SelectFields: ['Id', 'Xingming', 'ShoujiH', 'Zhiwu', 'Bumen', 'GuanjianJCR', foreignKey]
    }
  }
}

export function followupPartnerContact(row) {
  if (!row?.Id || !row.Xingming) return null
  return { Id: row.Id, Xingming: row.Xingming, ShoujiH: row.Dianhua || '' }
}
