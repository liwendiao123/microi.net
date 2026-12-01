import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import * as installation from '../src/tenants/xjy/proposal-installation-points.mjs'
import * as costs from '../src/tenants/xjy/proposal-cost-model.mjs'
import * as calculation from '../src/tenants/xjy/proposal-calculation.js'
import * as renewal from '../src/tenants/xjy/order-renewal.mjs'
import { proposalCostFieldPresentation } from '../src/tenants/xjy/proposal-cost-presentation.mjs'

const plain = (value) => JSON.parse(JSON.stringify(value))
const read = (file) => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const stripImports = (source) => source.replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '')

// 执行实际表单钩子、卡片事件和保存方法，仅替换网络与页面宿主。
function runtime({ draft = false, failure = false, projectComparison = (summary) => summary } = {}) {
  const writes = [], notices = [], summaries = []
  const other = { Id: 'point-2', ShebeiSL: 1, Renshu: 20, ShebeiDJZL: 100, ShebeiDJ: 1000, GenghuanLXJG: 50 }
  const point = { ...installation.proposalInstallationDraft('point-1'), ShebeiSL: 2, AnzhuangCS: '教学楼' }
  const saved = { ...point }
  const parent = { tableName: 'diy_kehufaxx', mode: draft ? 'Add' : 'Edit', rowId: draft ? '' : 'plan-1',
    state: {}, form: { Id: 'plan-1', HesuanNS: 7 }, patchForm(values) { Object.assign(this.form, values) } }
  const group = draft ? { rows: [point, other], parentForm: parent.form } : null
  const V8 = {
    FormEngine: { async UptFormData(table, values) {
      writes.push({ table, values: plain(values) })
      if (failure) return { Code: 0, Msg: '测试保存失败' }
      Object.assign(saved, values, costs.calculateInstallationPointCosts({ ...saved, ...values }, 7))
      return { Code: 1, Data: saved }
    } },
    ApiEngine: { async Run(key, params) {
      summaries.push({ key, params })
      const Locations = [saved, other].map((row) => ({ ...row }))
      const CostFields = costs.aggregateInstallationPointCosts(Locations, params.Years)
      return { Code: 1, Data: [projectComparison({ CostFields, Locations, PointCount: Locations.length, DeviceCount: CostFields.HezuoHYSSBSL })] }
    } }
  }
  const scope = { ...installation, ...costs, ...calculation, ...renewal, proposalCostFieldPresentation, V8, console, setTimeout, clearTimeout,
    getUser: () => ({}), childDraftRows: () => group?.rows || null,
    findChildDraftGroup: () => null }
  const hooks = vm.runInNewContext(stripImports(read('tenants/xjy/form.js'))
    .replace(/export default/g, 'const hooks =').replace(/export (?=(?:async )?function|const)/g, '') + '\nhooks', scope)
  const component = vm.runInNewContext(stripImports(read('components/mci-business-related-list/mci-business-related-list.vue')
    .match(/<script>([\s\S]*?)<\/script>/)[1]).replace('export default', 'const component =') + '\ncomponent', {
    ...scope, MciBusinessCard: {}, MciTaskCard: {}, MciNativeField: {}, MciListFilterField: {},
    uni: { showToast: (value) => notices.push(value) }
  })
  const pending = []
  const card = { ...component.methods, rows: [point, other], parentForm: parent.form, proposalDraftGroup: group,
    relatedOrder: { _OrderByType: 'DESC' },
    proposalInstallationFieldNames: installation.PROPOSAL_INSTALLATION_FIELDS,
    proposalPointSavingId: '', config: { table: 'diy_anzhuang_dw' }, menuId: 'point-menu',
    tableChildAuth: { ParentFormDataId: 'plan-1', ParentFieldId: 'points' },
    field: { Label: '安装点位', config: { TableChildTableName: 'diy_anzhuang_dw' } },
    count: 2, keyword: '', activeFilterCount: 0, proposalPointCanEdit: () => true,
    $emit(event, payload) { if (event === 'data-count') pending.push(hooks.handleRelatedCount(parent, payload)) } }
  return { hooks, card, point, other, parent, saved, writes, notices, summaries, flush: () => Promise.all(pending) }
}

const selection = { value: 'FY-150K', raw: { Id: 'product-2', ShangpinMC: '饮水设备',
  Xianjia: 3200, ZulinXJ: 180, GenghuanLXJG: 260 } }

