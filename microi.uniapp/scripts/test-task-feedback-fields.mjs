import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import { paymentValues, paymentForm, paymentRequestId } from '../src/pages/native/utils/payment-progress.mjs'

const source = fs.readFileSync(new URL('../src/pages/native/task-feedback.vue', import.meta.url), 'utf8')
const { descriptor } = parse(source)
const script = descriptor.script.content.replace(/^import[^\n]+\n/gm, '').replace('export default', 'const component =')
const options = [{ Key: '3', Value: '线下' }, { Key: '1', Value: '电话' }, { Key: '2', Value: '微信' }, { Key: '4', Value: '其它' }]

function fixture({ type = '回访', followType = '', expectedPaymentDate = '', invoiceDate = '', paymentReceivedDate = '', draft = null, responses, deviceRows = [], failSubmit = false } = {}) {
  const calls = { devices: 0, posted: [], submitted: [], toasts: [], modals: [], drafts: [] }
  let paymentState={ShouhouFY:'128',Jieguo:'已处理',YujiSKSJ:expectedPaymentDate,KaipiaoSJ:invoiceDate.slice(0,10),ShoukuanDZSJ:paymentReceivedDate.slice(0,10),JieguoTP:'[]',ShipinSC:'[]'}
  const component = vm.runInNewContext(`${script}\ncomponent`, {
    themeMixin: {}, V8: {}, XjyTaskPaymentOrder: {}, XjyTaskServiceDate: {}, paymentValues, paymentForm, paymentRequestId, getUser:()=>({Id:'owner'}), invalidateTask(){},
    post: async (url, params) => {
      if(url==='/apiengine/shouhoudd_payment_save'){
        if(params.Action==='Save')paymentState={...paymentState,...params.Values,...(params.Followup?.Text?{Jieguo:params.Followup.Text}:{})}
        return {Code:1,Data:{ProtocolVersion:2,Version:'payment-version',CanEdit:true,History:[],Values:paymentState}}
      }
      calls.posted.push({ url, params })
      if(url==='/apiengine/shouhoudd_next_return_visit')return { Code: 1, Data: { Mode: 'manual', PlanToken: 'manual', Reason: '非周期回访' } }
      return responses?.shift() || { Code: 1, Data: options }
    },
    loadTask: async () => ({ task: { Id: 'task', type, Leixing: type, GenjinFS: followType, YujiSKSJ: expectedPaymentDate, KaipiaoSJ: invoiceDate, ShoukuanDZSJ: paymentReceivedDate, ShouhouFY: 128, result: '已处理', content: '回访需求' } }),
    loadTaskDevices: async () => { calls.devices++; return deviceRows },
    readTaskDraft: () => draft&&({...draft,paymentOwner:'owner:',paymentVersion:'payment-version'}),
    writeTaskDraft: (key, value) => calls.drafts.push(value), removeTaskDraft() {},
    runTaskAction: async (action, row, values) => { calls.submitted.push({ action, row, values }); if (failSubmit) throw new Error('保存失败') },
    uni: { showToast: (value) => calls.toasts.push(value), showModal: (value) => {calls.modals.push(value);value.success?.({confirm:true})}, showLoading() {}, hideLoading() {} },
    setTimeout() {}
  })
  const page = { ...component.data(), taskId: 'task', taskType: type }
  Object.entries(component.methods).forEach(([name, method]) => { page[name] = method.bind(page) })
  Object.entries(component.computed).forEach(([name, getter]) => Object.defineProperty(page, name, { get: () => getter.call(page) }))
  page.prepareTaskFileContexts = async () => {}
  return { page, calls }
}

