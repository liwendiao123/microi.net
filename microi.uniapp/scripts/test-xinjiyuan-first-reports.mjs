import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

const engines = new URL('../../Microi-V8-Engine/集福鲤平台 (api.jifulii.com)/xjy.Product.Internal/接口引擎/集福鲤物联网/', import.meta.url)
const source = (name) => fs.readFileSync(new URL(name, engines), 'utf8')
const tcp = new Function('V8', 'DateNow', 'Date', 'console', source('[新纪源]设备 TCP 内部入口(xinjiyuan-device-uplink-tcp).js'))
const uplink = new Function('V8', 'DateNow', 'Date', source('[新纪源]设备上报接收(xinjiyuan-device-uplink).js'))

const address = '000B01473E04598A'
const registered = { Id: 'iot-test', TenantId: 'merchant-test', KehuSBID: '' }
const filterPayload = '0000159C000000000100200168'

function frame(command, payload, device = address) {
  const length = (16 + payload.length / 2).toString(16).padStart(4, '0')
  const body = `AA333380${length}${device}${command}${payload}`.toUpperCase()
  let crc = 0
  for (const byte of Buffer.from(body, 'hex')) {
    crc ^= byte << 8
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff
  }
  return `${body}${crc.toString(16).padStart(4, '0')}FCFF`.toUpperCase()
}

function fixture() {
  const state = { pending: new Map(), faults: [], snapshot: null, bound: false, registry: [registered], failFault: false, minute: 1, elapsed: 0 }
  const DateNow = () => `2026-11-24 15:${String(state.minute).padStart(2, '0')}:00`
  class Clock extends Date {
    static now() { return 1_790_000_000_000 + state.elapsed }
  }
  const form = (row) => { state.snapshot = { ...state.snapshot, ...row }; return { Code: 1 } }
  const database = {
    FromSql(sql) {
      const parameters = {}
      return {
        AddInParameter(name, value) { parameters[name] = value; return this },
        First() {
          if (sql.includes('FROM diy_yuelong_device')) return state.snapshot
          if (sql.includes('INNER JOIN') && state.bound && Object.values(parameters).includes(address)) {
            return { ...registered, Id: 'parent-test', ParentId: 'parent-test', IoTDeviceId: registered.Id, ShebeiBH: 'business-test' }
          }
          return null
        },
        ToArray() { assert.match(sql, /LIMIT 2 FOR UPDATE/); return parameters['@address'] === address ? state.registry : [] }
      }
    }
  }
  const cache = {
    SetIfNotExists: () => true,
    HashSet(key, field, value) { assert.equal(field, 'Report'); state.pending.set(key, value) },
    HashGet(key, field) { assert.equal(field, 'Report'); return state.pending.get(key) },
    Expire(key, seconds) { assert.ok(state.pending.has(key)); assert.equal(seconds, 7200); return true }
  }
  const V8 = {
    OsClient: 'test', Db: database, DbTrans: database, Cache: cache,
    Method: { AddSysLog() {} },
    FormEngine: {
      AddFormData(table, row, transaction) { assert.equal(transaction, database); return form(row) },
      UptFormData(table, row, transaction) { assert.equal(transaction, database); return form(row) }
    },
    ApiEngine: {
      Run(key, params, transaction) {
        if (key === 'xinjiyuan-device-uplink') return uplink({ ...V8, Param: params }, DateNow, Clock)
        if (key !== 'xjy-iot-fault-runtime') return { Code: 1 }
        assert.equal(transaction, database)
        assert.equal(params.Action, 'Ingest')
        const remark = JSON.parse(state.snapshot.Remark)
        assert.equal(remark.Command, '0004')
        if (state.failFault) return { Code: 0, Msg: '故障登记暂时失败' }
        state.faults.push(remark.FaultBits)
        return { Code: 1 }
      }
    }
  }
  state.receive = (command, payload, { direct = false, device = address, dryRun = false } = {}) => {
    const previous = state.snapshot
    const beforeFaults = state.faults.length
    const args = [{ ...V8, Param: { frameHex: frame(command, payload, device), DryRun: dryRun }, CurrentUser: dryRun ? { Level: 9999 } : null }, DateNow, Clock]
    const result = direct ? uplink(...args) : tcp(...args, { log() {} })
    if (result.Code !== 1) {
      state.snapshot = previous
      state.faults.length = beforeFaults
    }
    return result
  }
  state.remark = () => JSON.parse(state.snapshot.Remark)
  return state
}

test('校时应答兼容只支持四位年份的日期函数，并原样返回随机字节', () => {
  const dateNow = format => format.replace('yyyy', '2026').replace('MM', '11').replace('dd', '25')
    .replace('HH', '10').replace('mm', '29').replace('ss', '55')
  class BootDate extends Date {
    constructor(...args) { super(...(args.length ? args : [2026, 10, 25, 10, 29, 55])) }
  }
  const result = uplink({ Param: { frameHex: frame('000F', '5A'), DryRun: true }, CurrentUser: { Level: 9999 } }, dateNow, BootDate)
  assert.equal(result.Code, 1)
  assert.equal(result.Data.ResponseFrameHex.slice(28, -8), '000F5A1A0B190A1D3703')
})

