export const ORDER_PRODUCT_OVERVIEW_ENGINE = 'xjy-order-product-overview'

// 只接受整单完整汇总；预览页、截断结果和失败响应不能显示成零台。
export async function loadOrderProductOverview({ orderId, menuId, run } = {}) {
  if (!orderId || !menuId || typeof run !== 'function') throw new Error('缺少订单商品授权上下文')
  const result = await run(ORDER_PRODUCT_OVERVIEW_ENGINE, { OrderId: orderId, OrderSysMenuId: menuId })
  if (Number(result?.Code) !== 1) throw new Error(result?.Msg || '商品概览加载失败')
  const data = result.Data
  const count = value => Number.isSafeInteger(value) && value >= 0
  if (!data || data.Complete !== true || data.OrderId !== orderId || !Array.isArray(data.Items) ||
      !count(data.RowCount) || !count(data.MissingQuantityCount) || data.MissingQuantityCount > data.RowCount) {
    throw new Error('商品概览数据不完整，请重试')
  }
  const keys = new Set()
  let rowCount = 0, total = 0, hasUnknown = false
  const items = data.Items.map(item => {
    if (!item || typeof item.Key !== 'string' || !item.Key || keys.has(item.Key) ||
        typeof item.ProductName !== 'string' || !item.ProductName || typeof item.Model !== 'string' || !item.Model ||
        !count(item.RowCount) || item.RowCount === 0 || (item.Quantity !== null && !count(item.Quantity))) {
      throw new Error('商品概览数据不完整，请重试')
    }
    keys.add(item.Key)
    rowCount += item.RowCount
    if (item.Quantity === null) hasUnknown = true
    else total += item.Quantity
    return { key: item.Key, name: item.ProductName, model: item.Model, quantity: item.Quantity }
  })
  if (rowCount !== data.RowCount || !Number.isSafeInteger(total) ||
      (hasUnknown ? data.TotalQuantity !== null || !data.MissingQuantityCount
        : data.MissingQuantityCount !== 0 || !count(data.TotalQuantity) || data.TotalQuantity !== total)) {
    throw new Error('商品概览合计不一致，请重试')
  }
  return { status: 'ready', items, total: data.TotalQuantity, missing: data.MissingQuantityCount }
}
