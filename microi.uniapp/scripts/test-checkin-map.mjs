import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const pageSource = readFileSync(new URL('../src/pages/native/checkin.vue', import.meta.url), 'utf8')
const script = pageSource.match(/<script>([\s\S]*?)<\/script>/)[1]
  .replace(/^[ \t]*import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\r?$/gm, '')
  .replace('export default {', 'globalThis.component = {')
const locationScript = readFileSync(new URL('../src/platform/location.js', import.meta.url), 'utf8')
  .replace(/^(?:import |export \{).*$/gm, '')
  .replace(/^export (async |function )/gm, '$1')
  .replace('export default {', 'globalThis.locationHelpers = {')
const checkinLocationScript = readFileSync(new URL('../src/tenants/xjy/checkin-location.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace(/^export /gm, '')
const firstPoint = { latitude: 30.25, longitude: 120.16, horizontalAccuracy: 50 }
const nextPoint = { latitude: 30.28, longitude: 120.19, address: '新地址', name: '新点位' }
const flush = () => new Promise((resolve) => setImmediate(resolve))

function deferred() {
  let resolve
  let reject
  const promise = new Promise((onSuccess, onFailure) => {
    resolve = onSuccess
    reject = onFailure
  })
  return { promise, resolve, reject }
}

function createPage(options = {}, session = { token: '', userId: '', now: Date.now() }) {
  const positions = []
  const selections = []
  const geocodes = []
  const messages = []
  const writes = []
  const timers = []
  const settings = []
  const navigations = []
  const statistics = deferred()
  const scope = {
    themeMixin: {},
    MciVisitTargetFields: {},
    checkinTimeLabel() {},
    stripRegionFromAddress() {},
    normalizeCheckinStatistics: (result) => result,
    callApiEngine(key, data) {
      if (key === 'sign_statistics') return statistics.promise
      assert.equal(key, 'xjy-amap-regeo')
      const request = deferred()
      geocodes.push({ ...request, data })
      return request.promise
    },
    getVerifiedCurrentUser: async () => ({ Name: '测试用户' }),
    getToken: () => session.token,
    getUser: () => ({ Id: session.userId }),
    Date: class extends Date { static now() { return session.now } },
    V8: {
      FormEngine: {
        async AddFormData(table, data) {
          writes.push({ table, data })
          return { Code: 1, Data: { Id: 'record' } }
        }
      }
    },
    uni: {
      getWindowInfo: () => ({ statusBarHeight: 0 }),
      getLocation(options) { positions.push(options) },
      getSetting(options) { settings.push(options) },
      chooseLocation(options) { selections.push(options) },
      showToast(options) { messages.push(options.title) },
      navigateTo(options) { navigations.push(options) }
    },
    setInterval() {},
    clearInterval() {},
    setTimeout(callback, delay) { timers.push({ callback, delay }) },
    clearTimeout() {}
  }
  runInNewContext(locationScript, scope)
  runInNewContext(checkinLocationScript, scope)
  runInNewContext(script, scope)
  const component = scope.component
  function createInstance(pageOptions = options) {
    const page = component.data()
    for (const [name, method] of Object.entries(component.methods)) page[name] = method.bind(page)
    for (const [name, getter] of Object.entries(component.computed)) {
      Object.defineProperty(page, name, { get: getter.bind(page) })
    }
    page.ensurePhotoUploadsReady = async () => []
    return { page, load: component.onLoad.bind(page, pageOptions), unload: component.onUnload.bind(page) }
  }
  return {
    ...createInstance(), createInstance, positions, selections, geocodes, messages, writes, timers,
    settings, navigations, navigate: scope.navigateToVisitCheckin
  }
}

test('普通定位精度不足时只供预览，同时升级为高精度', async () => {
  const { page, load, positions, geocodes, messages, writes, navigations } = createPage({
    returnToFollowup: '1', customerId: 'customer-1', customer: encodeURIComponent('跟进客户')
  })
  load()
  await flush()
  assert.equal(page.form.name, '跟进客户')
  assert.equal(page.targetId, 'customer-1')
  assert.equal(page.returnToFollowup, true)
  assert.equal(positions.length, 1)
  assert.equal(positions[0].type, 'gcj02')
  assert.equal(positions[0].isHighAccuracy, false)
  assert.match(pageSource, /<map\s+class="map-view"/)
  assert.equal(page.mapViewport.scale, 4)
  assert.equal(page.markers.length, 0)
  assert.match(page.addressStatusText, /地图显示区域概览/)
  positions[0].success({ ...nextPoint, horizontalAccuracy: 51 })
  await flush()
  assert.equal(positions.length, 2)
  assert.equal(positions[1].isHighAccuracy, true)
  assert.equal(page.statisticsLoading, true)
  assert.equal(page.mapViewport.scale, 16)
  assert.equal(page.markers[0].latitude, nextPoint.latitude)
  assert.equal(page.hasCheckinCoordinates, false)
  assert.match(page.addressStatusText, /大致位置/)
  assert.equal(geocodes.length, 0)
  await page.submit()
  assert.match(messages.at(-1), /正在获取现场位置/)
  assert.equal(writes.length, 0)
  page.openWatermarkCamera()
  assert.equal(navigations.length, 0)
  positions[1].success(firstPoint)
  await flush()
  assert.equal(page.hasCheckinCoordinates, true)
  assert.equal(page.markers[0].longitude, firstPoint.longitude)
  assert.equal(page.locating, false)
  assert.equal(page.addressStatus, 'loading')
  assert.equal(geocodes.length, 1)
  page.openWatermarkCamera()
  assert.equal(navigations.length, 0)
  geocodes[0].resolve({ Code: 1, Data: { address: '自动定位地址' } })
  await flush()
  assert.equal(page.location.address, '自动定位地址')
  page.openWatermarkCamera()
  assert.match(navigations[0].url, /latitude=30\.25&longitude=120\.16/)
})

test('已授权时从入口提前定位，目标页消费同一次请求，50 米精度无需高精度', async () => {
  const session = { token: 'session-one', userId: 'user-one', now: 1000000 }
  const { navigate, navigations, settings, positions, createInstance, geocodes } = createPage({}, session)
  navigate({ url: '/pages/native/checkin?returnToFollowup=1' })
  assert.equal(settings.length, 1)
  settings[0].success({ authSetting: { 'scope.userLocation': true } })
  assert.equal(positions.length, 1)
  const route = new URL(navigations[0].url, 'https://unit.test')
  assert.equal(route.searchParams.has('latitude'), false)
  const target = createInstance({ locationRequest: route.searchParams.get('locationRequest') })
  target.load()
  await flush()
  assert.equal(positions.length, 1)
  positions[0].success(firstPoint)
  await flush()
  assert.equal(positions.length, 1)
  assert.equal(target.page.hasCheckinCoordinates, true)
  assert.equal(geocodes.length, 1)
})

test('首次授权和导航失败时，来源页不发起定位', async () => {
  const session = { token: 'session-one', userId: 'user-one', now: 1000000 }
  const { navigate, navigations, settings, positions, createInstance } = createPage({}, session)
  navigate({ url: '/pages/native/checkin' })
  navigations[0].fail({ errMsg: 'navigateTo:fail' })
  settings[0].success({ authSetting: { 'scope.userLocation': true } })
  assert.equal(positions.length, 0)
  navigate({ url: '/pages/native/checkin' })
  settings[1].success({ authSetting: {} })
  assert.equal(positions.length, 0)
  const route = new URL(navigations[1].url, 'https://unit.test')
  createInstance({ locationRequest: route.searchParams.get('locationRequest') }).load()
  await flush()
  assert.equal(positions.length, 1)
})

test('跳转中的预定位在账号切换后失效，旧坐标不查询地址', async () => {
  const session = { token: 'session-one', userId: 'user-one', now: 1000000 }
  const { navigate, navigations, settings, positions, createInstance, geocodes } = createPage({}, session)
  navigate({ url: '/pages/native/checkin' })
  settings[0].success({ authSetting: { 'scope.userLocation': true } })
  const route = new URL(navigations[0].url, 'https://unit.test')
  const target = createInstance({ locationRequest: route.searchParams.get('locationRequest') })
  target.load()
  session.token = 'session-two'
  session.userId = 'user-two'
  positions[0].success(firstPoint)
  await flush()
  assert.equal(target.page.hasCheckinCoordinates, false)
  assert.equal(positions.length, 1)
  assert.equal(geocodes.length, 0)
})

test('定位精度缺失或无效时升级，已拒绝位置授权时不重复请求', async () => {
  for (const fix of [{ ...firstPoint, horizontalAccuracy: undefined }, { ...firstPoint, horizontalAccuracy: 0 }]) {
    const { load, positions, page } = createPage()
    load()
    await flush()
    positions[0].success(fix)
    await flush()
    assert.equal(page.hasCheckinCoordinates, false)
    assert.equal(positions[1].isHighAccuracy, true)
  }
  const { load, positions, page } = createPage()
  load()
  await flush()
  positions[0].fail({ errMsg: 'getLocation:fail auth deny' })
  await flush()
  assert.equal(page.locating, false)
  assert.equal(positions.length, 1)
})

test('短期内同一会话复用地图中心，过期或换会话时从区域概览开始', async () => {
  const session = { token: 'session-one', userId: 'user-one', now: 1000000 }
  const { page, load, positions, createInstance, writes } = createPage({}, session)
  load()
  await flush()
  positions[0].success({ ...firstPoint, address: '刚确认的地址' })
  await flush()
  assert.equal(page.mapViewport.latitude, firstPoint.latitude)

  const repeat = createInstance()
  repeat.load()
  await flush()
  assert.equal(repeat.page.mapViewport.latitude, firstPoint.latitude)
  assert.equal(repeat.page.markers.length, 0)
  assert.equal(repeat.page.location.address, '')
  assert.match(repeat.page.addressStatusText, /上次位置/)
  await repeat.page.submit()
  assert.equal(writes.length, 0)

  session.now += 120000
  const expired = createInstance()
  expired.load()
  await flush()
  assert.equal(expired.page.mapViewport.scale, 4)
  const currentPosition = positions.at(-1)
  currentPosition.success({ ...nextPoint, horizontalAccuracy: 16 })
  await flush()
  session.token = 'session-two'
  const newSession = createInstance()
  newSession.load()
  assert.equal(newSession.page.mapViewport.scale, 4)
  assert.equal(newSession.page.markers.length, 0)
})

test('普通定位超时后的迟到回调不覆盖结果，重新定位从已确认坐标打开', async () => {
  const session = { token: 'session-one', userId: 'user-one', now: 1000000 }
  const { positions, selections, timers, navigate, navigations, settings, createInstance } = createPage({}, session)
  navigate({ url: '/pages/native/checkin' })
  settings[0].success({ authSetting: { 'scope.userLocation': true } })
  const route = new URL(navigations[0].url, 'https://unit.test')
  const { page } = createInstance()
  const locate = page.chooseLocation(false, route.searchParams.get('locationRequest'))
  timers.find((timer) => timer.delay === 1500).callback()
  await flush()
  positions[1].success({ ...firstPoint, address: '精确位置' })
  await locate
  positions[0].success(nextPoint)
  await flush()
  assert.equal(page.locationPreview, null)
  assert.equal(page.mapPosition.latitude, firstPoint.latitude)
  const manual = page.chooseLocation()
  assert.equal(selections[0].latitude, firstPoint.latitude)
  assert.equal(selections[0].longitude, firstPoint.longitude)
  selections[0].fail({ errMsg: 'chooseLocation:fail cancel' })
  await manual
})

test('地址解析失败后保留坐标，可单独重试并按同一坐标提交', async () => {
  const { page, positions, geocodes, messages, writes } = createPage()
  const locate = page.chooseLocation(false)
  await flush()
  positions[0].success(firstPoint)
  await flush()
  await page.submit()
  assert.equal(messages.at(-1), '正在解析现场地址，请稍候')
  assert.equal(writes.length, 0)
  geocodes[0].reject(new Error('网络异常'))
  await locate
  assert.equal(page.addressStatus, 'failed')
  assert.equal(page.hasCheckinCoordinates, true)
  const retry = page.resolveCheckinAddress()
  await page.resolveCheckinAddress()
  assert.equal(positions.length, 1)
  assert.equal(geocodes.length, 2)
  assert.equal(geocodes[1].data.Longitude, firstPoint.longitude)
  assert.equal(geocodes[1].data.Latitude, firstPoint.latitude)
  geocodes[1].resolve({ Code: 1, Data: { address: '重试后地址' } })
  await retry
  await page.submit()
  assert.equal(writes[0].data.DakaDD, '重试后地址')
  assert.equal(writes[0].data.DakaDD_Lng, firstPoint.longitude)
  assert.equal(writes[0].data.DakaDD_Lat, firstPoint.latitude)
})

test('地址查询期间可手动选点，迟到的旧地址不会覆盖新选点', async () => {
  const { page, positions, selections, geocodes } = createPage()
  const locate = page.chooseLocation(false)
  await flush()
  positions[0].success(firstPoint)
  await flush()
  const select = page.chooseLocation()
  selections[0].success(nextPoint)
  await select
  geocodes[0].resolve({ Code: 1, Data: { address: '旧地址' } })
  await locate
  assert.equal(page.location.latitude, nextPoint.latitude)
  assert.equal(page.location.address, '新地址新点位')
  assert.equal(page.addressStatus, 'idle')
  assert.equal(geocodes.length, 1)
})

test('取消手动选点保留现有位置，离页后忽略迟到定位', async () => {
  const { page, positions, selections, geocodes, messages, unload } = createPage()
  const select = page.chooseLocation()
  selections[0].success(nextPoint)
  await select
  const cancel = page.chooseLocation()
  selections[1].fail({ errMsg: 'chooseLocation:fail cancel' })
  await cancel
  assert.equal(page.location.address, '新地址新点位')
  const locate = page.chooseLocation(false)
  await flush()
  unload()
  positions[0].success(firstPoint)
  await flush()
  assert.equal(geocodes.length, 0)
  await locate
  assert.equal(page.location.address, '新地址新点位')
  assert.equal(messages.length, 1)
})

test('无效坐标只保留概览，不显示定位标记、查询地址或提交', async () => {
  const { page, positions, geocodes, writes } = createPage()
  const locate = page.chooseLocation(false)
  await flush()
  positions[0].success({ latitude: 100, longitude: 120, address: '无效位置' })
  await flush()
  positions[1].success({ latitude: 100, longitude: 120, address: '无效位置' })
  await locate
  await page.submit()
  assert.equal(page.hasCheckinCoordinates, false)
  assert.equal(page.mapViewport.scale, 4)
  assert.equal(page.markers.length, 0)
  assert.equal(geocodes.length, 0)
  assert.equal(writes.length, 0)
})
