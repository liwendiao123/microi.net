export const PROPOSAL_TABLE = 'diy_kehufaxx'
export const PROPOSAL_INSTALLATION_TABLE = 'diy_anzhuang_dw'
export const PROPOSAL_INSTALLATION_BATCH_ENGINE = 'xjy_batch_update_proposal_installation_points'
export const PROPOSAL_INSTALLATION_ORDER_FIELD = 'Paixu'

export const PROPOSAL_INSTALLATION_FIELDS = {
  place: 'AnzhuangCS',
  deviceModel: 'ShebeiXH',
  deviceModelId: 'ShebeiXHID',
  deviceName: 'ShebeiMC',
  deviceQuantity: 'ShebeiSL',
  people: 'Renshu',
  rentalPrice: 'ShebeiDJZL',
  buyoutPrice: 'ShebeiDJ',
  filterPrice: 'GenghuanLXJG',
  currentMethod: 'DangqianYSFS',
  bottledWaterPrice: 'TongzhuangSDJ',
  currentDeviceQuantity: 'DangqianYSSBSL'
}

export const PROPOSAL_INSTALLATION_DEFAULT_PEOPLE = 10

const COPY_EXCLUDED_COMPONENTS = new Set([
  'Divider', 'CollapseGroup', 'Tabs', 'Alert', 'StaticText', 'Html',
  'TableChild', 'JoinForm', 'JoinTable', 'OpenTable', 'Button'
])
const COPY_EXCLUDED_FIELDS = new Set([
  'id', 'createtime', 'updatetime', 'createuserid', 'updateuserid',
  'userid', 'username', 'osclient', 'isdeleted'
])
const BATCH_EXCLUDED_FIELDS = new Set([
  ...COPY_EXCLUDED_FIELDS,
  'anzhuangdianweiid'
])
const BATCH_MANAGED_READONLY_FIELDS = new Set([
  PROPOSAL_INSTALLATION_FIELDS.deviceName.toLowerCase()
])

export function isProposalInstallationQuickContext(parentTableName, childTableName) {
  return String(parentTableName || '').toLowerCase() === PROPOSAL_TABLE &&
    String(childTableName || '').toLowerCase() === PROPOSAL_INSTALLATION_TABLE
}

function pointOrderValue(row) {
  const value = row?.[PROPOSAL_INSTALLATION_ORDER_FIELD]
  if (value == null || String(value).trim() === '') return null
  const number = Number(value)
  return Number.isSafeInteger(number) ? number : null
}

export function nextProposalInstallationOrder(rows) {
  let maximum = null
  for (const row of rows) {
    if (Number(row?.IsDeleted) === 1) continue
    const order = pointOrderValue(row)
    if (order !== null && (maximum === null || order > maximum)) maximum = order
  }
  return (maximum ?? 0) + 1
}

export function sortProposalInstallationDrafts(rows, type) {
  const direction = type === 'ASC' ? 1 : -1
  return [...rows].sort((left, right) =>
    direction * ((pointOrderValue(left) ?? -Infinity) - (pointOrderValue(right) ?? -Infinity))
  )
}

export function createProposalInstallationId(now = Date.now, random = Math.random) {
  let seed = Number(now()) || Date.now()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (token) => {
    const value = (seed + random() * 16) % 16 | 0
    seed = Math.floor(seed / 16)
    return (token === 'x' ? value : (value & 0x3) | 0x8).toString(16)
  })
}

export function proposalInstallationDraft(id = createProposalInstallationId()) {
  return {
    Id: id,
    [PROPOSAL_INSTALLATION_FIELDS.place]: '',
    [PROPOSAL_INSTALLATION_FIELDS.deviceModel]: '',
    [PROPOSAL_INSTALLATION_FIELDS.deviceModelId]: '',
    [PROPOSAL_INSTALLATION_FIELDS.deviceName]: '',
    [PROPOSAL_INSTALLATION_FIELDS.deviceQuantity]: 1,
    [PROPOSAL_INSTALLATION_FIELDS.currentDeviceQuantity]: 1,
    [PROPOSAL_INSTALLATION_FIELDS.people]: PROPOSAL_INSTALLATION_DEFAULT_PEOPLE
  }
}

function firstValue(row, keys) {
  for (const key of keys) {
    const value = row && row[key]
    if (value !== undefined && value !== null && String(value).trim()) return value
  }
  return ''
}

