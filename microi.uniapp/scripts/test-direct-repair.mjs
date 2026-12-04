import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const repairSource = read('src/pages/native/repair.vue')
const profileSource = read('src/pages/profile/index.vue')
const plain = (value) => JSON.parse(JSON.stringify(value))

// 运行真实页面方法，替换网络/导航边界；覆盖新旧入口与请求竞态，不创建真实售后任务。
function mount(source, overrides = {}) {
  const calls = []
  const device = { Id: 'device-1', ShebeiXH: 'F-150', ShebeiBH: 'BH-001', TenantId: 'tenant-1' }
  const scope = {
    themeMixin: {},
    appConfig: { cdnAssets: {} },
    getMiniProgramUpdateState: () => ({}),
    hasFeature: () => true,
    requireLogin: () => true,
    initializeAuthenticatedPage: () => undefined,
    getUser: () => ({ Id: 'user-1' }),
    getBusinessModule: () => ({ table: 'Diy_KehuSB', target: 'native-list', menuAliases: ['设备列表'] }),
    findMenu: async () => ({ Id: 'menu-device', ModuleEngineKey: 'device-module' }),
    loadModuleRows: async (config, options) => {
      calls.push({ type: 'rows', config, options })
      return { rows: [device], count: 1 }
    },
    callApiEngine: async (key, params) => {
      calls.push({ type: key, params })
      if (params.Action === 'Profile') return { Code: 1, Data: { Id: 'user-1', Name: '当前报修人', Phone: '13700000000', Protocol: 'AccountRepair/1' } }
      if (params.Action === 'ManualPreview') return { Code: 1, Data: { ...device, Id: params.RepairDeviceId, Contact: '订单安装联系人', Phone: '13900000000', Region: ['浙江省', '宁波市', '鄞州区'], Address: '订单详细地址' } }
      if (params.Action === 'ScanPreview') return { Code: 1, Data: { Id: params.RepairDeviceId, ShebeiXH: 'FY-T2PRO', ShebeiBH: '117395395558986', Region: ['浙江省', '宁波市', '北仑区'], Address: '梅山街道七星南路169号宁波大学(梅山校区)' } }
      if (params.Action === 'Receipt') return { Code: 1, Data: { Number: 'RX-001', Status: '待接单' } }
      return { Code: 1, Data: { TaskId: 'task-1' } }
    },
    post: async () => ({ Code: 1, Data: [{ Key: 'power', Value: '设备不通电' }] }),
    uni: { showToast: (data) => calls.push({ type: 'toast', ...data }), showLoading() {}, hideLoading() {}, redirectTo() {} },
    setTimeout: () => 1,
    clearTimeout() {},
    ...overrides
  }
  const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '')
    .replace(/\/\/ #ifdef H5\s+return false\s+\/\/ #endif/, '')
    .replace('export default', 'const page =')
  const page = vm.runInNewContext(`${script}; page`, scope)
  const state = { ...page.data() }
  for (const [key, method] of Object.entries(page.methods)) state[key] = method.bind(state)
  for (const [key, getter] of Object.entries(page.computed || {})) Object.defineProperty(state, key, { get: () => getter.call(state), configurable: true })
  return { page, state, calls, uni: scope.uni }
}

test('所有角色均显示我的页报修入口，其他快捷项保留原权限', () => {
  const { state } = mount(profileSource)
  state.isLoggedIn = true
  for (const role of ['isAdmin', 'isCustomer', 'isSales', 'isService', 'isSupport', 'unknown']) {
    Object.defineProperty(state, 'roleProfile', { value: { [role]: true }, configurable: true })
    assert.ok(state.visibleQuickItems.some((item) => item.key === 'afterSalesAdd'), role)
    if (role === 'unknown') assert.deepEqual(plain(state.visibleQuickItems.map((item) => item.key)), ['afterSalesAdd', 'scan'])
  }
})

test('直接入口待手选或扫码，忽略附带编号且不预填本人资料', async () => {
  const { page, state, calls } = mount(repairSource)
  page.onLoad.call(state, { entry: 'quick', deviceId: 'injected-id' })
  await state.loadData()
  assert.equal(state.directRepair, true)
  assert.equal(state.deviceId, '')
  assert.equal(state.error, '')
  assert.equal(state.validate(), '请选择设备型号')
  await state.submit()
  assert.equal(state.form.contact, '')
  assert.equal(state.form.phone, '')
  assert.equal(calls.filter((c) => c.type === 'shenqing_shouhou').length, 0)
})

