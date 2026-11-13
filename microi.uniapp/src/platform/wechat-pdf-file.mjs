const EXPORT_FILE = /^microi-pdf-export-\d+-\d+-[^\\/]+\.pdf$/i
const SPACE_ERROR = /maximum size.*(?:storage|file).*limit|storage.*limit.*exceed|saved file size limit|no space|ENOSPC/i
const MISSING_FILE = /no such file|not exist|ENOENT/i

export function pdfFileName(value) {
  const name = String(value || '导出文件.pdf').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
  return /\.pdf$/i.test(name) ? name : `${name}.pdf`
}

export function createWechatPdfOpener({ fileSystem, userDataPath, openDocument, now = Date.now }) {
  const directory = String(userDataPath).replace(/\/+$/, '')
  let queue = Promise.resolve(), currentFile = '', sequence = 0
  const call = (method, params) => new Promise((resolve, reject) => {
    fileSystem[method]({ ...params, success: resolve, fail: reject })
  })
  const message = error => error?.errMsg || error?.message || '未知错误'
  async function remove(filePath) {
    try { await call('unlink', { filePath }); return 1 }
    catch (error) { if (MISSING_FILE.test(message(error))) return 0; throw error }
  }
  async function clean(legacyName = '') {
    const result = await call('readdir', { dirPath: directory })
    const reportName = name => name.replace(/_\d{8}(?=\.pdf$)/i, '')
    let removed = 0
    for (const name of result.files || []) {
      // 只回收本模块命名空间；旧版仅在额度不足时回收同一报告（含旧日期），不能扫空用户文件目录。
      if (/[\\/]/.test(name)) continue
      const legacy = legacyName && /^\d{13}-/.test(name) && reportName(name.slice(14)) === reportName(legacyName)
      if (!EXPORT_FILE.test(name) && !legacy) continue
      const filePath = `${directory}/${name}`
      if (filePath !== currentFile) removed += await remove(filePath)
    }
    return removed
  }
  async function discard(filePath) {
    try { await remove(filePath) }
    catch (error) { /* 保留原始写入/预览错误；残留文件下次导出前必须清理成功才允许继续写入。 */ }
  }
  async function open(base64, rawName) {
    const name = pdfFileName(rawName)
    try { await clean() }
    catch (error) { throw new Error(`清理导出缓存失败：${message(error)}`) }
    const filePath = `${directory}/microi-pdf-export-${now()}-${++sequence}-${name}`
    const write = () => call('writeFile', { filePath, data: base64, encoding: 'base64' })
    try {
      try { await write() }
      catch (error) {
        await discard(filePath)
        if (!SPACE_ERROR.test(message(error))) throw error
        // 不重新请求服务端生成 PDF；只有确实回收了旧导出才用原内容重写一次。
        if (!await clean(name)) throw error
        await write()
      }
      await new Promise((resolve, reject) => openDocument({ filePath, fileType:'pdf', showMenu:true, success:resolve, fail:reject }))
    } catch (error) {
      await discard(filePath)
      if (SPACE_ERROR.test(message(error))) throw new Error('小程序本地文件空间不足，请清理文件缓存后重试')
      throw new Error(message(error))
    }
    // openDocument 成功只表示预览已打开；当前文件要留给分享菜单，下一份打开成功后再替换。
    currentFile = filePath
    try { await clean() }
    catch (error) { /* 预览已成功；下次导出前会再次清理，失败则阻止新增文件，避免持续积累。 */ }
  }
  return (base64, name) => {
    const task = queue.then(() => open(base64, name))
    queue = task.catch(() => {}) // 单次失败不能阻断后续导出；跨页面共用队列避免清理正在写入的文件。
    return task
  }
}
