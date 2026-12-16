import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = fs.readFileSync(new URL('../src/tenants/xjy/api-engines/task-device-submit-before.js', import.meta.url), 'utf8')
const runEvent = new vm.Script(`(function () { ${source}\n })()`)
const completionSource = fs.readFileSync(new URL('../src/tenants/xjy/api-engines/DevicePic.js', import.meta.url), 'utf8')
const runCompletion = new Function('V8', completionSource)
const taskDevice = {
  Id: 'task-device', ShouhouDDID: 'task', KehuSBID: 'device', ShebeiBH: 'number', DingdanSPID: 'product',
  DingdanID: 'order', TaskOrderId: 'order', TenantId: 'merchant', KehuID: 'customer',
  ZhuangtaiZ: 2, Leixing: '维修', LeixingZ: 4, FuwuZT: '未完成', FuwuZTZ: '0'
}
const customerDevice = { Id: 'device', DingdanID: 'order', DingdanSPID: 'product', ShebeiWZID: 'position', ShebeiBH: 'number' }
const position = { Id: 'position', Zhuangtai: '待安装' }
const values = {
  Id: 'task-device', ChuliJG: '已维修', AnzhuangWZ: '一楼', AnzhuangWZ_Lat: 30, AnzhuangWZ_Lng: 120,
  JieguoTP: '[{"Path":"img/photo.jpg"}]'
}
const details = { Remark: '已检查阀门', LocationUpdated: true }

function execute({
  action = `xjy-complete-task-device:${JSON.stringify(details)}`, submitAction = 'Update', currentUserId = 'engineer',
  service = taskDevice, devices = [customerDevice], positions = [position],
  input = values, failTable = '', notSave = []
} = {}) {
  const pending = []
  const form = { ...input }
  const transaction = {
    FromSql(sql) {
      const params = {}
      return {
        AddInParameter(name, value) { params[name] = value; return this },
        First() {
          assert.match(sql, /u\.Id=t\.ShouhouRYID AND u\.TenantId=t\.TenantId/)
          assert.match(sql, /u\.State=1.*FOR UPDATE/)
          assert.equal(params['@id'], 'task-device')
          assert.equal(params['@userId'], currentUserId)
          return service
        },
        ToArray() {
          assert.match(sql, /FOR UPDATE/)
          assert.equal(params['@tenantId'], 'merchant')
          assert.equal(params['@customerId'], 'customer')
          if (sql.includes('FROM Diy_KehuSB')) {
            assert.equal(params['@deviceId'], service.KehuSBID)
            assert.equal(params['@deviceNumber'], service.ShebeiBH)
            assert.equal(params['@orderId'], service.TaskOrderId)
            return devices
          }
          assert.match(sql, /z\.DingdanSPID=p\.Id/)
          assert.match(sql, /p\.KehuID=o\.KehuID AND p\.TenantId=o\.TenantId/)
          assert.equal(params['@orderId'], customerDevice.DingdanID)
          assert.equal(params['@productId'], customerDevice.DingdanSPID)
          assert.equal(params['@deviceNumber'], customerDevice.ShebeiBH)
          assert.equal(params['@positionId'], devices[0].ShebeiWZID)
          return positions
        }
      }
    }
  }
  const V8 = {
    Param: { _RowAction: action, _FormData: input, _NotSaveField: notSave },
    CurrentUser: { Id: currentUserId, RoleName: '售后工程师' },
    FormSubmitAction: submitAction,
    OldForm: { Id: 'task-device' },
    Form: form,
    DbTrans: transaction,
    FormEngine: {
      UptFormData(table, patch, passedTransaction) {
        assert.equal(passedTransaction, transaction)
        if (table === failTable) return { Code: 0, Msg: '模拟写入失败' }
        pending.push({ table, patch })
        return { Code: 1 }
      }
    }
  }
  const result = runEvent.runInNewContext({ V8 })
  return { result, pending, form }
}

test('负责工程师无需合同编辑权，在一个事务内同步设备、照片和订单位置', () => {
  const execution = execute()
  assert.equal(execution.result, undefined)
  assert.deepEqual(execution.pending.map(({ table }) => table), ['Diy_KehuSB', 'diy_shebeiwz'])
  assert.equal(execution.pending[0].patch.Beizhu, details.Remark)
  assert.equal(execution.pending[0].patch.JieguoZP, values.JieguoTP)
  assert.equal(execution.pending[1].patch.AnzhuangWZ, values.AnzhuangWZ)
  assert.equal(execution.pending[1].patch.AnzhuangWZ_Lat, values.AnzhuangWZ_Lat)
  assert.equal(execution.form.FuwuZTZ, '1')
})

