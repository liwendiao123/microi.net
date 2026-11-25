import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const require = createRequire(import.meta.url)
const { findSyncedXjyEngine } = require('./lib/workspace-paths.js')
const root = fileURLToPath(new URL('..', import.meta.url))
const scheduleKey = 'xjy-device-iot-schedule'
const deadline = '2026-11-25 10:00:30'
const recent = '2026-11-25 10:00:29'
const binding = { Id: 'parent', IoTDeviceId: 'iot', DeviceCode: '000a1234abcd5678' }
const row = {
  Id: 'original-command', Operation: 'power-on', TransportState: 'Queued', ExpiresAt: deadline,
  RequestedAt: '2026-11-25 10:00:00', PlanJson: '[]'
}

function engine(key, exports, now, V8 = {}) {
  const code = fs.readFileSync(findSyncedXjyEngine(root, key), 'utf8')
  const declarations = code.slice(0, code.lastIndexOf('\ntry'))
  return vm.runInNewContext(`${declarations}\n({ ${exports} })`, {
    DateNow: () => now, V8: { EncryptHelper: { Sha256Hex: () => 'revision' }, ...V8 }
  })
}

test('即时控制超时结束等待，迟到拒绝和成功仍按同一个编号查询', () => {
  const { summary } = engine('xjy-device-iot-control', 'summary', deadline)
  const { summary: beforeDeadline } = engine('xjy-device-iot-control', 'summary', recent)
  for (const state of ['Queued', 'Written', 'Unknown', 'NotAcceptedOrUnknown']) {
    const command = { ...row, TransportState: state }
    assert.equal(beforeDeadline(command).Terminal, false)
    assert.equal(beforeDeadline(command).WaitSeconds, 1)
    assert.equal(summary(command).CommandId, row.Id)
    assert.equal(summary(command).State, 'TimedOut')
    assert.equal(summary(command).Terminal, true)
    assert.equal(summary(command).Success, null)
  }
  assert.equal(summary({ ...row, TransportState: 'Expired' }).Success, false)
  assert.equal(summary({ ...row, TransportState: 'Prepared' }).State, 'ExpiredBeforeSend')
  assert.equal(summary({ ...row, TransportState: 'Confirmed', DeviceResult: 0 }).Success, true)
  assert.equal(summary({ ...row, TransportState: 'Rejected', DeviceResult: 1 }).Success, false)
  assert.equal(summary({ ...row, Operation: 'filter-reset' }).State, 'TimedOut')
  const offline = beforeDeadline({ ...row, TransportState: 'NotAcceptedOrUnknown', Message: '指令未接收：Offline' })
  assert.equal(offline.State, 'RejectedBeforeSend')
  assert.equal(offline.Terminal, true)
  assert.equal(offline.Success, false)
  assert.match(offline.Message, /设备控制连接已断开/)
})

test('周计划过期后是终态，同内容的迟到设备上报仍可核对原计划', () => {
  const { scheduleSummary, normalizeWeek } = engine('xjy-device-iot-schedule', 'scheduleSummary, normalizeWeek', deadline)
  const plan = { ...row, Operation: 'week-schedule', ProtocolProfile: 'v487-tail4-head4' }
  assert.equal(scheduleSummary(plan).State, 'TimedOut')
  assert.equal(scheduleSummary(plan).Terminal, true)
  assert.equal(scheduleSummary({ ...plan, TransportState: 'Prepared' }).State, 'ExpiredBeforeSend')
  assert.equal(scheduleSummary({ ...plan, TransportState: 'Draft' }).State, 'Draft')
  const readback = scheduleSummary(plan, { Profile: plan.ProtocolProfile, ReceivedAt: deadline, Days: normalizeWeek([]) })
  assert.equal(readback.CommandId, row.Id)
  assert.equal(readback.PlanVerified, true)
  assert.equal(readback.State, 'Reported')
})

