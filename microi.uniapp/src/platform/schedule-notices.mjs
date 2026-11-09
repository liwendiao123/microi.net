export function readScheduleNotices(rows) {
  const notices = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row?.Id) continue
    let payload = row.Payload
    if (typeof payload === 'string') {
      try { payload = JSON.parse(payload) } catch (error) { continue }
    }
    const kind = payload?.Data?.Kind || payload?.Kind
    if (kind !== 'ScheduleReminder' || notices.has(row.Id)) continue
    notices.set(row.Id, {
      id: row.Id,
      title: String(row.Title || '日程提醒'),
      content: String(row.MsgContent || row.Content || ''),
      createdAt: row.CreateTime,
      read: Number(row.IsRead) === 1
    })
  }
  return [...notices.values()]
}
