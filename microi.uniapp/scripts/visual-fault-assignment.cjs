const fs = require('fs')
const path = require('path')
const assert = require('node:assert/strict')
const { spawn } = require('child_process')
const ui = require('./visual-xjy-delivery.js')

// 使用本次 MCP 回读的菜单和字段验证真实编译页面；所有网络写入留在隔离夹具。
const snapshot = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const output = path.resolve(process.argv[3])
const menu = snapshot.menu
const table = snapshot.table
const fields = snapshot.fields
const row = { ...snapshot.row, AssignUserId: '', AssignUserPhone: '', PlannedServiceAt: '', AssignmentReason: '' }
const requests = [], writes = [], errors = [], checks = []
let allowed = true
function response(request) {
  const url = request.url.toLowerCase()
  let body
  try { body = JSON.parse(request.postData || '{}') } catch { body = Object.fromEntries(new URLSearchParams(request.postData)) }
  requests.push({ url, body })
  if (request.method === 'OPTIONS') return { status: 204, body: '' }
  if (url.includes('platform-current-user')) return { Code: 1, Data: { Id: 'visual-user', Name: '指派人员', Level: 10, TenantId: 'visual-tenant',
    _Roles: [{ Id: 'visual-role' }], _RoleLimits: [{ Type: 'Menu', FkId: menu.Id, Permission: ['Read', 'iotfault-assign'] }] } }
  if (url.includes('platform-sys-menu')) return { Code: 1, Data: url.includes('getsysmenustep') ? [menu] : menu }
  if (url.includes('getdiytablemodel')) return { Code: 1, Data: table }
  if (url.includes('getdiyfield')) return { Code: 1, Data: fields, DataCount: fields.length }
  if (url.includes('xjy-iot-fault-action')) {
    if (body.Action === 'Assign') { writes.push(body); return { Code: allowed ? 1 : 0, Msg: allowed ? '已指派' : '指派权限已撤销', Data: { Id: row.Id } } }
    if (body._FieldId || body.Action === 'Candidates') return { Code: 1, Data: [{ Id: 'visual-service', Name: '服务人员甲', Phone: '13800000000' }], DataCount: 1 }
    return { Code: 1, Data: { Pending: 1, Processing: 0, Unassigned: 0 } }
  }
  if (/getformdata|platform-module-data/.test(url) || url.includes('gettabledata')) {
    const value = { ...row, CanAssign: allowed ? 1 : 0 }
    return { Code: 1, Data: url.includes('getformdata') ? value : [value], DataCount: 1 }
  }
  if (/addformdata|uptformdata|delformdata/.test(url)) throw Error('指派不能通过普通 CRUD 保存')
  if (/platform-sys-config|getsysconfig/.test(url)) return { Code: 1, Data: { EnableCaptcha: 0 } }
  return { Code: 1, Data: [], DataCount: 0 }
}