test('设备详情原有两种 Id 参数保持设备栏并显示订单安装资料', async () => {
  for (const key of ['deviceId', 'id']) {
    const { page, state } = mount(repairSource)
    page.onLoad.call(state, { [key]: 'device-1' })
    await state.loadData()
    assert.equal(state.directRepair, false)
    assert.equal(state.deviceId, 'device-1')
    assert.equal(state.form.contact, '订单安装联系人')
    assert.equal(state.form.phone, '13900000000')
    assert.equal(state.form.address, '订单详细地址')
    assert.equal(state.repairTypes[0].name, '设备不通电')
  }
})

test('未授权时不查设备，列表为空时不默认选择', async () => {
  const denied = mount(repairSource, { findMenu: async () => null })
  await denied.state.loadDevices(true)
  assert.match(denied.state.deviceListError, /没有设备列表查看权限/)
  assert.equal(denied.calls.length, 0)
  const empty = mount(repairSource, { loadModuleRows: async () => ({ rows: [], count: 0 }) })
  await empty.state.loadDevices(true)
  assert.equal(empty.state.deviceId, '')
  assert.equal(empty.state.deviceListFinished, true)
})

test('选择设备后按授权菜单回读详情，提交关联对应设备和联系信息', async () => {
  const { state, calls } = mount(repairSource)
  state.directRepair = true
  await state.selectDevice({ Id: 'device-1' })
  assert.equal(state.deviceId, 'device-1')
  assert.equal(state.deviceLabel, 'F-150')
  assert.equal(state.form.contact, '订单安装联系人')
  assert.equal(state.form.phone, '13900000000')
  assert.deepEqual(plain(state.form.region), ['浙江省', '宁波市', '鄞州区'])
  assert.equal(state.form.address, '订单详细地址')
  assert.ok(!calls.some((c) => c.params?.Action === 'Profile'))
  const rowCall = calls.find((c) => c.type === 'rows')
  assert.equal(rowCall.config.menuId, 'menu-device')
  assert.deepEqual(plain(rowCall.options.extraWhere), [['Id', '=', 'device-1']])
  state.form.types = ['设备不通电']
  await state.submit()
  const submission = calls.find((c) => c.params?.Action === 'Submit')
  assert.equal(submission.params.RepairDeviceId, 'device-1')
  assert.equal(submission.params.KehuSBID, undefined)
  assert.equal(submission.params.RepairSource, 'Manual')
  assert.equal(submission.params.AnzhuangLXR, '订单安装联系人')
  assert.equal(submission.params.AnzhuangLXRDH, '13900000000')
  assert.ok(!Object.hasOwn(submission.params, 'KehuLXR'))
  assert.ok(!Object.hasOwn(submission.params, 'KehuDH'))
  assert.equal(submission.params.KehuGLZH, undefined)
  assert.equal(calls.filter((c) => c.type === 'rows').length, 2, '提交前必须重新验证设备权限')
})

test('账号缺少姓名手机号时保留空白，客户联系人不会回填或放行提交', async () => {
  const { state, calls } = mount(repairSource, {
    callApiEngine: async (engine, params) => {
      calls.push({ type: engine, params })
      return { Code: 1, Data: { Id: 'user-1', Name: '', Phone: '', Protocol: 'AccountRepair/1' } }
    }
  })
  state.deviceId = 'device-1'
  state.scanSelection = { RepairDeviceId: 'device-1' }
  state.form.contact = '先前订单安装联系人'
  await state.fillAccountContact()
  assert.equal(state.form.contact, '')
  assert.equal(state.form.phone, '')
  assert.equal(state.validate(), '请在个人资料中补全姓名和手机号')
  state.form.types = ['设备不通电']
  await state.submit()
  assert.ok(!calls.some((call) => call.params?.Action === 'Submit'))
})

test('选中设备后权限撤销时清空设备及订单联系资料，不提交售后任务', async () => {
  let allowed = true
  const { state, calls } = mount(repairSource, { findMenu: async () => allowed ? { Id: 'menu-device' } : null })
  state.directRepair = true
  await state.selectDevice({ Id: 'device-1' })
  state.form.types = ['设备不通电']
  allowed = false
  await state.submit()
  assert.equal(state.deviceId, '')
  assert.equal(state.form.contact, '')
  assert.ok(!calls.some((c) => c.params?.Action === 'Submit'))
})

