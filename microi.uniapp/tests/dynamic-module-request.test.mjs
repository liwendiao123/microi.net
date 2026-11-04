import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const source = fs.readFileSync(new URL('../src/platform/business-runtime.js', import.meta.url), 'utf8')
  .replace(/^import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\r?$/gm, '')
  .replace(/export default[\s\S]*$/, '').replace(/export /g, '')
async function request(config) {
  const calls = []
  const context = {
    appConfig: {}, getUser: () => ({ Id: 'employee' }), tenantRuntime: {},
    resolveListReadApi: () => '', requiresAuthorizedMenuContext: () => true,
    cachedRequest: async (_key, run) => ({ data: await run() }),
    post: async (_url, body) => { calls.push(body); return { Code: 1, Data: [], DataCount: 0 } }
  }
  vm.runInNewContext(source, context)
  await context.loadModuleRows(config)
  return calls[0]
}
test('实际动态列表查询保留菜单 key，不能退回同名物理表', async () => {
  const payload = await request({ key: 'menu-id-26-chars', menuId: 'menu-id-26-chars', table: 'physical_fault_table' })
  assert.equal(payload.ModuleEngineKey, 'menu-id-26-chars')
  assert.equal(payload._SysMenuId, 'menu-id-26-chars')
})
test('未配置 key 时使用明确菜单 Id，显式模块 key 仍优先', async () => {
  assert.equal((await request({ menuId: 'authorized-menu', table: 'physical_table' })).ModuleEngineKey, 'authorized-menu')
  assert.equal((await request({ menuId: 'authorized-menu', key: 'dynamic-key', moduleEngineKey: 'explicit-key', table: 'physical_table' })).ModuleEngineKey, 'explicit-key')
})
