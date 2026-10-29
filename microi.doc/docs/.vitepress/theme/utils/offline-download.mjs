/** Probe only a bounded range; leave the actual archive transfer to the browser. */
export async function selectOfflineDownload({ primaryUrl, cdnUrl, probeUrl = primaryUrl, fetcher = globalThis.fetch, timeoutMs = 4500, signal }) {
  const secure = value => {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('下载地址必须使用 HTTPS')
    return url.href
  }
  const primary = secure(primaryUrl), cdn = secure(cdnUrl), probe = secure(probeUrl)
  const controller = new AbortController()
  let timer, stop
  const cancelled = new Promise(resolve => {
    stop = () => { controller.abort(); resolve(null) }
    timer = setTimeout(stop, timeoutMs)
    signal?.addEventListener('abort', stop, { once: true })
    if (signal?.aborted) stop()
  })
  try {
    const request = Promise.resolve().then(() => fetcher(probe, {
      method: 'GET', headers: { Range: 'bytes=0-0' }, redirect: 'follow',
      cache: 'no-store', credentials: 'omit', signal: controller.signal
    })).then(response => {
      const type = response.headers.get('content-type') || ''
      const usable = response.ok && /^(application\/(?:zip|x-zip-compressed|octet-stream))(?:;|$)/i.test(type)
      // Even a server that ignores Range must never fill memory with the ZIP.
      response.body?.cancel().catch(() => {})
      const url = usable ? secure(response.url || primary) : null
      return url ? { url, source: new URL(url).origin === new URL(cdn).origin ? 'cdn' : 'nas' } : null
    }).catch(() => null)
    return await Promise.race([request, cancelled]) || { url: cdn, source: 'cdn' }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
    controller.abort()
  }
}
