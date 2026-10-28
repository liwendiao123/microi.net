import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import { parse, compileTemplate } from '@vue/compiler-sfc'
import { buildTaskScopeWhere, normalizeTaskScope } from '../src/tenants/xjy/task-responsibility.mjs'

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')
const source = read('../src/utils/xjy-task.js')
const list = read('../src/pages/task/list.vue')
const card = read('../src/components/mci-task-card/mci-task-card.vue')
const related = read('../src/components/mci-business-related-list/mci-business-related-list.vue')
const stripImports = (value) => value.replace(/^import[\s\S]*?from ['"][^'"]+['"]\s*\r?\n/gm, '')

function client(row = {}) {
  const requests = [], statistics = []
  const context = {
    PERIOD_OPTIONS: [], buildTaskScopeWhere, normalizeTaskScope,
    getUser: () => ({ Id: 'user-1' }), findMenu: async () => ({ Id: 'task-menu' }),
    buildPeriodRange: () => ['2026-10-01', '2026-10-31'],
    formatFieldValue: (value) => value == null ? '' : String(value), formatRegion: () => '',
    cachedRequest: async (_key, request) => ({ data: await request() }),
    post: async (url, query) => {
      requests.push({ url, query })
      const scopeCount = query._SelectFields.length === 1 ? query._Where.some(item => item.Name === 'HouxuFZRID') ? query._Where.some(item => item.Name === 'ZhuangtaiZ') ? 2 : 4 : 6 : 1
      return { Code: 1, Data: [Object.fromEntries(query._SelectFields.map(key => [key, row[key]]))], DataCount: scopeCount }
    },
    callApiEngine: async (key, payload) => {
      if (key === 'xjy-module-presentation-stats') return { Code: 1, Data: { TaskDeviceCounts: { [row.Id]: 1 } } }
      assert.equal(key, 'type-tongji')
      statistics.push(payload)
      return { Code: 1, Data: [{ Value: '安装', count: 0 }] }
    }
  }
  vm.runInNewContext(stripImports(source).replace(/export default[\s\S]*$/, '').replace(/\bexport /g, ''), context)
  return { context, requests, statistics }
}

function listComponent() {
  return vm.runInNewContext(`${stripImports(parse(list).descriptor.script.content).replace('export default', 'const component =')}\ncomponent`, {
    themeMixin: {}, listReturnMixin: {}, MciListFilterField: {}, MciTaskCard: {}, taskStateClass: () => ''
  })
}

test('列表取得真实安装联系字段，卡片及拨号使用安装电话，客户联系信息保持独立', async () => {
  const { context, requests } = client({ Id: 'task-1', KehuLXRR: '客户联系人甲', KehuDH: '10000', AnzhuangLXR: '安装联系人乙', AnzhuangLXRDH: '10086' })
  const result = await context.loadTasks({ scope: 'all' })
  assert.ok(requests[0].query._SelectFields.includes('AnzhuangLXR'))
  assert.ok(requests[0].query._SelectFields.includes('AnzhuangLXRDH'))
  assert.equal(requests[0].query._SysMenuId, 'task-menu')
  assert.equal(result.rows[0].contact, '客户联系人甲')
  assert.equal(result.rows[0].phone, '10000')
  const item = listComponent().methods.taskCardItem.call({ formatTime: () => '' }, result.rows[0])
  assert.equal(item.contact, '安装联系人乙')
  assert.equal(item.phone, '10086')
  assert.match(list, /contact-label="安装联系人" phone-label="安装联系人电话"/)
  assert.match(card, /@tap\.stop="\$emit\('phone', item\.phone\)"/)
})

test('未维护安装联系人时显示未填写，不误用客户电话拨号', async () => {
  const { context } = client({ Id: 'task-1', KehuLXRR: '客户联系人甲', KehuDH: '10000' })
  const result = await context.loadTasks({ scope: 'all' })
  const item = listComponent().methods.taskCardItem.call({ formatTime: () => '' }, result.rows[0])
  assert.equal(item.contact, '')
  assert.equal(item.phone, '')
  assert.match(card, /v-if="item.phone"/)
})

