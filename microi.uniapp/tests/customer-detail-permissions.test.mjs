import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { customerRelationPermissions } from '../src/pages/business/utils/customer-detail-permissions.mjs'

const field = { Name: 'DingdanLB', config: { TableChildTableId: 'orders-table', TableChildSysMenuId: 'orders-menu' } }
const definition = { childFields: [field] }
const user = Permission => ({ Id: 'staff', Level: 11, _RoleLimits: [{ Type: 'Menu', FkId: 'orders-menu', Permission }] })

test('顶部完整统计仍要求目标表单 Read，编辑权限不能代替读取权限', () => {
  const allowed = value => customerRelationPermissions(definition, 'orders', value).read
  assert.equal(allowed(user(['Read'])), true)
  assert.equal(allowed(user(['Edit'])), false)
  assert.equal(allowed(user(['ReadExtra'])), false)
  assert.equal(allowed({ Level: 999, _RoleLimits: [] }), false)
  assert.equal(allowed(user(['Read', 'NoDetail'])), true)
  assert.equal(allowed({ Level: 9999 }), true)
  assert.equal(allowed({ _RoleLimits: [{ Type: 'Table', FkId: 'orders-table', Permission: '["Read"]' }] }), true)
  assert.equal(customerRelationPermissions(definition, 'devices', user(['Read'])).read, false)
})

test('客户详情沿用原 Tab 清单和关联操作权限，顶部权限函数不参与 Tab', () => {
  const detail = fs.readFileSync(new URL('../src/pages/business/detail.vue', import.meta.url), 'utf8')
  const method = detail.slice(detail.indexOf('formTabs() {'), detail.indexOf('relatedTabs() {')).replace(/,\s*$/, '')
  const tabs = vm.runInNewContext('({' + method + '}).formTabs')
  const page = { key: 'customers', currentUser: user([]), definition: { formTabs: [{ key: 'basic', name: '基本信息' }, { key: 'orders', name: '订单列表' }] } }
  assert.deepEqual(Array.from(tabs.call(page), tab => tab.key), ['basic', 'orders'])
  assert.doesNotMatch(detail, /customer-scope|operation-permissions|customerDetailTabs|customerChildPermissions/)
  const source = fs.readFileSync(new URL('../src/components/mci-business-related-list/mci-business-related-list.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /operationPermissions|customerScope|relatedActionAllowed/)
  const canAdd = source.slice(source.indexOf('canAdd() {'), source.indexOf('filterFields() {')).replace(/,\s*$/, '')
  const methodAdd = vm.runInNewContext('({' + canAdd + '}).canAdd', { canAddMenuRecord: (menuId, currentUser) => menuId === 'orders-menu' && currentUser.add })
  const related = { readonlyList: false, relationValue: 'customer-1', childFkField: 'KehuID', config: { table: 'Diy_Dingdan' }, menuId: 'orders-menu', currentUser: { add: false } }
  assert.equal(methodAdd.call(related), false)
  related.currentUser.add = true
  assert.equal(methodAdd.call(related), true)
  related.readonlyList = true
  assert.equal(methodAdd.call(related), false)
})

test('首页独立列表继续使用原菜单上下文', async () => {
  const { buildListApiEnginePayload } = await import('../src/platform/list-api-engine.mjs')
  assert.equal(buildListApiEnginePayload({ menuId: 'orders-menu' }, {})._SysMenuId, 'orders-menu')
})
