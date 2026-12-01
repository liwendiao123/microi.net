import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { test, after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import {
  calculateCurrentProposalCosts, calculateInstallationPointCosts,
  aggregateInstallationPointCosts, proposalCostYears, validateProposalCostInputs, proposalCooperationAmounts
} from '../src/tenants/xjy/proposal-cost-model.mjs'
import { calculateProposalCosts, proposalInheritedValues, proposalInitialValues } from '../src/tenants/xjy/proposal-calculation.js'
import { proposalCostFieldPresentation } from '../src/tenants/xjy/proposal-cost-presentation.mjs'

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// 测试使用隔离生成物，既不依赖未提交的租户同步目录，也不覆盖已回读的线上版本。
const testRoot = path.resolve(project, '../.tmp')
fs.mkdirSync(testRoot, { recursive: true })
const engineRoot = fs.mkdtempSync(path.join(testRoot, 'proposal-point-costs-tests-'))
after(() => fs.rmSync(engineRoot, { recursive: true }))
execFileSync(process.execPath, [path.join(project, 'scripts/build-proposal-cost-resources.mjs'), '--output-root', engineRoot])
const points = [
  { Id: 'a', AnzhuangdianweiId: 'plan', ShebeiSL: 2, Renshu: 100, ShebeiDJZL: 1200, ShebeiDJ: 6000, GenghuanLXJG: 300 },
  { Id: 'b', AnzhuangdianweiId: 'plan', ShebeiSL: 3, Renshu: 60, ShebeiDJZL: 900, ShebeiDJ: 5000, GenghuanLXJG: 200 }
]

test('换芯成本按单台年价、设备数量和试算年数计算，方案直接累计有效点位', () => {
  const rows = [
    { ...points[0], GenghuanLXJG: '300.12', genghuanLXCBZL: 1, genghuanLXCBMD: 2 },
    points[1],
    { ShebeiSL: 8, GenghuanLXJG: 900, IsDeleted: 1 },
    { ShebeiSL: 9, GenghuanLXJG: null }
  ]
  for (const field of ['genghuanLXCBZL', 'genghuanLXCBMD']) {
    assert.equal(calculateInstallationPointCosts(rows[0], 2)[field], 1200.48)
    assert.equal(aggregateInstallationPointCosts(rows, 2)[field], 2400.48)
    assert.equal(aggregateInstallationPointCosts(rows, 3)[field], 3600.72)
    assert.equal(aggregateInstallationPointCosts(rows.slice(1), 2)[field], 1200)
    for (const missing of [null, '', '未报价', '-1']) {
      const missingPrice = { ShebeiSL: 2, GenghuanLXJG: missing }
      assert.equal(calculateInstallationPointCosts(missingPrice, 2)[field], null)
      assert.equal(aggregateInstallationPointCosts([missingPrice], 2)[field], null)
    }
    assert.equal(aggregateInstallationPointCosts([{ ShebeiSL: 2, GenghuanLXJG: '0' }], 2)[field], 0)
    assert.equal(aggregateInstallationPointCosts([], 2)[field], 0)
  }
})

test('预计合作金额仅包含设备与服务报价，重算年数和删除点位后同步更新', () => {
  for (const rows of [points, points.slice(1), []]) {
    for (const years of [5, 7]) {
      const summary = aggregateInstallationPointCosts(rows, years)
      assert.equal(summary.YujihezuoJEZL, rows.reduce((sum, row) => sum + row.ShebeiDJZL * row.ShebeiSL * years, 0))
      assert.equal(summary.YujihezuoJEMD, rows.reduce((sum, row) => sum + (row.ShebeiDJ + row.GenghuanLXJG * years) * row.ShebeiSL, 0))
      assert.equal(summary.YujihezuoJEBNHX, rows.reduce((sum, row) => sum + row.GenghuanLXJG * row.ShebeiSL * years, 0))
    }
  }
  const point = calculateInstallationPointCosts(points[0], 5)
  assert.ok(!('YujihezuoJEZL' in point) && !('YujihezuoJEMD' in point), '新字段仅属于父方案，不能写入点位表')
  assert.ok(!('YujihezuoJEBNHX' in point))
})

test('预计合作金额区分空报价与零元报价，不保留上次计算结果', () => {
  for (const price of [null, 0]) {
    const summary = aggregateInstallationPointCosts([{ ShebeiSL: 1, ShebeiDJZL: price, ShebeiDJ: price }], 5)
    assert.equal(summary.YujihezuoJEZL, price)
    assert.equal(summary.YujihezuoJEMD, price)
  }
})

test('截图方案合作金额剔除1620元水电，成本比较仍包含水电', () => {
  const point = { ShebeiSL: 1, Renshu: 10, ShebeiDJZL: 3100, ShebeiDJ: 7000, GenghuanLXJG: 1040 }
  const summary = aggregateInstallationPointCosts([point], 5)
  assert.equal(summary.YujihezuoJEZL, 15500)
  assert.equal(summary.YujihezuoJEMD, 12200)
  assert.equal(summary.DuonianLJCBAfter, 17120)
  assert.equal(summary.DuonianLJCBMD, 13820)
  const morePeople = aggregateInstallationPointCosts([{ ...point, Renshu: 100 }], 5)
  assert.equal(morePeople.YujihezuoJEZL, 15500)
  assert.equal(morePeople.YujihezuoJEMD, 12200)
  assert.ok(morePeople.DuonianLJCBAfter > summary.DuonianLJCBAfter)
})

test('小数报价、数量和软删除按合作费用计算，水电不改变零元合作金额', () => {
  const point = { ShebeiSL: 3, Renshu: 7, ShebeiDJZL: 12.34, ShebeiDJ: 99.99, GenghuanLXJG: 1.23 }
  const summary = aggregateInstallationPointCosts([point, { ...point, IsDeleted: 1 }], 7)
  assert.equal(summary.YujihezuoJEZL, 259.14)
  assert.equal(summary.YujihezuoJEMD, 325.8)
  assert.equal(summary.YujihezuoJEBNHX, 25.83)
  const free = aggregateInstallationPointCosts([{ ...point, ShebeiDJZL: 0, ShebeiDJ: 0, GenghuanLXJG: 0 }], 5)
  assert.equal(free.YujihezuoJEZL, 0)
  assert.equal(free.YujihezuoJEMD, 0)
  assert.equal(free.YujihezuoJEBNHX, 0)
  assert.ok(free.DuonianLJCBAfter > 0)
})

test('小程序初始化和提交前按合作费用覆盖展示金额，新方案不继承旧金额', () => {
  for (const value of [47200, 0, null, '']) {
    const result = calculateProposalCosts({ HezuoHFWCB: value, ShebeiMDCBDT: value, HezuoHFWCBMD: 0, HesuanNS: 1,
      DuonianLJCBAfter: 99999, DuonianLJCBMD: 99999,
      YujihezuoJEZL: 999, YujihezuoJEMD: 999 })
    assert.equal(result.YujihezuoJEZL, value)
    assert.equal(result.YujihezuoJEMD, value)
  }
  const inherited = proposalInheritedValues({ YujihezuoJEZL: 47200, YujihezuoJEMD: 33600, YujihezuoJEBNHX: 4600, Renshu: 10 })
  assert.ok(!('YujihezuoJEZL' in inherited) && !('YujihezuoJEMD' in inherited))
  assert.ok(!('YujihezuoJEBNHX' in inherited))
  assert.equal(calculateProposalCosts({ HezuoHFWCBMD: '4600', HesuanNS: 5 }).YujihezuoJEBNHX, 23000)
  assert.equal(calculateProposalCosts({ HezuoHFWCBMD: '4600', ShisuanNSMD: 3 }).YujihezuoJEBNHX, 13800)
  assert.deepEqual(proposalCostFieldPresentation('diy_kehufaxx', { Name: 'YujihezuoJEBNHX' }), { readonly: true })
  assert.ok(!('Renshu' in inherited), '新方案人数由自身点位汇总')
})

test('小程序新方案的三处试算年数初始为一年，不继承上一份方案的年数', () => {
  const inherited = proposalInheritedValues({ HesuanNS: 7, ShisuanNS: 7, ShisuanNSMD: 7, Paixu: 4 })
  assert.deepEqual(inherited, { Paixu: 5 })
  const defaults = proposalInitialValues(inherited)
  assert.deepEqual([defaults.HesuanNS, defaults.ShisuanNS, defaults.ShisuanNSMD], [1, 1, 1])
  assert.equal(proposalInitialValues({ HesuanNS: 7 }).HesuanNS, undefined)
})

test('平台按一年初始化新方案，保留排序和已保存方案的试算年数', async () => {
  const source = eventSource('diy_kehufaxx', '需求方案', 'InFormV8', '前端表单进入V8事件')
  for (const [mode, initial, years] of [['Add', {}, 1], ['Add', { KehuID: 'customer' }, 1], ['Edit', { HesuanNS: 7 }, 7]]) {
    const form = { Id: 'plan', ...initial }
    const v8 = {
      LoadMode: 'Run', FormMode: mode, Form: form,
      FormSet(name, value) { form[name] = value },
      FieldSet() {},
      FormEngine: { async GetTableData() { return { Code: 1, Data: [{ HesuanNS: 7, Paixu: 4 }] } } },
      ApiEngine: { async Run() { return { Code: 1, Data: [{ CostFields: {} }] } } }
    }
    await new vm.Script(`(async function(){${source}\n})()`).runInNewContext({ V8: v8, window: {} })
    assert.deepEqual([form.HesuanNS, form.ShisuanNS, form.ShisuanNSMD], [years, years, years])
    if (initial.KehuID) assert.equal(form.Paixu, 5)
  }
})

test('历史记录只在读取结果补齐预计合作金额，不执行数据库更新，也不覆盖裁剪查询中的有效值', () => {
  const source = eventSource('diy_kehufaxx', '需求方案', 'DataFilterV8', '后端数据处理V8事件')
  for (const value of [47200, 0, null, '']) {
    const v8 = { Form: { HezuoHFWCB: value, ShebeiMDCBDT: value, HezuoHFWCBMD: 0, HesuanNS: 1,
      DuonianLJCBAfter: 99999, DuonianLJCBMD: 99999, YujihezuoJEZL: 999, YujihezuoJEMD: 999 } }
    runEvent(source, v8)
    assert.equal(v8.Form.YujihezuoJEZL, value)
    assert.equal(v8.Form.YujihezuoJEMD, value)
  }
  const partial = { Form: { YujihezuoJEZL: '47200', YujihezuoJEMD: '33600' } }
  runEvent(source, partial)
  assert.equal(partial.Form.YujihezuoJEZL, '47200')
  assert.equal(partial.Form.YujihezuoJEMD, '33600')
  const annual = { Form: { HezuoHFWCBMD: '4600', HesuanNS: 5 } }
  runEvent(source, annual)
  assert.equal(annual.Form.YujihezuoJEBNHX, 23000)
  const projected = { Form: { YujihezuoJEBNHX: '13800', HezuoHFWCBMD: '4600' } }
  runEvent(source, projected)
  assert.equal(projected.Form.YujihezuoJEBNHX, '13800')
  const host = new Proxy({ YujihezuoJEZL: 15500, YujihezuoJEMD: 12200 }, {
    get(target, key) { return key in target ? target[key] : null }
  })
  assert.deepEqual(proposalCooperationAmounts(host), {})
  runEvent(source, { Form: host })
  assert.equal(host.YujihezuoJEZL, 15500)
  assert.equal(host.YujihezuoJEMD, 12200)
})

test('平台字段事件委托统一合作金额计算，不能将含水电成本直接赋值', () => {
  const patches = JSON.parse(fs.readFileSync(path.join(project, 'resources/xjy/proposal-costs/cooperation-amount-patches.json'), 'utf8'))[0].fieldList
  for (const [source, target] of [['DuonianLJCBAfter', 'YujihezuoJEZL'], ['DuonianLJCBMD', 'YujihezuoJEMD']]) {
    const field = patches.find(field => field.name === source)
    assert.equal(JSON.parse(field.config).V8Code, field.v8Code)
    assert.equal(patches.find(field => field.name === target).readonly, 1)
    for (const value of ['47200.00', 0, null, '']) {
      const form = { [source]: value, [target]: 999 }
      let calls = 0
      new vm.Script(`(function(){${field.v8Code}\n})()`).runInNewContext({
        V8: { LoadMode: 'Run', ThisValue: value, Form: form },
        window: { CalcProposalCooperationAmounts() { calls++; form[target] = 15500 } }
      })
      assert.equal(calls, 1)
      assert.equal(form[target], 15500)
    }
    runEvent(field.v8Code, { LoadMode: 'Design' })
  }
})

test('PC 点位行内保存及详情返回均通过低代码事件刷新主表比价信息', () => {
  const parent = fs.readFileSync(path.join(engineRoot, '表单引擎/需求方案（diy_kehufaxx）/表单V8事件/前端表单进入V8事件（InFormV8）.js'), 'utf8')
  const child = fs.readFileSync(path.join(engineRoot, '表单引擎/需求方案安装点位（diy_anzhuang_dw）/表单V8事件/前端表单提交后V8事件（OutFormV8）.js'), 'utf8')
  assert.match(parent, /window\.RefreshProposalAfterPointSaved/)
  assert.match(parent, /GetFormData\('diy_anzhuang_dw'/)
  assert.match(parent, /await V8\.RefreshProposalPointCosts\(\)/)
  assert.match(child, /await window\.CalcHezuohou\(\)/)
  assert.ok(child.indexOf('window.CalcHezuohou') < child.indexOf('V8.ParentV8'))

  const patches = JSON.parse(fs.readFileSync(path.join(project, 'resources/xjy/proposal-costs/field-patches.json'), 'utf8'))
  const childPatch = patches.find(item => item.tableId === '01KWGB9WD5AEQX19GQ1NP442TT')
  const targetIds = [
    '01KZWWHD2YBK4AYVAV9DWWZ4FG', '01KWH02DKG5QXSPDYZBN6KAR69',
    '01KZWWHDFDGEWFZJD5CEYVNTBE', '01KZWWHE7EQMWMWE61CB2W0CCW',
    '01KZWWHEBJENBC798EGC956ZMD', '01KZWWHEFMQVBVN8SNY9YDQMKS'
  ]
  const fields = childPatch.fieldList.filter(field => targetIds.includes(field.id))
  assert.equal(fields.length, targetIds.length)
  for (const field of fields) {
    assert.match(field.v8Code, /window\.RefreshProposalAfterPointSaved\(V8,/)
    assert.equal(JSON.parse(field.config).V8Code, field.v8Code)
  }
})

test('PC 行内编辑等待点位事务提交后才刷新，详情退出优先刷新当前主表实例', async () => {
  const parentSource = fs.readFileSync(path.join(engineRoot, '表单引擎/需求方案（diy_kehufaxx）/表单V8事件/前端表单进入V8事件（InFormV8）.js'), 'utf8')
  const scheduled = []
  let parentRefreshes = 0
  const form = { Id: 'plan', Renshu: 10, DangqianYSFS: '直饮机', DangqianYSSBSL: 1, HesuanNS: 5 }
  const window = {}
  const context = {
    window,
    setTimeout(callback) { scheduled.push(callback) },
    V8: {
      LoadMode: 'Run', FormMode: 'Edit', Form: form,
      FormSet(name, value) { form[name] = value }, FieldSet() {}, Tips() {},
      ApiEngine: { async Run(key, { Years }) {
        parentRefreshes++
        return { Code: 1, Data: [{ CostFields: { ...aggregateInstallationPointCosts(points, Years), HezuoHYSZCBAll: parentRefreshes } }] }
      } },
      FormEngine: {}
    }
  }
  await new vm.Script(`(async function(){${parentSource}\n})()`).runInNewContext(context)
  assert.equal(parentRefreshes, 1)

  let pointReads = 0
  const pointV8 = {
    Form: { Id: 'point', Renshu: 20 },
    FormEngine: { async GetFormData() {
      pointReads++
      return { Code: 1, Data: { Id: 'point', Renshu: pointReads === 1 ? 10 : 20 } }
    } }
  }
  window.RefreshProposalAfterPointSaved(pointV8, { Renshu: 20 })
  while (scheduled.length) await scheduled.shift()()
  assert.equal(pointReads, 2)
  assert.equal(parentRefreshes, 2)
  assert.equal(form.HezuoHYSZCBAll, 2)
  assert.equal(form.YujihezuoJEBNHX, 6000)

  form.HesuanNS = 3
  await window.CalcHezuohou()
  assert.equal(form.YujihezuoJEBNHX, 3600)

  const childSource = fs.readFileSync(path.join(engineRoot, '表单引擎/需求方案安装点位（diy_anzhuang_dw）/表单V8事件/前端表单提交后V8事件（OutFormV8）.js'), 'utf8')
  let currentParentRefreshes = 0
  let legacyParentRefreshes = 0
  await new vm.Script(`(async function(){${childSource}\n})()`).runInNewContext({
    window: { async CalcHezuohou() { currentParentRefreshes++ } },
    V8: { LoadMode: 'Run', FormOutAction: 'Update', ParentV8: { Form: {}, async RefreshProposalPointCosts() { legacyParentRefreshes++ } } }
  })
  assert.equal(currentParentRefreshes, 1)
  assert.equal(legacyParentRefreshes, 0)
})

test('保存失败后确认关闭点位，不等待任何方案费用刷新', async () => {
  const source = eventSource('diy_anzhuang_dw', '需求方案安装点位', 'OutFormV8', '前端表单提交后V8事件')
  let refreshes = 0
  const refresh = () => { refreshes++ }
  await new vm.Script(`(async function(){${source}\n})()`).runInNewContext({
    window: { CalcHezuohou: refresh },
    V8: { LoadMode: 'Run', FormOutAction: 'Close', FormOutAfterAction: 'Close',
      ParentV8: { Form: {}, RefreshProposalPointCosts: refresh } }
  })
  assert.equal(refreshes, 0)
})

test('方案费用回填不触发计算结果字段的变更事件，避免刷新反复重入', async () => {
  const source = eventSource('diy_kehufaxx', '需求方案', 'InFormV8', '前端表单进入V8事件')
  for (const FormMode of ['Add', 'Edit']) {
    const form = { Id: 'plan', HesuanNS: 7 }
    const window = {}
    const reentries = []
    let readCount = 0
    let fieldEvents = 0
    const v8 = {
      LoadMode: 'Run', FormMode, Form: form,
      FieldSet() {}, Tips() {},
      FormSet(name, value) {
        form[name] = value
        if (!['HezuoHYSSBSL', 'HezuoHYSSBSLMD'].includes(name)) return
        fieldEvents++
        // 真实数量字段会再次调用费用刷新。仅模拟首轮重入，避免旧脚本让测试卡死。
        if (fieldEvents === 1) reentries.push(window.CalcHezuohou())
      },
      ApiEngine: { async Run() {
        readCount++
        return { Code: 1, Data: [{ CostFields: { HezuoHYSSBSL: 4, HezuoHYSSBSLMD: 4, Renshu: 11 } }] }
      } }
    }
    await new vm.Script(`(async function(){${source}\n})()`).runInNewContext({ V8: v8, window })
    await Promise.all(reentries)
    assert.equal(fieldEvents, 0)
    assert.equal(readCount, FormMode === 'Add' ? 0 : 1)
    assert.equal(form.HezuoHYSSBSL, FormMode === 'Add' ? 0 : 4)
    assert.equal(form.ShisuanNS, 7)
  }
})

test('不同型号、数量按点位计费，人数和租金不重复乘数量', () => {
  const first = calculateInstallationPointCosts(points[0], 5)
  assert.equal(first.HezuoHYDCB, 1500)
  assert.equal(first.HezuoHFWCB, 2400)
  assert.equal(first.HezuoHYSZCBAll, 5640)
  assert.equal(first.HezuoHYSZCB, 2820)
  const summary = aggregateInstallationPointCosts(points, 5)
  assert.equal(summary.HezuoHYSSBSL, 5)
  assert.equal(summary.HezuoHYSZCBAll, 10284)
  assert.equal(summary.DuonianLJCBAfter, 51420)
  assert.equal(summary.ShebeiMDCBDT, 27000)
  assert.equal(summary.DuonianLJCBMD, 58920)
  assert.equal(summary.ShisuanNS, 5)
  assert.equal(summary.ShisuanNSMD, 5)
})

test('修改试算年数后买断购置款仍只计一次，所有点位使用同一年数', () => {
  const summary = aggregateInstallationPointCosts(points, 7)
  assert.equal(summary.DuonianLJCBMD, 27000 + (5184 + 1200) * 7)
  assert.equal(summary.DuonianLJCBAfter, 10284 * 7)
  assert.equal(summary.ShisuanNS, 7)
  assert.equal(proposalCostYears({ HesuanNS: 7, ShisuanNS: 3, ShisuanNSMD: 9 }), 7)
})

test('删除、空点位及超过一页点位都完整汇总', () => {
  assert.equal(aggregateInstallationPointCosts([points[0], { ...points[1], IsDeleted: 1 }], 5).HezuoHYSSBSL, 2)
  const empty = aggregateInstallationPointCosts([], 5)
  assert.equal(empty.DuonianLJCBMD, 0)
  assert.equal(empty.ChangsuoDWSL, 0)
  assert.equal(empty.ShisuanNS, 5)
  const many = aggregateInstallationPointCosts(Array.from({ length: 1001 }, () => points[0]), 5)
  assert.equal(many.ChangsuoDWSL, 1001)
  assert.equal(many.HezuoHYSZCBAll, 5640 * 1001)
})

test('部分点位缺价时逐字段累加已有金额，全部缺价与有效零价分开', () => {
  const missing = aggregateInstallationPointCosts([points[0], { ...points[1], ShebeiDJZL: null }], 5)
  assert.equal(missing.DuonianLJCBAfter, 28200)
  assert.equal(missing.HezuoHFWCB, 2400)
  assert.equal(missing.HezuoHYSZCBAll, 5640)
  assert.equal(missing.DuonianLJCBMD, 58920)
  assert.equal(calculateInstallationPointCosts({ ShebeiSL: 1, Renshu: 0, ShebeiDJZL: 0, ShebeiDJ: 0 }, 5).DuonianLJCBAfter, 0)
  const allMissing = aggregateInstallationPointCosts([{ ShebeiSL: 1 }], 5)
  assert.equal(allMissing.DuonianLJCBAfter, null)
  assert.equal(allMissing.ShebeiMDCBDT, null)
  const mixed = aggregateInstallationPointCosts([{ ShebeiSL: 1, ShebeiDJZL: 0, ShebeiDJ: 0 }, { ShebeiSL: 1 }], 5)
  assert.equal(mixed.DuonianLJCBAfter, 0)
  assert.equal(mixed.ShebeiMDCBDT, 0)
})

test('截图场景：空报价旧点位不抵消 FY-150K 点位金额，顺序不影响结果', () => {
  const quoted = { ShebeiSL: 1, Renshu: null, ShebeiDJZL: 5500, ShebeiDJ: 15500, GenghuanLXJG: 1940 }
  const empty = { ShebeiSL: null, Renshu: null, ShebeiDJZL: null, ShebeiDJ: null, GenghuanLXJG: null }
  const result = aggregateInstallationPointCosts([quoted, empty], 5)
  assert.equal(result.HezuoHFWCB, 5500)
  assert.equal(result.HezuoHYSZCBAll, 5500)
  assert.equal(result.DuonianLJCBAfter, 27500)
  assert.equal(result.ShebeiMDCBDT, 15500)
  assert.equal(result.HezuoHFWCBMD, 1940)
  assert.equal(result.HezuoHYSZCBAllMD, 1940)
  assert.equal(result.DuonianLJCBMD, 25200)
  assert.equal(result.ShisuanNS, 5)
  assert.equal(result.HezuoHYSSBSL, 2)
  assert.deepEqual(aggregateInstallationPointCosts([empty, quoted], 5), result)
})

test('点位当前成本保留原单台公式，主表按多种方式和对应金额汇总', () => {
  const form = { Renshu: 100, DangqianYSFS: '老式开水机（无过滤）', DangqianYSSBSL: 2, HesuanNS: 5 }
  const current = calculateCurrentProposalCosts(form)
  assert.equal(current.DangqianYDCB, 9000)
  assert.equal(current.DangqianFWCB, 1000)
  assert.equal(current.DangqianYSZCBAll, 19480)
  assert.equal(current.DuonianLJCB, 97400)
  assert.equal(calculateCurrentProposalCosts({ ...form, DangqianYSFS: '桶装水', TongzhuangSDJ: 10 }).DangqianYSZCBAll, 46000)
  const rows = [
    { ...points[0], ...form },
    { ...points[1], Renshu: 50, DangqianYSFS: '桶装水', TongzhuangSDJ: 10, DangqianYSSBSL: 3 }
  ]
  const summary = aggregateInstallationPointCosts(rows, 5)
  assert.deepEqual(JSON.parse(summary.DangqianYSFS), ['老式开水机（无过滤）', '桶装水'])
  assert.equal(summary.Renshu, 150)
  assert.equal(summary.DangqianYSSBSL, 5)
  assert.equal(summary.DangqianYDCB, 22500)
  assert.equal(summary.DangqianYSCB, 30480)
  assert.equal(summary.DangqianFWCB, 1000)
  assert.equal(summary.DangqianYSZCBAll, 53980, '水电先按各点位当前数量加权，三项费用合计不再乘主表数量')
  assert.equal(summary.DuonianLJCB, 269900)
  const point = calculateInstallationPointCosts(rows[1], 7)
  assert.equal(point.DangqianYSZCBAll, 34500, '点位总额保留原公式')
  assert.equal(point.DuonianLJCB, 241500)
  assert.equal(point.HesuanNS, 7)
  const deleted = aggregateInstallationPointCosts([rows[0], { ...rows[1], IsDeleted: 1 }], 7)
  assert.equal(deleted.DangqianYSZCBAll, 19480)
  assert.equal(deleted.DuonianLJCB, 136360)
  assert.deepEqual(JSON.parse(deleted.DangqianYSFS), ['老式开水机（无过滤）'])
  assert.deepEqual(JSON.parse(aggregateInstallationPointCosts([rows[1], rows[1]], 5).DangqianYSFS), ['桶装水'])
})

test('缺少历史现状不自动继承主表方式，空点位清零，零单价仍有效', () => {
  const missing = aggregateInstallationPointCosts([{ Renshu: 10 }], 5)
  assert.equal(missing.DangqianYSZCBAll, null)
  assert.equal(missing.DuonianLJCB, null)
  assert.equal(missing.Renshu, 10)
  const empty = aggregateInstallationPointCosts([], 5)
  assert.equal(empty.DangqianYSZCBAll, 0)
  assert.equal(empty.Renshu, 0)
  assert.equal(empty.DangqianYSSBSL, 0)
  assert.equal(empty.DangqianYSFS, '[]')
  const zero = { Renshu: 10, DangqianYSFS: '桶装水', TongzhuangSDJ: 0, DangqianYSSBSL: 1 }
  assert.equal(aggregateInstallationPointCosts([zero], 5).DangqianYSZCBAll, 300)
  assert.equal(aggregateInstallationPointCosts([zero, { Renshu: 10 }], 5).DangqianYSZCBAll, 300, '未维护点位不抵消已维护费用')
  assert.equal(aggregateInstallationPointCosts([{ ...zero, TongzhuangSDJ: '' }], 5).DangqianYSZCBAll, null)
})

test('当前水电按各点位当前设备数量加权，零数量不计费且不使用合作后数量', () => {
  const bottled = { Renshu: 1, DangqianYSFS: '桶装水', TongzhuangSDJ: 0.015, DangqianYSSBSL: 3, ShebeiSL: 99 }
  const boiler = { Renshu: 10, DangqianYSFS: '老式开水机（无过滤）', DangqianYSSBSL: 2, ShebeiSL: 8 }
  const result = aggregateInstallationPointCosts([bottled, boiler], 5)
  assert.equal(result.DangqianYDCB, 1890)
  assert.equal(result.DangqianYSCB, 48.9)
  assert.equal(result.DangqianFWCB, 1000, '点位服务费已乘数量，主表不重复相乘')
  assert.equal(result.DangqianYSZCBAll, 2938.9)
  const zero = aggregateInstallationPointCosts([{ ...bottled, DangqianYSSBSL: 0 }], 5)
  assert.equal(zero.DangqianYDCB, 0)
  assert.equal(zero.DangqianYSCB, 0)
  assert.equal(zero.DangqianYSZCBAll, 0)
  assert.equal(zero.DuonianLJCB, 0)
  const one = aggregateInstallationPointCosts([{ ...bottled, DangqianYSSBSL: 1 }], 5)
  assert.equal(one.DangqianYDCB, 30)
  assert.equal(one.DangqianYSCB, 0.3)
})

test('主表重算只使用汇总后的三项费用，不再解析复选方式或单价', () => {
  const result = calculateProposalCosts({ DangqianYSFS: '["桶装水","直饮机"]', TongzhuangSDJ: 999,
    Renshu: 999, DangqianYSSBSL: 99, DangqianYDCB: 1500, DangqianYSCB: 10000, DangqianFWCB: 500, HesuanNS: 7 })
  assert.equal(result.DangqianYSZCBAll, 12000)
  assert.equal(result.DuonianLJCB, 84000)
})

test('金额舍入、数量和年数输入校验', () => {
  assert.ok(validateProposalCostInputs({ ShebeiSL: 0 }, true))
  assert.ok(validateProposalCostInputs({ ShebeiDJ: 'abc' }, true))
  assert.ok(validateProposalCostInputs({ HesuanNS: 0 }, false))
  assert.equal(validateProposalCostInputs({ DangqianYSSBSL: 0 }, false), '')
  const point = calculateInstallationPointCosts({ ShebeiSL: 3, Renshu: 1, ShebeiDJ: 100, ShebeiDJZL: 0, GenghuanLXJG: 0 }, 7)
  assert.equal(point.DuonianLJCBMD, 526.8)
})

test('单台饮水成本等于三项费用之和，购置款不影响年饮水成本', () => {
  const p = { ShebeiSL: 2, Renshu: 100, ShebeiDJZL: 5500, ShebeiDJ: 15500, GenghuanLXJG: 1940 }
  const row = calculateInstallationPointCosts(p, 5)
  assert.equal(row.HezuoHYSZCB, 5500 + 1500 + 120)
  assert.equal(row.HezuoHFWCB, 11000)
  assert.equal(row.HezuoHFWCBMD, 3880)
  assert.equal(row.HezuoHYSZCBMD, 1940 + 1500 + 120)
  assert.equal(row.HezuoHYSZCBAllMD, 7120)
  assert.equal(row.DuonianLJCBMD, 31000 + 7120 * 5)
  assert.equal(calculateInstallationPointCosts({ ...p, ShebeiDJ: 99999 }, 7).HezuoHYSZCBMD, 3560)
})

test('当前服务费跟随现状设备数量，忽略旧方案数量且总成本不重复乘数量', () => {
  const form = { Renshu: 10, DangqianYSFS: '老式开水机（无过滤）', DangqianYSSBSL: 2, ShebeiSL: 99, HesuanNS: 5 }
  const row = calculateCurrentProposalCosts(form)
  assert.equal(row.DangqianFWCB, 1000)
  assert.equal(row.DangqianYSZCB, 1424)
  assert.equal(row.DangqianYSZCBAll, 2848)
  assert.equal(row.DuonianLJCB, 14240)
  assert.equal(calculateCurrentProposalCosts({ ...form, DangqianYSSBSL: 3 }).DangqianFWCB, 1500)
  assert.equal(calculateCurrentProposalCosts({ ...form, DangqianYSSBSL: 0 }).DangqianFWCB, 0)
  assert.equal(calculateCurrentProposalCosts({ ...form, DangqianYSSBSL: 0 }).DangqianYSZCBAll, 0)
  assert.equal(calculateCurrentProposalCosts({ ...form, DangqianYSFS: '直饮机' }).DangqianFWCB, 0)
})

test('截图中点位服务费乘数量，主表直接累加服务费合计', () => {
  const first = { ShebeiSL: 2, Renshu: 100, ShebeiDJZL: 5500, ShebeiDJ: 15500, GenghuanLXJG: 1940 }
  const second = { ShebeiSL: 1, Renshu: 10, ShebeiDJZL: 3100, ShebeiDJ: 7000, GenghuanLXJG: 1040 }
  const summary = aggregateInstallationPointCosts([first, second], 5)
  assert.equal(summary.HezuoHFWCB, 14100)
  assert.equal(summary.HezuoHFWCBMD, 4920)
  assert.equal(summary.HezuoHYSZCBAll, 17664)
  assert.equal(summary.HezuoHYSZCBAllMD, 8484)
  assert.equal(summary.DuonianLJCBMD, 80420)
  const updated = calculateInstallationPointCosts({ ...first, ShebeiSL: 3 }, 5)
  assert.equal(updated.HezuoHFWCB, 16500)
  assert.equal(updated.HezuoHFWCBMD, 5820)
  assert.equal(updated.HezuoHYSZCBAll, 19740)
  assert.equal(updated.DuonianLJCBMD, 91800)
})

// 执行发布的真实后端事件文本，检查部分更新、伪造金额和跨表事务边界。
function eventSource(table, label, type, chinese) {
  return fs.readFileSync(path.join(engineRoot, `表单引擎/${label}（${table}）/表单V8事件/${chinese}（${type}）.js`), 'utf8')
}
function runEvent(source, v8) {
  return new vm.Script(`(function(){${source}\n})()`).runInNewContext({ V8: v8 })
}
function transaction(plan = { Id: 'plan', HesuanNS: 5 }, rows = points, foreign = null) {
  return { FromSql(sql) { return { AddInParameter() { return this },
    First() { return sql.startsWith('SELECT Id FROM diy_anzhuang_dw') ? foreign : plan }, ToArray() { return rows } } } }
}

const draftPlanId = '01M85PDWXC5M2A9P2PV89WG2TN'
const actor = { Id: 'editor' }

test('点位先保存，首次提交方案按预分配 Id 重新计算和汇总', () => {
  const before = eventSource('diy_anzhuang_dw', '需求方案安装点位', 'SubmitBeforeServerV8', '后端表单提交前V8事件')
  const after = eventSource('diy_anzhuang_dw', '需求方案安装点位', 'SubmitAfterServerV8', '后端表单提交后V8事件')
  const planBefore = eventSource('diy_kehufaxx', '需求方案', 'SubmitBeforeServerV8', '后端表单提交前V8事件')
  const draftPoint = {
    Form: { ...points[0], AnzhuangdianweiId: draftPlanId, HesuanNS: 3, DuonianLJCBAfter: 1 },
    CurrentUser: actor, Param: {}, DbTrans: transaction(null), FormSubmitAction: 'Insert'
  }
  assert.equal(runEvent(before, draftPoint).Code, 1)
  assert.equal(draftPoint.Form.DuonianLJCBAfter, calculateInstallationPointCosts(points[0], 3).DuonianLJCBAfter)
  assert.equal(draftPoint.Form.genghuanLXCBZL, 1800)
  assert.equal(draftPoint.Form.genghuanLXCBMD, 1800)
  assert.equal(runEvent(after, draftPoint).Code, 1, '尚无主记录时不尝试回写')
  const edit = { ...draftPoint, FormSubmitAction: 'Update', OldForm: draftPoint.Form, Form: { Renshu: 11 } }
  assert.equal(runEvent(before, edit).Code, 1)
  assert.equal(runEvent(after, edit).Code, 1)
  assert.equal(runEvent(before, { ...edit, Form: { ShebeiSL: 0 } }).Code, 0)
  assert.equal(runEvent(before, { ...edit, Form: { AnzhuangdianweiId: 'other-plan' } }).Code, 0)

  const persistedPoint = { ...draftPoint.Form, ...edit.Form, UserId: actor.Id }
  const tx = transaction(null, [persistedPoint])
  const plan = { Form: { Id: draftPlanId, HesuanNS: 7 }, CurrentUser: actor, Param: {}, FormSubmitAction: 'Insert', DbTrans: tx, FormEngine: {
    UptTableData(rows, db) {
      assert.equal(db, tx)
      assert.equal(rows.length, 1)
      assert.equal(rows[0].Id, persistedPoint.Id)
      assert.equal(rows[0].ShisuanNS, 7)
      assert.equal(rows[0].genghuanLXCBZL, 4200)
      assert.equal(rows[0].genghuanLXCBMD, 4200)
      return { Code: 1 }
    }
  } }
  assert.equal(runEvent(planBefore, plan).Code, 1)
  assert.equal(plan.Form.ChangsuoDWSL, 1)
  assert.equal(plan.Form.ShebeiZS, '2')
  assert.equal(plan.Form.Renshu, 11)
  assert.equal(plan.Form.YujihezuoJEZL, 16800)
  assert.equal(plan.Form.genghuanLXCBZL, 4200)
  assert.equal(plan.Form.genghuanLXCBMD, 4200)
})

test('已删除方案、无效草稿主键和他人草稿不能借用预保存点位路径', () => {
  const before = eventSource('diy_anzhuang_dw', '需求方案安装点位', 'SubmitBeforeServerV8', '后端表单提交前V8事件')
  const draftPoint = { Form: { ...points[0], AnzhuangdianweiId: draftPlanId }, CurrentUser: actor,
    FormSubmitAction: 'Insert', DbTrans: transaction(null) }
  for (const override of [{ Form: points[0] }, { CurrentUser: null },
    { DbTrans: transaction(null, [], { Id: 'foreign-point' }) },
    { DbTrans: transaction({ Id: draftPlanId, IsDeleted: 1 }) }]) {
    assert.throws(() => runEvent(before, { ...draftPoint, ...override }), /所属需求方案不存在或已删除/)
  }
  const planBefore = eventSource('diy_kehufaxx', '需求方案', 'SubmitBeforeServerV8', '后端表单提交前V8事件')
  const result = runEvent(planBefore, { Form: { Id: draftPlanId }, CurrentUser: actor, FormSubmitAction: 'Insert',
    DbTrans: transaction(null, [{ Id: 'foreign-point', UserId: 'other-editor' }]) })
  assert.equal(result.Code, 0)
})

test('设备总数和比价使用相同口径，空方案和删除点位正确处理', () => {
  const source = eventSource('diy_anzhuang_dw', '需求方案安装点位', 'SubmitAfterServerV8', '后端表单提交后V8事件')
  const parent = { Id: 'plan', HesuanNS: 5 }
  const rows = [{ ShebeiSL: '3', GenghuanLXJG: '200' }, { GenghuanLXJG: '100' },
    { ShebeiSL: 20, GenghuanLXJG: 300, IsDeleted: 1 }, { ShebeiSL: 0, GenghuanLXJG: 120 }]
  for (const [points, expected, filterAmount] of [[rows, 4, 3500], [[], 0, 0]]) {
    let summary
    const result = runEvent(source, {
      Form: { AnzhuangdianweiId: parent.Id }, DbTrans: transaction(parent, points), FormSubmitAction: 'Delete',
      FormEngine: { UptFormData(table, values) { summary = values; return { Code: 1 } } }
    })
    assert.equal(result.Code, 1)
    assert.equal(summary.ShebeiZS, String(expected))
    assert.equal(summary.HezuoHYSSBSL, expected)
    assert.equal(summary.HezuoHYSSBSLMD, expected)
    assert.equal(summary.YujihezuoJEBNHX, filterAmount)
    assert.equal(summary.genghuanLXCBZL, filterAmount)
    assert.equal(summary.genghuanLXCBMD, filterAmount)
  }
})

test('小程序新增在父方案锁内取最大排序，普通新增和编辑保留用户值', () => {
  const source = eventSource('diy_anzhuang_dw', '需求方案安装点位', 'SubmitBeforeServerV8', '后端表单提交前V8事件')
  const queries = []
  const db = {
    FromSql(sql) {
      const isPoint = sql.startsWith('SELECT Paixu')
      return {
        AddInParameter(key, value) {
          queries.push({ sql, key, value })
          return this
        },
        First() { return isPoint ? { Paixu: '24' } : { Id: 'plan', HesuanNS: 5 } }
      }
    }
  }
  const run = (action, param) => {
    const v8 = { Form: { AnzhuangdianweiId: 'plan', Paixu: 4 }, Param: param, DbTrans: db, FormSubmitAction: action }
    assert.equal(runEvent(source, v8).Code, 1)
    return v8.Form.Paixu
  }
  assert.equal(run('Insert', { _ProposalAppendPoint: 1 }), 25)
  assert.equal(run('Add', {}), 4)
  assert.equal(run('Upt', { _ProposalAppendPoint: 1 }), 4)
  assert.match(queries[0].sql, /diy_kehufaxx.*FOR UPDATE/)
  assert.match(queries[1].sql, /IsDeleted=0.*ORDER BY Paixu DESC LIMIT 1 FOR UPDATE/)
  assert.equal(queries[1].value, 'plan')
  assert.equal(queries.filter(entry => entry.sql.startsWith('SELECT Paixu')).length, 1)
})

test('点位后端忽略伪造汇总和年数，部分更新合并旧型号价格', () => {
  const v8 = { Form: { Id: 'a', AnzhuangCS: '更名', ShisuanNS: 99, HezuoHYSZCBAll: 1 }, OldForm: points[0], DbTrans: transaction(), FormSubmitAction: 'Upt' }
  const result = runEvent(eventSource('diy_anzhuang_dw', '需求方案安装点位', 'SubmitBeforeServerV8', '后端表单提交前V8事件'), v8)
  assert.equal(result.Code, 1)
  assert.equal(v8.Form.HezuoHYSZCBAll, 5640)
  assert.equal(v8.Form.ShisuanNS, 5)
})

test('点位删除后更新父方案当前和合作后汇总，并共享原事务', () => {
  let written
  const tx = transaction(undefined, [points[1]])
  const v8 = { Form: { Id: 'a' }, OldForm: points[0], DbTrans: tx, FormSubmitAction: 'Del', FormEngine: {
    UptFormData(table, values, db) { assert.equal(table, 'diy_kehufaxx'); assert.equal(db, tx); written = values; return { Code: 1 } }
  } }
  const result = runEvent(eventSource('diy_anzhuang_dw', '需求方案安装点位', 'SubmitAfterServerV8', '后端表单提交后V8事件'), v8)
  assert.equal(result.Code, 1)
  assert.equal(written.ChangsuoDWSL, 1)
  assert.equal(written.DuonianLJCBAfter, 23220)
  assert.equal(written.YujihezuoJEZL, 13500)
  assert.equal(written.YujihezuoJEMD, 18000)
  assert.equal(written.YujihezuoJEBNHX, 3000)
  assert.equal(written.DangqianYDCB, null)
  assert.equal(written.Renshu, 60)
})

test('主表改年数批量重算子表且拒绝伪造总费用', () => {
  let updates
  const tx = transaction()
  const v8 = { Form: { Id: 'plan', HesuanNS: 7, ShebeiZS: '999', DuonianLJCBMD: 1,
    YujihezuoJEZL: 1, YujihezuoJEMD: 1, YujihezuoJEBNHX: 1 },
  OldForm: { Id: 'plan', Renshu: 100, DangqianYSFS: '直饮机', DangqianYSSBSL: 1 }, DbTrans: tx, FormSubmitAction: 'Upt', FormEngine: {
    UptTableData(rows, db) { assert.ok(rows.every(row => row.FormEngineKey === 'diy_anzhuang_dw')); assert.equal(db, tx); updates = rows; return { Code: 1 } }
  } }
  const result = runEvent(eventSource('diy_kehufaxx', '需求方案', 'SubmitBeforeServerV8', '后端表单提交前V8事件'), v8)
  assert.equal(result.Code, 1)
  assert.equal(updates.length, 2)
  assert.ok(updates.every(row => row.ShisuanNS === 7 && row.ShisuanNSMD === 7))
  assert.equal(v8.Form.DuonianLJCBMD, 71688)
  assert.equal(v8.Form.YujihezuoJEZL, 35700)
  assert.equal(v8.Form.YujihezuoJEMD, 35400)
  assert.equal(v8.Form.YujihezuoJEBNHX, 8400)
  assert.equal(v8.Form.ShebeiZS, String(v8.Form.HezuoHYSSBSL))
  assert.ok(updates.every(row => !('YujihezuoJEZL' in row) && !('YujihezuoJEMD' in row) && !('YujihezuoJEBNHX' in row)))
})

test('服务器 Insert 动作首次保存无需锁尚未存在的父记录，Delete 不重算已删除方案', () => {
  const source = eventSource('diy_kehufaxx', '需求方案', 'SubmitBeforeServerV8', '后端表单提交前V8事件')
  const v8 = { Form: { HesuanNS: 5, Renshu: 100, DangqianYSFS: '直饮机' }, FormSubmitAction: 'Insert' }
  assert.equal(runEvent(source, v8).Code, 1)
  assert.equal(v8.Form.HezuoHYSZCBAll, 0)
  assert.equal(v8.Form.ShebeiZS, '0')
  assert.equal(v8.Form.ShisuanNS, 5)
  assert.equal(runEvent(source, { Form: { Id: 'deleted-plan' }, FormSubmitAction: 'Delete' }).Code, 1)
})

test('组内分隔标题在折叠组中保留顺序且不拆组', () => {
  const source = fs.readFileSync(path.join(project, 'src/platform/native-form.js'), 'utf8')
  const start = source.indexOf('export function groupFields(')
  const end = source.indexOf('\nfunction buildDefinition', start)
  const group = new vm.Script(source.slice(start, end).replace('export ', '') + '\ngroupFields').runInNewContext({
    LAYOUT_COMPONENTS: new Set(['Divider','Tabs']), RELATED_COMPONENTS: new Set(['TableChild']), GUARDED_COMPONENTS: new Set(),
    configBoolean: (value, fallback) => value === undefined ? fallback : !!value
  })
  const fields = [
    { Name: 'compare', Label: '比价信息', component: 'CollapseGroup' },
    { Name: 'before', Label: '合作前成本', component: 'Divider' },
    { Name: 'current', component: 'Text' },
    { Name: 'rent', Label: '合作后成本（租赁）', component: 'Divider' },
    { Name: 'rentTotal', component: 'Text' },
    { Name: 'buy', Label: '合作后成本（买断）', component: 'Divider' },
    { Name: 'buyTotal', component: 'Text' }
  ].map(field => ({ ...field, visible: true }))
  const groups = group(fields)
  assert.equal(groups.length, 1)
  assert.deepEqual(Array.from(groups[0].fields, field => field.Name), ['before','current','rent','rentTotal','buy','buyTotal'])
})
