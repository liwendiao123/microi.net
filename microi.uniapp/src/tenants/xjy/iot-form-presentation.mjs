// 快照缺失是设备尚未上报的业务状态，文案由租户提供，通用表单不硬编码业务表名。
export function iotFormPresentation(context = {}) {
  if (String(context.tableName || '').toLowerCase() !== 'diy_yuelong_device') return null
  return {
    emptyRecord: {
      title: '暂无物联网快照',
      message: '该设备尚未收到物联网数据，请稍后再查看。'
    }
  }
}

/** 仅整理已授权快照的呈现；原始值不截断，计量口径与风险说明集中保留，避免每张卡片重复堆说明。 */
export function iotSnapshotPresentation(snapshot = {}) {
  const notes = [], sections = []
  const labels = { '主机开关（参数上报）': '上报开关状态', '最近开关机确认': '最近开关机回执', '故障状态更新时间': '故障更新时间' }
  for (const section of snapshot.Sections || []) {
    if (section.Name === '计量与温度说明') {
      for (const item of section.Fields || []) notes.push({ Label: item.Label, Value: item.Value })
      continue
    }
    sections.push({ ...section, Fields: (section.Fields || []).map(item => {
      const result = { ...item, Label: labels[item.Label] || item.Label }
      // 未确认探头时只缩短标题，协议对应关系和零值含义仍可在集中说明中完整查看。
      const temperature = /^温度通道([123])（协议：(.+)）$/.exec(String(item.Label || ''))
      if (temperature) { result.Label = `温度通道${temperature[1]}`; notes.push({ Label: result.Label, Value: `协议：${temperature[2]}。${item.Note || '探头对应关系待确认。'}` }) }
      if (item.Metrics) {
        const m = item.Metrics, unit = m.Unit || ''
        result.Value = `累计 ${m.Used} ${unit}\n${m.Enabled && m.Threshold > 0 ? `提醒 ${m.Threshold} ${unit}` : '提醒未启用或阈值未设置'}${m.Remaining !== null && m.Remaining !== undefined ? `\n剩余约 ${m.Remaining} ${unit}` : ''}`
        result.Unit = ''
      }
      // 说明字段不是遥测值；从指标格移到说明区，仍完整保留服务端文案。
      return result
    }).filter(item => {
      if (['状态说明', '报警说明', '连接说明'].includes(item.Label) && item.Value !== '--' && item.Value) { notes.push({ Label: item.Label, Value: item.Value }); return false }
      return true
    }) })
  }
  // 外层详情页已有 IoT 分组，复用它承接整体折叠；内部只给各数据板块独立折叠。
  return { embeddedSnapshot: true, collapsibleSnapshotSections: true, snapshotSections: sections, snapshotNotes: notes }
}
