// 头像字段保存的是持久对象路径；签名/预览 URL 只用于显示，不能反推或写回资料。
export function getAvatarUploadPath(value, depth = 0) {
  if (depth > 3 || value == null) return ''
  if (Array.isArray(value)) return getAvatarUploadPath(value[0], depth + 1)
  if (typeof value === 'object') {
    for (const key of ['Path', 'FilePathName', 'FilePath', 'FullPath']) {
      const path = getAvatarUploadPath(value[key], depth + 1)
      if (path) return path
    }
    return ''
  }
  if (typeof value !== 'string') return ''
  const path = value.trim()
  if (/^[\[{]/.test(path)) {
    try { return getAvatarUploadPath(JSON.parse(path), depth + 1) } catch { return '' }
  }
  if (!path || path.length > 255 || /[\u0000-\u001f\u007f\\:?#]/.test(path)
      || path.includes('..') || path.includes('//')) return ''
  return path
}
