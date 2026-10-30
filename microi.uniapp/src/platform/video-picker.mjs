export function isWeChatDevtools(weixinRuntime) {
  if (!weixinRuntime) return false
  // 只信任微信运行时的平台标识；模拟器显示的 iPhone 型号不能用来判断真机。
  for (const method of ['getDeviceInfo', 'getSystemInfoSync']) {
    if (typeof weixinRuntime[method] !== 'function') continue
    try {
      const platform = weixinRuntime[method]()?.platform
      if (platform) return platform === 'devtools'
    } catch (_) {
      // 新接口不可用时兼容旧基础库；环境仍不明则保留原生媒体入口。
    }
  }
  return false
}

function isVideoFile(file, path) {
  const type = String(file.type || file.fileType || '').toLowerCase()
  if (type === 'video' || type.startsWith('video/')) return true
  if (type && type !== 'file') return false
  return /\.(mp4|mov|m4v|webm|ogv|ogg|avi|wmv|mkv|3gp|3g2|mpeg|mpg|ts|mts|m2ts|flv)$/i.test(String(file.name || path))
}

export function chooseUploadVideo(runtime, weixinRuntime, onSelected) {
  const devtools = isWeChatDevtools(weixinRuntime)
  const fail = (error = {}) => {
    const errMsg = String(error.errMsg || error.message || error || '')
    if (/cancel/i.test(errMsg)) return
    // 保留真实选择错误，避免把解码、文件读取等失败全部误报成权限不足。
    console.warn('[MciMediaUploader] 视频选择失败', { errMsg, errCode: error.errCode })
    const denied = !devtools && /auth deny|authorize denied|permission denied|拒绝授权/i.test(errMsg)
    runtime.showToast({ title: denied ? '未获相册或相机权限，请授权后重试' : '视频选择失败，请重试', icon: 'none' })
  }

  if (devtools) {
    // 微信开发者工具的 chooseVideo/chooseMedia 会先解析视频，可能报 [object Event]。
    // 文件入口只在已确认的微信模拟器启用；真机取消或拒绝授权绝不回退聊天文件。
    if (typeof runtime.chooseMessageFile !== 'function') {
      runtime.showToast({ title: '当前开发者工具不支持视频文件选择，请更新后重试', icon: 'none' })
      return
    }
    return runtime.chooseMessageFile({
      count: 1,
      type: 'video',
      success: (result) => {
        const file = result.tempFiles?.[0]
        const path = file && (file.path || file.tempFilePath)
        if (!path || file.error) {
          fail({ errMsg: file?.error || '未取得视频文件，请重新选择' })
          return
        }
        // 部分工具的系统文件窗口不执行类型筛选，选错图片时不能进入视频上传。
        // 这里仅作体验校验，服务端继续执行原有文件和字段权限校验。
        if (!isVideoFile(file, path)) {
          runtime.showToast({ title: '请选择视频文件', icon: 'none' })
          return
        }
        onSelected([{ tempFilePath: path, size: file.size, name: file.name }])
      },
      fail
    })
  }

  if (typeof runtime.chooseVideo !== 'function') {
    runtime.showToast({ title: '当前端暂不支持视频选择', icon: 'none' })
    return
  }
  return runtime.chooseVideo({
    sourceType: ['album', 'camera'],
    compressed: true,
    success: (result) => onSelected([{ tempFilePath: result.tempFilePath, size: result.size, name: result.name, tempFile: result.tempFile }]),
    fail
  })
}