test('两条准备接口只查询当前设备关联和有效期内的未完成指令', () => {
  const queries = []
  const connection = { FromSql(sql) {
    const values = {}
    queries.push({ sql, values })
    return { AddInParameter(key, value) { values[key] = value; return this }, First() { return null } }
  } }
  const { pending } = engine('xjy-device-iot-control', 'pending', deadline, { Db: connection, DbTrans: connection })
  const { schedulePending } = engine('xjy-device-iot-schedule', 'schedulePending', deadline, { DbTrans: connection })
  pending(binding, false)
  pending(binding, true)
  schedulePending(binding)
  for (const { sql, values } of queries) {
    assert.match(sql, /ParentId=@id AND IoTDeviceId=@iot AND DeviceAddress=@address/)
    assert.match(sql, /NOT IN \([^)]*'RejectedBeforeSend'[^)]*'ExpiredBeforeSend'\) AND ExpiresAt>@now/)
    assert.deepEqual(values, { '@id': binding.Id, '@iot': binding.IoTDeviceId, '@address': binding.DeviceCode.toUpperCase(), '@now': deadline })
  }
  assert.doesNotMatch(queries[0].sql, /FOR UPDATE/)
  assert.match(queries[1].sql, /FOR UPDATE$/)
  assert.match(queries[2].sql, /FOR UPDATE$/)
})

test('平台详情点击定时开关机时，HTTP 宿主参数可以通过校验并打开原弹窗', async () => {
  const enginePath = findSyncedXjyEngine(root, scheduleKey)
  const tenantRoot = path.resolve(path.dirname(enginePath), '../..')
  const eventPath = path.join(tenantRoot, '表单引擎', '客户设备（Diy_KehuSB）', '字段V8事件',
    '定时开关机（IoTControlSchedule）', '值变更V8事件（V8Code）.js')
  const runEvent = vm.runInNewContext(`(async function (V8) {\n${fs.readFileSync(eventPath, 'utf8')}\n})`)
  const runSchedule = vm.runInNewContext(`(async function (V8, DateNow, DateAdd) {\n${fs.readFileSync(enginePath, 'utf8')}\n})`)
  const device = { ...binding, Id: 'pc-device-fixture-0001', Provider: 'xinjiyuan', Enabled: 1,
    IoTControlMode: 'override', IoTControlActions: '["week-schedule"]' }
  const user = { Id: 'test-operator' }
  const actions = []
  const database = {
    FromSql(sql) {
      assert.match(sql, /^SELECT /)
      return {
        AddInParameter() { return this },
        First() {
          if (sql.includes('sys_menu')) return { Id: 'device-menu' }
          if (sql.includes('INNER JOIN diy_iot_device')) return device
          if (sql.includes('diy_yuelong_device')) return { IsOnline: 1, LastPushTime: recent, Remark: '{"Provider":"xinjiyuan"}' }
          return null
        },
        ToArray() { return [{ Name: 'IoTControlSchedule', Component: 'Button', Visible: 1, BindRole: '["operator"]' }] }
      }
    }
  }
  const runInspect = (transport = {}, roles = ['operator']) => runSchedule({
    CurrentUser: user, OsClient: 'xjy', Db: database,
    Param: { Action: 'Inspect', ParentId: device.Id, ApiEngineKey: scheduleKey, ...transport },
    FormEngine: {
      GetUserAuthorizationSnapshotAsync: async () => ({ IsActiveUser: true, UserId: user.Id, EffectiveRoleIds: roles }),
      DynamicToDiyTableRowParam: async request => request,
      GetTableData: () => ({ Code: 1, Data: [{ Id: device.Id }] })
    }
  }, () => deadline, () => '2026-11-25 09:57:00')

  const host = { _Lang: 'zh-CN', _RequestApiEngineKey: scheduleKey }
  await runEvent({
    FormMode: 'View', Form: device,
    ApiEngine: { Run: async (key, params) => {
      assert.equal(key, scheduleKey)
      assert.equal(params.Action, 'Inspect')
      assert.equal(params.ParentId, device.Id)
      actions.push('Inspect')
      return runInspect(host)
    } },
    Tips: message => assert.fail(message),
    OpenAppDialog: dialog => {
      assert.equal(dialog.AppKey, 'jifulii-crm')
      assert.equal(dialog.RoutePath, '/device-schedule')
      assert.equal(dialog.Data.ParentId, device.Id)
      actions.push('OpenAppDialog')
    }
  })
  assert.deepEqual(actions, ['Inspect', 'OpenAppDialog'])
  assert.equal((await runInspect()).Code, 1)
  assert.match((await runInspect({ ...host, unexpected: 'value' })).Msg, /不支持的参数：unexpected/)
  assert.match((await runInspect(host, [])).Msg, /当前角色不可见/)
})
