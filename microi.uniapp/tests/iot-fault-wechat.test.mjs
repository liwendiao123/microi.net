import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import crypto from 'node:crypto'
import vm from 'node:vm'

const sender = fs.readFileSync(new URL('../src/tenants/xjy/api-engines/xjy-iot-fault-wechat.js', import.meta.url), 'utf8')
const runtime = fs.readFileSync(new URL('../src/tenants/xjy/api-engines/xjy-iot-fault-runtime.js', import.meta.url), 'utf8')
const config = JSON.parse(fs.readFileSync(new URL('../src/tenants/xjy/notifications/iot-fault.config.json', import.meta.url), 'utf8'))
const mp = 'db25b413-c13d-4cbd-85b6-6ff7c45f6a13'
const supervisorRole = '1c4283aa-68c4-4680-a066-f931f593435e'
const legacyPage = 'pages/business/detail?key=deviceFaults&id=$FaultId$'
const detailPage = 'pages/native-form/index?table=diy_xjy_iot_fault&id=fault-1&mode=View&menuId=01M6D9BGBVYEA0BF6EBJ9W1GTS&title=' + encodeURIComponent('设备故障报警详情')
function fixture(options = {}) {
  const fault = { Id: 'fault-1', ParentId: 'device', OpenKey: 'device', TenantId: 'merchant', DeviceStatus: '故障中', Status: '待接单',
    RecipientId: 'tech', SupportUserId: 'support', WxNotifyState: '待发送', WxNextCheckAt: '2026-11-12 10:00:00',
    FirstReportedAt: '2026-11-12 09:59:00', CustomerName: '测试客户', DeviceName: '饮水机', Location: '三楼', FaultDescription: '传感器故障', ...options.fault }
  const users = ['tech', 'support', 'new-tech', 'customer-tech'].map(Id => ({ Id, Name: Id, TenantId: 'merchant', State: 1, RoleIds: '["service"]', WxMpId: mp, WxOpenId: `openid-${Id}` }))
  const rule = { Id: 'rule', Key: 'xjy_iot_fault_wechat', Type: '["微信公众号模板消息"]', IsEnable: 1, Receivers: '[]', ReceiversRoles: '[]', WxTplMsgId: 'template', ...options.rule }
  const template = { WxMpId: mp, TemplateId: 'template-id', MiniProgramAppId: 'mini-app', MiniProgramPagePath: config.template.MiniProgramPagePath, ...options.template }
  const device = { Id: 'device', TenantId: 'merchant', DingdanID: 'order', KehuID: 'customer', ...options.device }
  const order = { Id: 'order', TenantId: 'merchant', KehuID: 'customer', ShouhouRYID: 'tech', ZhaunshuKFID: 'support', ...options.order }
  const customer = { TenantId: 'merchant', ShouhouRYID: 'customer-tech', ZhuanshuKFID: 'support', ...options.customer }
  const logs = [], sends = [], writes = [], cache = new Map(), queries = []
  let serial = 0, bits = '400000', previous = null
  const db = { FromSql(sql) { const p = {}; queries.push({ sql, p }); return {
    AddInParameter(k, v) { p[k] = v; return this },
    First() {
      if (sql.includes('orders.ZhaunshuKFID')) {
        if (device.IsDeleted || order.IsDeleted || device.DingdanID !== order.Id ||
          device.TenantId !== order.TenantId || device.KehuID !== order.KehuID || p['@tenant'] !== order.TenantId) return null
        const OrderSupportId = order.ZhaunshuKFID?.trim() || null
        const CustomerSupportId = !customer.IsDeleted && customer.TenantId === order.TenantId
          ? customer.ZhuanshuKFID?.trim() || null : null
        return { OrderSupportId, CustomerSupportId, SupportUserId: OrderSupportId ?? CustomerSupportId }
      }
      if (sql.includes('FROM sys_role WHERE')) return options.deletedSupervisor ? null : { Id: supervisorRole }
      if (sql.includes('FROM Diy_KehuSB')) return device
      if (sql.includes('FROM diy_yuelong_device')) return { OrgId: device.TenantId, Remark: JSON.stringify({ Provider: 'xinjiyuan', Command: '0004', FaultBits: bits }) }
      if (sql.includes('WHERE OpenKey')) return previous
      if (sql.includes('FROM diy_xjy_iot_fault')) return p['@id'] === fault.Id ? { ...fault } : null
      return null
    },
    ToArray() {
      if (sql.includes('sys_rolelimit')) return options.noRead ? [] : [{ Permission: '["Read"]' }]
      if (sql.includes('FROM sys_user WHERE TenantId')) return users.filter(user =>
        user.TenantId === p['@tenant'] && user.State === 1 && !user.IsDeleted && user.WxMpId === p['@mp'] &&
        user.WxOpenId && JSON.parse(user.RoleIds).some(role => (role.Id || role) === p['@role']))
      if (sql.includes('WxNextCheckAt')) return options.due || []
      return []
    }
  } } }
  const V8 = { OsClient: 'xjy', InvokeType: options.omitInvokeType ? undefined : (options.invokeType || 'Server'), CurrentUser: { Id: 'admin', Level: 9999 }, Db: db, DbTrans: db,
    SysConfig: { ServerPrivateSettings: options.noSecret ? {} : { 'Integration.WeChat.Mp.wx82a711fd5f35953d.AppSecret': 'test-secret' } },
    Method: { NewUlid: () => `new-${++serial}`, ProtectApiEngineSecret: s => Buffer.from(s).toString('base64'), UnprotectApiEngineSecret: s => Buffer.from(s, 'base64').toString() },
    EncryptHelper: { SHA256: s => crypto.createHash('sha256').update(s).digest('hex') },
    Cache: { Get: k => cache.get(k), Set: (k, v) => cache.set(k, v) },
    Http: { PostResponse(p) {
      if (p.Url.endsWith('/stable_token')) return { StatusCode: 200, Content: '{"access_token":"test-token","expires_in":7200}' }
      const body = JSON.parse(p.PostParamString)
      assert.ok(logs.some(l => l.ReceiverUserId === body.touser.replace('openid-', '') && JSON.parse(l.MsgResult).State === 'Dispatching'))
      sends.push(body)
      if (options.unknown) throw new Error('secret test-token')
      if (options.failTech && body.touser === 'openid-tech') return { StatusCode: 200, Content: '{"errcode":43004}' }
      return { StatusCode: 200, Content: '{"errcode":0,"msgid":4778070000000000001}' }
    } },
    FormEngine: {
      GetFormData(table, p) {
        const data = table === 'sys_user' || table === 'Sys_User' ? (p.Id === 'admin' ? { Id: 'admin', State: 1, Level: 9999, RoleIds: '["admin"]' } : users.find(u => u.Id === p.Id)) :
          table === 'Diy_KehuSB' ? device : table === 'Diy_Dingdan' ? order : table === 'Diy_Kehu' ? customer :
          table === 'mic_msgset' ? rule : table === 'wx_tpl_msg' ? template : table === 'wx_mp' ? { AppId: 'wx82a711fd5f35953d' } :
          table === 'mic_msg_event_log' ? logs.find(l => p._Where.every(([k, , v]) => l[k] === v)) : null
        return data ? { Code: 1, Data: data } : { Code: 2 }
      },
      GetTableData() { return { Code: 1, Data: [{ Id: 'admin', Level: 9999 }] } },
      AddFormData(table, row) {
        writes.push({ table, row: { ...row } })
        if (table === 'diy_xjy_iot_fault') { previous = { ...row }; return { Code: 1 } }
        if (logs.some(l => l.EventId === row.EventId && l.ChannelType === row.ChannelType && l.ReceiverUserId === row.ReceiverUserId)) return { Code: 0 }
        logs.push({ ...row }); return { Code: options.loseClaim ? 0 : 1 }
      },
      UptFormData(table, row) {
        writes.push({ table, row: { ...row } })
        if (table === 'diy_xjy_iot_fault') Object.assign(fault, row)
        else { if (options.finishFailure) return { Code: 0 }; Object.assign(logs.find(l => l.Id === row.Id), row) }
        return { Code: 1 }
      }
    }, ApiEngine: { Run(key, p) { assert.equal(key, 'xjy-iot-fault-wechat'); return run(p) } }
  }
  function exec(code, p) { return new Function('V8', 'DateNow', 'DateAdd', code)({ ...V8, Param: p }, () => '2026-11-12 10:00:00', () => '2026-11-12 10:01:00') }
  function run(p = {}) { return exec(sender, { Action: 'Dispatch', Id: fault.Id, ...p }) }
  return { run, ingest: () => exec(runtime, { Action: 'Ingest', ParentId: device.Id }), setBits: v => { bits = v }, fault, users, logs, sends, writes, queries }
}

