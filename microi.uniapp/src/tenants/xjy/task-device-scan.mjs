const DEVICE_ID = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-hjkmnp-tv-z]{26})$/i
const DEVICE_QR = /^https:\/\/qr2xcx\.jifulii\.com\/?\?shebeiId=([^&#]+)(?:&repairCode=[a-f0-9]{64})?$/i
const text = (value) => String(value ?? '').trim()
const equal = (Name, Value) => ({ Name, Type: '=', Value })
const hasField = (row, name) => Object.prototype.hasOwnProperty.call(row, name)

function emptyField(name) {
  return [
    { ...equal(name, null), GroupStart: true },
    { ...equal(name, ''), AndOr: 'OR', GroupEnd: true }
  ]
}

export function parseTaskDeviceQr(value) {
  const scanned = text(value)
  const deviceId = DEVICE_QR.exec(scanned)?.[1] || scanned
  return DEVICE_ID.test(deviceId) ? deviceId : ''
}

export async function resolveTaskDeviceScan(taskId, deviceId, tableChildAuth, { getRows, getDeviceMenuId }) {
  if (!DEVICE_ID.test(deviceId)) throw new Error('未识别有效的设备二维码')
  if (!taskId || !tableChildAuth?.ParentSysMenuId || tableChildAuth.ParentRowId !== taskId) {
    throw new Error('当前任务的设备查询权限未就绪')
  }

  async function findTaskDevices(conditions) {
    const rows = await getRows('diy_shouhousp', {
      _TableChildAuth: tableChildAuth,
      _Where: [equal('ShouhouDDID', taskId), ...conditions],
      _SelectFields: ['Id', 'ShouhouDDID', 'KehuSBID', 'DingdanID', 'ShebeiBH'],
      _PageIndex: 1,
      _PageSize: 2
    })
    if (rows.some((row) => !row?.Id || row.ShouhouDDID !== taskId)) {
      throw new Error('任务设备查询结果与当前任务不一致')
    }
    return rows
  }

  const matches = await findTaskDevices([equal('KehuSBID', deviceId)])
  if (matches.length > 1) return { state: 'multiple' }
  if (matches.length === 1) {
    const [taskDevice] = matches
    // 设备关联字段可能被子表权限隐藏。授权查询已按档案 Id 精确筛选，只校验有回传的字段。
    if (hasField(taskDevice, 'KehuSBID') && text(taskDevice.KehuSBID).toLowerCase() !== deviceId.toLowerCase()) {
      return { state: 'conflict' }
    }
    return { state: 'matched', device: taskDevice }
  }

  const deviceMenuId = await getDeviceMenuId()
  if (!deviceMenuId) return { state: 'unverified' }

  // 存量明细缺少档案 Id 时，先从各自的授权列表核对客户和订单，再按设备编号查本单明细。
  const [tasks, devices] = await Promise.all([
    getRows('Diy_ShouhouDD', {
      _SysMenuId: tableChildAuth.ParentSysMenuId,
      _Where: [equal('Id', taskId)],
      _SelectFields: ['Id', 'KehuID', 'TenantId', 'DingdanID'],
      _PageIndex: 1,
      _PageSize: 1
    }),
    getRows('Diy_KehuSB', {
      _SysMenuId: deviceMenuId,
      _Where: [equal('Id', deviceId)],
      _SelectFields: ['Id', 'KehuID', 'TenantId', 'DingdanID', 'ShebeiBH'],
      _PageIndex: 1,
      _PageSize: 1
    })
  ])
  const [task] = tasks
  const [device] = devices
  const deviceNumber = text(device?.ShebeiBH)
  const deviceOrderId = text(device?.DingdanID)
  const taskOrderId = text(task?.DingdanID)

  if (task?.Id !== taskId || text(device?.Id).toLowerCase() !== deviceId.toLowerCase() ||
    !deviceNumber || !task.KehuID || task.KehuID !== device.KehuID ||
    !task.TenantId || task.TenantId !== device.TenantId ||
    (taskOrderId && taskOrderId !== deviceOrderId)) return { state: 'notFound' }

  const conditions = [
    equal('ShebeiBH', deviceNumber),
    ...(deviceOrderId ? [equal('DingdanID', deviceOrderId)] : emptyField('DingdanID'))
  ]
  const legacyMatches = await findTaskDevices(conditions)
  if (!legacyMatches.length) return { state: 'notFound' }
  if (legacyMatches.length > 1) return { state: 'multiple' }
  const [legacyDevice] = legacyMatches
  if ((hasField(legacyDevice, 'DingdanID') && text(legacyDevice.DingdanID) !== deviceOrderId) ||
    (hasField(legacyDevice, 'ShebeiBH') && text(legacyDevice.ShebeiBH) !== deviceNumber)) {
    return { state: 'conflict' }
  }
  if (hasField(legacyDevice, 'KehuSBID')) {
    if (text(legacyDevice.KehuSBID)) return { state: 'conflict' }
  } else {
    // 存量匹配必须证明关联为空，字段被隐藏时用同一授权条件在服务端核实。
    const unlinked = await findTaskDevices([...conditions, equal('Id', legacyDevice.Id), ...emptyField('KehuSBID')])
    if (unlinked.length !== 1 || unlinked[0].Id !== legacyDevice.Id) return { state: 'conflict' }
  }
  return { state: 'matched', device: legacyDevice }
}
