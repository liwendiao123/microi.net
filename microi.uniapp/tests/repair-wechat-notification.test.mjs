import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import crypto from 'node:crypto'

const source = fs.readFileSync(new URL('../src/tenants/xjy/api-engines/xjy-repair-notify-runtime.js', import.meta.url), 'utf8')
const directSource = fs.readFileSync(new URL('../src/tenants/xjy/api-engines/xjy-repair-wechat-direct.js', import.meta.url), 'utf8')
const mpId = 'db25b413-c13d-4cbd-85b6-6ff7c45f6a13'

// 模拟消息账本的唯一键；外部微信发送单独计数，验证重放不会再次调用供应商。
function fixture(options = {}) {
  const task = { Id: 'task-1', TaskSource: 'CustomerRepair', TenantId: 'merchant', KehuID: 'customer', ZhuangtaiZ: 1,
    ShouhouRYID: 'engineer', HouxuFZRID: 'support', ShouhouFWBH: 'SH123', CreateTime: '2026-11-11 16:12:51',
    KehuMC: '测试客户', BaoxiuLX: '["设备不出水","出水太小"]', Neirong: '', ShangpinMC: '饮水设备', AnzhuangWZ: '三楼茶水间', ...options.task }
  const notice = { Id: 'task-1', TaskId: 'task-1', TenantId: 'merchant', State: 'Done', Signature: 'engineer|support', Revision: 1, ...options.notice }
  const policy = { IsEnable: 1, Receivers: '[]', ReceiversRoles: '[]', ...options.policy }
  const rule = { Id: 'wechat-rule', Key: 'xjy_repair_wechat', IsEnable: 1, Type: '["微信公众号模板消息"]',
    Receivers: '[]', ReceiversRoles: '[]', WxTplMsgId: 'template', CreateTime: '2026-11-11 16:20:00', ...options.rule }
  const template = { Id: 'template', WxMpId: mpId, TemplateId: 'wx-template', MiniProgramAppId: 'mini-app',
    MiniProgramPagePath: 'pages/task/detail?id=$TaskId$', ...options.template }
  const users = options.users || [
    { Id: 'engineer', Name: '工程师', Account: 'engineer', State: 1, TenantId: 'merchant', RoleIds: '["service"]', WxMpId: mpId, WxOpenId: 'openid' },
    { Id: 'support', Name: '客服', Account: 'support', State: 1, TenantId: 'merchant', RoleIds: '["support"]' }
  ]
  const grants = options.grants || [{ RoleId: 'service', Name: '售后工程师', Permission: '["Read","接单"]' },
    { RoleId: 'support', Name: '客服', Permission: '["Read","商家验收通过"]' }]
  const logs = [], sends = [], writes = [], sqlCalls = [], tokenCalls = [], cache = new Map()
  const db = { FromSql(sql) { const p = {}; sqlCalls.push({ sql, p }); return {
    AddInParameter(key, value) { p[key] = value; return this },
    First() { return sql.includes('diy_xjy_repair_notice') ? notice : null },
    ExecuteNonQuery() {
      const row = logs.find(l => l.Id === p['@id'] && l.EventId === p['@event'] && l.ReceiverUserId === p['@receiver'] && l.ChannelType === p['@channel'] && !l.IsSuccess && l.MsgResult === p['@previous'])
      if (!row || options.loseCas) return 0
      row.MsgResult = p['@next']; return 1
    },
    ToArray() {
      if (sql.includes('sys_rolelimit')) return grants
      if (sql.includes('FROM sys_user')) return users.filter(u => u.TenantId === p['@tenant'] && u.State === 1)
      if (sql.includes('@enabledAt')) return options.candidates || []
      return []
    }
  } } }
  const V8 = { Param: {}, OsClient: 'xjy', InvokeType: options.invokeType || 'Server', CurrentUser: { Id: 'admin' }, DbTrans: db, Db: db,
    SysConfig: { ServerPrivateSettings: options.noSecret ? {} : { 'Integration.WeChat.Mp.wx82a711fd5f35953d.AppSecret': 'fixture-secret' } },
    Method: { NewUlid: () => `log-${logs.length}`,
      ProtectApiEngineSecret: s => Buffer.from(s).toString('base64'), UnprotectApiEngineSecret: s => Buffer.from(s, 'base64').toString() },
    EncryptHelper: { SHA256: s => crypto.createHash('sha256').update(s).digest('hex') },
    Cache: { Get: k => cache.get(k), Set(k, v, ttl) { assert.ok(ttl > 0); cache.set(k, v); return true } },
    Http: {
      GetResponse() { return { StatusCode: 200, Content: JSON.stringify({ template_list: [{ template_id: options.templateMissing ? 'other' : 'wx-template', content: ['thing8', 'thing12', 'thing17', 'time10', 'thing5'].map(k => `{{${k}.DATA}}`).join('\n') }] }) } },
      PostResponse(p) {
        const payload = JSON.parse(p.PostParamString)
        if (p.Url.endsWith('/stable_token')) { tokenCalls.push(payload); return { StatusCode: 200, Content: JSON.stringify(options.tokenError ? { errcode: options.tokenError, errmsg: 'contains fixture-secret' } : { access_token: 'fixture-token', expires_in: 7200 }) } }
        assert.match(p.Url, /^https:\/\/api.weixin.qq.com\/cgi-bin\/message\/template\/send\?access_token=/)
        // 外发前必须已持久领取账本。
        assert.ok(logs.some(l => JSON.parse(l.MsgResult).State === 'Dispatching'))
        sends.push(payload)
        if (options.networkUnknown) throw new Error('secret URL fixture-token')
        if (options.invalidTokenOnce && sends.length === 1) return { StatusCode: 200, Content: '{"errcode":40001}' }
        if (options.largeMsgId) return { StatusCode: 200, Content: '{"errcode":0,"msgid":4778080839576518657}' }
        return { StatusCode: 200, Content: JSON.stringify(options.providerFailure ? { errcode: 43004, errmsg: 'contains openid' } : { errcode: 0, msgid: 12345 }) }
      }
    },
    FormEngine: {
      GetFormData(table, p) {
        const data = table === 'Diy_ShouhouDD' ? task : table === 'diy_xjy_repair_notice' ? notice :
          table === 'Diy_Kehu' ? { Id: 'customer', TenantId: 'merchant' } : table === 'wx_tpl_msg' ? template :
          table === 'mic_msgset' ? (p._Where[0][2] === 'xjy_repair_wechat' ? rule : policy) :
          table === 'wx_mp' ? { Id: mpId, AppId: 'wx82a711fd5f35953d' } :
          table === 'sys_user' ? (p.Id === 'admin' ? { Id: 'admin', State: 1, Level: options.notAdmin ? 1 : 9999, RoleIds: '[{"Id":"admin-role","Name":"超级管理员"}]' } : users.find(u => u.Id === p.Id)) :
          table === 'mic_msg_event_log' ? logs.find(l => p._Where.every(([k, op, v]) => l[k] === v)) : null
        return data ? { Code: 1, Data: data } : { Code: 2 }
      },
      GetTableData(table, p) { return { Code: 1, Data: table === 'sys_role' ? (p._Where[0][2].includes('admin-role') ? [{ Id: 'admin-role', Level: 9999 }] : []) : logs.filter(l => l.EventId === p._Where[0][2]) } },
      AddFormData(table, row) {
        assert.equal(table, 'mic_msg_event_log')
        if (options.loseClaim) { logs.push({ ...row }); return { Code: 0 } }
        if (logs.some(l => l.EventId === row.EventId && l.ChannelType === row.ChannelType && l.ReceiverUserId === row.ReceiverUserId)) return { Code: 0 }
        writes.push({ table, row }); logs.push({ ...row }); return { Code: 1 }
      },
      UptFormData(table, row) { if (options.finishFailure) return { Code: 0 }; writes.push({ table, row }); Object.assign(logs.find(l => l.Id === row.Id), row); return { Code: 1 } }
    },
    ApiEngine: { Run(key, p) {
      if (key === 'xjy-repair-notify-runtime') return run(p)
      assert.equal(key, 'xjy-repair-wechat-direct')
      return direct(p)
    } }
  }
  function execute(code, param) { return new Function('V8', 'DateNow', 'DateAdd', code)({ ...V8, Param: param }, () => '2026-11-11 16:30:00', () => '2026-11-11 16:31:00') }
  function run(param = {}) { return execute(source, { Action: 'WechatPreview', Id: task.Id, ...param }) }
  function direct(param = {}) { return execute(directSource, { Action: 'Dispatch', Id: task.Id, ...param }) }
  return { run, direct, task, notice, users, logs, sends, writes, sqlCalls, tokenCalls, cache }
}

