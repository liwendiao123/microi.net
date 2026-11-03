const FORMAT_ERROR = '浏览器未能解码视频，请重新连接录像。'
const NETWORK_ERROR = '视频分片暂未加载，请检查连接后重试。'
const aborted = () => new DOMException('媒体已切换', 'AbortError')

/** 短期中继票据只在同源、同租户、同媒体入口内轮换；不能替任意网关 URL 携带凭据。 */
export function createMediaTicketResolver(initial) {
  let current = new URL(initial)
  const original = new URL(initial)
  const compatible = next => next.origin === original.origin && next.pathname === original.pathname &&
    original.pathname.endsWith('/apiengine/platform-vision-edge-media') &&
    next.searchParams.get('OsClient') === original.searchParams.get('OsClient') &&
    /^[a-f0-9]{64}$/.test(next.searchParams.get('Ticket') || '') &&
    next.searchParams.get('Resource') === 'index.m3u8'
  return {
    update(value) { const next = new URL(value); if (!compatible(next)) return false; current = next; return true },
    resolve(value) {
      const next = new URL(value, original)
      if (compatible(current) && next.origin === original.origin && next.pathname === original.pathname &&
          next.searchParams.get('OsClient') === original.searchParams.get('OsClient') &&
          /^[a-f0-9]{64}$/.test(next.searchParams.get('Ticket') || '')) {
        next.searchParams.set('Ticket', current.searchParams.get('Ticket'))
      }
      return next.href
    }
  }
}

/** Edge 的原生 HLS “maybe”不保证能解析票据入口；优先使用已支持的 MSE，手机旧 Safari 才走原生。 */
export function createHlsPlayback(getVideo, loadHls, onError = (message = '') => {}, timers = {
  // Window 原生计时器不能以这个依赖容器作为 this；显式通过 globalThis 调用。
  setTimeout: (callback, delay) => globalThis.setTimeout(callback, delay),
  clearTimeout: handle => globalThis.clearTimeout(handle)
}) {
  let generation = 0, active = null
  function destroy() {
    generation++
    if (!active) return
    active.cancel?.(); active.player?.destroy(); active = null
  }
  async function attach(url, isCurrent = () => true) {
    destroy()
    const mine = generation, video = getVideo()
    const current = () => mine === generation && video === getVideo() && isCurrent()
    if (!video || !current()) throw aborted()
    let Hls
    try { Hls = await loadHls() } catch { if (!current()) throw aborted() }
    if (!current()) throw aborted()
    if (!Hls?.isSupported()) {
      if (!video.canPlayType('application/vnd.apple.mpegurl')) throw Error(FORMAT_ERROR)
      active = {native: true}; video.src = url
      return 'native'
    }
    const tickets = createMediaTicketResolver(url), BaseLoader = Hls.DefaultConfig.loader
    class TicketLoader extends BaseLoader {
      load(context, config, callbacks) {
        // 不重建 MediaSource、不清空已解码缓冲；之后的分片自动使用新票据。
        super.load({...context, url: tickets.resolve(context.url)}, config, callbacks)
      }
    }
    const player = new Hls({loader: TicketLoader, maxBufferLength: 24, maxMaxBufferLength: 48,
      backBufferLength: 12, maxBufferSize: 12 * 1024 * 1024, lowLatencyMode: false})
    active = {player, tickets, cancel: null}
    await new Promise((resolve, reject) => {
      let settled = false, terminal = false, networkRecoveries = 0, mediaRecoveries = 0
      const timeout = timers.setTimeout(() => finish(Error(NETWORK_ERROR)), 30000)
      function finish(error) {
        if (settled) return
        settled = true; timers.clearTimeout(timeout)
        if (active?.player === player) active.cancel = null
        error ? reject(error) : resolve()
      }
      active.cancel = () => finish(aborted())
      player.on(Hls.Events.MANIFEST_PARSED, () => { if (current()) finish(); else finish(aborted()) })
      player.on(Hls.Events.ERROR, (_, data) => {
        if (!current() || terminal || !data?.fatal) return
        // HLS 自带下载重试之外，仅允许各一次恢复；成功解析清单之后的错误也必须可见。
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveries++ < 1) {
          player.startLoad(Number.isFinite(video.currentTime) ? video.currentTime : -1); return
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries++ < 1) {
          player.recoverMediaError(); return
        }
        const error = Error(data.type === Hls.ErrorTypes.NETWORK_ERROR ? NETWORK_ERROR : FORMAT_ERROR)
        terminal = true; player.stopLoad()
        if (!settled) finish(error); else onError(error.message)
      })
      player.loadSource(url); player.attachMedia(video)
    }).catch(error => {
      if (current()) destroy()
      throw error
    })
    if (!current()) throw aborted()
    return 'mse'
  }
  return {attach, destroy,
    renew(url) { return !!active?.tickets?.update(url) },
    get mode() { return active?.player ? 'mse' : active?.native ? 'native' : null }
  }
}
