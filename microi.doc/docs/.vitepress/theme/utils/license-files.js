export const permanentLicenseExpiration = '9999-12-31T23:59:59Z'

export function canChoosePermanentLicense(capabilities) {
  return capabilities?.CanGenerate === true
    && ['Personal', 'Enterprise'].includes(capabilities.ProductType)
    && capabilities.LicenseExpirationDate === ''
}

export function formatLicenseExpiration(value) {
  return /^9999-12-31[ T]23:59:59(?:\.\d{1,7})?Z?$/.test(value) ? '永久有效' : value || '—'
}

export function toLicenseUtc(value) {
  if (!value) return null
  const parsed = new Date(value)
  if (!Number.isFinite(parsed.getTime())) throw new Error('授权日期格式无效。')
  return parsed.toISOString()
}

export function licenseRecordStatus(record, now = Date.now()) {
  if (Number(record.Revoked) === 1) return '已撤销'
  if (record.Status === 'Rejected') return '未通过'
  if (record.Status !== 'Issued') return '待审核'
  let value = String(record.ExpirationDate || '').trim().replace(' ', 'T')
  if (value && !/(Z|[+-]\d{2}:\d{2})$/i.test(value)) value += 'Z'
  const expiry = Date.parse(value)
  if (!Number.isFinite(expiry) || expiry <= now) return '已到期'
  return '已授权'
}

export function downloadLicenseContent(content, browser = globalThis) {
  if (typeof content !== 'string' || !content.trim()) throw new Error('授权文件内容为空，请刷新历史后重试。')
  const url = browser.URL.createObjectURL(new Blob([content], { type: 'application/octet-stream' }))
  const anchor = browser.document.createElement('a')
  anchor.href = url
  anchor.download = 'microi.net.lic'
  try {
    browser.document.body.appendChild(anchor)
    anchor.click()
  } finally {
    anchor.remove()
    browser.setTimeout(() => browser.URL.revokeObjectURL(url), 1000)
  }
}
