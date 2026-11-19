import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { parse, compileTemplate, compileStyle } from '@vue/compiler-sfc'
import { loadPaymentOrder, paymentOrderValue, PAYMENT_ORDER_TABLE } from '../src/tenants/xjy/task-payment-order.mjs'

const task = { Id: 'task-1', DingdanID: 'order-1', DingdanBH: 'DD001', KehuID: 'customer-1' }
const names = ['DingdanBH', 'DingdanHZFS', 'DingdanXJ', 'DingdanJE', 'YouhuiFD', 'HuanxinJE', 'HetongFJ']
const fields = names.map(Name => ({ Name, Label: Name, Id: `field-${Name}`, visible: true,
  component: Name === 'HetongFJ' ? 'FileUpload' : 'Text' }))
const row = { Id: task.DingdanID, KehuID: task.KehuID, DingdanBH: 'DD001', DingdanHZFS: '租赁',
  DingdanXJ: 10000, DingdanJE: 8000, YouhuiFD: 80, HuanxinJE: 0, HetongFJ: '[{"Path":"/xjy/contract.pdf"}]' }

function fixture(overrides = {}) {
  const calls = []
  return { calls, deps: {
    findMenu: async (...args) => { calls.push(['menu', ...args]); return { Id: 'order-menu' } },
    loadDefinition: async (...args) => { calls.push(['definition', ...args]); return { fields } },
    getFormData: async (...args) => { calls.push(['read', ...args]); return { Code: 1, Data: row } },
    displayValue: (_field, value) => String(value), ...overrides
  } }
}

test('只用真实订单Id及订单菜单读最小字段，合同附件排在字段最后且可取得独立授权', async () => {
  const { deps, calls } = fixture()
  const state = await loadPaymentOrder(task, deps)
  assert.deepEqual(calls[2], ['read', PAYMENT_ORDER_TABLE, { Id: 'order-1', _SysMenuId: 'order-menu', _SelectFields: ['Id', 'KehuID', ...names] }])
  assert.equal(calls[1][2], true)
  assert.deepEqual(state.rows.map(item => item.name), names.slice(0, -1))
  assert.equal(state.contractField.Id, 'field-HetongFJ')
  assert.equal(state.rows.find(item => item.name === 'DingdanJE').value, '8,000.00 元')
  assert.equal(state.rows.find(item => item.name === 'YouhuiFD').value, '80%')
  assert.equal(state.rows.find(item => item.name === 'HuanxinJE').value, '0.00 元/年')
})

test('不按编号或客户猜测关联；未关联订单不发请求', async () => {
  const { deps, calls } = fixture()
  assert.equal((await loadPaymentOrder({ DingdanBH: 'DD001' }, deps)).status, 'empty')
  assert.equal(calls.length, 0)
})

test('字段移动端/角色显隐仍生效，隐藏金额与附件不请求、不展示', async () => {
  const { deps, calls } = fixture({ loadDefinition: async () => ({ fields: fields.map(field =>
    ({ ...field, visible: !['DingdanJE', 'HetongFJ'].includes(field.Name) })) }) })
  const state = await loadPaymentOrder(task, deps)
  assert.equal(state.contractField, null)
  assert.equal(state.rows.some(item => item.name === 'DingdanJE'), false)
  assert.equal(calls.find(item => item[0] === 'read')[2]._SelectFields.includes('HetongFJ'), false)
})

for (const [label, overrides, message] of [
  ['无菜单权限', { findMenu: async () => null }, /没有订单查看权限/],
  ['元数据失败', { loadDefinition: async () => null }, /字段配置/],
  ['服务端拒绝', { getFormData: async () => ({ Code: 0, Msg: '无权查看此订单' }) }, /无权查看/],
  ['网络失败', { getFormData: async () => { throw new Error('网络连接失败') } }, /网络连接失败/],
  ['返回另一订单', { getFormData: async () => ({ Code: 1, Data: { ...row, Id: 'other' } }) }, /不匹配/],
  ['返回另一客户', { getFormData: async () => ({ Code: 1, Data: { ...row, KehuID: 'other' } }) }, /不匹配/]
]) test(`${label}失败关闭，不使用售后菜单或缓存数据兜底`, async () => {
  const { deps } = fixture(overrides)
  await assert.rejects(loadPaymentOrder(task, deps), message)
})

