export function behaviorServiceState(capabilities, error = '') {
  if (capabilities?.behaviorModelConfigured === false)
    return {value: '未配置', detail: '尚未连接行为模型', ready: false}
  if (error) return {value: '连接异常', detail: '打开服务设置查看原因', ready: false}
  if (capabilities?.behaviorModelConfigured !== true)
    return {value: '待连接', detail: '等待检测识别服务', ready: false}
  return {value: '模型已连接', detail: '识别效果需按现场验收', ready: true}
}