test('客户服务数据关联卡片查询安装联系字段，菜单刷新后仍使用安装联系人及拨号值', () => {
  const { context } = client()
  const component = vm.runInNewContext(`${stripImports(parse(related).descriptor.script.content).replace('export default', 'const component =')}\ncomponent`, {
    MciBusinessCard: {}, MciTaskCard: {}, MciNativeField: {}, MciListFilterField: {},
    normalizeTask: context.normalizeTask, formatDateTime: () => '',
    formatFieldValue: (value, _format, options) => value == null || value === '' ? options?.empty ?? '—' : String(value),
    resolveStatusOptions: (options) => options
  })
  const business = read('../src/tenants/xjy/business.js')
  const config = vm.runInNewContext(`(${business.slice(business.indexOf('  tasks: {') + 9, business.indexOf('  devices: native(')).trim().replace(/,$/, '')})`)
  const ctx = { ...component.methods, config, table: { Name: 'Diy_ShouhouDD' }, childFkField: 'KehuID',
    isCollectionCardLayout: false, emitTitleChange() {} }
  // 模拟子菜单仅投影旧客户字段；新查询必须显式补齐安装字段。
  ctx.applyCardPresentationConfig({ table: 'Diy_ShouhouDD', selectFields: ['Id', 'KehuLXRR', 'KehuDH'] })
  const fields = ctx.relatedSelectFields()
  assert.ok(fields.includes('AnzhuangLXR'))
  assert.ok(fields.includes('AnzhuangLXRDH'))
  assert.ok(fields.includes('KehuID'))
  for (const installation of [{ AnzhuangLXR: '安装人员乙', AnzhuangLXRDH: '10086' }, {}]) {
    const record = { Id: 'task-related', KehuLXRR: '客户联系人甲', KehuDH: '10000', ...installation }
    const projected = Object.fromEntries(fields.filter(key => key in record).map(key => [key, record[key]]))
    const item = ctx.taskCardRow(projected)
    assert.equal(item.contact, installation.AnzhuangLXR || '')
    assert.equal(item.phone, installation.AnzhuangLXRDH || '')
  }
  assert.equal(ctx.config.contactLabel, '安装联系人')
  assert.equal(ctx.config.phoneLabel, '安装联系人电话')
  assert.match(related, /:contact-label="config.contactLabel"/)
  assert.match(related, /:phone-label="config.phoneLabel"/)
})

test('长字段名完整显示，共用卡片默认仍兼容原关联列表', () => {
  for (const [filename, value] of [['list.vue', list], ['card.vue', card], ['related.vue', related]]) {
    const parsed = parse(value)
    assert.deepEqual(parsed.errors, [])
    assert.deepEqual(compileTemplate({ source: parsed.descriptor.template.content, filename, id: 'task-installation-contact' }).errors, [])
  }
  assert.match(card, /contactLabel: \{ type: String, default: '客户联系人' \}/)
  assert.match(card, /phoneLabel: \{ type: String, default: '客户电话' \}/)
  assert.match(card, /task-card--wide-label \.task-card__line/)
})

test('类型统计跟随三个范围，全部有权不强加本人负责条件', async () => {
  const { context, statistics } = client()
  for (const scope of ['todo', 'participated', 'all']) {
    const result = await context.loadTaskSummaryCounts({ scope, mineOnly: scope !== 'all', keyword: '学校' })
    assert.equal(result.typeCounts['安装'], { todo: 2, participated: 4, all: 6 }[scope])
    assert.equal(statistics.at(-1).taskScope, scope)
    assert.equal(statistics.at(-1).isClicked, scope !== 'all')
    assert.equal(statistics.at(-1).keyword, '学校')
  }
  assert.deepEqual(buildTaskScopeWhere('all', 'user-1'), [])
  assert.deepEqual(buildTaskScopeWhere('participated', 'user-1').map(item => item.Name), ['ShouhouRYID', 'HouxuFZRID'])
})
