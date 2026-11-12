import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import workspacePaths from '../scripts/lib/workspace-paths.js'
import { pcAcceptancePassV8, pcAcceptanceRejectV8, buildAfterSalesAcceptancePatch } from '../src/tenants/xjy/form-config/after-sales-acceptance.mjs'

const base = new URL('../../Microi-V8-Engine/集福鲤平台 (api.jifulii.com)/xjy.Product.Internal/', import.meta.url)
const buttonDirectory = '模块引擎/订单管理（26011406-298b-44f8-b7c9-32975fb4d447）/售后任务（aab7df97-4009-4d9f-89f7-ed30e5eba3fb）/'
const read = path => fs.readFileSync(new URL(path, base), 'utf8')
const runButton = (path, V8) => new Function('V8', read(buttonDirectory + path))(V8)
const passPaths = ['[表单]更多按钮（FormBtns）/商家验收通过（a5e16b3d-c542-4f0c-9685-71b1c8aed403）.js', '[行]更多按钮（MoreBtns）/验收（21f0baea-8134-406e-8585-e8057458193b）.js']
const rejectPaths = ['[表单]更多按钮（FormBtns）/商家验收不通过（5ad7790d-41cd-416f-aeeb-e861d4b497d5）.js', '[行]更多按钮（MoreBtns）/驳回（bdd83ec6-ee16-44d1-9dca-d8d80a916e22）.js']
const eventSource = read('表单引擎/售后订单（Diy_ShouhouDD）/表单V8事件/前端表单进入V8事件（InFormV8）.js')
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
const runEvent = new AsyncFunction('V8', 'window', '$', 'console', eventSource)
const appRoot = fileURLToPath(new URL('..', import.meta.url))
const acceptance = new Function('V8', fs.readFileSync(workspacePaths.findSyncedXjyEngine(appRoot, 'task_acceptance'), 'utf8'))

test('可维护按钮源码与回读文件一致，模块补丁只替换四个动作正文并保留权限和显隐', () => {
  const module = { Id: 'menu', FormBtns: JSON.stringify([
    { Id: 'a5e16b3d-c542-4f0c-9685-71b1c8aed403', V8Code: 'old', V8CodeShow: 'visible', BadgeEnabled: true },
    { Id: 'permission-anchor', V8Code: 'retain', V8CodeShow: 'hidden' }
  ]), MoreBtns: JSON.stringify([{ Id: 'bdd83ec6-ee16-44d1-9dca-d8d80a916e22', V8Code: 'old', Name: '驳回' }]) }
  const original = JSON.stringify(module)
  const patch = buildAfterSalesAcceptancePatch(module)
  assert.equal(JSON.stringify(module), original)
  assert.equal(patch.FormBtns[0].V8CodeShow, 'visible')
  assert.equal(patch.FormBtns[0].BadgeEnabled, true)
  assert.equal(patch.FormBtns[1].V8Code, 'retain')
  assert.equal(patch.MoreBtns[0].Name, '驳回')
  for (const path of passPaths) assert.equal(read(buttonDirectory + path).replace(/\r\n/g, '\n').trim(), pcAcceptancePassV8)
  for (const path of rejectPaths) assert.equal(read(buttonDirectory + path).replace(/\r\n/g, '\n').trim(), pcAcceptanceRejectV8)
})

function fixture(state = 11) {
  const requests = [], refreshes = [], reloads = [], tips = [], confirmations = [], dialogs = []
  const V8 = {
    FormMode: 'View', Form: { Id: 'task', Leixing: '回访', Zhuangtai: state === 11 ? '待客服验收' : '待客户验收', ZhuangtaiZ: state },
    OpenAnyForm: form => dialogs.push(form), ConfirmTips: (message, confirm) => confirmations.push({ message, confirm }),
    Tips: (...args) => tips.push(args), RefreshTable: options => refreshes.push(options), ReloadForm: (...args) => reloads.push(args),
    ApiEngine: { Run: async request => { requests.push(request); return { Code: 1 } } }
  }
  return { V8, requests, refreshes, reloads, tips, confirmations, dialogs }
}

// 执行完整进入表单事件，验证意见在普通详情与专用输入弹窗的不同权限，而非只匹配源码文字。
async function openRecord(form, { mode = 'View', append = {} } = {}) {
  const fields = {}
  const V8 = {
    Form: form, FormMode: mode, LoadMode: 'Runtime', DataAppend: append, CurrentUser: {},
    FieldSet: (name, property, value) => { (fields[name] ||= {})[property] = value },
    FormSet: (name, value) => { form[name] = value }, IsNull: value => !value,
    Extend: { GetDateTimeNow: () => '2026-11-10 15:00:00' }, FormEngine: { GetTableData: async () => ({ Code: 1, Data: [] }) }
  }
  await runEvent(V8, {}, () => ({ text() {} }), { log() {} })
  return fields
}

