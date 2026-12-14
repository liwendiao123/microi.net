export const paymentFields = { amount: 'ShouhouFY', expectedPaymentDate: 'YujiSKSJ', invoiceDate: 'KaipiaoSJ', paymentReceivedDate: 'ShoukuanDZSJ', result: 'Jieguo', photos: 'JieguoTP', videos: 'ShipinSC' }

export function paymentValues(form) {
  return Object.fromEntries(Object.entries(paymentFields).map(([key, field]) => [field, String(form[key] ?? (['photos', 'videos'].includes(key) ? '[]' : ''))]))
}

export function paymentForm(form, values) {
  const next = { ...form }
  Object.entries(paymentFields).forEach(([key, field]) => { if (Object.hasOwn(values || {}, field)) next[key] = String(values[field] ?? '') })
  return next
}

export function paymentRequestId() {
  return `payment-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
}
