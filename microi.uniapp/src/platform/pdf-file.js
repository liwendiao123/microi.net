import { createWechatPdfOpener, pdfFileName } from './wechat-pdf-file.mjs'

// #ifdef MP-WEIXIN
let wechatPdfOpener
// #endif

// 与案例册采用相同文件协议；PDF 的业务内容和权限由接口引擎决定。
export async function openPdfFile(file, fallbackName = '导出文件') {
  const fileName = pdfFileName(file?.FileName || `${fallbackName}.pdf`)
  const base64 = String(file?.FileByteBase64 || '').replace(/^data:application\/pdf;base64,/i, '')
  if (!base64 || !/^JVBER/i.test(base64)) throw new Error('PDF 文件内容无效')
  // #ifdef MP-WEIXIN
  if (!wechatPdfOpener) wechatPdfOpener = createWechatPdfOpener({
    fileSystem: wx.getFileSystemManager(), userDataPath: wx.env.USER_DATA_PATH,
    openDocument: options => uni.openDocument(options)
  })
  await wechatPdfOpener(base64, fileName)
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
