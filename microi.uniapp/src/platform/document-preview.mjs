const DOCUMENT_TYPES = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'pdf'])

export function getAttachmentExtension(item = {}) {
  item = item || {}
  // 审计代理 URL 和微信临时路径可能没有扩展名；类型取自附件元数据，不取签名参数。
  for (const value of [item.Name, item.FileName, item.name, item.Path, item.FilePathName, item.FilePath, item.FullPath, item.url, item.Url]) {
    const name = String(value || '').split(/[?#]/)[0].split(/[\\/]/).pop()
    const extension = name?.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase()
    if (extension) return extension
  }
  return ''
}

export function getDocumentFileType(item = {}) {
  const extension = getAttachmentExtension(item)
  return DOCUMENT_TYPES.has(extension) ? extension : ''
}

export function getLocalPreviewPath(item = {}) {
  item = item || {}
  // 微信真机和开发者工具的临时文件都属于本地文件；不能把它们重新交给 downloadFile。
  return [item.localPath, item.url, item.Url].find(value =>
    /^(?:wxfile:\/\/|file:\/\/|https?:\/\/(?:tmp|usr)\/|\/(?:tmp|var|storage)\/|_doc\/)/i.test(String(value || ''))
  ) || ''
}

export function previewDocument(item, runtime) {
  const localPath = getLocalPreviewPath(item)
  const url = localPath || item?.url || item?.Url
  const fileType = getDocumentFileType(item)
  const fail = (title, error) => {
    const code = Number(error?.errCode)
    runtime.showToast({ title: `${title}${Number.isFinite(code) && code !== 0 ? `（${code}）` : ''}`, icon: 'none' })
    return false
  }
  if (!url) return Promise.resolve(fail('文件地址未就绪，请重新打开'))
  if (!fileType) return Promise.resolve(fail('该格式暂不支持文档预览'))
  if (typeof runtime.openDocument !== 'function') return Promise.resolve(fail('当前端暂不支持文档预览'))
  return new Promise(resolve => {
    const open = filePath => {
      // 显式 fileType 让无扩展名的本地/下载缓存按原格式打开。
      try {
        runtime.openDocument({
          filePath, fileType, showMenu: true,
          success: () => resolve(true),
          fail: error => resolve(fail('文件预览失败', error))
        })
      } catch (error) { resolve(fail('文件预览失败', error)) }
    }
    if (localPath) return open(localPath)
    if (typeof runtime.downloadFile !== 'function') return resolve(fail('当前端暂不支持文件下载'))
    try {
      runtime.downloadFile({
        url,
        success: result => {
          if (result.statusCode !== 200 || !result.tempFilePath) return resolve(fail('文件下载失败，请重试'))
          open(result.tempFilePath)
        },
        fail: error => resolve(fail('文件下载失败', error))
      })
    } catch (error) { resolve(fail('文件下载失败', error)) }
  })
}
