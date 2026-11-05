import assert from 'node:assert/strict'
import test from 'node:test'

import {
  resolveApplicationExperienceUrl,
  resolveStableApplicationEntry,
  withPreviewVersion
} from './app-preview-url.js'

const desktopWindow = {
  location: { origin: 'https://microi.net' },
  matchMedia: () => ({ matches: false })
}

test('migrates official launch URLs even when the public API still returns the legacy FileServer', () => {
  const runtime = { fileServer: 'https://static.itdos.com', osClient: 'iTdos', apiBase: 'https://api.microi.net' }
  for (const ApplicationType of ['MicroService', 'Web', 'UniApp']) {
    for (const PreviewUrl of ['/itdos/micro-app/campus/index.html', 'https://static.itdos.com/itdos/micro-app/campus/index.html']) {
      assert.equal(resolveStableApplicationEntry({ AppKey: 'campus', ApplicationType, IsPublic: 1, PreviewUrl }, 'https://microi.net', runtime),
        'https://api.microi.net/micro-app/itdos/campus/index.html')
    }
  }
  assert.equal(resolveStableApplicationEntry({ AppKey: 'legacy', PreviewUrl: 'https://static.itdos.com/itdos/ai-app-publish/legacy/index.html?v=old' }, 'https://microi.net', runtime),
    'https://file.microi.net/itdos/ai-app-publish/legacy/index.html')
  assert.equal(resolveStableApplicationEntry({ AppKey: 'legacy', PreviewUrl: 'https://customer.example/legacy/index.html' }, 'https://microi.net', runtime),
    'https://customer.example/legacy/index.html')
  assert.equal(resolveStableApplicationEntry({ PreviewUrl: '/micro-app/v3/tenants/itdos/kinds/runtime/apps/campus/assets/index.html' }, 'https://microi.net', runtime),
    'https://api.microi.net/micro-app/v3/tenants/itdos/kinds/runtime/apps/campus/assets/index.html')
})

test('preserves an explicit legacy version instead of replacing it with current', () => {
  const actual = withPreviewVersion(
    'https://file.microi.net/itdos/ai-app-publish/microi-developer-toolbox/versions/v1.0.3/index.html?v=old&apiBase=https%3A%2F%2Fapi.microi.net&OsClient=iTdos',
    { AppVersion: 'v1.0.3' },
    'https://microi.net',
    { apiBase: 'https://api.microi.net', osClient: 'iTdos' }
  )

  assert.equal(
    actual,
    'https://file.microi.net/itdos/ai-app-publish/microi-developer-toolbox/versions/v1.0.3/index.html?v=old&apiBase=https%3A%2F%2Fapi.microi.net&OsClient=iTdos'
  )
})

test('keeps the legacy toolbox entry until its CDN objects are migrated', () => {
  const actual = resolveApplicationExperienceUrl({
    AppKey: 'microi-developer-toolbox',
    ApplicationType: 'Web',
    PreviewUrl: 'https://file.microi.net/ai-app-publish/microi-developer-toolbox/'
  }, desktopWindow, {
    fileServer: 'https://file.microi.net',
    osClient: 'iTdos'
  })

  assert.equal(
    actual,
    'https://file.microi.net/itdos/ai-app-publish/microi-developer-toolbox/index.html'
  )
})

test('accepts all Microi upload field shapes when resolving an application preview', () => {
  const expected = 'https://file.microi.net/itdos/micro-app/four-shapes/index.html'
  const previewValues = [
    expected,
    '/itdos/ai-app-publish/four-shapes/index.html',
    { FileUrl: '/itdos/ai-app-publish/four-shapes/index.html', Name: '入口', Size: 1024 },
    [
      { FilePathName: '', Name: '空记录' },
      { PreviewUrl: '/itdos/ai-app-publish/four-shapes/index.html', Name: '首个有效入口' }
    ]
  ]

  for (const [index, PreviewUrl] of previewValues.entries()) {
    assert.equal(resolveApplicationExperienceUrl({
      AppKey: 'four-shapes',
      ApplicationType: 'Web',
      PreviewUrl
    }, desktopWindow, {
      fileServer: 'https://file.microi.net',
      osClient: 'iTdos'
    }), index === 0 ? expected : 'https://file.microi.net/itdos/ai-app-publish/four-shapes/index.html')
  }
})

test('accepts JSON-serialized upload objects and arrays without stringifying metadata', () => {
  assert.equal(resolveStableApplicationEntry({
    AppKey: 'json-shape',
    PreviewUrl: JSON.stringify([
      { Name: '没有路径的元数据' },
      { FullPath: '/itdos/ai-app-publish/json-shape/index.html', Size: 2048 }
    ])
  }, 'https://microi.net', {
    fileServer: 'https://file.microi.net',
    osClient: 'iTdos'
  }), 'https://file.microi.net/itdos/ai-app-publish/json-shape/index.html')
})