test('设备栏和费用按类型展示，回访使用跟进表单的单选组件和服务汇总文案', () => {
  assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: 'task-feedback.vue', id: 'feedback-fields' }).errors, [])
  assert.match(source, /v-if="requiresDeviceTasks" class="section-band device-tasks-section"/)
  assert.match(source, /v-if="isPaymentTask" class="amount-row"/)
  assert.match(source, /<mci-native-field[^>]+class="follow-type-radio"[^>]+:field="followTypeField"/)
  assert.doesNotMatch(source, /<picker[^>]+:range="followTypeOptions"/)
  assert.doesNotMatch(source, /<input[^>]+v-model="form.followType"/)
  assert.match(source, /<text>服务汇总<\/text>/)
  assert.match(source, /请填写服务内容：客户基本情况、设备使用情况等/)
  assert.doesNotMatch(source, /跟进方式 \*|跟进时间 \*/)
})

for (const type of ['回访', '收款']) test(`${type}不读取设备也不被隐藏的设备列表拦截`, async () => {
  const { page, calls } = fixture({ type, deviceRows: [{ status: '未完成' }] })
  await page.loadData()
  assert.equal(page.requiresDeviceTasks, false)
  await page.loadDevices(true)
  await page.submit()
  assert.equal(calls.devices, 0)
  assert.equal(calls.modals.filter(item=>item.title==='设备任务未完成').length, 0)
  assert.equal(calls.submitted.length, 1)
})

for (const type of ['安装', '维修', '保养', '换芯', '换芯+保养', '水质检测', '移机', '换机', '其它', '']) test(`${type || '未知类型'}保留设备完成校验且隐藏费用`, async () => {
  const { page, calls } = fixture({ type, deviceRows: [{ status: '未完成' }] })
  await page.loadData()
  assert.equal(page.requiresDeviceTasks, true)
  assert.equal(page.isPaymentTask, false)
  await page.submit()
  assert.equal(calls.modals.length, 1)
  assert.equal(calls.submitted.length, 0)
})

test('以服务器类型覆盖过期入口参数，先读取任务再决定是否读取设备', async () => {
  const { page, calls } = fixture({ type: '回访' })
  page.taskType = '维修'
  await page.loadData()
  assert.equal(page.taskType, '回访')
  assert.equal(calls.devices, 0)
})

test('隐藏金额不参与提交，旧草稿不覆盖非收款任务应收金额', async () => {
  const { page, calls } = fixture({ type: '维修', draft: { savedAt: 1, form: { amount: '999', followType: '电话' } } })
  await page.loadData()
  await page.submit()
  const values = calls.submitted[0].values
  assert.equal(Object.hasOwn(values, 'ShouhouFY'), false)
  assert.equal(Object.hasOwn(values, 'GenjinFS'), false)
  assert.equal(Object.hasOwn(values, 'GenjinFSZ'), false)
})

test('收款任务保留金额录入及数值提交', async () => {
  const { page, calls } = fixture({ type: '收款' })
  await page.loadData()
  page.form.amount = '258.50'
  await page.submit()
  assert.equal(page.isPaymentTask, true)
  assert.equal(calls.submitted[0].values.ShouhouFY, '258.50')
  assert.equal(calls.posted.length, 0)
})

test('收款完成页使用收款金额和上传发票文案，日期紧跟金额且仅收款展示', () => {
  assert.match(source, /<text>收款金额<\/text>/)
  assert.match(source, /isPaymentTask\s*\?\s*'上传发票'\s*:\s*'服务结果照片'/)
  assert.match(source, /v-if="isPaymentTask" class="payment-dates"/)
  assert.match(source, /<xjy-task-service-date v-model:date="form\[item.model\]"/)
  assert.match(source, /class="payment-process-label">收款过程/)
  assert.ok(source.indexOf('payment-date-row') > source.indexOf('class="amount-row"'))
  assert.ok(source.indexOf('payment-date-row') < source.indexOf('class="result-textarea"'))
})