test('小程序点位桶装水单价显隐、价格联动及主表只读汇总', async () => {
  const { hooks, parent } = runtime()
  const context = { tableName: 'diy_anzhuang_dw', mode: 'Edit', state: { proposalPointYears: 5 },
    form: { Renshu: 50, DangqianYSFS: '桶装水', TongzhuangSDJ: 10, DangqianYSSBSL: 2 },
    patchForm(values) { Object.assign(this.form, values) } }
  const priceField = { Name: 'TongzhuangSDJ', Component: 'Text' }
  assert.equal(hooks.getFieldPresentation(context, priceField).visible, true)
  await hooks.handleFieldChange(context, { field: priceField, value: 10 })
  assert.equal(context.form.DangqianYSCB, 10000)
  context.form.TongzhuangSDJ = 12
  await hooks.handleFieldChange(context, { field: priceField, value: 12 })
  assert.equal(context.form.DangqianYSCB, 12000)
  context.form.DangqianYSFS = '直饮机'
  await hooks.handleFieldChange(context, { field: { Name: 'DangqianYSFS' }, value: '直饮机' })
  assert.equal(hooks.getFieldPresentation(context, priceField).visible, false)
  assert.equal(context.form.DangqianYSCB, 120)
  assert.equal(hooks.getFieldPresentation(parent, priceField).visible, false)
  assert.equal(hooks.getFieldPresentation(parent, { Name: 'DangqianYSFS' }).readonly, true)
  const copied = installation.proposalInstallationCopyValues(context.form,
    ['DangqianYSFS','TongzhuangSDJ','DangqianYSSBSL'].map(Name => ({ Name })))
  assert.deepEqual(copied, { DangqianYSFS: '直饮机', TongzhuangSDJ: 12, DangqianYSSBSL: 2 })
})

test('已保存方案从既有比价接口读取全量设备总数', async () => {
  const { hooks, parent } = runtime()
  await hooks.refreshDerivedValues(parent)
  assert.equal(parent.form.ShebeiZS, '3')
  assert.equal(parent.form.ChangsuoDWSL, 2)
  assert.equal(parent.form.YujihezuoJEBNHX, 350)
  assert.equal(parent.form.genghuanLXCBZL, 350)
  assert.equal(parent.form.genghuanLXCBMD, 350)
  parent.form.HesuanNS = 3
  await hooks.handleFieldChange(parent, { field: { Name: 'HesuanNS' }, value: 3 })
  assert.equal(parent.form.YujihezuoJEBNHX, 150)
  assert.equal(parent.form.genghuanLXCBZL, 150)
  assert.equal(parent.form.genghuanLXCBMD, 150)
})

test('旧比价接口缺少换芯总成本时，修改点位数量后刷新方案详情的两项合计', async () => {
  const r = runtime({
    projectComparison(summary) {
      delete summary.CostFields.genghuanLXCBZL
      delete summary.CostFields.genghuanLXCBMD
      return summary
    }
  })
  r.parent.mode = 'View'
  r.parent.form.HesuanNS = 2
  Object.assign(r.point, { ShebeiSL: 1, GenghuanLXJG: '4600' })
  Object.assign(r.saved, r.point)
  Object.assign(r.other, { GenghuanLXJG: '4600', genghuanLXCBZL: null, genghuanLXCBMD: null })

  await r.hooks.refreshDerivedValues(r.parent)
  assert.equal(r.parent.form.genghuanLXCBZL, 18400)
  assert.equal(r.parent.form.genghuanLXCBMD, 18400)
  assert.equal(r.writes.length, 0)

  await r.card.saveProposalPointField(r.point, 'ShebeiSL', 2)
  await r.flush()
  assert.equal(r.parent.form.ShebeiZS, '3')
  assert.equal(r.parent.form.genghuanLXCBZL, 27600)
  assert.equal(r.parent.form.genghuanLXCBMD, 27600)
  assert.equal(r.writes.length, 1)
  assert.equal(r.writes[0].table, 'diy_anzhuang_dw')
})

test('方案回显保留接口明确返回的零价和空报价，明细不全时不补算缺失金额', async () => {
  const r = runtime({
    projectComparison(summary) {
      summary.CostFields.genghuanLXCBZL = 0
      summary.CostFields.genghuanLXCBMD = null
      return summary
    }
  })
  await r.hooks.refreshDerivedValues(r.parent)
  assert.equal(r.parent.form.genghuanLXCBZL, 0)
  assert.equal(r.parent.form.genghuanLXCBMD, null)

  const partial = runtime({
    projectComparison(summary) {
      delete summary.CostFields.genghuanLXCBMD
      summary.Locations.pop()
      return summary
    }
  })
  const values = await partial.hooks.refreshDerivedValues(partial.parent)
  assert.equal(values.genghuanLXCBMD, undefined)
})