test('已删除订单有独立空态，金额缺失/异常与真实零值区分', async () => {
  const { deps } = fixture({ getFormData: async () => ({ Code: 2 }) })
  assert.equal((await loadPaymentOrder(task, deps)).status, 'empty')
  const field = { Name: 'DingdanJE' }
  assert.equal(paymentOrderValue(field, null), '—')
  assert.equal(paymentOrderValue(field, ''), '—')
  assert.equal(paymentOrderValue(field, '错误值'), '待核对')
  assert.equal(paymentOrderValue(field, 0), '0.00 元')
})

const panelSource = fs.readFileSync(new URL('../src/tenants/xjy/components/task-payment-order.vue', import.meta.url), 'utf8')
const panel = parse(panelSource).descriptor
function componentFixture(loader = loadPaymentOrder) {
  const script = panel.script.content.replace(/^import[^\n]+\n/gm, '').replace('export default', 'const component =')
  const component = vm.runInNewContext(`${script}\ncomponent`, {
    V8: { FormEngine: { GetFormData() {} } }, findMenu() {}, loadNativeFormDefinition() {}, fieldDisplayValue() {},
    loadPaymentOrder: loader, PAYMENT_ORDER_TABLE
  })
  const events = []
  const instance = { ...component.data(), task: { ...task }, $emit: (...args) => events.push(args) }
  Object.entries(component.methods).forEach(([key, method]) => { instance[key] = method.bind(instance) })
  Object.entries(component.computed).forEach(([key, getter]) => Object.defineProperty(instance, key, { get: () => getter.call(instance) }))
  return { component, instance, events }
}
const flush = () => new Promise(resolve => setImmediate(resolve))

test('收款专属板块位于视频后、提示前，附件在全部基础字段后，按钮使用现有订单详情', () => {
  const source = fs.readFileSync(new URL('../src/pages/native/task-feedback.vue', import.meta.url), 'utf8')
  const position = source.indexOf('<xjy-task-payment-order')
  assert.ok(position > source.indexOf('<text>服务视频</text>'))
  assert.ok(position < source.indexOf('<view class="quality-note">'))
  assert.match(source, /<xjy-task-payment-order v-if="isPaymentTask"/)
  assert.ok(panel.template.content.indexOf('state.contractField') > panel.template.content.indexOf('v-for="item in state.rows"'))
  assert.match(panel.template.content, /:form-data-id="state.orderId" :menu-id="state.menuId" readonly/)
  assert.deepEqual(compileTemplate({ source: panel.template.content, filename: 'task-payment-order.vue', id: 'payment-order' }).errors, [])
  assert.deepEqual(compileStyle({ source: panel.styles[0].content, filename: 'task-payment-order.vue', id: 'payment-order', scoped: true }).errors, [])
})

test('默认折叠且不请求，首次展开懒加载、再次展开复用，失败可重试', async () => {
  let calls = 0
  const { instance } = componentFixture(async () => { calls++; if (calls === 1) throw new Error('读取失败'); return { status: 'ready', rows: [] } })
  assert.equal(instance.opened, false); assert.equal(calls, 0)
  instance.toggle(); await flush()
  assert.equal(instance.state.status, 'error')
  await instance.load()
  assert.equal(instance.state.status, 'ready')
  instance.toggle(); instance.toggle(); await flush()
  assert.equal(calls, 2)
})