test('预计收款日期回显、修改、清空及省略均可提交，失败草稿可恢复', async () => {
  const saved = fixture({ type: '收款', expectedPaymentDate: '2026-11-20' })
  await saved.page.loadData()
  assert.equal(saved.page.form.expectedPaymentDate, '2026-11-20')
  saved.page.form.expectedPaymentDate = '2026-11-25'
  await saved.page.submit()
  assert.equal(saved.calls.submitted[0].values.YujiSKSJ, '2026-11-25')
  const cleared = fixture({ type: '收款', expectedPaymentDate: '2026-11-20' })
  await cleared.page.loadData()
  cleared.page.form.expectedPaymentDate = ''
  await cleared.page.submit()
  assert.equal(cleared.calls.submitted[0].values.YujiSKSJ, '')
  const failed = fixture({ type: '收款', draft: { savedAt: 1, form: { expectedPaymentDate: '2026-12-01' } }, failSubmit: true })
  await failed.page.loadData()
  await failed.page.submit()
  assert.equal(failed.calls.drafts[0].form.expectedPaymentDate, '2026-12-01')
  const other = fixture({ type: '维修', draft: { savedAt: 1, form: { expectedPaymentDate: '2026-12-01' } } })
  await other.page.loadData()
  await other.page.submit()
  assert.equal(Object.hasOwn(other.calls.submitted[0].values, 'YujiSKSJ'), false)
})

test('三个日期顺序与客户原生日期控件一致，非收款不提交隐藏日期，收款过程同步原字段', async () => {
  for (const type of ['收款', '维修', '回访', '']) {
    const { page, calls } = fixture({ type, expectedPaymentDate: '2026-11-20', invoiceDate: '2026-11-19 12:00', paymentReceivedDate: '2026-11-21', draft: { savedAt: 1, form: { paymentReceivedDate: '2026-11-22' } } })
    await page.loadData()
    assert.equal(page.form.invoiceDate, '2026-11-19')
    assert.deepEqual(Array.from(page.paymentDateFields, item => item.name), ['YujiSKSJ', 'KaipiaoSJ', 'ShoukuanDZSJ'])
    assert.ok(page.paymentDateFields.every(item => item.field.component === 'DateTime' && item.field.config.DateTimeType === 'date'))
    if(type==='收款')page.paymentFollowupText='  客户已付款，等待核对  '
    else page.form.result = '  客户已付款，等待核对  '
    await page.submit()
    const values = calls.submitted[0].values
    assert.equal(values.Jieguo, '客户已付款，等待核对')
    if (type === '收款') {
      assert.equal(values.YujiSKSJ, '2026-11-20')
      assert.equal(values.KaipiaoSJ, '2026-11-19')
      assert.equal(values.ShoukuanDZSJ, '2026-11-22')
    } else for (const name of ['YujiSKSJ', 'KaipiaoSJ', 'ShoukuanDZSJ']) assert.equal(Object.hasOwn(values, name), false)
  }
})

test('开票与到账日期可清空，提交失败草稿保留三个日期和过程', async () => {
  const { page, calls } = fixture({ type: '收款', invoiceDate: '2026-11-19', paymentReceivedDate: '2026-11-21', failSubmit: true })
  await page.loadData()
  page.form.invoiceDate = ''; page.form.paymentReceivedDate = ''; page.paymentFollowupText = '已联系财务'
  await page.submit()
  assert.equal(calls.submitted[0].values.KaipiaoSJ, '')
  assert.equal(calls.submitted[0].values.ShoukuanDZSJ, '')
  assert.equal(calls.drafts[0].form.result, '已联系财务')
  assert.equal(calls.drafts[0].form.invoiceDate, '')
  assert.equal(calls.drafts[0].form.paymentReceivedDate, '')
})

test('平台字典按真实Key和Value加载，未选择时不自动写入首项', async () => {
  const { page, calls } = fixture()
  await page.loadData()
  assert.equal(calls.posted[0].params.ParentKey, 'GenjinFS')
  assert.match(calls.posted[0].url, /platform-sys-base-data\?Action=GetSysBaseData/)
  assert.deepEqual(Array.from(page.followTypeOptions, (option) => option.Value), ['线下', '电话', '微信', '其它'])
  assert.equal(page.form.followType, '')
  assert.equal(page.followTypeIndex, -1)
  assert.equal(page.followTypeField.component, 'Radio')
  assert.deepEqual(Array.from(page.followTypeField.options, item => [item.label, item.value]), options.map(item => [item.Value, item.Value]))
})