test('小程序父表实际钩子在草稿汇总、直接变更和提交时同步预计合作金额', async () => {
  const { hooks, parent } = runtime({ draft: true })
  await hooks.refreshDerivedValues(parent)
  assert.equal(parent.form.YujihezuoJEZL, 700)
  assert.equal(parent.form.YujihezuoJEMD, 1350)
  assert.equal(parent.form.YujihezuoJEBNHX, 350)
  parent.form.DuonianLJCBAfter = '47200.00'
  await hooks.handleFieldChange(parent, { field: { Name: 'DuonianLJCBAfter' }, value: '47200.00' })
  assert.equal(parent.form.YujihezuoJEZL, 700)
  parent.form.YujihezuoJEZL = 1
  parent.form.YujihezuoJEBNHX = 1
  const values = await hooks.beforeSubmit(parent)
  assert.equal(values.YujihezuoJEZL, 700)
  assert.equal(values.YujihezuoJEMD, 1350)
  assert.equal(values.YujihezuoJEBNHX, 350)
  assert.equal(values.ShebeiZS, String(parent.form.HezuoHYSSBSL))
  assert.equal(hooks.getFieldPresentation(parent, { Name: 'ShebeiZS', Component: 'Text' }).readonly, true)
  assert.equal(hooks.getFieldPresentation(parent, { Name: 'YujihezuoJEZL', Component: 'Text' }).readonly, true)
  assert.equal(hooks.getFieldPresentation(parent, { Name: 'YujihezuoJEBNHX', Component: 'Text' }).readonly, true)
})

test('新增点位默认 10 人；显式 0、编辑、详情和重复初始化保留用户人数', async () => {
  const { hooks } = runtime()
  for (const [mode, defaults, expected] of [['Add', {}, 10], ['Add', { Renshu: 0 }, 0],
    ['Add', { Renshu: 35 }, 35], ['Edit', {}, 0], ['View', {}, 0]]) {
    const context = { tableName: 'diy_anzhuang_dw', mode, state: {}, form: { Renshu: 0, ...defaults },
      defaultValues: defaults, patchForm(values) { Object.assign(this.form, values) } }
    await hooks.initialize(context)
    assert.equal(context.form.Renshu, expected)
    context.form.Renshu = 23
    await hooks.initialize(context)
    assert.equal(context.form.Renshu, 23)
  }
  const draft = installation.proposalInstallationDraft()
  assert.equal(draft.Renshu, 10)
  assert.equal(installation.proposalInstallationCopyValues({ Renshu: 0 }, [{ Name: 'Renshu' }]).Renshu, 0)
})

for (const draft of [false, true]) {
  test(`${draft ? '新增草稿' : '已保存点位'}卡片选型更新三项报价、成本和全部点位汇总`, async () => {
    const r = runtime({ draft })
    await r.card.selectProposalPointDevice(r.point, selection)
    await r.flush()
    assert.equal(r.point.ShebeiDJZL, 180)
    assert.equal(r.point.ShebeiDJ, 3200)
    assert.equal(r.point.GenghuanLXJG, 260)
    assert.equal(r.point.HezuoHYSZCBAll, 684)
    assert.equal(r.point.DuonianLJCBAfter, 4788)
    assert.equal(r.point.DuonianLJCBMD, 12308)
    assert.equal(r.point.genghuanLXCBZL, 3640)
    assert.equal(r.point.genghuanLXCBMD, 3640)
    assert.equal(r.parent.form.genghuanLXCBZL, 3990)
    assert.equal(r.parent.form.genghuanLXCBMD, 3990)
    assert.equal(r.parent.form.HezuoHYSZCBAll, 1432)
    assert.equal(r.parent.form.DuonianLJCBAfter, 10024)
    assert.equal(r.parent.form.ChangsuoDWSL, 2)
    assert.equal(r.writes.length, draft ? 0 : 1)
    if (!draft) {
      assert.equal(r.writes[0].values.ShebeiDJZL, 180)
      assert.equal(r.writes[0].values.ShebeiDJ, 3200)
      assert.equal(r.writes[0].values.GenghuanLXJG, 260)
      assert.equal(r.writes[0].values._InvokeType, 'Client')
      assert.equal(r.writes[0].values._SysMenuId, 'point-menu')
      assert.equal(r.writes[0].values._TableChildAuth.ParentFormDataId, 'plan-1')
      assert.equal(r.summaries[0].key, 'xjy_compare_customer_proposals')
    }
    const form = { ...r.point }
    const context = { tableName: 'diy_anzhuang_dw', form, state: { proposalPointYears: 7 }, definition: { fields: [] },
      patchForm: (values) => Object.assign(form, values) }
    await r.hooks.handleFieldSelect(context, { ...selection, field: { Name: 'ShebeiXH' } })
    for (const field of ['ShebeiDJZL', 'ShebeiDJ', 'GenghuanLXJG', ...costs.PROPOSAL_AFTER_COST_FIELDS]) {
      assert.equal(r.point[field], form[field], field)
    }
    await r.card.selectProposalPointDevice(r.point, { cleared: true })
    await r.flush()
    assert.equal(r.point.ShebeiDJZL, '')
    assert.equal(r.point.ShebeiDJ, '')
    assert.equal(r.point.GenghuanLXJG, '')
    assert.equal(r.point.DuonianLJCBAfter, null)
    assert.equal(r.point.DuonianLJCBMD, null)
    assert.equal(r.point.genghuanLXCBZL, null)
    assert.equal(r.point.genghuanLXCBMD, null)
    assert.equal(r.parent.form.genghuanLXCBZL, 350)
    assert.equal(r.parent.form.genghuanLXCBMD, 350)
    assert.equal(r.parent.form.HezuoHYSZCBAll, 748)
  })
}