test('切换设备失败时保留已选设备和本人联系方式', async () => {
  for (const overrides of [
    { loadModuleRows: async () => ({ rows: [], count: 0 }) },
    { callApiEngine: async () => { throw new Error('网络失败') } }
  ]) {
    const { state } = mount(repairSource, overrides)
    state.directRepair = true
    state.deviceId = 'old-device'
    state.form.contact = '旧联系人'
    await state.selectDevice({ Id: 'device-1' })
    assert.equal(state.deviceId, 'old-device')
    assert.equal(state.form.contact, '旧联系人')
    assert.equal(state.deviceLoading, false)
  }
})

test('图示设备码可预览并提交，扫码不请求设备菜单，成功后加载本人回执', async () => {
  const { state, calls, uni } = mount(repairSource, { findMenu: async () => null })
  const deviceId = '50f37a2c-14b8-4227-bfc7-01fdf2f4c4a7'
  uni.scanCode = ({ success }) => success({ result: `https://qr2xcx.jifulii.com?shebeiId=${deviceId}` })
  state.directRepair = true
  await state.loadData()
  await state.scanDevice()
  assert.equal(state.deviceId, deviceId)
  assert.equal(state.deviceLabel, 'FY-T2PRO')
  assert.deepEqual(plain(state.form.region), ['浙江省', '宁波市', '北仑区'])
  assert.equal(state.form.address, '梅山街道七星南路169号宁波大学(梅山校区)')
  assert.equal(state.form.contact, '当前报修人')
  assert.equal(state.form.phone, '13700000000')
  state.form.types = ['设备不通电']
  await state.submit()
  const submission = calls.find((call) => call.params?.Action === 'Submit').params
  assert.equal(submission.RepairDeviceId, deviceId)
  assert.equal(submission.KehuSBID, undefined)
  assert.equal(submission.RepairSource, 'Scan')
  assert.equal(submission.AnzhuangLXR, undefined)
  assert.equal(submission.AnzhuangLXRDH, undefined)
  assert.equal(state.receipt.Number, 'RX-001')
  assert.equal(calls.find((call) => call.params?.Action === 'Receipt').params.RequestId, submission.RequestId)
  assert.ok(!calls.some((call) => ['rows', 'detail', 'repair_customer'].includes(call.type)))
})

test('错误域名、取消及拒绝更换扫码设备均保留原草稿', async () => {
  const { state, calls, uni } = mount(repairSource)
  state.directRepair = true
  await state.loadData()
  state.deviceId = 'previous-device'
  state.form.reason = '已经填写的问题'
  uni.scanCode = ({ success }) => success({ result: 'https://example.test/?shebeiId=50f37a2c-14b8-4227-bfc7-01fdf2f4c4a7' })
  await state.scanDevice()
  assert.ok(!calls.some((call) => call.params?.Action === 'ScanPreview'))
  uni.scanCode = ({ fail }) => fail({ errMsg: 'scanCode:fail cancel' })
  const toastCount = calls.filter((call) => call.type === 'toast').length
  await state.scanDevice()
  assert.equal(calls.filter((call) => call.type === 'toast').length, toastCount)
  uni.scanCode = ({ success }) => success({ result: 'https://qr2xcx.jifulii.com?shebeiId=50f37a2c-14b8-4227-bfc7-01fdf2f4c4a7' })
  uni.showModal = ({ success }) => success({ confirm: false })
  await state.scanDevice()
  assert.equal(state.deviceId, 'previous-device')
  assert.equal(state.form.reason, '已经填写的问题')
  assert.equal(state.form.contact, '')
})

test('同一设备切换手选和扫码时，地址与联系方式按入口一同切换', async () => {
  const deviceId = '50f37a2c-14b8-4227-bfc7-01fdf2f4c4a7'
  const { state, uni, page } = mount(repairSource, { loadModuleRows: async () => ({ rows: [{ Id: deviceId }], count: 1 }) })
  state.directRepair = true
  state.authInitialized = true
  await state.selectDevice({ Id: deviceId })
  assert.equal(state.form.contact, '订单安装联系人')
  uni.scanCode = ({ success }) => success({ result: `https://qr2xcx.jifulii.com?shebeiId=${deviceId}` })
  await state.scanDevice()
  assert.equal(state.form.contact, '当前报修人')
  assert.deepEqual(plain(state.form.region), ['浙江省', '宁波市', '北仑区'])
  await state.selectDevice({ Id: deviceId })
  await page.onShow.call(state)
  assert.equal(state.scanSelection, null)
  assert.equal(state.form.contact, '订单安装联系人')
  assert.equal(state.form.phone, '13900000000')
  assert.deepEqual(plain(state.form.region), ['浙江省', '宁波市', '鄞州区'])
  assert.equal(state.form.address, '订单详细地址')
})