test('普通表单保存沿用原行为', () => {
  const execution = execute({ action: 'Edit' })
  assert.equal(execution.result, undefined)
  assert.equal(execution.pending.length, 0)
  assert.equal(execution.form.FuwuZT, undefined)
})

test('重试已完成的设备返回回执，并拒绝再次修改记录', () => {
  const execution = execute({ service: { ...taskDevice, FuwuZT: '已完成', ZhuangtaiZ: 11 } })
  assert.equal(execution.result.Code, 0)
  assert.equal(execution.result.Msg, '这台设备已提交，已保留原处理结果')
  assert.equal(execution.pending.length, 0)
})

test('安装照片按主库任务类型归档，维修不覆盖安装历史照片', () => {
  const input = { ...values, ZhengmianZP: '[{"Path":"img/front.jpg"}]' }
  assert.equal(execute({ input }).pending[0].patch.ZhengmianZP, undefined)
  assert.equal(execute({ input, service: { ...taskDevice, Leixing: '安装', LeixingZ: 1 } }).pending[0].patch.ZhengmianZP, input.ZhengmianZP)
})

test('无合同的存量设备按同客户唯一关联完成，可省略位置和备注', () => {
  const result = execute({
    action: 'xjy-complete-task-device:{}',
    service: { ...taskDevice, KehuSBID: '', DingdanID: '', TaskOrderId: '', DingdanSPID: '' },
    devices: [{ Id: 'device', ShebeiBH: 'number' }],
    input: { Id: 'task-device', ChuliJG: '' }
  })
  assert.equal(result.form.FuwuZT, '已完成')
  assert.deepEqual(result.pending.map(({ table }) => table), ['Diy_KehuSB'])
  assert.equal(result.pending[0].patch.Beizhu, undefined)
  assert.equal(result.pending[0].patch.KehuSB_Lat, undefined)
})

for (const [reason, overrides] of [
  ['非当前负责人或跨商家', { service: null }],
  ['匿名', { currentUserId: '' }],
  ['工单已进入下一阶段', { service: { ...taskDevice, ZhuangtaiZ: 11 } }],
  ['客户设备关联不唯一', { devices: [customerDevice, customerDevice] }],
  ['订单位置缺失', { positions: [] }],
  ['设备订单商品不一致', { devices: [{ ...customerDevice, DingdanSPID: 'different-product' }] }],
  ['试图改动订单归属', { input: { ...values, DingdanID: 'forged' } }],
  ['试图在动作参数中指定其他设备', { action: 'xjy-complete-task-device:{"DeviceId":"spoofed"}' }],
  ['提交无效坐标', { input: { ...values, AnzhuangWZ_Lat: 100 } }],
  ['试图排除完成状态写入', { notSave: ['FuwuZT'] }],
  ['新增记录冒充完成服务', { submitAction: 'Insert' }]
]) test(`${reason}时不写入`, () => {
  const execution = execute(overrides)
  assert.equal(execution.result.Code, 0)
  assert.equal(execution.pending.length, 0)
  assert.equal(execution.form.FuwuZT, undefined)
})

test('订单位置写入失败向表单事务返回失败，设备不能标记完成', () => {
  const execution = execute({ failTable: 'diy_shebeiwz' })
  assert.equal(execution.result.Code, 0)
  assert.equal(execution.result.Msg, '模拟写入失败')
  assert.equal(execution.pending.length, 1)
  assert.equal(execution.form.FuwuZT, undefined)
})

function complete(options = {}) {
  const initial = {
    diy_shouhousp: { ...taskDevice, OperatorTenantId: 'merchant', ...options.taskDevice },
    Diy_KehuSB: { ...customerDevice },
    diy_shebeiwz: { ...position }
  }
  const pending = structuredClone(initial)
  const writes = []
  const { Id, ...formValues } = values
  const user = options.user || { Id: 'engineer' }
  const transaction = {
    FromSql(sql) {
      const params = {}
      return {
        AddInParameter(name, value) { params[name] = value; return this },
        First() {
          if (sql.includes('SELECT FuwuZT')) {
            assert.equal(params['@rowId'], Id)
            assert.equal(params['@taskId'], 'task')
            return pending.diy_shouhousp
          }
          assert.match(sql, /u\.Id=t\.ShouhouRYID/)
          assert.match(sql, /FOR UPDATE/)
          return params['@userId'] === 'engineer' && params['@taskId'] === 'task' && params['@rowId'] === Id
            ? pending.diy_shouhousp : null
        },
        ToArray() {
          assert.match(sql, /FOR UPDATE/)
          assert.equal(params['@tenantId'], 'merchant')
          assert.equal(params['@customerId'], 'customer')
          if (sql.includes('FROM Diy_KehuSB')) {
            assert.equal(params['@deviceId'], 'device')
            assert.equal(params['@deviceNumber'], 'number')
            assert.equal(params['@orderId'], 'order')
            return [pending.Diy_KehuSB]
          }
          assert.equal(params['@productId'], 'product')
          assert.equal(params['@positionId'], 'position')
          return options.noPosition ? [] : [pending.diy_shebeiwz]
        }
      }
    }
  }
  const result = runCompletion({
    Param: {
      Action: 'CompleteTaskDevice',
      TaskDevice: {
        Id, TaskId: 'task', Values: { ...formValues, ZhengmianZP: '[]' }, ...details,
        ...options.payload
      }
    },
    CurrentUser: user,
    DbTrans: transaction,
    FormEngine: {
      UptFormData(table, patch, shared) {
        assert.equal(shared, transaction)
        writes.push({ table, patch })
        if (options.failTable === table) return { Code: 0, Msg: '模拟写入失败' }
        if (options.noWrite !== table) Object.assign(pending[table], patch)
        return { Code: 1 }
      }
    }
  })
  return { result, writes, stored: result.Code === 1 ? pending : initial }
}

