export function behaviorServiceState(capabilities, error = '') {
  if (error) return {value: '连接异常', detail: '打开服务设置查看原因', ready: false}
  if (capabilities?.behaviorModelConfigured === false)
    return {value: '未配置', detail: '节点尚未配置行为模型', ready: false}
  if (capabilities?.behaviorModelConfigured !== true)
    return {value: '待连接', detail: '等待检测识别服务', ready: false}
  return {value: '已配置', detail: '可提交复核；模型加载和结果以实际任务为准', ready: true}
}
