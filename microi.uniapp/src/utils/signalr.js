/**
 * SignalR WebSocket 客户端 —— 适用于微信小程序 (uni-app)
 * =========================================================
 * 参考 Microi.Client/src/views/chat 项目的 SignalR 通信协议
 * 使用 uni.connectSocket 实现 WebSocket 连接
 *
 * SignalR JSON 协议说明：
 *   消息以 \x1e (Record Separator) 分隔
 *   type 1 = Invocation    客户端调用服务端方法 / 服务端调用客户端方法
 *   type 2 = StreamItem     (流式传输)
 *   type 3 = Completion     服务端对客户端 invoke 的返回
 *   type 6 = Ping           心跳
 *   type 7 = Close          关闭连接
 */

import { getToken, V8 } from './request.js'
import appConfig from '../config.js'

const RS = '\x1e' // Record Separator

class SignalRClient {
  constructor() {
    this.socketTask = null
    this.connected = false
    this.connecting = false
    // 事件处理器: eventName → Set<callback>
    this._handlers = {}
    this._invocationId = 0
    this._pendingCalls = {} // invocationId → { resolve, reject, timer }
    this._messageBuffer = ''
    this._heartbeatTimer = null
    this._reconnectTimer = null
    this._reconnectAttempts = 0
    this._maxReconnectAttempts = 5
    this._destroyed = false
    // 握手 Promise
    this._handshakeResolve = null
    this._handshakeReject = null
  }

  // ==================== 公开 API ====================

  /**
   * 注册服务端回调事件
   * 对应 web 端的 websocket.on('ReceiveXxx', callback)
   */
  on(eventName, callback) {
    if (!this._handlers[eventName]) {
      this._handlers[eventName] = new Set()
    }
    this._handlers[eventName].add(callback)
    return this
  }

  /**
   * 移除回调
   */
  off(eventName, callback) {
    if (!this._handlers[eventName]) return this
    if (callback) {
      this._handlers[eventName].delete(callback)
    } else {
      delete this._handlers[eventName]
    }
    return this
  }

  /**
   * 调用服务端方法（fire-and-forget，不等待返回）
   * 对应 web 端的 websocket.invoke('SendXxx', params)
   *
   * SignalR Hub 的大部分聊天方法都是 fire-and-forget：
   *   客户端 invoke('SendLastContacts', {...})
   *   服务端通过 on('ReceiveSendLastContacts', data) 回调
   */
  send(method, ...args) {
    if (!this.connected) {
      console.warn('[SignalR] send failed: not connected, method:', method)
      return
    }
    const msg = {
      type: 1,
      target: method,
      arguments: args
    }
    this._sendRaw(JSON.stringify(msg) + RS)
  }

  /**
   * 调用服务端方法并等待 Completion 返回
   * （仅用于有明确返回值的 Hub 方法）
   */
  invoke(method, ...args) {
    return new Promise((resolve, reject) => {
      if (!this.connected) {
        reject(new Error('Not connected'))
        return
      }

      const id = String(++this._invocationId)
      const timer = setTimeout(() => {
        if (this._pendingCalls[id]) {
          delete this._pendingCalls[id]
          reject(new Error(`Invoke timeout: ${method}`))
        }
      }, 30000)

      this._pendingCalls[id] = { resolve, reject, timer }

      const msg = {
        type: 1,
        invocationId: id,
        target: method,
        arguments: args
      }
      this._sendRaw(JSON.stringify(msg) + RS)
    })
  }

  /**
   * 连接到 SignalR Hub
   */
  async connect() {
    if (this.connected) return true
    // 已有一次 connect 正在进行中，则等待它完成，而不是直接返回 true
    // 否则调用方以为连接成功但 isConnected 还是 false，会进入死循环重试
    if (this.connecting && this._connectingPromise) return this._connectingPromise
    this._destroyed = false
    this._clearReconnect()

    const token = getToken()
    if (!token) {
      console.warn('[SignalR] connect failed: no token')
      return false
    }

    this.connecting = true
    const pending = this._doConnect(token)
    this._connectingPromise = pending
    try {
      return await pending
    } finally {
      if (this._connectingPromise === pending) this._connectingPromise = null
    }
  }