test('微信预览使用真实报修字段与具体任务路径，不发送、不暴露OpenID', () => {
  const f = fixture(), r = f.run()
  assert.equal(r.Code, 1)
  assert.deepEqual(r.Data.TemplateData, { thing8: { value: '测试客户' }, thing12: { value: '设备不出水、出水太小' },
    thing17: { value: '饮水设备' }, time10: { value: '2026-11-11 16:12:51' }, thing5: { value: '三楼茶水间' } })
  assert.equal(r.Data.PagePath, 'pages/task/detail?id=task-1')
  assert.equal(JSON.stringify(r).includes('openid'), false)
  assert.equal(f.sends.length, 0); assert.equal(f.writes.length, 0)
})
test('只发送给当前有权限、同商家且绑定同一服务号的收件人，独立于站内通知', () => {
  const f = fixture(), r = f.run({ Action: 'WechatProcess' })
  assert.equal(r.Code, 1); assert.equal(r.Data.Succeeded, 1)
  assert.equal(f.sends.length, 1); assert.equal(f.sends[0].touser, 'openid')
  assert.equal(f.logs[0].MsgEventId, 'wechat-rule')
  assert.equal(f.sends[0].url, 'https://saas.jifulii.com/#/shouhoudingdan?FormDataId=task-1')
  assert.deepEqual(f.sends[0].miniprogram, { appid: 'mini-app', pagepath: 'pages/task/detail?id=task-1' })
  assert.ok(f.writes.every(w => w.table === 'mic_msg_event_log'))
})
test('相同轮次重放不再次发送；未知或失败的原调用也不盲目重发', () => {
  for (const providerFailure of [false, true]) {
    const f = fixture({ providerFailure }); f.run({ Action: 'WechatProcess' }); const event = f.logs[0].EventId
    f.run({ Action: 'WechatProcess' }); assert.equal(f.sends.length, 1); assert.equal(f.logs[0].EventId, event)
  }
})
test('无绑定时等待绑定；错服务号、停用、跨商家和失去任务读取权均不能收到消息', () => {
  for (const patch of [{ WxOpenId: '' }, { WxMpId: 'other' }, { State: 2 }, { TenantId: 'other' }, { RoleIds: '[]' }]) {
    const f = fixture(); Object.assign(f.users[0], patch); f.run({ Action: 'WechatProcess' }); assert.equal(f.sends.length, 0)
  }
})
test('拒绝额外固定收件人、错误通道及失效的微信规则', () => {
  for (const rule of [{ Receivers: '["outside"]' }, { ReceiversRoles: '["role"]' }, { Type: '["平台内部"]' }, { IsEnable: 0 }]) {
    const f = fixture({ rule }); const r = f.run({ Action: 'WechatProcess' }); assert.equal(f.sends.length, 0); assert.notEqual(r.Data?.State, 'Succeeded')
  }
})
test('只处理已完成站内通知的客户报修，取消、其他来源及待更新的责任轮次不发送', () => {
  for (const options of [{ task: { ZhuangtaiZ: 5 } }, { task: { TaskSource: 'IoTFault' } }, { notice: { State: 'Pending' } }, { notice: { Signature: 'old|support' } }]) {
    const f = fixture(options); f.run({ Action: 'WechatProcess' }); assert.equal(f.sends.length, 0)
  }
})
test('人工补投只接受当前已授权接收人，不能使用参数扩大接收范围', () => {
  const f = fixture(); f.run({ Action: 'WechatProcess', ReceiverUserId: 'outside' }); assert.equal(f.sends.length, 0)
  f.run({ Action: 'WechatProcess', ReceiverUserId: 'engineer' }); assert.equal(f.sends.length, 1)
})
test('类型化文本按Unicode字符截断，时间使用本次报修时间，不伪造当前时间', () => {
  const f = fixture({ task: { BaoxiuLX: '[]', Neirong: '漏水'.repeat(40), ShangpinMC: '😀'.repeat(30) } }), r = f.run()
  assert.equal(r.Code, 1); assert.equal(Array.from(r.Data.TemplateData.thing12.value).length, 20)
  assert.equal(Array.from(r.Data.TemplateData.thing17.value).length, 20)
  const invalid = fixture({ task: { CreateTime: '' } }); invalid.run({ Action: 'WechatProcess' }); assert.equal(invalid.sends.length, 0)
})
test('发送失败明确报告失败状态，成功站内通知不掩盖微信失败', () => {
  const f = fixture({ providerFailure: true }), r = f.run({ Action: 'WechatProcess' })
  assert.equal(r.Data.State, 'Failed'); assert.equal(r.Data.Succeeded, 0); assert.equal(r.Data.Failed, 1)
})
test('不同责任轮次使用新事件，同一人兼任两职仍去重', () => {
  const f = fixture({ task: { HouxuFZRID: 'engineer' }, notice: { Signature: 'engineer|engineer' } })
  f.run({ Action: 'WechatProcess' }); assert.equal(f.sends.length, 1)
  f.notice.Revision = 2; f.run({ Action: 'WechatProcess' }); assert.equal(f.sends.length, 2)
  assert.notEqual(f.logs[0].EventId, f.logs[1].EventId)
})
test('客户端和未知动作不能进入内部微信发送', () => {
  const client = fixture({ invokeType: 'Client' }); assert.equal(client.run({ Action: 'WechatProcess' }).Code, 0); assert.equal(client.sends.length, 0)
  const unknown = fixture(); assert.equal(unknown.run({ Action: 'Other' }).Code, 0); assert.equal(unknown.sends.length, 0)
})
test('定时扫描绑定规则创建时间且有批次上限，复用已有调度入口', () => {
  const f = fixture(); f.run({ Action: 'Tick' })
  const q = f.sqlCalls.find(q => q.sql.includes('@enabledAt'))
  assert.ok(q); assert.equal(q.p['@enabledAt'], '2026-11-11 16:20:00')
  assert.match(q.sql, /LIMIT 10/); assert.match(q.sql, /NOT EXISTS/)
})

