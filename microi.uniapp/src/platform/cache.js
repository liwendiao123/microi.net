const PREFIX = 'microi_uniapp_cache_v3:'
const memory = new Map()
const inflight = new Map()

function storageGet(key) {
  try {
    const value = uni.getStorageSync(PREFIX + key)
    if (!value) return null
    return typeof value === 'string' ? JSON.parse(value) : value
  } catch (error) {
    return null
  }
}

function storageSet(key, value, strict = false) {
  try { uni.setStorageSync(PREFIX + key, JSON.stringify(value)) } catch (error) { if (strict) throw error }
}

export function readCache(key, maxAge = 5 * 60 * 1000) {
  const item = memory.get(key) || storageGet(key)
  if (!item || !item.time) return null
  memory.set(key, item)
  return {
    data: item.data,
    stale: Date.now() - item.time > maxAge,
    age: Date.now() - item.time
  }
}

export function writeCache(key, data, options = {}) {
  const item = { time: Date.now(), data }
  // 草稿等用户输入必须先持久化成功，才能更新内存并向用户确认保存。
  storageSet(key, item, options.strict === true)
  memory.set(key, item)
  return data
}

export function removeCache(key, options = {}) {
  try { uni.removeStorageSync(PREFIX + key) } catch (error) { if (options.strict) throw error }
  memory.delete(key)
}

export function removeCachePrefix(prefix) {
  for (const key of memory.keys()) {
    if (key.startsWith(prefix)) memory.delete(key)
  }
  try {
    const info = uni.getStorageInfoSync()
    ;(info.keys || []).forEach((key) => {
      if (key.startsWith(PREFIX + prefix)) uni.removeStorageSync(key)
    })
  } catch (error) {}
}

// zhy：小程序代码包版本变化时只清理平台派生缓存，保留 Token、did、主题和业务草稿。
export function clearPlatformCache() {
  memory.clear()
  inflight.clear()
  try {
    const info = uni.getStorageInfoSync()
    ;(info.keys || []).forEach((key) => {
      if (key.startsWith(PREFIX)) uni.removeStorageSync(key)
    })
  } catch (error) {}
}

export function dedupeRequest(key, loader) {
  if (inflight.has(key)) return inflight.get(key)
  const task = Promise.resolve()
    .then(loader)
    .finally(() => inflight.delete(key))
  inflight.set(key, task)
  return task
}

export async function cachedRequest(key, loader, options = {}) {
  const maxAge = Number(options.maxAge ?? 5 * 60 * 1000)
  // 0 表示实时读取：跳过内存/持久缓存及失败时的旧值回退，包括同毫秒写入的缓存。
  // 正在进行的同键请求仍由 dedupeRequest 合并，避免重复网络请求。
  const cached = options.refresh || maxAge <= 0 ? null : readCache(key, maxAge)
  if (cached && !cached.stale) return { data: cached.data, fromCache: true, stale: false }
  try {
    const data = await dedupeRequest(key, loader)
    writeCache(key, data)
    return { data, fromCache: false, stale: false }
  } catch (error) {
    if (cached && options.allowStale !== false) return { data: cached.data, fromCache: true, stale: true, error }
    throw error
  }
}

export function readPageState(key, fallback = {}) {
  const cached = readCache(`page:${key}`, 30 * 24 * 60 * 60 * 1000)
  return cached ? cached.data : fallback
}

export function writePageState(key, value, options = {}) {
  return writeCache(`page:${key}`, value, options)
}

export default {
  readCache,
  writeCache,
  removeCache,
  removeCachePrefix,
  clearPlatformCache,
  dedupeRequest,
  cachedRequest,
  readPageState,
  writePageState
}
