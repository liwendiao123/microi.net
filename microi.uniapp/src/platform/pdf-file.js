// 与案例册采用相同文件协议；PDF 的业务内容和权限由接口引擎决定。
export async function openPdfFile(file, fallbackName = '导出文件') {
  const fileName = String(file?.FileName || `${fallbackName}.pdf`).replace(/[\\/:*?"<>|]/g, '_')
  const base64 = String(file?.FileByteBase64 || '').replace(/^data:application\/pdf;base64,/i, '')
  if (!base64 || !/^JVBER/i.test(base64)) throw new Error('PDF 文件内容无效')
  // #ifdef MP-WEIXIN
  const filePath = `${wx.env.USER_DATA_PATH}/${Date.now()}-${fileName}`
  await new Promise((resolve, reject) => wx.getFileSystemManager().writeFile({
    filePath, data: base64, encoding: 'base64', success: resolve,
    fail: error => reject(new Error(error.errMsg || 'PDF 保存失败'))
  }))
  await new Promise((resolve, reject) => uni.openDocument({
    filePath, fileType: 'pdf', showMenu: true, success: resolve,
    fail: error => reject(new Error(error.errMsg || 'PDF 打开失败'))
  }))
  return
  // #endif
  // #ifdef H5
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return
  // #endif
  throw new Error('当前平台暂不支持 PDF 文档分享')
}