  async _doConnect(token) {
    let socket
    try {
      // 小程序只使用 WebSocket。直接升级后在同一节点完成 SignalR 握手，避免依赖协商节点的连接票据。
      const wsBase = appConfig.apiBase.replace(/\/+$/, '').replace(/^http/i, 'ws')
      const url = `${wsBase}/diy-websocket?OsClient=${encodeURIComponent(appConfig.osClient || '')}`
        + `&DeviceClientId=${encodeURIComponent(V8.getDid())}&access_token=${encodeURIComponent(token)}`
      socket = uni.connectSocket({ url, complete: () => {} })
      this.socketTask = socket
      await this._handshake(socket)
      if (socket !== this.socketTask || this._destroyed) return false
      this.connected = true
      this.connecting = false
      this._reconnectAttempts = 0
      this._startHeartbeat()

      console.log('[SignalR] Connected successfully')
      this._emit('_connected')
      return true

    } catch {
      // 关闭后的回调可能晚于下一次登录。旧连接不能清空新连接、重排计时器或记录含令牌的 URL。
      if (this._destroyed || (socket && socket !== this.socketTask)) return false
      this._closeSocket()
      this.connecting = false
      this._scheduleReconnect()
      return false
    }
  }

  /**
   * 断开连接
   */
  disconnect() {
    this._destroyed = true
    this._clearReconnect()
    this._closeSocket()
  }

  _closeSocket() {
    this._stopHeartbeat()
    this.connected = false
    this.connecting = false
    const socket = this.socketTask
    this.socketTask = null
    this._messageBuffer = ''
    this._handshakeReject?.(new Error('Disconnected'))
    try { socket?.close({ code: 1000 }) } catch {}

    // 失联后不能在新连接上等待或重新发送旧调用。
    for (const id of Object.keys(this._pendingCalls)) {
      const p = this._pendingCalls[id]
      clearTimeout(p.timer)
      try { p.reject(new Error('Disconnected')) } catch (e) {}
      delete this._pendingCalls[id]
    }
  }

  _connectionLost() {
    const wasConnected = this.connected
    this._closeSocket()
    this._scheduleReconnect()
    if (wasConnected) this._emit('_disconnected')
  }

  /**
   * 是否已连接
   */
  get isConnected() {
    return this.connected
  }

  /**
   * 销毁（不再重连）
   */
  destroy() {
    this.disconnect()
    this._handlers = {}
  }

  // ==================== 内部方法 ====================

  _handshake(socket) {
    return new Promise((resolve, reject) => {
      let timer
      const finish = (error) => {
        clearTimeout(timer)
        this._handshakeResolve = null
        this._handshakeReject = null
        if (error) reject(error)
        else resolve()
      }
      this._handshakeResolve = () => finish()
      this._handshakeReject = finish
      timer = setTimeout(() => finish(new Error('WebSocket connect timeout')), 15000)
      socket.onOpen(() => {
        if (this.socketTask !== socket) return
        clearTimeout(timer)
        timer = setTimeout(() => finish(new Error('Handshake timeout')), 10000)
        this._sendRaw(JSON.stringify({ protocol: 'json', version: 1 }) + RS)
      })

      socket.onMessage((res) => {
        if (this.socketTask === socket) this._onMessage(res.data)
      })

      const lost = () => {
        if (this.socketTask !== socket) return
        this._connectionLost()
      }
      socket.onError(lost)
      socket.onClose(lost)
    })
  }

  _sendRaw(data) {
    if (!this.socketTask) return
    if (!this.connected && !this._handshakeResolve) {
      // 既未连接、也不在握手阶段，避免向已关闭 socket 发送
      return
    }
    try {
      this.socketTask.send({ data })
    } catch (e) {
      console.error('[SignalR] send error:', e)
    }
  }

  _onMessage(data) {
    this._messageBuffer += data
    const parts = this._messageBuffer.split(RS)
    // 最后一段可能不完整，保留
    this._messageBuffer = parts.pop() || ''

    for (const part of parts) {
      if (!this.socketTask) return
      if (!part.trim()) continue
      try {
        const msg = JSON.parse(part)
        this._processMessage(msg)
      } catch (e) {
        // 可能是乱码或不完整 JSON
      }
    }
  }

