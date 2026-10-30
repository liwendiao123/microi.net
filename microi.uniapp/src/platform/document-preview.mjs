const DOCUMENT_TYPES = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'pdf'])

export function getDocumentFileType(item = {}) {
  // 审计代理 URL 和微信临时路径可能没有扩展名；类型取自附件元数据，不取签名参数。
  for (const value of [item.Name, item.name, item.Path, item.FilePathName, item.FilePath, item.url, item.Url]) {
    const name = String(value || '').split(/[?#]/)[0].split(/[\\/]/).pop()
    const extension = name?.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase()
    if (extension) return DOCUMENT_TYPES.has(extension) ? extension : ''
  }
  return ''
}

export function previewDocument(item, runtime) {
  const url = item?.url || item?.Url
  const fileType = getDocumentFileType(item)
  const fail = (title, error) => {
    const code = Number(error?.errCode)
    runtime.showToast({ title: `${title}${Number.isFinite(code) && code !== 0 ? `（${code}）` : ''}`, icon: 'none' })
    return false
  }
  if (!url) return Promise.resolve(fail('文件地址未就绪，请重新打开'))
  if (!fileType) return Promise.resolve(fail('该格式暂不支持文档预览'))
  return new Promise(resolve => {
    runtime.downloadFile({
      url,
      success: result => {
        if (result.statusCode !== 200 || !result.tempFilePath) return resolve(fail('文件下载失败，请重试'))
        // 显式 fileType 让无扩展名的下载缓存按原格式打开，避免原生预览器识别为未知文件。
        runtime.openDocument({
          filePath: result.tempFilePath, fileType, showMenu: true,
          success: () => resolve(true),
          fail: error => resolve(fail('文件预览失败', error))
        })
      },
      fail: error => resolve(fail('文件下载失败', error))
    })
  })
}