test('新故障保存默认售后和订单专属客服，无需人工指派', () => {
  const f = fixture(); assert.equal(f.ingest().Code, 1)
  const row = f.writes[0].row
  assert.equal(row.RecipientId, 'tech'); assert.equal(row.SupportUserId, 'support')
  assert.equal(row.RecipientSource, '合同售后'); assert.equal(row.SupportSource, '合同专属客服')
  assert.equal(row.WxNextCheckAt, '2026-11-12 10:00:00')
})
test('旧宿主内部调用缺失 InvokeType 时兼容参数传递；明确 Client 不能伪装 Server', () => {
  const old = fixture({ omitInvokeType: true })
  assert.equal(old.run({ Action: 'Tick', _InvokeType: 'Server' }).Code, 1)
  assert.equal(old.run({ Action: 'Process', _InvokeType: 'Server' }).Code, 1)
  assert.equal(old.sends.length, 2)
  const missing = fixture({ omitInvokeType: true })
  assert.equal(missing.run().Code, 0)
  const client = fixture({ invokeType: 'Client' })
  assert.equal(client.run({ _InvokeType: 'Server' }).Code, 0)
  assert.equal(client.sends.length, 0)
})
test('合同无有效售后时回退客户售后，客服始终作为独立职责', () => {
  const f = fixture({ order: { ShouhouRYID: '' } }); f.ingest()
  assert.equal(f.writes[0].row.RecipientId, 'customer-tech'); assert.equal(f.writes[0].row.SupportUserId, 'support')
  const cross = fixture({ order: { TenantId: 'other' } }); cross.ingest(); assert.equal(cross.writes[0].row.RecipientId, 'customer-tech')
})
test('按当前订单和同商家有效客服主管投递，旧客服与普通客服不进入账本', () => {
  const f = fixture({ fault: { SupportUserId: 'customer-tech' } })
  const supervisor = { ...f.users[0], Id: 'supervisor', WxOpenId: 'openid-supervisor', RoleIds: JSON.stringify([{ Id: supervisorRole }]) }
  f.users.push(supervisor, { ...supervisor, Id: 'foreign', TenantId: 'other' },
    { ...supervisor, Id: 'disabled', State: 0 }, { ...supervisor, Id: 'unbound', WxOpenId: '' })
  f.run()
  f.run()
  assert.deepEqual(f.sends.map(send => send.touser), ['openid-tech', 'openid-support', 'openid-supervisor'])
  assert.deepEqual(f.logs.map(log => log.ReceiverUserId), ['tech', 'support', 'supervisor'])
})
test('有效订单未配置客服时只通知客户专属客服，已配置时仅通知订单专属客服', () => {
  for (const ZhaunshuKFID of [null, '', '   ', 'support']) {
    const f = fixture({ order: { ZhaunshuKFID }, customer: { ZhuanshuKFID: 'customer-tech' } })
    const useOrder = Boolean(ZhaunshuKFID?.trim())
    f.ingest()
    f.run()
    const expected = useOrder ? 'support' : 'customer-tech'
    assert.equal(f.writes[0].row.SupportUserId, expected)
    assert.equal(f.writes[0].row.SupportSource, useOrder ? '合同专属客服' : '客户专属客服')
    assert.deepEqual(f.sends.map(send => send.touser), ['openid-tech', `openid-${expected}`])
  }
  const unavailable = fixture({ customer: { ZhuanshuKFID: 'customer-tech' } })
  unavailable.users.find(user => user.Id === 'support').State = 0
  unavailable.run()
  assert.deepEqual(unavailable.sends.map(send => send.touser), ['openid-tech'])
})
test('无有效关联订单或无同商家的有效客户时不扩大发送范围', () => {
  for (const order of [{ Id: 'missing' }, { IsDeleted: 1 }, { KehuID: 'another' }, { TenantId: 'another' }]) {
    const f = fixture({ order })
    f.ingest()
    f.run()
    assert.equal(f.writes[0].row.SupportUserId, null)
    assert.deepEqual(f.sends.map(send => send.touser), ['openid-tech'])
  }
  for (const customer of [{ IsDeleted: 1 }, { TenantId: 'another' }, { ZhuanshuKFID: '' }]) {
    const f = fixture({ order: { ZhaunshuKFID: '' }, customer })
    f.ingest()
    f.run()
    assert.equal(f.writes[0].row.SupportUserId, null)
    assert.deepEqual(f.sends.map(send => send.touser), ['openid-tech'])
  }
})
test('客服主管兼任订单客服只收一次，已删除主管角色不扩大范围', () => {
  const same = fixture()
  same.users[1].RoleIds = JSON.stringify([supervisorRole])
  same.run()
  assert.deepEqual(same.sends.map(send => send.touser), ['openid-tech', 'openid-support'])
  const removed = fixture({ deletedSupervisor: true })
  removed.users[2].RoleIds = JSON.stringify([supervisorRole])
  removed.run()
  assert.deepEqual(removed.sends.map(send => send.touser), ['openid-tech', 'openid-support'])
})
test('持续相同故障不新建；恢复后再次发生才新建一次事件', () => {
  const f = fixture(); f.ingest(); f.ingest()
  assert.equal(f.writes.filter(w => w.table === 'diy_xjy_iot_fault' && w.row.OpenKey === 'device').length, 1)
  f.setBits('000000'); f.ingest(); f.setBits('200000'); f.ingest()
  assert.equal(f.writes.filter(w => w.row.WxNotifyState === '待发送').length, 2)
})
test('首次投递分别通知两人，消息字段和链接来自故障详情，预览不写入', () => {
  const f = fixture(), preview = f.run({ Action: 'Preview' })
  assert.equal(preview.Code, 1); assert.equal(f.writes.length, 0)
  assert.equal(preview.Data.PagePath, detailPage)
  assert.equal(preview.Data.RepeatingReminder, false); assert.doesNotMatch(JSON.stringify(preview), /openid|test-secret/)
  const r = f.run(); assert.equal(r.Data.Succeeded, 2)
  assert.deepEqual(f.sends.map(s => s.touser), ['openid-tech', 'openid-support'])
  assert.equal(f.sends[0].miniprogram.pagepath, detailPage)
  assert.equal(JSON.parse(f.logs[0].Payload).PagePath, detailPage)
  assert.equal(f.sends[0].data.time10.value, '2026-11-12 09:59:00')
  assert.equal(JSON.parse(f.logs[0].MsgResult).MsgId, '4778070000000000001')
})
test('旧模板配置仍可发送，跳转到与新模板相同的原生详情', () => {
  const f = fixture({ template: { MiniProgramPagePath: legacyPage } })
  assert.equal(f.run().Data.Succeeded, 2)
  assert.ok(f.sends.every(send => send.miniprogram.pagepath === detailPage))
})
test('已发通知打开旧入口后保留原报警与菜单，直接进入原生详情', async () => {
  const source = fs.readFileSync(new URL('../src/pages/business/detail.vue', import.meta.url), 'utf8')
  const method = source.match(/async loadDetail\([^)]*\) \{[\s\S]*?\n\t\t\t},/)[0]
  const urls = []
  const { loadDetail } = vm.runInNewContext(`({${method}})`, {
    uni: { redirectTo({ url }) { urls.push(url) } }
  })
  const state = {
    id: 'fault/1', menuId: 'source-menu',
    moduleConfig: { table: 'diy_xjy_iot_fault', nativeDetailTitle: '设备故障报警详情' },
    loadViewManifest() { assert.fail('旧详情不应读取报警记录') }
  }
  await loadDetail.call(state)
  const url = new URL(urls[0], 'https://fixture.invalid')
  assert.equal(url.pathname, '/pages/native-form/index')
  assert.equal(url.searchParams.get('id'), state.id)
  assert.equal(url.searchParams.get('menuId'), state.menuId)
  assert.equal(url.searchParams.get('mode'), 'View')
  assert.equal(url.searchParams.get('title'), state.moduleConfig.nativeDetailTitle)
  state.id = ''
  await loadDetail.call(state)
  assert.equal(urls.length, 1)
  assert.match(state.error, /缺少业务数据编号/)
})
test('永久按故障及接收人去重，不依赖时间或指派轮次', () => {
  const f = fixture(); f.run(); f.fault.AssignmentRevision = 3; f.run()
  assert.equal(f.sends.length, 2)
  f.fault.ManualRecipientId = 'new-tech'; f.fault.RecipientId = 'new-tech'; f.run()
  assert.equal(f.sends.length, 3); assert.equal(f.sends[2].touser, 'openid-new-tech')
  f.fault.ManualRecipientId = 'tech'; f.fault.RecipientId = 'tech'; f.run(); assert.equal(f.sends.length, 3)
  const same = fixture({ order: { ZhaunshuKFID: 'tech' } }); same.run(); assert.equal(same.sends.length, 1)
})
test('未绑定售后不妨碍客服；有效待接单故障绑定后只补售后首次通知', () => {
  const f = fixture(); f.users[0].WxOpenId = ''
  assert.equal(f.run({ Action: 'Process' }).Data.WaitingForBinding, 1); assert.equal(f.sends.length, 1)
  assert.equal(f.fault.RecipientId, 'tech'); assert.equal(f.fault.WxNextCheckAt, '2026-11-12 10:01:00')
  f.users[0].WxOpenId = 'openid-tech'; f.run({ Action: 'Process' })
  assert.equal(f.sends.length, 2); assert.equal(f.fault.WxNextCheckAt, null)
})
test('一人微信拒绝不阻塞另一人，失败及未知结果也不重复外发', () => {
  for (const options of [{ failTech: true }, { unknown: true }, { finishFailure: true }, { loseClaim: true }]) {
    const f = fixture(options); f.run(); f.run()
    assert.equal(f.sends.length, options.loseClaim ? 0 : 2)
    assert.equal(f.logs.length, 2)
  }
})
test('历史、恢复、变化和已接单故障不发送，手工处理历史也不打开新标记', () => {
  for (const patch of [{ WxNotifyState: null }, { DeviceStatus: '已恢复' }, { DeviceStatus: '故障已变化' }, { TaskId: 'task' }, { Status: '处理中' }, { OpenKey: null }]) {
    const f = fixture({ fault: patch }); f.run({ Action: 'Process' }); assert.equal(f.sends.length, 0)
    if (patch.WxNotifyState === null) { assert.equal(f.fault.WxNotifyState, null); assert.equal(f.writes.length, 0) }
  }
})
test('跨商家、失效账号、撤销读取权及错服务号绑定不能收通知', () => {
  for (const patch of [{ TenantId: 'other' }, { State: 0 }, { WxMpId: 'other' }]) {
    const f = fixture(); Object.assign(f.users[0], patch); f.run(); assert.equal(f.sends.length, 1)
  }
  const noRead = fixture({ noRead: true }); noRead.run(); assert.equal(noRead.sends.length, 0)
  const otherDevice = fixture({ device: { TenantId: 'other' } }); otherDevice.run(); assert.equal(otherDevice.sends.length, 0)
})
test('配置失效、外部调用及调用方伪造内容不能扩大接收范围', () => {
  for (const options of [{ rule: { IsEnable: 0 } }, { rule: { Receivers: '["outside"]' } }, { template: { MiniProgramPagePath: 'pages/task/detail' } }, { invokeType: 'Client' }]) {
    const f = fixture(options); assert.equal(f.run().Code, 0); assert.equal(f.sends.length, 0)
  }
  const f = fixture(); f.run({ ReceiverUserId: 'outside', TemplateData: {}, PagePath: 'evil' }); assert.equal(f.sends.length, 2)
  assert.ok(f.sends.every(s => s.miniprogram.pagepath.includes('fault-1')))
})
test('凭据缺失不领取账本，调度仍提交下次检查时间，不堵塞后续故障', () => {
  const f = fixture({ noSecret: true }); const r = f.run({ Action: 'Process' })
  assert.equal(r.Code, 1); assert.equal(r.DataAppend.DispatchCode, 0)
  assert.equal(f.logs.length, 0); assert.equal(f.fault.WxNextCheckAt, '2026-11-12 10:01:00')
})
test('模板文字Unicode截断且不伪造缺失时间，扫描有上限和索引时间条件', () => {
  const f = fixture({ fault: { FaultDescription: '😀'.repeat(30) } })
  assert.equal(Array.from(f.run({ Action: 'Preview' }).Data.TemplateData.thing12.value).length, 20)
  const invalid = fixture({ fault: { FirstReportedAt: '' } }); assert.equal(invalid.run().Code, 0)
  f.run({ Action: 'Tick' }); const q = f.queries.find(q => q.sql.includes('WxNextCheckAt'))
  assert.match(q.sql, /WxNextCheckAt<=@now/); assert.match(q.sql, /LIMIT 10/)
})