test('凭据缺失或微信拒绝令牌时不领取消息，修复配置后仍有发送机会', () => {
  for (const options of [{ noSecret: true }, { tokenError: 40125 }]) {
    const f = fixture(options), r = f.direct()
    assert.equal(r.Code, 0); assert.equal(f.logs.length, 0); assert.equal(f.sends.length, 0)
    assert.doesNotMatch(JSON.stringify(r), /fixture-secret|fixture-token|openid/)
  }
})
test('缓存只保存受保护令牌，稳定令牌不强制刷新，重复任务不额外请求令牌', () => {
  const f = fixture(); f.direct(); f.direct(); f.notice.Revision = 2; f.direct()
  assert.equal(f.tokenCalls.length, 1); assert.equal(f.tokenCalls[0].force_refresh, false)
  assert.equal(f.cache.size, 1); assert.doesNotMatch([...f.cache.values()].join(), /fixture-token/)
  assert.equal(JSON.parse(f.logs[0].MsgResult).MsgId, '12345')
})
test('只有微信明确拒绝无效令牌才重取一次，重发使用同一 client_msg_id', () => {
  const f = fixture({ invalidTokenOnce: true }), r = f.direct()
  assert.equal(r.Data.Succeeded, 1); assert.equal(f.tokenCalls.length, 2); assert.equal(f.sends.length, 2)
  assert.equal(f.sends[0].client_msg_id, f.sends[1].client_msg_id); assert.equal(f.logs.length, 1)
})
test('微信大整数消息编号保持原始十进制精度', () => {
  const f = fixture({ largeMsgId: true }); f.direct()
  assert.equal(JSON.parse(f.logs[0].MsgResult).MsgId, '4778080839576518657')
})
test('网络结果未知、回执保存失败、并发领取失败均不自动重发', () => {
  for (const options of [{ networkUnknown: true }, { finishFailure: true }, { loseClaim: true }]) {
    const f = fixture(options), first = f.direct(); f.direct()
    assert.equal(first.Data.Unknown, 1); assert.equal(f.sends.length, options.loseClaim ? 0 : 1)
    assert.doesNotMatch(JSON.stringify(first), /fixture-token|fixture-secret|openid/)
  }
})
test('只读诊断检查微信真实模板和字段，不向用户发送消息；非管理员拒绝诊断', () => {
  const f = fixture(), r = f.direct({ Action: 'Probe' })
  assert.equal(r.Data.FieldsMatch, true); assert.equal(f.sends.length, 0); assert.equal(f.logs.length, 0)
  assert.equal(fixture({ templateMissing: true }).direct({ Action: 'Probe' }).Code, 0)
  const denied = fixture({ notAdmin: true }); assert.equal(denied.direct({ Action: 'Probe' }).Code, 0); assert.equal(denied.tokenCalls.length, 0)
})
function incidentFixture(options = {}) {
  const id = '76477b65-6335-4a69-a5e6-c0af54941da1', receiver = '01KYKCYZ80AY8WNK9TZFFJ1A83'
  const f = fixture({ ...options, task: { Id: id, ShouhouRYID: receiver, HouxuFZRID: '' },
    notice: { Id: id, TaskId: id, Signature: `${receiver}|` },
    users: [{ Id: receiver, Name: '测试工程师', Account: 'test', State: 1, TenantId: 'merchant', RoleIds: '["service"]', WxMpId: mpId, WxOpenId: 'openid' }] })
  f.logs.push({ Id: '01M74VS4YB2BQJ3S8GGN7VRZQH', EventId: `repairwx-${id}-a1`, ReceiverUserId: receiver,
    ChannelType: '微信公众号模板消息', IsSuccess: 0, MsgResult: JSON.stringify({ State: 'Failed', Code: 0, Msg: '微信模板消息发送失败，请查看服务端系统日志。' }) })
  return f
}
test('已核实的旧内核故障仅恢复一次，保持原事件和日志并保留原始失败与操作审计', () => {
  const f = incidentFixture(), r = f.direct({ Action: 'RecoverKnownIncident' })
  assert.equal(r.Data.Succeeded, 1); assert.equal(f.logs.length, 1); assert.equal(f.sends.length, 1)
  const result = JSON.parse(f.logs[0].MsgResult)
  assert.equal(result.Recovery.PreviousResult.State, 'Failed'); assert.equal(result.Recovery.OperatorId, 'admin')
  f.direct({ Action: 'RecoverKnownIncident' }); f.direct(); assert.equal(f.sends.length, 1)
})
test('恢复必须抢占成功且仍在已核实任务轮次，不接受一般失败或未知结果重发', () => {
  for (const options of [{ loseCas: true }, { notAdmin: true }]) {
    const f = incidentFixture(options); f.direct({ Action: 'RecoverKnownIncident' }); assert.equal(f.sends.length, 0)
  }
  const unknown = incidentFixture(); unknown.logs[0].MsgResult = '{"State":"Unknown"}'
  unknown.direct({ Action: 'RecoverKnownIncident' }); assert.equal(unknown.sends.length, 0)
  const reassigned = incidentFixture(); reassigned.notice.Revision = 2
  assert.equal(reassigned.direct({ Action: 'RecoverKnownIncident' }).Code, 0); assert.equal(reassigned.sends.length, 0)
  const unrelated = fixture(); assert.equal(unrelated.direct({ Action: 'RecoverKnownIncident' }).Code, 0)
})