test('合法零元报价与缺失报价分开，选项嵌套 raw 也可带出报价', () => {
  const zero = installation.proposalInstallationDeviceValues({ value: 'free', option: { raw: {
    Xianjia: 0, ZulinXJ: '0', GenghuanLXJG: 0
  } } })
  assert.equal(zero.ShebeiDJ, 0)
  assert.equal(zero.ShebeiDJZL, '0')
  assert.equal(installation.proposalInstallationDeviceValues({ value: 'missing' }).ShebeiDJ, '')
  assert.equal(installation.proposalInstallationWriteValues({ ShebeiDJ: null }).ShebeiDJ, null)
  assert.equal('ShebeiDJ' in installation.proposalInstallationWriteValues({ AnzhuangCS: '一楼' }), false)
})

test('点位保存失败时展示真实错误且不刷新父表为成功结果', async () => {
  const r = runtime({ failure: true })
  await r.card.selectProposalPointDevice(r.point, selection)
  await r.flush()
  assert.equal(r.notices[0].title, '测试保存失败')
  assert.equal(r.summaries.length, 0)
  assert.equal(r.card.proposalPointSavingId, '')
})

test('卡片仅修改场所时，未加载的型号关联和报价不能作为空值覆盖数据库', () => {
  const values = installation.proposalInstallationWriteValues({ AnzhuangCS: '制衣车间' })
  assert.equal(values.AnzhuangCS, '制衣车间')
  for (const field of ['ShebeiXHID', 'ShebeiXH', 'ShebeiMC', 'ShebeiSL', 'Renshu', 'ShebeiDJ']) {
    assert.equal(Object.hasOwn(values, field), false, field)
  }
  assert.equal(installation.proposalInstallationWriteValues({ ShebeiXHID: '' }).ShebeiXHID, '')
})

test('完整点位表单选型后提交隐藏的型号 ID，清空型号也显式清空关联', async () => {
  const { hooks } = runtime()
  const context = { tableName: 'diy_anzhuang_dw', mode: 'Edit', state: {},
    form: { AnzhuangCS: '办公室', Renshu: 10, ShebeiSL: 1 }, definition: { fields: [] },
    patchForm(values) { Object.assign(this.form, values) } }
  await hooks.handleFieldSelect(context, { ...selection, field: { Name: 'ShebeiXH' } })
  assert.equal((await hooks.beforeSubmit(context)).ShebeiXHID, 'product-2')
  for (const field of ['genghuanLXCBZL', 'genghuanLXCBMD']) {
    assert.equal(hooks.getFieldPresentation(context, { Name: field }).readonly, true)
    assert.equal(context.form[field], 1300)
  }
  context.form.ShebeiSL = 3
  await hooks.handleFieldChange(context, { field: { Name: 'ShebeiSL' }, value: 3 })
  assert.equal(context.form.genghuanLXCBZL, 3900)
  assert.equal((await hooks.beforeSubmit(context)).genghuanLXCBMD, 3900)
  await hooks.handleFieldSelect(context, { field: { Name: 'ShebeiXH' }, cleared: true })
  const cleared = await hooks.beforeSubmit(context)
  assert.equal(cleared.ShebeiXHID, '')
  assert.equal(cleared.genghuanLXCBZL, null)
  assert.equal(cleared.genghuanLXCBMD, null)
})
