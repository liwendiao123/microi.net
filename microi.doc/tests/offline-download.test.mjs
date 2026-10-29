import test from 'node:test'
import assert from 'node:assert/strict'
import { selectOfflineDownload } from '../docs/.vitepress/theme/utils/offline-download.mjs'
const primaryUrl = 'https://api.example.test/download', probeUrl = 'https://nas.example.test/archive.zip', cdnUrl = 'https://cdn.example.test/archive.zip'
const args = { primaryUrl, probeUrl, cdnUrl }
test('NAS range probe cancels its body and returns the verified transfer URL', async () => {
  let cancelled = false
  const result = await selectOfflineDownload({ ...args, fetcher: async (url, options) => {
    assert.equal(url, probeUrl); assert.equal(options.headers.Range, 'bytes=0-0'); assert.equal(options.credentials, 'omit')
    return { ok: true, url: probeUrl, headers: new Headers({ 'content-type': 'application/zip' }), body: { cancel: async () => { cancelled = true } } }
  } })
  assert.deepEqual(result, { url: probeUrl, source: 'nas' }); assert.equal(cancelled, true)
})
test('client-side NAS failures and HTML error responses fall back to the same CDN asset', async () => {
  for (const fetcher of [async () => { throw new TypeError('network unavailable') }, async () => new Response('error', { status: 503 }), async () => new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } })]) {
    assert.deepEqual(await selectOfflineDownload({ ...args, fetcher }), { url: cdnUrl, source: 'cdn' })
  }
})
test('a stalled NAS has a bounded wait, even when fetch ignores cancellation', async () => {
  let signal
  const result = await selectOfflineDownload({ ...args, timeoutMs: 10, fetcher: async (_, options) => { signal = options.signal; return new Promise(() => {}) } })
  assert.deepEqual(result, { url: cdnUrl, source: 'cdn' }); assert.equal(signal.aborted, true)
})
test('unmount cancellation ends the probe and URLs cannot carry credentials or use HTTP', async () => {
  const controller = new AbortController()
  const pending = selectOfflineDownload({ ...args, signal: controller.signal, fetcher: async () => new Promise(() => {}) })
  controller.abort(); assert.equal((await pending).source, 'cdn')
  await assert.rejects(selectOfflineDownload({ ...args, cdnUrl: 'http://cdn.example.test/a.zip' }), /HTTPS/)
  await assert.rejects(selectOfflineDownload({ ...args, primaryUrl: 'https://user:secret@nas.example.test/a.zip' }), /HTTPS/)
})