test('routes protocol v3 stable application paths through the API instead of HDFS FileServer', () => {
  assert.equal(resolveStableApplicationEntry({
    AppKey: 'ocean-fishing-unity',
    PublicPublishPath: [{
      Path: '/micro-app/v3/tenants/itdos/kinds/runtime/apps/ocean-fishing-unity/assets/index.html',
      Name: '服务端稳定入口'
    }]
  }, 'https://microi.net', {
    apiBase: 'https://api.microi.net',
    fileServer: 'https://file.microi.net',
    osClient: 'iTdos'
  }), 'https://api.microi.net/micro-app/v3/tenants/itdos/kinds/runtime/apps/ocean-fishing-unity/assets/index.html')
})

test('prefers authoritative stable API entries and routes same-tenant physical roots through the API', () => {
  const runtime = {
    apiBase: 'https://api.microi.net',
    fileServer: 'https://file.microi.net',
    osClient: 'iTdos'
  }
  const expected = 'https://file.microi.net/itdos/micro-app/canonical-office/index.html'
  const records = [
    { StablePreviewUrl: 'https://file.microi.net/micro-app/v3/tenants/iTdos/kinds/Web/apps/canonical-office/assets/index.html?version=9' },
    { PublicPublishPath: '/micro-app/v3/tenants/ITDOS/kinds/UniApp/apps/canonical-office/assets/index.html' },
    { PreviewUrl: expected },
    { StablePreviewUrl: 'https://api.microi.net/micro-app/v3/tenants/itdos/kinds/runtime/apps/canonical-office/assets/index.html', PreviewUrl: expected }
  ]

  for (const [index, fields] of records.entries()) {
    assert.equal(resolveApplicationExperienceUrl({
      AppKey: 'canonical-office',
      ApplicationType: 'Web',
      IsPublic: 1,
      ...fields
    }, desktopWindow, runtime), index === 0 ? fields.StablePreviewUrl
      : 'https://api.microi.net/micro-app/itdos/canonical-office/index.html')
  }
})

test('rejects a protocol v3 candidate whose route AppKey belongs to another application', () => {
  assert.equal(resolveStableApplicationEntry({
    AppKey: 'expected-app',
    StableUrl: '/micro-app/v3/tenants/itdos/kinds/runtime/apps/another-app/assets/index.html'
  }, 'https://microi.net', {
    apiBase: 'https://api.microi.net',
    osClient: 'iTdos'
  }), '')
})

test('keeps exact legacy version and unrelated query parameters', () => {
  assert.equal(
    withPreviewVersion('/itdos/ai-app-publish/demo/versions/2.4.1/index.html?mode=share', {}, 'https://file.microi.net'),
    'https://file.microi.net/itdos/ai-app-publish/demo/versions/2.4.1/index.html?mode=share'
  )
})