export function proposalInstallationDeviceValues(selection = {}) {
  const raw = selection.raw && typeof selection.raw === 'object'
    ? selection.raw
    : selection.option?.raw || {}
  if (selection.cleared) {
    return {
      [PROPOSAL_INSTALLATION_FIELDS.deviceModel]: '',
      [PROPOSAL_INSTALLATION_FIELDS.deviceModelId]: '',
      [PROPOSAL_INSTALLATION_FIELDS.deviceName]: '',
      ShebeiDJ: '',
      ShebeiDJZL: '',
      GenghuanLXJG: ''
    }
  }
  return {
    [PROPOSAL_INSTALLATION_FIELDS.deviceModel]: selection.value ?? '',
    [PROPOSAL_INSTALLATION_FIELDS.deviceModelId]: firstValue(raw, ['Id', 'ID', 'id']),
    [PROPOSAL_INSTALLATION_FIELDS.deviceName]: firstValue(raw, [
      'ShangpinMC', 'ShebeiMC', 'ProductName', 'Name', 'name', 'Label', 'label'
    ]),
    ShebeiDJ: firstValue(raw, ['Xianjia', 'ShebeiDJ', 'BuyoutPrice', 'Price']),
    ShebeiDJZL: firstValue(raw, ['ZulinXJ', 'ShebeiDJZL', 'RentalPrice']),
    GenghuanLXJG: firstValue(raw, ['GenghuanLXJG', 'FilterPrice'])
  }
}

export function proposalInstallationDeviceBatchValues(selection = {}) {
  return proposalInstallationDeviceValues(selection)
}

export function isProposalInstallationBatchField(field = {}) {
  const name = String(field.Name || '')
  const component = String(field.component || field.Component || '')
  const type = String(field.Type || '').trim()
  const visible = field.visible !== undefined
    ? field.visible !== false
    : Number(field.AppVisible ?? field.Visible ?? 1) !== 0
  const editable = field.editable !== undefined
    ? field.editable !== false
    : Number(field.Readonly ?? field.ReadOnly ?? 0) !== 1
  const managedReadonly = BATCH_MANAGED_READONLY_FIELDS.has(name.toLowerCase())
  return Boolean(name && type && visible && (editable || managedReadonly)) &&
    !BATCH_EXCLUDED_FIELDS.has(name.toLowerCase()) &&
    !COPY_EXCLUDED_COMPONENTS.has(component) &&
    Number(field.IsVirtual || 0) !== 1 &&
    Number(field.Encrypt || 0) !== 1
}

export function proposalInstallationBatchFields(fields = []) {
  return (Array.isArray(fields) ? fields : [])
    .filter(isProposalInstallationBatchField)
    .sort((left, right) => Number(left.Sort || 0) - Number(right.Sort || 0))
}

export function proposalInstallationBatchPatch(form = {}, enabled = {}, dependencies = {}) {
  const result = {}
  Object.keys(enabled || {}).forEach((name) => {
    if (enabled[name] === true) result[name] = form[name]
  })
  Object.keys(dependencies || {}).forEach((name) => {
    if (dependencies[name] !== undefined) result[name] = dependencies[name]
  })
  return result
}

export function proposalInstallationWriteValues(row = {}, fieldNames = PROPOSAL_INSTALLATION_FIELDS) {
  // 列表投影不保证包含隐藏型号 Id；只提交已加载/本次明确修改的值，省略不等于清空。
  const values = {}
  for (const key of Object.keys(PROPOSAL_INSTALLATION_FIELDS)) {
    const name = fieldNames[key] || PROPOSAL_INSTALLATION_FIELDS[key]
    if (row[name] === undefined) continue
    values[name] = key === 'place' ? String(row[name] || '').trim()
      : ['deviceQuantity', 'people'].includes(key) ? Number(row[name] || 0)
        : row[name]
  }
  return values
}

export function proposalInstallationCopyValues(row = {}, fields = []) {
  const rowKeys = Object.keys(row)
  return fields.reduce((values, field) => {
    const name = String(field && field.Name || '')
    const component = String(field && (field.component || field.Component) || '')
    if (!name || name.toLowerCase() === PROPOSAL_INSTALLATION_ORDER_FIELD.toLowerCase() ||
        COPY_EXCLUDED_FIELDS.has(name.toLowerCase()) || COPY_EXCLUDED_COMPONENTS.has(component)) {
      return values
    }
    const sourceKey = rowKeys.find((key) => key.toLowerCase() === name.toLowerCase())
    if (sourceKey !== undefined) values[name] = row[sourceKey]
    return values
  }, {})
}
