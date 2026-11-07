import {supportsHelmetCandidate} from './helmet-candidate.js'

export function behaviorServiceState(capabilities, error = '', kind = '', edge = '', directDisplayReady = true) {
  if (error) return {value: '连接异常', detail: '打开服务设置查看原因', ready: false}
  const helmet = supportsHelmetCandidate(capabilities)
  if (helmet && edge === 'platform' && (kind === 'helmet' || !kind && capabilities?.behaviorModelConfigured !== true))
    return {value: '需直连', detail: '安全帽CPU候选需要已登记的HTTPS节点直连', ready: false}
  if (helmet && !directDisplayReady && (kind === 'helmet' || !kind && capabilities?.behaviorModelConfigured !== true))
    return {value: '需同步节点', detail: '当前来源需要对应的服务端原帧同步显示能力', ready: false}
  if (helmet && edge !== 'platform' && (kind === 'helmet' || !kind))
    return {value: kind ? 'CPU候选已就绪' : '安全帽候选已就绪', detail: '固定CPU模型只提供安全帽候选；未完成现场准确率验收', ready: true, candidateOnly: true}
  if (kind === 'helmet' && capabilities?.helmetCandidateReady === true)
    return {value: '候选未就绪', detail: '安全帽模型协议或固定摘要不匹配', ready: false}
  if (kind && Array.isArray(capabilities?.behaviorSupportedKinds) && !capabilities.behaviorSupportedKinds.includes(kind))
    return {value: '未配置', detail: kind === 'helmet' ? '当前行为模型不判断安全帽；需要独立安全帽CPU候选' : '当前行为模型不提供此候选能力', ready: false}
  if (helmet && capabilities?.behaviorModelConfigured === false && ['phoneUse','photographing'].includes(kind))
    return {value: '未配置', detail: kind === 'phoneUse' ? '安全帽模型不判断手机使用行为' : '安全帽模型不判断拍摄行为', ready: false}
  if (capabilities?.behaviorModelConfigured === false)
    return {value: '未配置', detail: '节点尚未配置行为模型', ready: false}
  if (capabilities?.behaviorModelConfigured !== true)
    return {value: '待连接', detail: '等待检测识别服务', ready: false}
  if (capabilities?.behaviorProfile === 'internvl3-1b-phone-candidate')
    return {value: '候选已配置', detail: '仅复核有独立手机证据的使用或拍摄候选；证据不足保持未知，结果以实际任务为准', ready: true, candidateOnly: true}
  return {value: '已配置', detail: '可提交复核；模型加载和结果以实际任务为准', ready: true}
}