for (const [Leixing, LeixingZ] of [['安装', 1], ['换芯+保养', 11], ['维修', 4]]) {
  test(`明确完成动作把${Leixing}设备的资料、状态和关联记录一起提交`, () => {
    const execution = complete({ taskDevice: { Leixing, LeixingZ } })
    assert.equal(execution.result.Code, 1)
    assert.equal(execution.result.Data.FuwuZT, '已完成')
    assert.equal(execution.result.Data.ShouhouDDID, 'task')
    assert.equal(execution.result.Data.AlreadySubmitted, false)
    assert.deepEqual(execution.writes.map(({ table }) => table), ['diy_shouhousp', 'Diy_KehuSB', 'diy_shebeiwz'])
    assert.equal(execution.writes[0].patch._InvokeType, 'Client')
    assert.equal(execution.stored.diy_shouhousp.FuwuZTZ, '1')
    assert.equal(execution.stored.Diy_KehuSB.JieguoZP, values.JieguoTP)
    assert.equal(execution.stored.Diy_KehuSB.Beizhu, details.Remark)
    assert.equal(execution.stored.Diy_KehuSB.ZhengmianZP, Leixing === '安装' ? '[]' : undefined)
    assert.equal(execution.stored.diy_shebeiwz.AnzhuangWZ, values.AnzhuangWZ)
  })
}

test('完成动作拒绝普通更新假成功和关联同步失败，重复提交只读回执', () => {
  for (const options of [{ noWrite: 'diy_shouhousp' }, { failTable: 'Diy_KehuSB' }, { failTable: 'diy_shebeiwz' }]) {
    const { result, stored } = complete(options)
    assert.equal(result.Code, 0)
    assert.equal(stored.diy_shouhousp.FuwuZTZ, '0')
    assert.equal(stored.Diy_KehuSB.Beizhu, undefined)
  }
  const repeated = complete({ taskDevice: { FuwuZT: '已完成', FuwuZTZ: '1', ZhuangtaiZ: 11 } })
  assert.equal(repeated.result.Data.AlreadySubmitted, true)
  assert.equal(repeated.writes.length, 0)
})

test('完成动作拒绝非负责人、错误工单、只读会话及关联异常，预检不写入', () => {
  for (const options of [
    { user: { Id: 'other' } }, { user: { Id: 'engineer', BaseLimit: '["OnlyGet"]' } },
    { user: { Id: 'engineer', _AccessKeySession: true } },
    { payload: { TaskId: 'other' } }, { payload: { Values: { TenantId: 'other' } } },
    { taskDevice: { ZhuangtaiZ: 1 } }, { noPosition: true }
  ]) {
    const execution = complete(options)
    assert.equal(execution.result.Code, 0)
    assert.equal(execution.writes.length, 0)
  }
  const preview = complete({ payload: { DryRun: true } })
  assert.equal(preview.result.Data.DryRun, true)
  assert.equal(preview.writes.length, 0)
})

test('已改派但账号跨商家与历史工单缺客户各自提示，且不写设备', () => {
  const wrongMerchant = complete({ taskDevice: { OperatorTenantId: 'other', KehuID: '' } })
  assert.equal(wrongMerchant.result.Msg, '当前服务人员不属于工单所属商家，请在电脑端重新指派')
  assert.equal(wrongMerchant.writes.length, 0)

  const missingCustomer = complete({ taskDevice: { KehuID: '' } })
  assert.equal(missingCustomer.result.Msg, '工单未关联客户，请在电脑端补齐客户后再提交设备处理结果')
  assert.equal(missingCustomer.writes.length, 0)
})
