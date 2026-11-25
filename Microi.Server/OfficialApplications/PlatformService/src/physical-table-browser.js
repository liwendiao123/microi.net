export const isLoaded = row => row?.IsLoaded === true || Number(row?.IsLoaded) === 1
export const tableIdentity = (databaseId, name) => JSON.stringify([String(databaseId || '').trim().toLowerCase(), String(name || '').toLowerCase()])

export function filterPhysicalTables(rows, keyword, status = 'all') {
  const search = String(keyword || '').trim().toLowerCase()
  return rows.filter(row => (!search || `${row.Name} ${row.Description || ''}`.toLowerCase().includes(search))
    && (status === 'all' || (status === 'loaded' ? isLoaded(row) : !isLoaded(row))))
}

export function createPhysicalTableBrowser(run, state = {}) {
  Object.assign(state, {
    databases: [], databaseId: '', tables: [], selected: null, columns: [], imported: [],
    loadingDatabases: false, loadingTables: false, loadingColumns: false, saving: false,
    error: '', success: '', confirmed: false
  })
  let databaseGeneration = 0
  let columnGeneration = 0
  let disposed = false
  const read = async parameters => {
    const result = await run(parameters)
    if (Number(result?.Code) !== 1) throw new Error(result?.Msg || '操作未完成，请重试。')
    if (['Databases', 'Tables'].includes(parameters.Action) && !Array.isArray(result.Data))
      throw new Error('结构清单返回不完整，请刷新后重试。')
    if (parameters.Action === 'Columns' && (!Array.isArray(result.Data?.Columns)
      || String(result.Data?.Table?.Name || '').toLowerCase() !== String(parameters.Name).toLowerCase()))
      throw new Error('字段预览与所选物理表不一致，请重新读取。')
    if (parameters.Action === 'Load' && !result.Data?.Id)
      throw new Error('加载回执不完整，正在核对实际加载状态。')
    return result.Data
  }
  const model = {
    state,
    async initialize() {
      state.loadingDatabases = true
      state.error = ''
      try {
        const databases = await read({ Action: 'Databases' })
        if (disposed) return
        state.databases = databases
        if (!databases.some(row => String(row.Id || '') === state.databaseId)) state.databaseId = ''
        await model.selectDatabase(state.databaseId)
      } catch (error) { if (!disposed) state.error = error.message }
      finally { if (!disposed) state.loadingDatabases = false }
    },
    async selectDatabase(databaseId) {
      if (state.saving || disposed) return
      const generation = ++databaseGeneration
      ++columnGeneration
      state.databaseId = String(databaseId || '')
      state.tables = []
      state.selected = null
      state.columns = []
      state.loadingColumns = false
      state.confirmed = false
      state.error = ''
      state.success = ''
      state.loadingTables = true
      try {
        const tables = await read({ Action: 'Tables', DataBaseId: state.databaseId })
        if (!disposed && generation === databaseGeneration) state.tables = tables
      } catch (error) { if (!disposed && generation === databaseGeneration) state.error = error.message }
      finally { if (!disposed && generation === databaseGeneration) state.loadingTables = false }
    },
    async selectTable(table) {
      if (state.saving || disposed) return
      const generation = ++columnGeneration
      const databaseId = state.databaseId
      state.selected = table
      state.columns = []
      state.confirmed = false
      state.error = ''
      state.success = ''
      state.loadingColumns = true
      try {
        const preview = await read({ Action: 'Columns', DataBaseId: databaseId, Name: table.Name })
        if (disposed || generation !== columnGeneration) return
        state.selected = { ...table, ...preview.Table }
        state.columns = preview.Columns
      } catch (error) { if (!disposed && generation === columnGeneration) state.error = error.message }
      finally { if (!disposed && generation === columnGeneration) state.loadingColumns = false }
    },
    async loadSelected() {
      if (disposed || state.saving || state.loadingColumns || !state.selected || !state.columns.length || !state.confirmed || isLoaded(state.selected)) return
      const selected = state.selected
      const databaseId = state.databaseId
      state.saving = true
      state.error = ''
      state.success = ''
      let receipt
      try {
        receipt = await read({ Action: 'Load', DataBaseId: databaseId, Name: selected.Name, ConfirmTableName: selected.Name })
      } catch (error) {
        // 写响应丢失时只回读该库目录；结果未确认前不自动重放导入。
        try {
          const tables = await read({ Action: 'Tables', DataBaseId: databaseId })
          const loaded = tables.find(row => tableIdentity(databaseId, row.Name) === tableIdentity(databaseId, selected.Name) && isLoaded(row))
          if (loaded) receipt = { Id: loaded.FormId, Name: loaded.Name, DataBaseId: databaseId, AlreadyLoaded: true }
        } catch {}
        if (!receipt && !disposed) state.error = error.message
      } finally {
        if (!disposed) state.saving = false
      }
      if (!receipt || disposed) return
      state.selected = { ...selected, IsLoaded: true, FormId: receipt.Id }
      state.tables = state.tables.map(row => row.Name === selected.Name ? { ...row, IsLoaded: true, FormId: receipt.Id } : row)
      if (!state.imported.some(row => tableIdentity(row.DataBaseId, row.Name) === tableIdentity(databaseId, selected.Name)))
        state.imported.push({ Id: receipt.Id, Name: selected.Name, DataBaseId: databaseId })
      state.confirmed = false
      state.success = receipt.AlreadyLoaded ? '已确认该表已加载，现有表单配置保持不变。' : '加载成功，已创建表单与字段配置。'
      return receipt
    },
    dispose() { disposed = true; ++databaseGeneration; ++columnGeneration }
  }
  return model
}
