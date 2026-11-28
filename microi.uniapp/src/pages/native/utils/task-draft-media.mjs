const mediaKinds = ['photos', 'videos']
const localSourcePattern = /^(?:wxfile:\/\/|file:\/\/|https?:\/\/(?:tmp|usr)\/)/i
const draftFilePattern = /^preview-[0-9a-z-]+\.[0-9a-z]{1,8}$/
let sequence = 0

export function taskDraftMediaStore(owner, taskId, runtime = typeof wx === 'undefined' ? null : wx) {
  if (!runtime?.env?.USER_DATA_PATH || typeof runtime.getFileSystemManager !== 'function') return null
  if (!owner || !taskId) throw new Error('当前账号无法保存附件草稿')

  const files = runtime.getFileSystemManager()
  const legacyScopePart = value => encodeURIComponent(value).replace(/\./g, '%2E')
  // 微信渲染层会将路径中的百分号转义再次解码。先转义下划线，保证不同账号与任务仍映射到独立目录。
  const scopePart = value => legacyScopePart(value).replace(/_/g, '_5F').replace(/%/g, '_')
  const directory = `${runtime.env.USER_DATA_PATH}/mci-task-draft-media-v2/${scopePart(owner)}/${scopePart(taskId)}`
  const legacyDirectory = `${runtime.env.USER_DATA_PATH}/mci-task-draft-media/${legacyScopePart(owner)}/${legacyScopePart(taskId)}`
  const filePath = (name, base = directory) => draftFilePattern.test(name || '') ? `${base}/${name}` : ''
  const call = (method, options) => new Promise((resolve, reject) => {
    files[method]({ ...options, success: resolve, fail: reject })
  })
  const exists = path => {
    if (!path) return false
    try { files.accessSync(path); return true } catch (error) { return false }
  }
  const ensureDirectory = async () => {
    if (!exists(directory)) await call('mkdir', { dirPath: directory, recursive: true })
  }
  const names = manifest => manifest?.owner === owner
    ? mediaKinds.flatMap(kind => (manifest[kind] || []).map(entry => entry.name))
    : []

  function remove(fileNames, directories = [directory]) {
    for (const name of new Set(fileNames)) {
      for (const base of directories) {
        const path = filePath(name, base)
        if (!exists(path)) continue
        try { files.unlinkSync(path) } catch (error) { /* 文件不可删时保留原样 */ }
      }
    }
  }

  async function restoreFile(name) {
    const path = filePath(name)
    if (exists(path)) return path
    const legacyPath = filePath(name, legacyDirectory)
    if (!exists(legacyPath)) return ''
    // 同一个文件名仍由草稿索引引用。迁移失败时保留旧副本，下次重进可以重试。
    try {
      await ensureDirectory()
      await call('rename', { oldPath: legacyPath, newPath: path })
    } catch (error) {
      return exists(path) ? path : legacyPath
    }
    return path
  }

  async function urls(manifest) {
    const previews = { photos: {}, videos: {} }
    if (manifest?.owner !== owner) return previews
    for (const kind of mediaKinds) {
      const entries = []
      for (const entry of manifest[kind] || []) {
        if (!entry.path) continue
        const path = await restoreFile(entry.name)
        if (path) entries.push([entry.path, path])
      }
      previews[kind] = Object.fromEntries(entries)
    }
    return previews
  }

  async function stage(previous, attachmentPaths, sources) {
    const manifest = { owner, photos: [], videos: [] }
    const created = []
    try {
      for (const kind of mediaKinds) {
        const old = previous?.owner === owner ? previous[kind] || [] : []
        const available = new Map((sources[kind] || []).map(item => [item.path, item]))
        for (const path of new Set(attachmentPaths[kind])) {
          const saved = old.find(entry => entry.path === path &&
            (exists(filePath(entry.name)) || exists(filePath(entry.name, legacyDirectory))))
          if (saved) {
            manifest[kind].push(saved)
            continue
          }
          const source = available.get(path)
          if (!source) continue
          if (!localSourcePattern.test(source.localPath)) throw new Error('附件临时文件不可用')
          if (created.length === 0) await ensureDirectory()
          const extension = /\.([0-9a-z]{1,8})$/i.exec(source.localPath)?.[1]?.toLowerCase()
            || (kind === 'videos' ? 'mp4' : 'jpg')
          const name = `preview-${Date.now().toString(36)}-${(++sequence).toString(36)}-${Math.random().toString(36).slice(2, 10)}.${extension}`
          created.push(name)
          await call('copyFile', { srcPath: source.localPath, destPath: filePath(name) })
          manifest[kind].push({ path, name })
        }
      }
    } catch (error) {
      remove(created)
      throw new Error('附件草稿保存失败，请检查小程序存储空间后重试')
    }
    // 草稿索引写入成功后才回收上一份文件，失败时撤销本次复制。
    return {
      manifest,
      rollback: () => remove(created),
      commit() {
        const keep = new Set(names(manifest))
        remove(names(previous).filter(name => !keep.has(name)), [directory, legacyDirectory])
      }
    }
  }

  return { owner, stage, urls, discard: manifest => remove(names(manifest), [directory, legacyDirectory]) }
}