test('换订单、重新加载与销毁后拒绝迟到结果，加载中不允许跳转', async () => {
  const pending = []
  const { component, instance, events } = componentFixture(() => new Promise(resolve => pending.push(resolve)))
  const first = instance.load()
  instance.viewOrder(); assert.equal(events.length, 0)
  instance.task = { ...task, DingdanID: 'order-2' }
  component.watch.loadKey.call(instance)
  pending.shift()({ status: 'ready', orderId: 'order-1' }); await first
  assert.equal(instance.state.status, 'idle')
  const second = instance.load(), third = instance.load()
  pending.pop()({ status: 'ready', orderId: 'order-2', menuId: 'order-menu', rows: [] }); await third
  pending.pop()({ status: 'ready', orderId: 'stale' }); await second
  instance.viewOrder()
  assert.equal(events[0][1].orderId, 'order-2')
  const last = instance.load(); instance.disposed = true; instance.requestId++
  pending.pop()({ status: 'ready', orderId: 'disposed' }); await last
  assert.equal(instance.state.status, 'loading')
})

test('跳转前保存草稿并保留表单内容，复用真实订单详情路由和订单菜单', () => {
  const source = fs.readFileSync(new URL('../src/pages/native/task-feedback.vue', import.meta.url), 'utf8')
  const script = parse(source).descriptor.script.content.replace(/^import[^\n]+\n/gm, '').replace('export default', 'const component =')
  const calls = []
  const component = vm.runInNewContext(`${script}\ncomponent`, { themeMixin: {}, XjyTaskPaymentOrder: {}, XjyTaskServiceDate: {},
    uni: { navigateTo: value => calls.push(['navigate', value]), showToast() {} } })
  const form = { amount: '888', result: '等待回款', photos: '[]' }
  const page = { task, isPaymentTask: true, paymentHasChanges: true, form, saveDraft: showToast => calls.push(['draft', showToast]) }
  component.methods.openPaymentOrder.call(page, { orderId: 'other', menuId: 'order-menu' })
  assert.equal(calls.length, 0)
  component.methods.openPaymentOrder.call(page, { orderId: 'order-1', menuId: 'order-menu' })
  assert.equal(calls[0][0], 'draft'); assert.equal(calls[0][1], false)
  assert.equal(calls[1][1].url, '/pages/business/detail?key=orders&id=order-1&menuId=order-menu')
  assert.equal(page.form, form)
  component.methods.openPaymentOrder.call(page, { orderId: 'order-1', menuId: 'order-menu' })
  assert.equal(calls.length, 2, '连续点击不重复入栈')
  calls[1][1].fail()
  assert.equal(page.openingOrder, false, '打开失败允许重试')
})

test('没有未保存修改时查看订单不依赖本机草稿，有修改且存储失败仍可查看并保留原实例',()=>{
  const source=fs.readFileSync(new URL('../src/pages/native/task-feedback.vue',import.meta.url),'utf8')
  const script=parse(source).descriptor.script.content.replace(/^import[^\n]+\n/gm,'').replace('export default','const component =')
  const calls={draft:0,navigate:[],toast:[]}
  const component=vm.runInNewContext(`${script}\ncomponent`,{themeMixin:{},XjyTaskPaymentOrder:{},XjyTaskServiceDate:{},uni:{navigateTo:v=>calls.navigate.push(v),showToast:v=>calls.toast.push(v)}})
  const form={amount:'7465',result:'汇总',photos:'[]'},page={task,isPaymentTask:true,paymentHasChanges:false,form,paymentFollowupText:'',saveDraft(){calls.draft++;return false}}
  component.methods.openPaymentOrder.call(page,{orderId:'order-1',menuId:'order-menu'})
  assert.equal(calls.draft,0);assert.equal(calls.navigate.length,1);assert.equal(calls.toast.length,0)
  page.openingOrder=false;page.paymentHasChanges=true;page.paymentFollowupText='尚未保存的联系情况'
  component.methods.openPaymentOrder.call(page,{orderId:'order-1',menuId:'order-menu'})
  assert.equal(calls.draft,1);assert.equal(calls.navigate.length,2);assert.equal(page.form,form);assert.equal(page.paymentFollowupText,'尚未保存的联系情况')
  assert.match(calls.toast[0].title,/返回后请及时保存/)
})