  _processMessage(msg) {
    // 握手响应（没有 type 字段）
    if (msg.type === undefined || msg.type === null) {
      if (msg.error) {
        this._handshakeReject && this._handshakeReject(new Error(msg.error))
      } else {
        this._handshakeResolve && this._handshakeResolve()
      }
      return
    }

    switch (msg.type) {
      case 1: // Invocation（服务端调用客户端方法）
        this._handleInvocation(msg)
        break

      case 3: // Completion（invoke 的返回）
        this._handleCompletion(msg)
        break

      case 6: // Ping → 回复 Pong
        this._sendRaw(JSON.stringify({ type: 6 }) + RS)
        break

      case 7: // 服务端在滚动升级时可明确允许客户端换节点重连。
        if (msg.allowReconnect === true) this._connectionLost()
        else this.disconnect()
        break

      default:
        break
    }
  }

  _handleInvocation(msg) {
    const target = msg.target
    const args = msg.arguments || []
    const handlers = this._handlers[target]
    if (handlers) {
      for (const handler of handlers) {
        try {
          handler(...args)
        } catch (e) {
          console.error(`[SignalR] handler error for ${target}:`, e)
        }
      }
    }
  }

  _handleCompletion(msg) {
    const pending = this._pendingCalls[msg.invocationId]
    if (!pending) return

    clearTimeout(pending.timer)
    delete this._pendingCalls[msg.invocationId]

    if (msg.error) {
      pending.reject(new Error(msg.error))
    } else {
      pending.resolve(msg.result)
    }
  }

  _startHeartbeat() {
    this._stopHeartbeat()
    // 每 30 秒发送 Ping（SignalR 默认 keepAlive 15s，30s 心跳足以保活并减轻流量）
    this._heartbeatTimer = setInterval(() => {
      if (this.connected) {
        this._sendRaw(JSON.stringify({ type: 6 }) + RS)
      }
    }, 30000)
  }

  _stopHeartbeat() {
    if (this._heartbeatTimer) {
      clearInterval(this._heartbeatTimer)
      this._heartbeatTimer = null
    }
  }

  _scheduleReconnect() {
    if (this._destroyed) return
    this._clearReconnect()

    // Token 已失效（用户已登出）则不再重连
    if (!getToken()) {
      console.warn('[SignalR] Skip reconnect: no token')
      return
    }

    if (this._reconnectAttempts >= this._maxReconnectAttempts) {
      console.warn('[SignalR] Max reconnect attempts reached')
      this._emit('_reconnectFailed')
      return
    }

    const delay = Math.min(1000 * Math.pow(2, this._reconnectAttempts), 30000)
    this._reconnectAttempts++

    console.log(`[SignalR] Reconnect in ${delay}ms (attempt ${this._reconnectAttempts})`)
    this._reconnectTimer = setTimeout(() => {
      if (!this._destroyed && !this.connected && !this.connecting && getToken()) {
        this.connect()
      }
    }, delay)
  }

  _clearReconnect() {
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer)
      this._reconnectTimer = null
    }
  }

  _emit(eventName, ...args) {
    const handlers = this._handlers[eventName]
    if (handlers) {
      for (const handler of handlers) {
        try { handler(...args) } catch (e) {}
      }
    }
  }

}

// ==================== 单例管理 ====================
let _instance = null

/**
 * 获取全局 SignalR 客户端实例
 */
export function getSignalR() {
  if (!_instance) {
    _instance = new SignalRClient()
  }
  return _instance
}

/**
 * 连接 SignalR（如果已连接则复用）
 * Bug#12: 检查连接是否真正成功
 */
export async function connectSignalR() {
  const client = getSignalR()
  if (client.isConnected) return client
  const result = await client.connect()
  if (!result || !client.isConnected) {
    console.warn('[SignalR] connectSignalR: connection failed')
  }
  return client
}

/**
 * 断开并销毁 SignalR 连接
 */
export function disconnectSignalR() {
  if (_instance) {
    _instance.destroy()
    _instance = null
  }
}

export default SignalRClient