for (const path of passPaths) {
  test(`普通通过仅确认后调用统一验收，取消无请求：${path}`, async () => {
    for (const state of [11, '11', 12, '12']) {
      const f = fixture(state)
      runButton(path, f.V8)
      assert.equal(f.dialogs.length, 0)
      assert.equal(f.requests.length, 0)
      assert.equal(f.confirmations.length, 1)
      await f.confirmations[0].confirm()
      assert.deepEqual(f.requests, [{ ApiEngineKey: 'shouhou_yanshou', Id: 'task', type: Number(state) === 11 ? 1 : 2 }])
      assert.equal(f.refreshes.length, 1)
      assert.deepEqual(f.reloads, [[{ Id: 'task' }, 'View']])
    }
  })
  test(`通过失败保留详情，设计模式与错误阶段不发请求：${path}`, async () => {
    for (const response of [{ Code: 0, Msg: '没有权限' }, new Error('网络失败')]) {
      const f = fixture()
      f.V8.ApiEngine.Run = async () => { if (response instanceof Error) throw response; return response }
      runButton(path, f.V8)
      await f.confirmations[0].confirm()
      assert.equal(f.refreshes.length + f.reloads.length, 0)
      assert.equal(f.tips.at(-1)[1], false)
    }
    for (const patch of [{ LoadMode: 'Design' }, { Form: { Id: 'task', ZhuangtaiZ: 2 } }]) {
      const f = fixture(); Object.assign(f.V8, patch); runButton(path, f.V8)
      assert.equal(f.requests.length + f.confirmations.length + f.dialogs.length, 0)
    }
  })
}

for (const path of rejectPaths) {
  test(`退回仅收集对应意见，拒绝空白和超长，失败不关闭父详情：${path}`, async () => {
    for (const state of [11, 12]) {
      const f = fixture(state); runButton(path, f.V8)
      const dialog = f.dialogs[0], results = []
      const field = state === 11 ? 'ShangjiaYSYJ' : 'KehuYSYJ'
      assert.deepEqual(dialog.SelectFields, [field]); assert.equal(f.requests.length, 0)
      const submit = reason => dialog.EventReplace.Submit({ Form: { Id: 'forged', [field]: reason } }, {}, result => results.push(result))
      for (const reason of ['', ' \n ', '返'.repeat(501)]) { await submit(reason); assert.equal(results.at(-1).Code, 0) }
      assert.equal(f.requests.length, 0)
      f.V8.ApiEngine.Run = async request => { f.requests.push(request); return { Code: 0, Msg: '无权退回' } }
      await submit(' 检查漏水并重新安装 ')
      assert.deepEqual(f.requests[0], { ApiEngineKey: 'shouhou_yanshou', Id: 'task', type: state === 11 ? 3 : 4, [field]: '检查漏水并重新安装' })
      assert.equal(f.reloads.length + f.refreshes.length, 0)
      f.V8.ApiEngine.Run = async () => { throw new Error('网络失败') }
      await submit('重新处理'); assert.equal(results.at(-1).Code, 0)
    }
  })
}

test('真实验收分支保存不通过意见，返回待服务后详情仍可只读查看；随后通过也不隐藏历史意见', async () => {
  const f = fixture(), task = { ...f.V8.Form, LeixingZ: 7 }
  f.V8.ApiEngine.Run = async request => {
    const server = {
      Param: request, CurrentUser: { Id: 'support' }, DbTrans: {}, Action: { GetDateTimeNow: () => '2026-11-10 15:00:00' },
      ApiEngine: { Run: () => ({ Code: 1, Data: { Task: task, Operator: { Id: 'support' } } }) },
      FormEngine: { UptFormData: query => { Object.assign(task, query._RowModel); return { Code: 1 } } }
    }
    return acceptance(server)
  }
  runButton(rejectPaths[0], f.V8)
  await f.dialogs[0].EventReplace.Submit({ Form: { ShangjiaYSYJ: ' 水压不稳定，请检查并重新测试 ' } }, {}, result => assert.equal(result.Code, 1))
  assert.equal(task.ZhuangtaiZ, 2)
  assert.equal(task.ShangjiaYSYJ, '水压不稳定，请检查并重新测试')
  assert.equal(f.reloads.length, 1)
  for (const state of [2, 11, 9]) {
    const fields = await openRecord({ ...task, ZhuangtaiZ: state, ShangjiaYSZT: state === 9 ? '通过' : '不通过' })
    assert.equal(fields.ShangjiaYSYJ.Visible, true)
    assert.equal(fields.ShangjiaYSYJ.Readonly, true)
    assert.equal(fields.ShangjiaYSYJ.Required, false)
  }
})

test('意见输入弹窗必填且允许编辑本次意见；取消不改变主任务；收款历史客户意见同样可查', async () => {
  const parent = { Id: 'task', Leixing: '收款', Zhuangtai: '待客服验收', ShangjiaYSYJ: '前次意见', KehuYSYJ: '客户历史意见' }
  const draft = { ...parent }
  const fields = await openRecord(draft, { mode: 'Edit', append: { Type: 'AcceptanceReject', AcceptanceOpinionField: 'ShangjiaYSYJ' } })
  assert.equal(draft.ShangjiaYSYJ, '')
  assert.equal(parent.ShangjiaYSYJ, '前次意见')
  assert.deepEqual(fields.ShangjiaYSYJ, { Visible: true, Readonly: false, Required: true, Label: '具体问题和返工要求', Placeholder: '请填写具体问题和返工要求（最多500字）' })
  const detail = await openRecord({ ...parent })
  assert.equal(detail.KehuYSYJ.Visible, true)
  assert.equal(detail.KehuYSYJ.Readonly, true)
  const empty = await openRecord({ Id: 'task', Zhuangtai: '待客服验收' })
  assert.equal(empty.ShangjiaYSYJ.Visible, false)
})