test('线上仍使用旧版报修接口时，扫码提示服务未启用，不自动建单', async () => {
  const actions = []
  const { state, calls, uni } = mount(repairSource, {
    callApiEngine: async (key, params) => {
      actions.push(params.Action)
      return { Code: 0, Msg: '登录信息或设备编号无效，请重新进入设备列表后报修！' }
    }
  })
  uni.scanCode = ({ success }) => success({ result: 'https://qr2xcx.jifulii.com?shebeiId=50f37a2c-14b8-4227-bfc7-01fdf2f4c4a7' })
  state.directRepair = true
  await state.scanDevice()
  assert.deepEqual(actions, ['ScanPreview'])
  assert.equal(state.deviceId, '')
  assert.equal(calls.find(call => call.type === 'toast')?.title, '当前服务器尚未启用扫码报修，请稍后再试')
})

test('分页加载失败重试同一页，搜索仅接受最后一次响应', async () => {
  let failed = false
  const pages = []
  const { state } = mount(repairSource, { loadModuleRows: async (config, options) => {
    pages.push(options.pageIndex)
    if (options.pageIndex === 2 && !failed) { failed = true; throw new Error('网络失败') }
    return { rows: Array.from({ length: options.pageIndex === 1 ? 20 : 1 }, (_, i) => ({ Id: `${options.pageIndex}-${i}` })), count: 21 }
  } })
  await state.loadDevices(true)
  await state.loadMoreDevices()
  await state.loadMoreDevices()
  assert.deepEqual(pages, [1, 2, 2])
  assert.equal(state.deviceRows.length, 21)
  assert.equal(state.deviceListFinished, true)
  const pending = []
  const racing = mount(repairSource, { loadModuleRows: (config, options) => new Promise((resolve) => pending.push({ options, resolve })) })
  racing.state.deviceKeyword = '旧型号'
  const oldRequest = racing.state.loadDevices(true)
  await new Promise(setImmediate)
  racing.state.deviceKeyword = '新型号'
  const newRequest = racing.state.loadDevices(true)
  await new Promise(setImmediate)
  pending[1].resolve({ rows: [{ Id: 'new' }], count: 1 })
  await newRequest
  pending[0].resolve({ rows: [{ Id: 'old' }], count: 1 })
  await oldRequest
  assert.ok(pending[1].options.extraWhere.every((condition) => condition.Value === '新型号'))
  assert.equal(racing.state.deviceRows[0].Id, 'new')
})

test('设备搜索支持仅安装位置命中，保留型号编号检索并可清空关键词', async () => {
  const rows = [
    { Id: 'device-location', ShebeiXH: 'FY-150', ShebeiBH: 'SB-001', ShangpinMC: '净水设备', AnzhuangWZ: '一楼大厅' },
    { Id: 'device-model', ShebeiXH: 'F-300', ShebeiBH: 'SB-002', AnzhuangWZ: '三楼茶水间' }
  ]
  const requests = []
  const { state } = mount(repairSource, { loadModuleRows: async (config, options) => {
    requests.push({ config, options })
    const conditions = options.extraWhere || []
    // 模拟服务端在当前授权设备集合中执行查询；防止搜索仍依赖默认菜单关键词。
    assert.ok(!options.keyword)
    const matches = rows.filter((row) => !conditions.length || conditions.some((c) => String(row[c.Name] || '').includes(c.Value)))
    return { rows: matches, count: matches.length }
  } })
  for (const [keyword, expectedId] of [['  一楼大厅  ', 'device-location'], ['F-300', 'device-model'], ['SB-001', 'device-location']]) {
    state.deviceKeyword = keyword
    await state.searchDevices()
    assert.deepEqual(plain(state.deviceRows.map((row) => row.Id)), [expectedId])
    const { config, options } = requests.at(-1)
    assert.equal(config.menuId, 'menu-device')
    assert.equal(options.pageIndex, 1)
    assert.equal(options.extraWhere[0].AndOr, 'AND')
    assert.equal(options.extraWhere[0].GroupStart, true)
    assert.ok(options.extraWhere.slice(1).every((c) => c.AndOr === 'OR'))
    assert.equal(options.extraWhere.at(-1).GroupEnd, true)
  }
  state.deviceKeyword = '不存在的位置'
  await state.searchDevices()
  assert.equal(state.deviceRows.length, 0)
  state.deviceKeyword = '   '
  await state.searchDevices()
  assert.equal(state.deviceRows.length, 2)
  assert.deepEqual(plain(requests.at(-1).options.extraWhere), [])
})
