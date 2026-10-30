function text(value) {
  return String(value ?? '').trim()
}

// 正式订单金额由后端同事务汇总。返回父页只回读这些派生字段，避免重载整单覆盖未保存的备注和联系人。
export async function loadOrderAmountValues(context, formEngine) {
  if (context.mode === 'Add') return {}
  const id = text(context.rowId || context.form?.Id)
  if (!id) return {}
  const fields = ['DingdanJE', 'DingdanXJ', 'HuanxinJE', 'YouhuiHHTZJ', 'YouhuiFD']
  const result = await formEngine.GetFormData('diy_dingdan', {
    Id: id,
    _SelectFields: ['Id', ...fields],
    ...(context.menuId ? { _SysMenuId: context.menuId } : {}),
    ...(context.tableChildAuth ? { _TableChildAuth: context.tableChildAuth } : {})
  })
  if (Number(result?.Code) !== 1 || !result.Data) throw new Error(result?.Msg || '订单金额读取失败')
  if (text(result.Data.Id) !== id) throw new Error('订单金额记录不匹配，请重新打开订单')
  const values = {}
  for (const field of fields) {
    const value = result.Data[field]
    // 零值与历史空值按服务器原样显示；字段缺失或非法值不能用零/旧金额冒充刷新成功。
    if (value === undefined || (value !== null && value !== '' &&
      (!['number', 'string'].includes(typeof value) || !Number.isFinite(Number(value))))) {
      throw new Error('订单金额返回不完整，请重新打开订单')
    }
    values[field] = value
  }
  return values
}

export function uniqueCooperationValues(orderProducts = []) {
  const values = []
  ;(Array.isArray(orderProducts) ? orderProducts : []).forEach((item) => {
    const value = text(item && item.HezuoFS)
    if (value && !values.includes(value)) values.push(value)
  })
  return values
}

// 对齐订单表单 InFormV8：按“商品 + 安装位置”分组，每条设备位置记录计数一次。
export function installationPositionText(positions = []) {
  const groups = []
  ;(Array.isArray(positions) ? positions : []).forEach((item) => {
    const productId = text(item && item.ShangpinID)
    const position = text(item && item.AnzhuangWZ)
    const model = text(item && item.ShangpinXH)
    const existing = groups.find((group) =>
      group.productId === productId && group.position === position
    )
    if (existing) {
      existing.count += 1
    } else {
      groups.push({ productId, position, model, count: 1 })
    }
  })
  return groups
    .map((item) => `${item.model}/${item.position} * ${item.count}`)
    .join('\n')
}

export function orderSummaryValues(orderProducts = [], positions = []) {
  const cooperation = uniqueCooperationValues(orderProducts)
  return {
    DingdanHZFS: cooperation.join(','),
    AllDingdanHZFS: cooperation,
    ShebeiAZWZ: installationPositionText(positions)
  }
}

export function orderSummarySubmitValues(values = {}) {
  return {
    DingdanHZFS: text(values.DingdanHZFS),
    AllDingdanHZFS: JSON.stringify(
      Array.isArray(values.AllDingdanHZFS) ? values.AllDingdanHZFS : []
    ),
    ShebeiAZWZ: text(values.ShebeiAZWZ)
  }
}

// 新增订单尚未保存商品子表时，显式提交零金额，避免只读字段或历史数据库默认值进入订单。
export function emptyOrderAmountValues() {
  return {
    DingdanJE: 0,
    DingdanXJ: 0,
    YouhuiHHTZJ: 0,
    YouhuiFD: 0,
    HuanxinJE: 0
  }
}
