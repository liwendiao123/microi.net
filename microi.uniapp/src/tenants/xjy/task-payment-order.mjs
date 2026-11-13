export const PAYMENT_ORDER_TABLE = 'Diy_Dingdan'
const FIELD_NAMES = ['DingdanBH', 'DingdanHZFS', 'DingdanXJ', 'DingdanJE', 'YouhuiFD', 'HuanxinJE', 'HetongFJ']
const UNITS = { DingdanXJ: '元', DingdanJE: '元', YouhuiFD: '%', HuanxinJE: '元/年' }
const text = value => String(value ?? '').trim()

export function paymentOrderValue(field, value, displayValue) {
  if (value === null || value === undefined || value === '') return '—'
  if (!Object.prototype.hasOwnProperty.call(UNITS, field.Name)) return displayValue(field, value)
  // 只展示订单已保存的金额/折扣口径，不用本次收款额反算；零值与缺失值必须区分。
  if (!['number', 'string'].includes(typeof value) || !text(value) || !Number.isFinite(Number(value))) return '待核对'
  const amount = Number(value)
  if (field.Name === 'YouhuiFD') return `${Number(amount.toFixed(2))}%`
  return `${amount.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} ${UNITS[field.Name]}`
}

export async function loadPaymentOrder(task, { findMenu, loadDefinition, getFormData, displayValue }) {
  const orderId = text(task?.DingdanID)
  if (!orderId) return { status: 'empty', message: '当前收款任务未关联订单' }
  // 订单使用自己的授权菜单；售后任务菜单不能作为跨表读取或合同附件签名的授权上下文。
  const menu = await findMenu(['合同订单', '订单管理', '我的订单'], PAYMENT_ORDER_TABLE, true)
  if (!menu?.Id) throw new Error('当前账号没有订单查看权限')
  const definition = await loadDefinition(PAYMENT_ORDER_TABLE, true, { menuId: menu.Id })
  if (!Array.isArray(definition?.fields) || !definition.fields.length) throw new Error('订单字段配置暂不可用，请重试')
  const fields = FIELD_NAMES.map(name => definition.fields.find(field =>
    field.Name === name && field.visible === true)).filter(Boolean)
  const result = await getFormData(PAYMENT_ORDER_TABLE, {
    Id: orderId, _SysMenuId: menu.Id, _SelectFields: ['Id', 'KehuID', ...fields.map(field => field.Name)]
  })
  if (Number(result?.Code) === 2) return { status: 'empty', message: '关联订单不存在或已删除' }
  if (Number(result?.Code) !== 1 || !result.Data) throw new Error(result?.Msg || '订单信息读取失败，请重试')
  const row = result.Data
  if (text(row.Id) !== orderId || (text(task.KehuID) && text(row.KehuID) !== text(task.KehuID))) {
    throw new Error('关联订单信息不匹配，请重新打开任务')
  }
  return {
    status: 'ready', orderId, menuId: menu.Id, row,
    rows: fields.filter(field => field.Name !== 'HetongFJ').map(field => ({
      name: field.Name, label: field.Label || field.Name,
      value: paymentOrderValue(field, row[field.Name], displayValue)
    })),
    contractField: fields.find(field => field.Name === 'HetongFJ' && field.Id && field.component === 'FileUpload') || null
  }
}
