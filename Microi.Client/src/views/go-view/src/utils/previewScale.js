/** 按实际宿主内容区缩放，不把侧栏/导航占用的空间计入画布。 */
export function calculatePreviewScale(mode, width, height, hostWidth, hostHeight) {
  const sx = Math.max(1, hostWidth) / Math.max(1, width)
  const sy = Math.max(1, hostHeight) / Math.max(1, height)
  const ratio = mode === 'scrollY' ? sx : mode === 'scrollX' ? sy : Math.min(sx, sy)
  return mode === 'full' ? { width: sx, height: sy } : { width: ratio, height: ratio }
}