test('never invents a Taoyuan public current fallback from an immutable artifact alone', () => {
  const actual = withPreviewVersion(
    '/micro-app/v3/tenants/itdos/kinds/runtime/apps/microi-unity-taoyuan/releases/v1.4.9/assets/index.html?v=1.4.9',
    { AppKey: 'microi-unity-taoyuan', ApplicationType: 'MicroService', AppVersion: 'v1.4.9' },
    'https://microi.net',
    { osClient: 'iTdos', fileServer: 'https://file.microi.net' }
  )

  assert.equal(actual, '')
  assert.doesNotMatch(actual, /\/v\d+(?:\.\d+)+\//)
})

test('uses one stable legacy fallback after rejecting release and request artifacts', () => {
  const app = {
    AppKey: 'legacy-office',
    AppName: '旧版办公应用',
    AppType: 'Web',
    PreviewUrl: 'https://file.microi.net/requests/build-42/index.html',
    ReleaseUrl: 'https://file.microi.net/apps/legacy-office/releases/v4/assets/index.html',
    VersionPreviewUrl: 'https://file.microi.net/apps/legacy-office/versions/v4/index.html',
    AppUrl: 'https://file.microi.net/apps/legacy-office/index.html?v=4&OsClient=iTdos'
  }

  assert.equal(
    resolveApplicationExperienceUrl(app, desktopWindow),
    'https://file.microi.net/apps/legacy-office/index.html'
  )
})

test('prefers the public current publish path over a stale preview fallback', () => {
  assert.equal(
    resolveApplicationExperienceUrl({
      AppKey: 'current-office',
      ApplicationType: 'Web',
      PublicPublishPath: 'itdos/ai-app-publish/current-office/index.html',
      PreviewUrl: 'https://legacy.example.test/current-office/index.html'
    }, desktopWindow, { fileServer: 'https://file.microi.net' }),
    'https://file.microi.net/itdos/ai-app-publish/current-office/index.html'
  )
})

test('supports case-insensitive JSON legacy fields and preserves exact version roots', () => {
  assert.equal(
    resolveStableApplicationEntry({
      AppKey: 'legacy-json',
      appurl: JSON.stringify({ Url: 'https://file.microi.net/itdos/ai-app-publish/legacy-json/versions/v2.3.1/index.html?mode=share' })
    }),
    'https://file.microi.net/itdos/ai-app-publish/legacy-json/versions/v2.3.1/index.html?mode=share'
  )
})

test('never promotes explicit version or release fields into the public experience link', () => {
  assert.equal(resolveStableApplicationEntry({
    AppKey: 'immutable-only',
    VersionPreviewUrl: 'https://file.microi.net/apps/immutable-only/versions/v1/index.html',
    VersionUrl: 'https://file.microi.net/apps/immutable-only/v1/index.html',
    ReleaseUrl: 'https://file.microi.net/apps/immutable-only/releases/v1/index.html'
  }), '')
})

const canonicalRuntime = {
  apiBase: 'https://api.microi.net',
  fileServer: 'https://file.microi.net',
  osClient: 'iTdos'
}
const canonicalApplication = {
  AppKey: 'canonical-app', ApplicationType: 'Web', IsPublic: 1,
  OsClient: 'iTdos', SourceTenant: 'iTdos'
}
const typedCurrent = '/micro-app/v3/tenants/itdos/kinds/runtime/apps/canonical-app/assets/index.html'
const shortCurrent = 'https://api.microi.net/micro-app/itdos/canonical-app/index.html'
const resolveCanonical = (PreviewUrl, application = canonicalApplication, runtime = canonicalRuntime) =>
  resolveStableApplicationEntry({ ...application, PreviewUrl }, 'https://microi.net', runtime)

test('公开权威当前入口统一短 API 地址，相对短路由不落入 FileServer', () => {
  for (const url of [typedCurrent, canonicalRuntime.apiBase + typedCurrent,
    '/micro-app/ITDOS/CANONICAL-APP/index.html',
    'https://file.microi.net/itdos/micro-app/canonical-app/index.html']) {
    assert.equal(resolveCanonical(url), shortCurrent, url)
  }
})

test('当前入口保留 API 反向代理前缀并使用规范租户与真实 AppKey', () => {
  const runtime = { ...canonicalRuntime, apiBase: 'https://api.microi.net/gateway' }
  assert.equal(resolveCanonical(typedCurrent, canonicalApplication, runtime),
    'https://api.microi.net/gateway/micro-app/itdos/canonical-app/index.html')
  assert.equal(resolveCanonical('https://api.microi.net/gateway/micro-app/ITDOS/CANONICAL-APP/index.html', canonicalApplication, runtime),
    'https://api.microi.net/gateway/micro-app/itdos/canonical-app/index.html')
  assert.equal(resolveCanonical('/micro-app/itdos/canonical-app/index.html?VersionId=archive-12', canonicalApplication, runtime),
    'https://api.microi.net/gateway/micro-app/itdos/canonical-app/index.html?VersionId=archive-12')
  assert.equal(resolveCanonical(typedCurrent, { ...canonicalApplication, IsPublic: undefined }, runtime),
    'https://api.microi.net/gateway' + typedCurrent)
})

test('未知公开性或缺真实应用坐标不推导当前入口，外部源保持原身份', () => {
  const declared = canonicalRuntime.apiBase + typedCurrent
  for (const patch of [{ IsPublic: undefined }, { IsPublic: null }, { AppKey: undefined, AppId: 'canonical-app' },
    { ApplicationType: undefined }, { ApplicationType: 'Regular' }]) {
    assert.equal(resolveCanonical(declared, { ...canonicalApplication, ...patch }), declared)
  }
  const foreign = 'https://external.example' + typedCurrent
  assert.equal(resolveCanonical(foreign), foreign)
  assert.equal(resolveCanonical(declared, { ...canonicalApplication, IsPublic: 0 }), '')
  assert.equal(resolveCanonical(declared, { ...canonicalApplication, SourceTenant: 'other' }), '')
  assert.equal(resolveCanonical(typedCurrent.replace('/canonical-app/', '/other-app/')), '')
})

test('显式历史选择的目录、查询与签名先于当前入口规范化', () => {
  const projected = 'https://file.microi.net/itdos/micro-app/canonical-app/index.html'
  const explicit = [
    projected.replace('/index.html', '/v1.2.3/index.html'),
    projected.replace('/index.html', '/versions/v1.2.3/index.html'),
    ...['version=v1.2.3', 'VersionId=version-12', 'VersionNo=v1.2.3', 'buildVersion=v1.2.3', 'storeVersionId=archive-12',
      'v=1.2.3', 'Signature=keep'].map(query => projected + '?' + query),
    canonicalRuntime.apiBase + typedCurrent + '?version=v1.2.3'
  ]
  for (const url of explicit) assert.equal(resolveCanonical(url), url, url)
})

test('历史或签名候选不被之后的当前候选覆盖，构建请求地址仍不公开', () => {
  const historical = canonicalRuntime.apiBase + typedCurrent + '?versionId=archive-12'
  assert.equal(resolveStableApplicationEntry({ ...canonicalApplication, StablePreviewUrl: historical,
    PreviewUrl: shortCurrent }, 'https://microi.net', canonicalRuntime), historical)
  assert.equal(resolveCanonical('https://file.microi.net/microi/application-assets/v3/tenants/itdos/kinds/runtime/apps/canonical-app/releases/v1.2.3/requests/fingerprint/assets/index.html'), '')
})