async function main() {
  fs.mkdirSync(output, { recursive: true })
  const appPort = await ui.getFreePort(), debugPort = await ui.getFreePort()
  const server = ui.createStaticServer()
  const profile = fs.mkdtempSync(path.join(output, 'browser-'))
  let browser, cdp
  try {
    await new Promise(resolve => server.listen(appPort, '127.0.0.1', resolve))
    browser = spawn(ui.findBrowser(), [`--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
      '--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-networking', 'about:blank'], { stdio: 'ignore', windowsHide: true })
    cdp = await ui.connectCdp(await ui.waitForDebugger(debugPort))
    await cdp.send('Page.enable'); await cdp.send('Runtime.enable')
    cdp.on('Runtime.exceptionThrown', e => errors.push(e.exceptionDetails?.text))
    await ui.installApiMock(cdp, response)
    const evaluate = async expression => {
      const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (result.exceptionDetails) throw Error(result.exceptionDetails.text)
      return result.result.value
    }
    const navigate = async route => {
      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${appPort}/#${route}` })
      await ui.delay(400)
    }
    const shot = async name => {
      const image = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
      fs.writeFileSync(path.join(output, name + '.png'), Buffer.from(image.data, 'base64'))
    }
    await navigate('/pages/workspace/index')
    await ui.setLoggedInState(cdp)
    await evaluate(`localStorage.setItem('microi_user',JSON.stringify({Id:'visual-user',Name:'指派人员',Level:10,TenantId:'visual-tenant',_Roles:[{Id:'visual-role'}],_RoleLimits:[{Type:'Menu',FkId:${JSON.stringify(menu.Id)},Permission:['Read','iotfault-assign']}]}))`)
    for (const width of [375, 430]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: true })
      await navigate(`/pages/module/list?menuId=${menu.Id}`)
      await ui.waitForSelector(cdp, '.data-card__more')
      await evaluate(`document.querySelector('.data-card__more').click()`)
      await ui.waitForExpression(cdp, `document.querySelector('uni-actionsheet')?.innerText.includes('指派接单')`)
      await shot(`list-${width}`)
      await evaluate(`[...document.querySelectorAll('.uni-actionsheet__cell')].find(n=>n.innerText.trim()==='指派接单').click()`)
      await ui.waitForSelector(cdp, '.native-select__trigger')
      await evaluate(`document.querySelector('.native-select__trigger').click()`)
      await ui.waitForSelector(cdp, '.native-select__option')
      await evaluate(`document.querySelector('.native-select__option').click()`)
      const state = await evaluate(`(()=>{let c=document.querySelector('.native-form-page').__vueParentComponent;while(c&&!c.proxy?.tenantFormContext)c=c.parent;const p=c.proxy;p.form.PlannedServiceAt='2026-11-04 10:30';p.form.AssignmentReason='上门维修';return {person:p.form.AssignUserId,phone:p.form.AssignUserPhone,fields:p.definition.fields.map(f=>f.Name)};})()`)
      assert.equal(state.person, 'visual-service'); assert.equal(state.phone, '13800000000')
      assert.ok(state.fields.includes('PlannedServiceAt'))
      await shot(`form-${width}`)
      await evaluate(`[...document.querySelectorAll('.form-actions button, .form-actions uni-button, .form-actions uni-view')].find(n=>n.innerText.trim()==='保存').click()`)
      await ui.waitForExpression(cdp, `!document.querySelector('.native-form-page') && location.hash.includes('/pages/module/list')`)
      assert.equal(writes.length, checks.length + 1)
      assert.equal(writes.at(-1).AssignUserId, 'visual-service')
      assert.equal(writes.at(-1)._SysMenuId, menu.Id)
      await navigate(`/pages/module/detail?menuId=${menu.Id}&id=${row.Id}`)
      await ui.waitForExpression(cdp, `document.querySelector('.detail-action-bar')?.innerText.includes('指派接单')`)
      await shot(`detail-${width}`)
      checks.push({ width, list: true, detail: true, form: true, submit: true, returnRefresh: true })
    }
    allowed = false
    await navigate(`/pages/module/detail?menuId=${menu.Id}&id=${row.Id}&fresh=1`)
    await ui.waitForSelector(cdp, '.detail-action-bar')
    assert.equal(await evaluate(`document.querySelector('.detail-action-bar').innerText.includes('指派接单')`), false)
    assert.deepEqual(errors, [])
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify({ passed: true, checks, revokedHidden: true, writes: writes.length, consoleErrors: errors }, null, 2))
    console.log(JSON.stringify({ passed: true, checks, revokedHidden: true, writes: writes.length }))
  } catch (error) {
    fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ message: error.message, requests: requests.slice(-15), errors }, null, 2))
    throw error
  } finally {
    cdp?.close()
    if (browser && browser.exitCode === null) { browser.kill(); await new Promise(resolve => browser.once('exit', resolve)) }
    await new Promise(resolve => server.close(resolve))
    // 本脚本目录由调用方登记，浏览器退出后交由工作区统一普通清理并独立回读。
  }
}
main().catch(error => { console.error(error.stack); process.exitCode = 1 })
