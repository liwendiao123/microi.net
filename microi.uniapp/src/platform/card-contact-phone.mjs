import { readPhoneBindings, detailDialNumber } from './detail-contact-phone.mjs'

export function readCardPhoneBindings(schema) { return readPhoneBindings(schema, 'MobileCard') }

const key = value => String(value || '').toLowerCase()
function definition(fields, name) {
  return fields.find(field => [field.Name, field.AsName].some(value => value && key(value) === key(name)))
}
function visible(field) {
  return field && field.visible !== false && field.Hidden !== true &&
    ![false, 0, '0', 'false'].includes(field.AppVisible)
}
function resolvedPairs(bindings, fields) {
  return bindings.map(binding => ({ binding, person: definition(fields, binding.PersonField), phone: definition(fields, binding.PhoneField) }))
    .filter(pair => visible(pair.person) && visible(pair.phone))
}

export function cardPhoneRequiredFields(bindings = [], fields = []) {
  // 只补充当前菜单授权元数据中存在且可见的字段；服务端仍执行最终字段权限。
  return [...new Set(resolvedPairs(bindings, fields).flatMap(({ person, phone }) => [person.Name, phone.Name]))]
}

export function composeCardPhoneLines(lines, bindings = [], row = {}, fields = []) {
  if (!bindings.length) return lines
  const contacts = new Map()
  const consumed = new Set()
  const lineFor = field => lines.find(line => [field.Name, field.AsName].some(name => name && key(line.field) === key(name)))
  resolvedPairs(bindings, fields).forEach(({ binding, person, phone }) => {
    const personLine = lineFor(person)
    const phoneLine = lineFor(phone)
    const phoneName = phone.AsName || phone.Name
    // 卡片必须已有人员行，且查询确实返回电话；不从人员档案另取原文。
    if (!personLine || !Object.prototype.hasOwnProperty.call(row, phoneName)) return
    const raw = row[phoneName]
    if (raw != null && !['string', 'number'].includes(typeof raw)) return
    // 优先保留原卡片格式化/脱敏结果，不能用 rawValue 还原掩码电话。
    const display = phoneLine?.value ?? row._CardDisplay?.[phoneName] ?? raw
    if (display != null && !['string', 'number'].includes(typeof display)) return
    const value = display == null ? '' : String(display).trim()
    const rawDial = detailDialNumber(raw)
    contacts.set(personLine, { value, label: phoneLine?.label || phone.Label || '联系电话', phoneField: phoneName,
      showNumber: binding.ShowNumber, dialNumber: binding.EnableDial && rawDial ? detailDialNumber(value) : '' })
    if (binding.HidePhoneRow && phoneLine) consumed.add(phoneLine)
  })
  if (!contacts.size) return lines
  return lines.filter(line => !consumed.has(line)).map(line => contacts.has(line) ? { ...line, contactPhone: contacts.get(line) } : line)
}
