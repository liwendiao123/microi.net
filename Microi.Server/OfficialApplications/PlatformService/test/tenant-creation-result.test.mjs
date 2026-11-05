import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { createSSRApp } from 'vue'
import { compile } from '@vue/compiler-ssr'
import { renderToString } from '@vue/server-renderer'
import * as projectionModule from '../src/tenant-launch-url.js'

const require = createRequire(import.meta.url)
const source = readFileSync(new URL('../src/CreateSaasTenant.vue', import.meta.url), 'utf8')
const resultTemplate = source.slice(source.indexOf('      <section v-if="task.Status === \'Succeeded\' && tenantLaunchProjection"'), source.indexOf('      <details class="tenant-task__log"'))
assert.ok(resultTemplate, 'creation result must be rendered from the real Vue template')
const ssrRender = new Function('require', compile(resultTemplate).code)(require)
const base = { apiBase: 'https://api.chongstech.com', webBase: 'https://mes.chongstech.com', osClient: 'jilian' }
async function render(projection, extra = {}) {
  return renderToString(createSSRApp({
    ssrRender,
    data: () => ({ task: { Status: 'Succeeded' }, tenantLaunchProjection: projection, taskResult: { Data: {} }, upgradeProjection: null, apiRuntimeVersion: '', versionText: value => value || '未记录', ...extra })
  }))
}

test('configured tenant address is the clickable primary result; safe host URL remains secondary', async () => {
  const projection = projectionModule.buildTenantLaunchProjection({ ...base, domainName: 'jilian.chongstech.com' })
  const html = await render(projection)
  assert.equal(projection.Url, 'https://jilian.chongstech.com')
  assert.equal(projection.PrimaryUrl, projection.Url)
  const primary = html.match(/<a\b[^>]*class="tenant-task__primary-link"[^>]*>[\s\S]*?<\/a>/)?.[0]
  assert.ok(primary, 'actual primary URL must itself be clickable')
  assert.match(primary, /href="https:\/\/jilian\.chongstech\.com"/)
  assert.match(primary, /target="_blank"/)
  assert.match(primary, /rel="noopener noreferrer"/)
  assert.match(primary, /jilian\.chongstech\.com/)
  assert.ok(html.indexOf('tenant-task__primary-link') < html.indexOf('tenant-task__backup-link'))
  assert.match(html, /备用安全启动地址/)
  assert.doesNotMatch(html, /租户访问地址待配置|请另行配置/)
  assert.equal(projection.BareDomainReady, false, 'syntax validation is not reachability verification')
  assert.equal(projection.DomainBindingStatus, 'NotVerified')
})

