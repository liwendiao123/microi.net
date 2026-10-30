import { getAttachmentExtension, getLocalPreviewPath, previewDocument } from './document-preview.mjs'

const IMAGE_TYPES = new Set(['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp'])
const VIDEO_TYPES = new Set(['mp4', 'mov', 'm4v', 'webm', '3gp'])

export function previewAttachment(item, runtime, showVideo) {
  const fail = title => {
    runtime.showToast({ title, icon: 'none' })
    return Promise.resolve(false)
  }
  // 预览只消费本次选择的本地文件或已授权解析的 URL，不按 Path 拼私有文件地址。
  if (item?.uploadState && item.uploadState !== 'passed') return fail('文件处理中或未通过检测，暂不能预览')
  const reviewRequired = item?.ContentSecurityRequired === true || String(item?.ContentSecurityRequired).toLowerCase() === 'true'
  if ((reviewRequired || item?.ContentSecurityStatus) && item?.ContentSecurityStatus !== 'Passed') return fail('文件尚未通过安全检测')
  const url = getLocalPreviewPath(item) || item?.url || item?.Url
  if (!url) return fail('文件地址未就绪，请重新打开')
  const extension = getAttachmentExtension(item)
  if (VIDEO_TYPES.has(extension)) {
    // 使用组件内播放器，兼容微信与 H5，不把视频传给仅支持办公文档的 openDocument。
    if (typeof showVideo !== 'function') return fail('当前端暂不支持视频预览')
    showVideo(url)
    return Promise.resolve(true)
  }
  if (IMAGE_TYPES.has(extension)) {
    if (typeof runtime.previewImage !== 'function') return fail('当前端暂不支持图片预览')
    return new Promise(resolve => {
      try {
        runtime.previewImage({
          current: 0, urls: [url],
          success: () => resolve(true),
          fail: () => resolve(fail('图片预览失败，请重试'))
        })
      } catch (error) { resolve(fail('图片预览失败，请重试')) }
    })
  }
  return previewDocument(item, runtime)
}