for (let index = 0; index < options.length; index++) test(`选择${options[index].Value}后同时提交文字及平台字典键`, async () => {
  const { page, calls } = fixture()
  await page.loadData()
  page.selectFollowType(options[index].Value)
  await page.submit()
  const values = calls.submitted[0].values
  assert.equal(values.GenjinFS, options[index].Value)
  assert.equal(values.GenjinFSZ, options[index].Key)
  assert.equal(Object.hasOwn(values, 'ShouhouFY'), false)
})

test('回访服务汇总、跟进方式和时间全部留空仍可提交，不伪造字典选项', async () => {
  const { page, calls } = fixture()
  await page.loadData()
  Object.assign(page.form, { result: '', followType: '', followDate: '', followTime: '', nextDate: '', nextTime: '' })
  await page.submit()
  assert.equal(calls.submitted.length, 1)
  const values = calls.submitted[0].values
  assert.equal(values.Jieguo, '')
  assert.equal(values.GenjinFS, '')
  assert.equal(values.GenjinFSZ, null)
  assert.equal(values.GenjinSJ, '')
  assert.equal(values.XiaciGJRQ, '')
})

test('字典读取失败时未选择方式仍可完成回访', async () => {
  const { page, calls } = fixture({ responses: [{ Code: 0, Msg: '字典读取失败' }] })
  await page.loadData()
  await page.submit()
  assert.equal(calls.submitted.length, 1)
  assert.equal(calls.submitted[0].values.GenjinFSZ, null)
})

for (const [form, message] of [
  [{ followDate: '', followTime: '10:00' }, '请完整填写跟进时间'],
  [{ nextDate: '2026-11-06', nextTime: '' }, '请完整填写下次跟进时间'],
  [{ followDate: '2026-11-06', followTime: '10:00', nextDate: '2026-11-05', nextTime: '10:00' }, '下次跟进时间不能早于跟进时间']
]) test(`可选时间填写不完整或倒序仍提示：${message}`, async () => {
  const { page, calls } = fixture()
  await page.loadData()
  Object.assign(page.form, form)
  await page.submit()
  assert.equal(calls.submitted.length, 0)
  assert.equal(calls.toasts.at(-1).title, message)
})

test('平台已保存的跟进方式回显，草稿优先且失败时保留选择', async () => {
  const saved = fixture({ followType: '微信' })
  await saved.page.loadData()
  assert.equal(saved.page.selectedFollowType.Value, '微信')
  const { page, calls } = fixture({ followType: '微信', draft: { savedAt: 1, form: { followType: '电话' } }, failSubmit: true })
  await page.loadData()
  assert.equal(page.selectedFollowType.Value, '电话')
  await page.submit()
  assert.equal(calls.drafts[0].form.followType, '电话')
  assert.equal(page.submitting, false)
})

test('历史自由文本需重新选择有效项，不将未知值当成首项', async () => {
  const { page, calls } = fixture({ followType: '现场拜访' })
  await page.loadData()
  assert.equal(page.followTypeIndex, -1)
  await page.submit()
  assert.equal(calls.submitted.length, 0)
  assert.match(calls.toasts.at(-1).title, /重新选择/)
})

test('字典读取失败显示重试且不提交错误Key，重试后恢复', async () => {
  const { page, calls } = fixture({ followType: '电话', responses: [{ Code: 0, Msg: '字典读取失败' }, { Code: 1, Data: options }] })
  await page.loadData()
  assert.match(page.followTypeError, /字典读取失败/)
  await page.submit()
  assert.equal(calls.submitted.length, 0)
  await page.loadFollowTypeOptions()
  assert.equal(page.followTypeError, '')
  await page.submit()
  assert.equal(calls.submitted[0].values.GenjinFSZ, '1')
})
