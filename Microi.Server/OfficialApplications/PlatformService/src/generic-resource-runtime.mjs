// Only the native signed state authorizes replicas. Directory projections are display-only.
export const genericResourceEngine = '/apiengine/mci-file-resource-runtime'
export const genericActions = ['RegisterPublicObject', 'EnablePublicObject', 'DisablePublicObject', 'ListPublicObjects']
export const pendingGenericWrites = new Map() // authenticated session only; never persisted or rendered
export const genericState = () => ({ busy: false, loaded: false, supported: false, capabilities: null, rows: [], error: '', notice: '', uncertain: false })
const messages = {
  GenericObjectNotRegistered: '资源尚未登记，请刷新状态。',
  UnsupportedOffloadArgument: '当前接口不接受这些参数，请核对应用版本。',
  UnknownOffloadAction: '当前后端尚未提供通用文件分流，请等待对应版本部署。',
  InvalidPublicObjectKey: '请填写公开对象路径，不含域名、签名参数、百分号或目录跳转。',
  PlatformAdminRequired: '需要当前租户的平台管理员权限。',
  InvalidResponse: '运行状态不完整，请刷新后重试。',
  ReadFailed: '运行状态读取失败，请刷新重试。',
  Unconfirmed: '提交结果尚未确认。请刷新核对，本会话会阻止重复提交。',
}
const rejectBeforeWrite = new Set(['UnsupportedOffloadArgument', 'UnknownOffloadAction', 'InvalidPublicObjectKey', 'PlatformAdminRequired'])
const fail = code => Object.assign(new Error(messages[code] || messages.ReadFailed), { code })
export function publicObjectKey(value) {
  const key = typeof value === 'string' ? value : ''
  if (!key.trim() || key.length > 1000 || /[\\%?#:\u0000-\u001f\u007f-\u009f]/.test(key) ||
      [...key].some(c => c.length === 1 && /[\ud800-\udfff]/.test(c)) || /\.map$/i.test(key) ||
      key.split('/').some(p => !p || p === '.' || p === '..' || /^(?:\.git|\.env|private|private-source|privatesource|source|_origin)$/i.test(p))) throw fail('InvalidPublicObjectKey')
  return key
}
export function genericCapabilities(data) {
  return data?.GenericPublicObjectsProtocol === 'GenericPublicResourceRoutes/1' && data?.WindowHours === 24 &&
    data?.PrivateRoutingSupported === false && data?.RuntimeRoutingEnabled === true &&
    Array.isArray(data.Actions) && genericActions.every(a => data.Actions.includes(a))
}
export function nativeRows(data) {
  if (!Array.isArray(data) || data.length > 1000) throw fail('InvalidResponse')
  const keys = new Set()
  return data.map(row => {
    if (!row || typeof row !== 'object' || typeof row.ObjectKey !== 'string' || typeof row.Enabled !== 'boolean' || typeof row.State !== 'string' || row.PrivateRoutingSupported !== false) throw fail('InvalidResponse')
    const key = publicObjectKey(row.ObjectKey)
    if (key !== row.ObjectKey || keys.has(key)) throw fail('InvalidResponse')
    keys.add(key)
    // Whitelist display data: URLs, credentials and unsigned projection fields never enter this view.
    const safe = Object.fromEntries(['ObjectKey', 'State', 'Enabled', 'SourceRevision', 'CopiedBytes', 'HealthValidUntilUtc', 'RetryAtUtc', 'UpdatedAtUtc', 'ProjectionPending', 'StagingCleanupPending', 'RevocationPending', 'RevocationState'].map(k => [k, row[k]]))
    safe.LastErrorCode = /^[A-Za-z0-9_]{1,100}$/.test(row.LastErrorCode || '') ? row.LastErrorCode : ''
    safe.Qualification = row.Qualification && typeof row.Qualification === 'object' ? Object.fromEntries(['WindowStartUtc', 'WindowEndUtc', 'ConfirmedBytesLowerBound'].map(k => [k, Number.isSafeInteger(row.Qualification[k]) ? row.Qualification[k] : null])) : null
    safe.PersistentPreference = row.OffloadPreference?.Mode === 'PersistentAfterVerifiedThreshold'
    safe.FirstQualifiedAtUtc = safe.PersistentPreference && Number.isSafeInteger(row.OffloadPreference.AdmittedAtUtc) ? row.OffloadPreference.AdmittedAtUtc : null
    return safe
  })
}
export function genericRowLabel(row, now = Date.now()) {
  if (row.RevocationPending === true) return '已停止新分流，旧副本撤权待确认'
  if (row.Enabled === false) return '已暂停分流'
  if (row.State === 'Ready' && Number(row.HealthValidUntilUtc) * 1000 > now) return 'NAS 副本校验通过，允许分流'
  if (row.State === 'Ready') return '等待 NAS 健康复核，暂不允许新分流'
  if (row.State === 'AwaitingTraffic') return '等待完整日流量达到阈值'
  if (['Copying', 'CopyPending', 'Preparing'].includes(row.State)) return '正在复制与校验'
  return '等待处理或重试，暂不允许新分流'
}
export function genericFailure(code) {
  return ({ GenericSourceOutsideBoundedPublicScope: '文件不满足公开权限、类型或当前复制大小限制。', GenericCommittedDependencyManifestRequired: '脚本需要当前版本的完整依赖清单。', BackupStorageProbeFailed: '请检查 SaaS 引擎中的 MinIO 配置。', GenericProjectionUnavailable: '目录显示同步待重试，不影响可信状态判断。' })[code] || '校验尚未通过，请核对源文件权限、依赖清单及 NAS 健康。'
}
export function createGenericRuntime(call, state = genericState(), ledger = new Map(), timeoutMs = 25000) {
  let generation = 0, scope = '', disposed = false
  const current = (g, s) => !disposed && generation === g && scope === s
  async function request(payload) {
    let timer
    try {
      let result = await Promise.race([Promise.resolve(call(payload)), new Promise((_, reject) => { timer = setTimeout(() => reject(fail('ReadFailed')), timeoutMs) })])
      if (typeof result === 'string') result = JSON.parse(result)
      if (result?.Code !== 1) throw fail(typeof result?.Msg === 'string' ? result.Msg : 'InvalidResponse')
      return result.Data
    } finally { clearTimeout(timer) }
  }
  function confirm(s, rows, pending) {
    if (!pending || ledger.get(s) !== pending) return false
    const row = rows.find(r => r.ObjectKey === pending.ObjectKey)
    if (!row || (pending.Action === 'EnablePublicObject' && row.Enabled !== true) || (pending.Action === 'DisablePublicObject' && row.Enabled !== false)) return false
    ledger.delete(s)
    state.uncertain = false
    state.notice = pending.Action === 'RegisterPublicObject' ? '已回读到登记记录；达到阈值并完成副本校验后才允许分流。' : pending.Action === 'DisablePublicObject' ? genericRowLabel(row) : '已回读到恢复指令；实际分流以副本与健康状态为准。'
    return true
  }
  async function refresh() {
    if (!scope || disposed || state.busy) return false
    const g = generation, s = scope, pending = ledger.get(scope)
    state.busy = true; state.error = ''; state.notice = ''
    try {
      const capabilities = await request({ Action: 'Capabilities' })
      if (!current(g, s)) return false
      state.supported = genericCapabilities(capabilities); state.capabilities = capabilities
      if (!state.supported) { state.rows = []; state.loaded = true; return false }
      const rows = nativeRows(await request({ Action: 'ListPublicObjects' }))
      if (!current(g, s)) return false
      state.rows = rows; state.loaded = true
      confirm(s, rows, pending)
      state.uncertain = ledger.has(s)
      if (state.uncertain) state.error = messages.Unconfirmed
      return true
    } catch { if (current(g, s)) state.error = messages.ReadFailed; return false }
    finally { if (current(g, s)) state.busy = false }
  }
  async function mutate(Action, value) {
    if (!scope || disposed || state.busy || !state.supported || !state.loaded || ledger.has(scope) || !genericActions.slice(0, 3).includes(Action)) return false
    let ObjectKey
    try { ObjectKey = publicObjectKey(value) } catch (e) { state.error = e.message; return false }
    const g = generation, s = scope, payload = { Action, ObjectKey }
    state.busy = true; state.error = ''; state.notice = ''; state.uncertain = true
    ledger.set(s, payload) // write-ahead: survives unmount and a timeout, scoped to this exact session
    try { await request(payload) }
    catch (e) {
      if (rejectBeforeWrite.has(e.code)) {
        if (ledger.get(s) === payload) ledger.delete(s)
        if (current(g, s)) { state.uncertain = ledger.has(s); state.error = e.message; state.busy = false }
        return false
      }
      // Unknown result is reconciled by a read, never by replaying the mutation.
    }
    if (!current(g, s)) return false
    try {
      const rows = nativeRows(await request({ Action: 'ListPublicObjects' }))
      if (!current(g, s)) return false
      state.rows = rows
      if (confirm(s, rows, payload)) return true
    } catch { /* Leave the pending intent intact. */ }
    finally { if (current(g, s)) state.busy = false }
    if (current(g, s)) state.error = messages.Unconfirmed
    return false
  }
  return {
    refresh, mutate,
    reset(identity) { generation++; scope = identity; Object.assign(state, genericState(), { uncertain: ledger.has(identity) }) },
    dispose() { generation++; scope = ''; disposed = true; Object.assign(state, genericState()) },
  }
}
