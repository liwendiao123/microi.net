import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { boundedRequest, consoleUrl, managementReason, readIndexResult, readManagementResult } from '../src/search-storage-management.mjs'
const require = createRequire(import.meta.url)
const { parse, compileScript, compileTemplate } = require('@vue/compiler-sfc')
const protocol = 'MicroiSearchManagement/1'
const status = overrides => ({ Code: 1, Data: { Protocol: protocol, Configured: true, Reachable: true, Reason: 'Ready', ConsoleUrls: { SearchEngine: '', MinIO: '' }, ...overrides } })

test('explicit HTTPS consoles preserve paths and loopback is supported for local acceptance', () => {
  assert.equal(consoleUrl('https://console.example.com/panel/'), 'https://console.example.com/panel/')
  assert.equal(consoleUrl('http://localhost:9001'), 'http://localhost:9001/')
  assert.equal(consoleUrl(''), '')
})
test('console URLs reject credentials, arbitrary schemes and token-bearing URL components', () => {
  for (const value of ['https://user:secret@example.com', 'javascript:alert(1)', 'data:text/html,x', 'http://example.com', 'https://example.com/?token=x', 'https://example.com/#token=x']) assert.throws(() => consoleUrl(value))
})
test('unconfigured dependency is an honest successful management response', () => {
  const r = readManagementResult(status({ Configured: false, Reachable: false, Reason: 'NotConfigured' }))
  assert.equal(r.Configured, false); assert.equal(r.Reachable, false)
})
test('legacy or denied management responses are not represented as configured healthy state', () => {
  for (const result of [{ Code: 0 }, { Code: 1001 }, { Code: 1, Data: {} }, status({ Protocol: 'Other/1' }), status({ Configured: 'true' })]) assert.throws(() => readManagementResult(result))
})
test('unsafe backend console values fail closed before a navigation href exists', () => assert.throws(() => readManagementResult(status({ ConsoleUrls: { MinIO: 'https://x.test?key=secret' } }))))
test('index facts are bound to the requested authoritative table and unknown remains null', () => {
  const data = { Protocol: protocol, TableId: 'table-a', IndexName: 'tenant_table_a', Exists: null, DocumentCount: null }
  assert.equal(readIndexResult({ Code: 1, Data: data }, 'table-a').DocumentCount, null)
  assert.throws(() => readIndexResult({ Code: 1, Data: data }, 'table-b'))
  for (const DocumentCount of [-1, '12', 0.5, NaN]) assert.throws(() => readIndexResult({ Code: 1, Data: { ...data, DocumentCount } }, 'table-a'))
})
test('zero documents and missing indexes are valid facts, not transport failures', () => {
  const r = readIndexResult({ Code: 1, Data: { Protocol: protocol, TableId: 't', IndexName: 'tenant_t', Exists: false, DocumentCount: 0 } }, 't')
  assert.equal(r.Exists, false); assert.equal(r.DocumentCount, 0)
})
test('public reason labels are fixed and do not expose raw server error text', () => {
  assert.equal(managementReason('ConfigurationUnavailable'), '暂时无法读取租户配置')
  assert.equal(managementReason('secret connection stack'), '状态暂不可用')
})
test('bounded writes reject as unknown while late completion remains handled', async () => {
  let resolve
  const pending = new Promise(r => { resolve = r })
  await assert.rejects(boundedRequest(pending, 5), /RequestOutcomeUnknown/)
  resolve({ Code: 1 }); await new Promise(r => setImmediate(r))
  assert.equal(await boundedRequest(Promise.resolve(3), 100), 3)
})
test('both registered routes compile the real management SFC without template errors', () => {
  const source = fs.readFileSync(new URL('../src/SearchStorageManagement.vue', import.meta.url), 'utf8')
  const { descriptor, errors } = parse(source)
  assert.deepEqual(errors, [])
  const script = compileScript(descriptor, { id: 'search-management' })
  const template = compileTemplate({ source: descriptor.template.content, filename: 'SearchStorageManagement.vue', id: 'search-management', compilerOptions: { bindingMetadata: script.bindings } })
  assert.deepEqual(template.errors, [])
  const routes = JSON.parse(fs.readFileSync(new URL('../microi.routes.json', import.meta.url)))
  for (const path of ['/search-engine-management', '/object-storage-management']) assert.equal(routes.find(r => r.path === path)?.SourceFile, 'src/SearchStorageManagement.vue')
})
