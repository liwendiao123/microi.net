/** 长标识和说明独占整行；已有多行结构（如滤芯计量）可在双列内完整换行，不裁掉真实数据。 */
export function isWideSnapshotMetric(item = {}) {
  const value = String(item.Value ?? ''), label = String(item.Label || '')
  return value.split('\n').some(line => line.length > 22) || label.length > 16
}
