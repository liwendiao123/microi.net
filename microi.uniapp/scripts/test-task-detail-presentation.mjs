import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { parse } from '@vue/compiler-sfc'
import { nativeFieldRoleVisibility } from '../src/platform/native-field-visibility.mjs'
import { buildTaskTimeline, formatTaskLoadError } from '../src/pages/task/utils/task-detail-presentation.mjs'

const format = (value) => `fmt:${value}`

const pending = buildTaskTimeline({ state: '待评价', UpdateTime: 'wrong', PingjiaSJ: '' }, format)
assert.equal(pending[4].current, true)
assert.equal(pending[3].time, '可随时验收')
assert.equal(pending[5].active, false)
assert.equal(pending[5].time, '')

const ended = buildTaskTimeline({ state: '已结束', UpdateTime: 'wrong', PingjiaSJ: '2026-09-04 12:00:00' }, format)
assert.equal(ended[5].current, true)
assert.equal(ended[5].time, 'fmt:2026-09-04 12:00:00')

const disabledSteps = buildTaskTimeline(
  { state: '已结束', finishTime: '2026-09-05 10:00:00' },
  format,
  { customerAcceptanceEnabled: false, evaluationEnabled: false }
)
assert.equal(disabledSteps[3].active, false)
assert.equal(disabledSteps[3].time, '不适用')
assert.equal(disabledSteps[4].time, '不适用')
assert.equal(disabledSteps[5].time, 'fmt:2026-09-05 10:00:00')

const lateAcceptance = buildTaskTimeline({ state: '已结束', KehuYSSJ: '2026-09-06 11:00:00' }, format)
assert.equal(lateAcceptance[3].active, true)
assert.equal(lateAcceptance[3].time, 'fmt:2026-09-06 11:00:00')
assert.equal(lateAcceptance[5].time, 'fmt:2026-09-06 11:00:00')

const noMerchant = buildTaskTimeline(
  { state: '待评价', finishTime: '2026-09-07 09:00:00' },
  format,
  { merchantAcceptanceEnabled: false }
)
assert.equal(noMerchant[2].time, '不适用')
assert.equal(noMerchant[4].time, 'fmt:2026-09-07 09:00:00')

const missingDetail = "NoExistData <br>表名：Diy_ShouhouDD<br>条件：WHERE A.`Id`='missing' AND A.`IsDeleted` <> 1"
const missingError = Object.assign(new Error(missingDetail), { code: 2 })
assert.equal(formatTaskLoadError(missingError), `该售后任务已不存在，可能已被删除或归档\n${missingDetail}`)

const permissionError = Object.assign(new Error('无权查看该任务'), { code: 0 })
assert.equal(formatTaskLoadError(permissionError), '无权查看该任务')

console.log('task detail presentation tests: 10/10')

const detailSource = readFileSync(new URL('../src/pages/task/detail.vue', import.meta.url), 'utf8')
const { descriptor } = parse(detailSource)
const detailScript = descriptor.script.content
  .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '')
  .replace('export default', 'const component =')
const navigations = []
const selections = []
const component = runInNewContext(`${detailScript}\ncomponent`, {
  themeMixin: {},
  formatDateTime: value => value,
  taskStateClass: () => '',
  nativeFieldRoleVisibility,
  showRowActionSheet: (orders, select) => selections.push({ orders, select }),
  uni: { navigateTo: ({ url }) => navigations.push(url) }
})

const orderField = { Name: 'ViewSourceOrder', Component: 'Button', AppVisible: 0, BindRole: '["support-role"]' }

function taskPage(task, options = {}) {
  const page = {
    task,
    customerMenuId: 'customer-menu',
    metadataDefinition: { layoutFields: options.fields || [orderField] },
    currentUser: { RoleIds: options.roles || ['support-role'] }
  }
  for (const [name, getter] of Object.entries(component.computed)) {
    Object.defineProperty(page, name, { get: () => getter.call(page) })
  }
  return page
}

test('收款、回访、档案呈现隐藏任务设备，维修和保养保留入口', () => {
  for (const type of ['收款', '回访', '档案呈现', '维修', '保养']) {
    const page = taskPage({ type, DingdanID: 'order-id', KehuID: 'customer-id',
      ServiceRecordId: type === '档案呈现' ? 'archive-id' : '' })
    const keys = Array.from(page.quickActions, action => action.key)
    assert.deepEqual(keys.slice(0, 3), ['customer', 'order', 'checkin'], type)
    assert.equal(keys.includes('devices'), ['维修', '保养'].includes(type), type)
    assert.equal(keys.includes('archive'), type === '档案呈现', type)
  }
})

test('配置角色无需订单菜单就可进入关联订单详情，缺少关联或角色不匹配时隐藏入口', () => {
  const task = { type: '档案呈现', DingdanID: 'saved/id', DingdanBH: '' }
  const page = taskPage(task)
  assert.equal(page.quickActions.some(action => action.key === 'order'), true)
  component.methods.runQuickAction.call(page, 'order')
  assert.deepEqual(navigations, ['/pages/business/detail?key=orders&id=saved%2Fid'])
  for (const unavailable of [
    taskPage(task, { roles: ['other-role'] }),
    taskPage(task, { fields: [] }),
    taskPage({ type: '维修', DingdanBH: 'DD-123' })
  ]) {
    assert.equal(unavailable.quickActions.some(action => action.key === 'order'), false)
    component.methods.runQuickAction.call(unavailable, 'order')
  }
  assert.equal(navigations.length, 1)
})

test('后台未限制可见角色时沿用平台字段默认行为', () => {
  const task = { type: '安装', DingdanID: 'order-id' }
  const page = taskPage(task, { fields: [{ ...orderField, BindRole: '[]' }], roles: ['other-role'] })
  assert.equal(page.quickActions.some(action => action.key === 'order'), true)
})

test('存量保养任务有多笔关联订单时按订单编号供选择，任务主记录订单优先', () => {
  const references = [{ Id: 'first-order', OrderNo: 'DD001' }, { Id: 'second-order', OrderNo: 'DD002' }]
  const task = { type: '保养', DingdanID: ' ', TaskSourceOrders: JSON.stringify(references) }
  component.methods.runQuickAction.call(taskPage(task), 'order')
  assert.deepEqual(Array.from(selections[0].orders, order => order.label), ['DD001', 'DD002'])
  selections[0].select(selections[0].orders[1])
  assert.match(navigations.at(-1), /id=second-order$/)
  component.methods.runQuickAction.call(taskPage({ ...task, DingdanID: 'saved-order' }), 'order')
  assert.match(navigations.at(-1), /id=saved-order$/)
})
