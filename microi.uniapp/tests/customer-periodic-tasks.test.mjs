import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import { hasVisibleNativeField, nativeFieldRoleVisibility } from '../src/platform/native-field-visibility.mjs'

const source = fs.readFileSync(new URL('../src/pages/business/detail.vue', import.meta.url), 'utf8')
const computedBody = source.split('canGeneratePeriodicTasks() {')[1].split('\n\t\t\tcanClaimLead()')[0].replace(/},\s*$/, '')
const visible = new Function('hasVisibleNativeField', `return function () {${computedBody}}`)(hasVisibleNativeField)
const methodBody = source.split('async generatePeriodicTasks() {')[1].split('\n\t\t\tasync calculateOrderCommission()')[0].replace(/},\s*$/, '')
const manager = '030e9f54-7eb9-4bd8-8101-e8fe86b3f5dc'

function page(overrides = {}) {
  const calls = [], plan = { CanGenerate: true, OrderIds: ['order-1'], TaskCount: 3, ReplaceCount: 1, PreviewToken: 'server-plan', Skipped: [] }
  const uni = { showLoading: v => calls.push(['loading', v]), hideLoading: () => calls.push(['hide']), showModal: async v => calls.push(['modal', v]), showToast: v => calls.push(['toast', v]) }
  const ctx = { key: 'customers', roleProfile: { isInternal: true }, definition: { fields: [{Name: 'ShengchengZQRW'}] }, canClaimCustomer: false,
    canGeneratePeriodicTasks: true, detail: { Id: 'customer-1', BaoyangZQ: null }, submitting: false,
    confirm: async text => { calls.push(['confirm', text]); return true }, runTaskEngine: async (...args) => { calls.push(['generate', ...args]); return true }, ...overrides }
  const method = new Function('callApiEngine', 'uni', `return async function () {${methodBody}}`)(async (key, params) => {
    calls.push(['preview', key, params]); return overrides.response ? await overrides.response() : { Code: 1, Data: plan }
  }, uni)
  return { ctx, calls, plan, run: () => method.call(ctx) }
}

test('总经理获字段权限时，客户全部周期为空仍显示生成入口', () => {
  const field = { Name: 'ShengchengZQRW', BindRole: JSON.stringify([manager]) }
  const permission = nativeFieldRoleVisibility(field, { RoleIds: [manager] })
  const p = page({ definition: { fields: [{...field, visible: permission.visible}] } })
  assert.equal(visible.call(p.ctx), true)
  p.ctx.definition.fields = []; assert.equal(visible.call(p.ctx), false)
  p.ctx.definition = { fields: [field] }; p.ctx.canClaimCustomer = true; assert.equal(visible.call(p.ctx), false)
})
test('只读预览后确认，生成只传已确认合同与摘要，不传旧周期', async () => {
  const p = page(); await p.run(); const generated = p.calls.find(c => c[0] === 'generate')
  assert.deepEqual(p.calls.find(c=>c[0]==='preview').slice(1), ['kehu_dingqirw', { Id:'customer-1', Action:'Preview' }])
  assert.deepEqual(generated.slice(1,3), ['kehu_dingqirw', { Id:'customer-1', Action:'Generate', OrderIds:['order-1'], PreviewToken:'server-plan' }])
  assert.equal(p.ctx.submitting, false)
})
test('待审批/服务异常显示完整原因且不调用生成', async () => {
  const p = page({ response: async () => ({ Code:1, Data:{CanGenerate:false,Reason:'HT-1：订单待审批'} }) }); await p.run()
  assert.equal(p.calls.find(c=>c[0]==='modal')[1].content, 'HT-1：订单待审批')
  assert.ok(!p.calls.some(c=>c[0]==='generate'||c[0]==='confirm')); assert.equal(p.ctx.submitting,false)
  assert.ok(p.calls.findIndex(c=>c[0]==='hide') < p.calls.findIndex(c=>c[0]==='modal'))
})
test('无权限、网络失败、旧后端无预览协议均失败关闭', async () => {
  const denied=page({canGeneratePeriodicTasks:false}); await denied.run(); assert.ok(!denied.calls.some(c=>c[0]==='preview'))
  for(const response of [async()=>{throw Error('网络不可达')}, async()=>({Code:0,Msg:'权限已撤销'}), async()=>({Code:1})]){
    const p=page({response});await p.run();assert.ok(p.calls.some(c=>c[0]==='modal'));assert.ok(!p.calls.some(c=>c[0]==='generate'));assert.equal(p.ctx.submitting,false)
  }
})
test('取消确认、切换客户或撤销权限后不提交', async () => {
  const cancel=page({confirm:async()=>false});await cancel.run();assert.ok(!cancel.calls.some(c=>c[0]==='generate'));assert.equal(cancel.ctx.submitting,false)
  for(const change of [p=>{p.ctx.detail.Id='other'},p=>{p.ctx.canGeneratePeriodicTasks=false}]){const p=page();p.ctx.confirm=async()=>{change(p);return true};await p.run();assert.ok(!p.calls.some(c=>c[0]==='generate'));assert.equal(p.ctx.submitting,false)}
})
test('预览和确认阶段连续点击不会重复发请求', async () => {
  let release;const p=page({response:()=>new Promise(resolve=>{release=resolve})});const first=p.run();await p.run();assert.equal(p.calls.filter(c=>c[0]==='preview').length,1)
  release({Code:1,Data:p.plan});await first;assert.equal(p.calls.filter(c=>c[0]==='generate').length,1)
})