test('校时应答按同一个日历日期计算星期日', () => {
  class PreviousDay extends Date {
    constructor(...args) { super(...(args.length ? args : [2026, 10, 28, 23, 59, 59])) }
  }
  const result = uplink({ Param: { frameHex: frame('000F', '00'), DryRun: true }, CurrentUser: { Level: 9999 } },
    format => format.startsWith('yyyy') ? '2026-11-29-00-00-03' : '26-11-29-00-00-03', PreviousDay)
  assert.equal(result.Code, 1)
  assert.equal(result.Data.ResponseFrameHex.slice(28, -8), '000F001A0B1D00000307')
})

test('老设备传感器2故障及恢复仍按0004入库并收到成功应答', () => {
  const device = fixture()
  device.bound = true
  const alarm = device.receive('0004', '400000')
  assert.equal(alarm.Code, 1)
  assert.equal(alarm.Data.ResponseFrameHex.slice(28, -8), '000400')
  assert.equal(device.remark().FaultBits, '400000')
  assert.equal(device.remark().FaultActive, true)
  const recovery = device.receive('0004', '000000')
  assert.equal(recovery.Code, 1)
  assert.equal(recovery.Data.ResponseFrameHex.slice(28, -8), '000400')
  assert.deepEqual(device.faults, ['400000', '000000'])
  assert.equal(device.remark().FaultActive, false)
})

test('已登记未绑定的 TCP 首报在绑定后第一次心跳补录，保留原时间和故障登记', () => {
  const device = fixture()
  assert.equal(device.receive('0007', filterPayload).Code, 0)
  device.minute = 2
  assert.equal(device.receive('0004', '020000').Code, 0)
  assert.equal(device.pending.size, 2)
  assert.equal(device.snapshot, null)
  assert.deepEqual(device.faults, [])

  device.bound = true
  device.minute = 3
  assert.equal(device.receive('0011', '2101').Code, 1)
  assert.equal(device.snapshot.F1Flux, 32)
  assert.equal(device.snapshot.F1FluxMax, 360)
  assert.equal(device.remark().FilterReportHex, filterPayload)
  assert.equal(device.remark().FilterReportAt, '2026-11-24 15:01:00')
  assert.equal(device.remark().FieldReportedAt.F1Flux, '2026-11-24 15:01:00')
  assert.equal(device.remark().FaultUpdatedAt, '2026-11-24 15:02:00')
  assert.equal(device.remark().FieldSourceCommand.FaultBits, '0004')
  assert.equal(device.remark().Command, '0011')
  assert.equal(device.remark().PayloadHex, '2101')
  assert.equal(device.snapshot.LastPushTime, '2026-11-24 15:03:00')
  assert.deepEqual(device.faults, ['020000'])
  device.receive('0011', '2201')
  assert.deepEqual(device.faults, ['020000'])
})

test('已绑定设备正常直报并保留更新的真实数据，故障恢复先于较早缓存', () => {
  const device = fixture()
  device.receive('0004', '020000')
  device.receive('0007', filterPayload)
  device.bound = true
  device.minute = 2
  const updated = '0000159C000000000100290168'
  assert.equal(device.receive('0007', updated).Code, 1)
  assert.equal(device.receive('0004', '000000').Code, 1)
  assert.equal(device.receive('0011', '2101').Code, 1)
  assert.equal(device.snapshot.F1Flux, 41)
  assert.equal(device.remark().FaultBits, '000000')
  assert.deepEqual(device.faults, ['020000', '000000'])
})

test('未绑定期间先报警后恢复，只补录最后一次故障状态', () => {
  const device = fixture()
  device.receive('0004', '020000')
  device.minute = 2
  device.receive('0004', '000000')
  device.bound = true
  assert.equal(device.receive('0011', '2101').Code, 1)
  assert.equal(device.remark().FaultActive, false)
  assert.deepEqual(device.faults, ['000000'])
})

test('绑定后直接收到恢复报文时优先消费当前报文，过期滤芯也不补录', () => {
  const device = fixture()
  device.receive('0004', '020000')
  device.receive('0007', filterPayload)
  device.bound = true
  device.elapsed = 7200001
  assert.equal(device.receive('0004', '000000').Code, 1)
  assert.equal(device.remark().FilterReportAt, undefined)
  assert.deepEqual(device.faults, ['000000'])
})

test('未登记、重复登记、长度异常、预检及公开兼容入口均不暂存', () => {
  const device = fixture()
  device.receive('0007', filterPayload, { device: '1111111111111111' })
  device.receive('0007', '0102')
  device.receive('0004', '020000', { direct: true })
  device.receive('0004', '020000', { dryRun: true })
  device.registry = [registered, { ...registered, Id: 'other-iot' }]
  device.receive('0004', '020000')
  assert.equal(device.pending.size, 0)
})

test('故障登记失败回滚快照，保留暂存供后续心跳重试', () => {
  const device = fixture()
  device.receive('0004', '020000')
  device.bound = true
  device.failFault = true
  assert.equal(device.receive('0011', '2101').Code, 0)
  assert.equal(device.snapshot, null)
  assert.equal(device.pending.size, 1)
  device.failFault = false
  assert.equal(device.receive('0011', '2101').Code, 1)
  assert.deepEqual(device.faults, ['020000'])
})
