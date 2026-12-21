import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../src/utils/signalr.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export default SignalRClient/m, 'SignalRClient')
  .replace(/^export /gm, '')

function fixture(t) {
  const sockets = []
  const requests = []
  const session = { token: 'a+b/=1' }
  const uni = {
    request(options) {
      requests.push(options.url)
      options.success({ statusCode: 200, data: { connectionToken: 'node-a' } })
    },
    connectSocket({ url }) {
      const socket = {
        url: new URL(url), sent: [],
        onOpen(fn) { this.open = fn },
        onClose(fn) { this.closed = fn },
        onMessage(fn) { this.message = data => fn({ data }) },
        onError(fn) { this.error = fn },
        send({ data }) { this.sent.push(JSON.parse(data.slice(0, -1))) },
        close() { this.stopped = true }
      }
      sockets.push(socket)
      return socket
    }
  }
  const Client = vm.runInNewContext(source, {
    appConfig: { apiBase: 'https://api.example.test/base/', osClient: '租户 1' },
    getToken: () => session.token, V8: { getDid: () => 'phone/01' }, uni,
    setTimeout, clearTimeout, setInterval, clearInterval, console: { log() {}, warn() {}, error() {} }
  })
  const client = new Client()
  t.after(() => client.destroy())
  return { sockets, requests, client, session }
}

const flush = () => new Promise(resolve => setImmediate(resolve))

test('UniApp 直接在一条连接上握手，复用并发连接并按实际租户和设备收消息', async t => {
  const { client, sockets, requests, session } = fixture(t)
  const messages = []
  client.on('Message', value => messages.push(value))
  const first = client.connect()
  const second = client.connect()
  await flush()
  assert.equal(requests.length, 0)
  assert.equal(sockets.length, 1)
  const socket = sockets[0]
  assert.equal(socket.url.protocol, 'wss:')
  assert.equal(socket.url.pathname, '/base/diy-websocket')
  assert.equal(socket.url.searchParams.has('id'), false)
  assert.equal(socket.url.searchParams.get('access_token'), session.token)
  assert.equal(socket.url.searchParams.get('OsClient'), '租户 1')
  assert.equal(socket.url.searchParams.get('DeviceClientId'), 'phone/01')
  socket.open()
  await flush()
  assert.equal(client.isConnected, false)
  assert.deepEqual(socket.sent, [{ protocol: 'json', version: 1 }])
  socket.message('{}\x1e{"type":1,"target":"Message","arguments":[42]}\x1e')
  assert.deepEqual(await Promise.all([first, second]), [true, true])
  assert.deepEqual(messages, [42])
  socket.closed({ code: 1006 })
  session.token = 'renewed'
  const rejoin = client.connect()
  await flush()
  assert.equal(sockets[1].url.searchParams.get('access_token'), 'renewed')
  sockets[1].open()
  await flush()
  sockets[1].message('{}\x1e')
  assert.equal(await rejoin, true)
  assert.equal(requests.length, 0)
})

test('UniApp 退出后旧连接的打开、关闭和消息回调不能影响下一条连接', async t => {
  const { client, sockets } = fixture(t)
  const first = client.connect()
  await flush()
  client.disconnect()
  const next = client.connect()
  await flush()
  const [old, active] = sockets
  old.open()
  old.message('{}\x1e')
  old.closed({ code: 1000 })
  active.open()
  await flush()
  active.message('{}\x1e')
  assert.equal(await first, false)
  assert.equal(await next, true)
  assert.equal(client.socketTask, active)
  assert.equal(client._reconnectTimer, null)
})

test('UniApp 握手拒绝关闭失败连接，注销后取消重连', async t => {
  const { client, sockets, session } = fixture(t)
  const opening = client.connect()
  await flush()
  sockets[0].open()
  await flush()
  sockets[0].message('{"error":"rejected"}\x1e')
  assert.equal(await opening, false)
  assert.ok(sockets[0].stopped)
  assert.ok(client._reconnectTimer)
  client.disconnect()
  session.token = ''
  assert.equal(await client.connect(), false)
  assert.equal(client._reconnectTimer, null)
  assert.equal(sockets.length, 1)
})

test('UniApp 按服务端的重连标志处理关停，清理未完成的调用及心跳', async t => {
  for (const allowReconnect of [true, false]) {
    const { client, sockets } = fixture(t)
    const opening = client.connect()
    const socket = sockets[0]
    socket.open()
    socket.message('{}\x1e')
    assert.equal(await opening, true)
    const pending = client.invoke('Action')
    socket.message(JSON.stringify({ type: 7, allowReconnect }) + '\x1e')
    socket.closed({ code: 1000 })
    await assert.rejects(pending, /Disconnected/)
    assert.equal(client.isConnected, false)
    assert.equal(client._heartbeatTimer, null)
    assert.equal(!!client._reconnectTimer, allowReconnect)
    assert.equal(client._reconnectAttempts, allowReconnect ? 1 : 0)
    client.disconnect()
  }
})