test('no configured tenant address uses the trusted host fallback without pretending a domain exists', async () => {
  const projection = projectionModule.buildTenantLaunchProjection({ ...base, domainName: '' })
  assert.equal(projection.PrimaryUrl, projection.LaunchUrl)
  assert.equal(projection.PrimaryUrlLabel, '安全启动地址')
  const html = await render(projection)
  assert.match(html, /href="https:\/\/mes\.chongstech\.com\/\?ApiBase=/)
  assert.doesNotMatch(html, /tenant-task__backup-link/)
})

test('configured HTTP/IP/port/path survives normalization even without host launch context', () => {
  for (const [domainName, expected] of [
    ['HTTP://10.10.9.196:61600/mes/', 'http://10.10.9.196:61600/mes'],
    ['jilian.chongstech.com:9443/', 'https://jilian.chongstech.com:9443'],
    ['https://JILIAN.chongstech.com/path', 'https://jilian.chongstech.com/path']
  ]) {
    const projection = projectionModule.buildTenantLaunchProjection({ ...base, webBase: '', domainName })
    assert.equal(projection.PrimaryUrl, expected)
    assert.equal(projection.PrimaryUrlAvailable, true)
    assert.equal(projection.LaunchUrlAvailable, false)
  }
})

test('unsafe returned address cannot become a primary link or bypass trusted host context', () => {
  for (const domainName of ['javascript:alert(1)', 'https://user:pwd@example.test', 'https://example.test/?token=secret', '//evil.test', 'https://example.test/#x']) {
    const projection = projectionModule.buildTenantLaunchProjection({ ...base, domainName, binding: { Url: domainName, BareDomainUrl: domainName } })
    assert.equal(projection.PrimaryUrl, projection.LaunchUrl)
    assert.equal(projection.BareDomainUrl, '')
  }
})

test('real server binding diagnostics remain separate from the selected navigation address', async () => {
  const projection = projectionModule.buildTenantLaunchProjection({ ...base, domainName: 'jilian.chongstech.com', binding: {
    DomainBindingStatus: 'DataPlaneUnavailable', DomainBindingRequired: true, BareDomainReady: false,
    DomainBindingMessage: '控制面已配置，HTTPS 数据面返回 522。', DomainBindingDiagnostic: 'HTTP 522'
  } })
  assert.equal(projection.PrimaryUrl, 'https://jilian.chongstech.com')
  assert.equal(projection.DomainBindingStatus, 'DataPlaneUnavailable')
  assert.equal(projection.DomainBindingRequired, true)
  assert.equal(projection.BareDomainReady, false)
  assert.match(await render(projection), /HTTPS 数据面返回 522/)
  const verified = projectionModule.buildTenantLaunchProjection({ ...base, domainName: 'jilian.chongstech.com', binding: { DomainBindingStatus: 'Verified', BareDomainReady: true, DomainBindingRequired: false } })
  assert.equal(verified.BareDomainReady, true)
  assert.equal(verified.DomainBindingRequired, false)
})

test('database migration cursor is collapsed and explicitly distinguished from API/Web runtime', async () => {
  const html = await render(projectionModule.buildTenantLaunchProjection({ ...base }), {
    upgradeProjection: { BeforeVersion: '7.6.16.0', TargetVersion: '7.6.17.0', AfterVersion: '7.6.17.0', AlreadyCurrent: true }, apiRuntimeVersion: '8.9.3'
  })
  const details = html.match(/<details\b[^>]*class="tenant-task__log tenant-task__migration"[^>]*>[\s\S]*?<\/details>/)?.[0]
  assert.ok(details, 'database migration facts must be folded into clearly labelled details')
  assert.doesNotMatch(details, /\bopen(?:=|[ >])/)
  assert.match(details, /数据库迁移详情/)
  assert.match(details, /7\.6\.17\.0/)
  assert.match(details, /不代表 API 或 Web/)
  assert.doesNotMatch(html.replace(details, ''), /7\.6\.17\.0/)
  assert.match(html, /当前 API 运行版本[^]*8\.9\.3/)
  assert.doesNotMatch(html, /当前 Web 运行版本/)
})

test('API runtime version accepts only the actual healthy runtime contract; no database/app/config fallback', () => {
  assert.equal(projectionModule.readBackendRuntimeVersion?.({ Code: 1, Data: { Status: 'Healthy', HealthContract: 'microi-api-host/health-v1', BackendVersion: '8.9.3' } }), '8.9.3')
  assert.equal(projectionModule.readBackendRuntimeVersion?.({ Code: 1, Data: { Status: 'Healthy', HealthContract: 'platform-service-health/v1', BackendVersion: '8.9.3.0' } }), '8.9.3.0')
  for (const result of [null, { Code: 0, Data: { BackendVersion: '8.9.3' } }, { Code: 1, Data: { ServerVersion: '7.6.17.0', version: '2.0.44' } }, { Code: 1, Data: { Status: 'Healthy', BackendVersion: '8.9.3' } }]) {
    assert.equal(projectionModule.readBackendRuntimeVersion?.(result), '')
  }
  assert.match(source, /\.get\('\/apiengine\/platform-service-health'/)
  assert.doesNotMatch(source, /apiRuntimeVersion\.value\s*=.*(?:ServerVersion|ApiVersion|\.version)/)
})

test('returned domain wins even when empty; legacy fallback uses the exact submitted snapshot', () => {
  assert.match(source, /domainName: Object\.prototype\.hasOwnProperty\.call\(data, 'DomainName'\) \? data\.DomainName : submittedDomainName\.value/)
  assert.match(source, /Param: provisioningParam/)
  assert.match(source, /submittedDomainName\.value = provisioningParam\.DomainName/)
  assert.doesNotMatch(source, /domainName:.*form\.DomainName/)
})
