import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { buildBusinessModelManifest, buildBusinessModelStorePackage } from './build-business-model-manifest.mjs'

const script = new Function('V8', 'DateNow', readFileSync(new URL('./platform-business-model.js', import.meta.url), 'utf8'))
const sourceTable = 'diy_work_order'
const authorized = { Id: 'viewer', Level: 1, RoleIds: ['operations'] }
const operator = { Id: 'admin', Name: '管理员', Level: 9999 }
const hash = value => createHash('sha256').update(value).digest('hex')
const body = {
  name: '生产入库',
  objects: [{
    key: 'work-order', name: '工单', tableId: 'table-order', primaryKey: 'id',
    attributes: [{ key: 'id', name: '主键', field: 'Id' }, { key: 'status', name: '状态', field: 'Status' }],
  }],
  relations: [],
  metrics: [{ key: 'pending', name: '待入库工单数', entity: 'work-order', description: '按工单去重', engineKey: 'biz-metrics', roles: ['operations'], aliases: ['待入库'] }],
  actions: [{ key: 'review', name: '提交复核', entity: 'work-order', description: '提交复核申请', engineKey: 'biz-review', roles: ['reviewers'] }],
}

function harness() {
  const records = {
    mic_business_model: [],
    mic_business_model_version: [],
    mic_business_lineage_snapshot: [],
    diy_table: [{ Id: 'table-order', Name: sourceTable, Description: '工单' }],
    diy_field: [
      { Id: 'field-id', TableId: 'table-order', Name: 'Id', Label: '主键', Type: 'varchar(36)' },
      { Id: 'field-status', TableId: 'table-order', Name: 'Status', Label: '状态', Type: 'int' },
    ],
    sys_apiengine: ['biz-metrics', 'biz-review'].map(key => ({ Id: key, ApiEngineKey: key, IsEnable: 1, ApiV8Code: 'return { Code: 1 };' })),
    sys_business_blueprint: [],
    sys_datasource: [{ Id: 'datasource-orders', DataSourceKey: 'pending_orders', SqlDataSource: `select Id from ${sourceTable}` }],
    wf_node: [{ Id: 'node-review', NodeName: '审批', EndV8Server: 'V8.ApiEngine.Run("biz-review", {});' }],
  }
  let next = 0
  let rejectVersionWrite = false
  let simulateFenceRace = false
  const call = (Action, args = {}, identity = operator, OsClient = 'facility') => {
    const staged = structuredClone(records)
    const V8 = {
      CurrentUser: identity, OsClient,
      Param: { Action, ModelKey: 'production', ...args },
      EncryptHelper: { Sha256Hex: hash },
      Method: { NewGuid: () => `token-${++next}` },
      DbTrans: {
        FromSql(statement) {
          const table = /(?:FROM|UPDATE) (\w+)/i.exec(statement)?.[1]
          assert.ok(staged[table], statement)
          const params = {}
          const api = {
            AddInParameter(name, value) { params[name.slice(1)] = value; return api },
            First() {
              return staged[table].find(row => row.Id === (params.version || params.id) &&
                (row.TenantKey || row.OsClient)?.toLowerCase() === params.tenant &&
                (!params.version || row.ModelId === params.id))
            },
            ExecuteNonQuery() {
              if (simulateFenceRace) return 0
              const candidate = staged[table].find(row => row.Id === params.id && row.TenantKey === params.tenant && row.IsDeleted === 0)
              if (!candidate || candidate.HeadToken !== params.expected) return 0
              candidate.HeadToken = params.token
              if (params.draft) Object.assign(candidate, { Title: params.title, DraftBody: params.draft })
              if (params.version) candidate.PublishedId = params.version
              return 1
            },
          }
          return api
        },
      },
      FormEngine: {
        GetTableData(table, query) {
          assert.ok(staged[table], table)
          const rows = staged[table].filter(record => query._Where.every(condition => {
            const [field, comparator, value] = condition[0] === 'AND' ? condition.slice(1) : condition
            if (comparator === '<>') return value == null ? record[field] != null : record[field] !== value
            if (comparator === '>') return String(record[field]) > String(value)
            if (comparator.toLowerCase() === 'like') return String(record[field]).includes(value)
            if (comparator.toLowerCase() === 'in') return value.includes(record[field])
            return record[field] === value
          })).sort((left, right) => String(left.Id).localeCompare(String(right.Id)))
          return { Code: 1, Data: rows.slice(0, query._PageSize) }
        },
        AddFormData(table, row) {
          if (staged[table].some(existing => existing.Id === row.Id) ||
            (table === 'mic_business_model_version' && rejectVersionWrite)) return { Code: 0 }
          staged[table].push({ ...row, CreateTime: '2026-11-21 12:00:00', UserName: identity.Name, IsDeleted: 0 })
          return { Code: 1 }
        },
      },
    }
    const response = script(V8, () => '2026-11-21 12:00:00')
    if (response.Code === 1) Object.assign(records, staged)
    return response
  }
  const create = (model = body) => call('SaveDraft', { Body: JSON.stringify(model) }).Data.HeadToken
  return {
    records, call, create,
    failVersion: () => { rejectVersionWrite = true },
    simulateFenceRace: () => { simulateFenceRace = true },
  }
}

test('maintains isolated draft and immutable publish, history, idempotent republish and rollback', () => {
  const { call, create, records } = harness()
  const draft = create()
  const first = call('Publish', { ExpectedHeadToken: draft }).Data
  assert.equal(call('Publish', { ExpectedHeadToken: first.HeadToken }).Data.PublishedId, first.PublishedId)
  assert.equal(records.mic_business_model_version.length, 1)
  const next = call('SaveDraft', { ExpectedHeadToken: first.HeadToken, Body: JSON.stringify({ ...body, name: '生产订单' }) }).Data
  assert.equal(call('Publish', { ExpectedHeadToken: first.HeadToken }).ErrorCode, 'CONFLICT')
  const latest = call('Publish', { ExpectedHeadToken: next.HeadToken }).Data
  const rollback = call('Rollback', { ExpectedHeadToken: latest.HeadToken, VersionId: first.PublishedId })
  assert.equal(rollback.Code, 1)
  assert.notEqual(rollback.Data.PublishedId, first.PublishedId)
  const restored = records.mic_business_model_version.find(row => row.Id === rollback.Data.PublishedId)
  assert.equal(restored.ParentVersionId, latest.PublishedId)
  assert.equal(restored.RestoredFromId, first.PublishedId)
  assert.equal(call('Get', {}, operator, 'another').Data, null)
  assert.equal(JSON.parse(call('Get').Data.DraftBody).name, '生产订单')
})

test('exposes a published analysis metric only to its tenant and role', () => {
  const { call, create, records } = harness()
  records.diy_field.push({ Id: 'field-date', TableId: 'table-order', Name: 'CreateTime', Label: '创建时间', Type: 'datetime' })
  records.mci_ai_data_domain = [{ Id: 'domain-orders', DomainKey: 'work_orders', Enabled: 1, SourceTable: sourceTable, DateField: 'CreateTime', StatusField: 'Status' }]
  const metric = { ...body.metrics[0], engineKey: '', analysis: { domainKey: 'work_orders', operation: 'count', statusValues: ['1'] } }
  const object = { ...body.objects[0], attributes: [...body.objects[0].attributes, { key: 'created', name: '创建时间', field: 'CreateTime' }] }
  const draft = create({ ...body, objects: [object], metrics: [metric] })
  const read = (identity, tenant) => call('AnalysisCatalog', {}, identity, tenant).Data.Items
  assert.equal(read(authorized).length, 0)
  const published = call('Publish', { ExpectedHeadToken: draft })
  assert.equal(published.Code, 1)
  const [definition] = read(authorized)
  assert.equal(definition.VersionId, published.Data.PublishedId)
  assert.equal(definition.DateField, 'CreateTime')
  assert.equal(definition.StatusField, 'Status')
  assert.deepEqual(definition.StatusValues, ['1'])
  assert.equal(read({ Id: 'roleless' }).length, 0)
  assert.equal(read(authorized, 'another').length, 0)
})

test('rejects anonymous, forged identity and unapproved roles without disclosing model drafts or metric keys', () => {
  const { call, create } = harness()
  assert.equal(call('List', {}, {}).ErrorCode, 'AUTH_REQUIRED')
  assert.equal(call('SaveDraft', { Level: 9999, OsClient: 'other', Body: JSON.stringify(body) }, authorized).ErrorCode, 'FORBIDDEN')
  const draft = create()
  call('Publish', { ExpectedHeadToken: draft })
  assert.equal(call('List', {}, authorized).ErrorCode, 'FORBIDDEN')
  assert.equal(call('ResolveAction', { BindingKey: 'review', RoleIds: ['reviewers'] }, authorized).ErrorCode, 'NEED_SELECTION')
  assert.equal(call('ResolveMetric', { Question: '待入库' }, { Id: 'unassigned' }).ErrorCode, 'NEED_SELECTION')
  assert.equal(call('ResolveMetric', { Question: '待入库' }, authorized, 'another').ErrorCode, 'NOT_PUBLISHED')
  const catalog = call('MetricCatalog', {}, authorized).Data
  assert.deepEqual(catalog, [{ Key: 'pending', Name: '待入库工单数', Aliases: ['待入库'] }])
  const resolution = call('ResolveMetric', { Question: '看一下待入库工单数' }, authorized).Data
  assert.equal(resolution.ApiEngineKey, 'biz-metrics')
  assert.equal(resolution.Description, '按工单去重')
})

test('conflicts and failed version inserts leave a complete prior state', () => {
  const first = harness()
  const expected = first.create()
  first.simulateFenceRace()
  assert.equal(first.call('Publish', { ExpectedHeadToken: expected }).ErrorCode, 'CONFLICT')
  assert.equal(first.records.mic_business_model_version.length, 0)
  const second = harness()
  const draft = second.create()
  second.failVersion()
  assert.equal(second.call('Publish', { ExpectedHeadToken: draft }).ErrorCode, 'SAVE_FAILED')
  assert.equal(second.call('Get').Data.HeadToken, draft)
  assert.equal(second.call('Get').Data.PublishedId, '')
})

test('validates relationship targets, verifies revision digest and fails closed after engine or schema drift', () => {
  const { call, create, records } = harness()
  const broken = { ...body, relations: [{ key: 'order-to-store', source: 'work-order', target: 'missing', sourceField: 'id', targetField: 'id' }] }
  assert.equal(call('SaveDraft', { Body: JSON.stringify(broken) }).Code, 0)
  const token = create()
  call('Publish', { ExpectedHeadToken: token })
  records.sys_apiengine[0].ApiV8Code = 'return { Code: 1, Data: 10 };'
  assert.equal(call('ResolveMetric', { BindingKey: 'pending' }, authorized).ErrorCode, 'MAPPING_DRIFT')
  records.diy_field.splice(1, 1)
  assert.equal(call('ResolveMetric', { BindingKey: 'pending' }, authorized).ErrorCode, 'RESOLUTION_FAILED')
  records.mic_business_model_version[0].VersionBody = '{}'
  assert.equal(call('MetricCatalog', {}, authorized).ErrorCode, 'INVALID_VERSION')
})

test('returns static evidence without source, ignores comments and preserves uncertain references', () => {
  const { call, records } = harness()
  records.sys_apiengine[0].ApiV8Code = [
    `// V8.FormEngine.DelFormData('comment')`,
    `var doc = "V8.FormEngine.GetTableData('doc')";`,
    `V8.FormEngine.GetTableData('${sourceTable}', {});`,
    `V8.FormEngine.UptFormData('diy_entry', {});`,
    `V8.Db.FromSql("select Id from diy_entry where Id=@id");`,
    `V8.Db.FromSql("select Id from diy_out left join diy_in on diy_out.Id=diy_in.Id");`,
    `V8.ApiEngine.Run(engineKey, {});`,
    `V8.FormEngine.GetTableData('${sourceTable}' + suffix, {});`,
  ].join('\n')
  const response = call('Lineage', { EngineKey: 'biz-metrics' })
  assert.equal(response.Code, 1)
  assert.equal(response.Data.SourceHash, hash(records.sys_apiengine[0].ApiV8Code))
  assert.deepEqual(response.Data.Edges.map(edge => [edge.Kind, edge.Target, edge.Line]), [
    ['读取', sourceTable, 3], ['写入', 'diy_entry', 4], ['读取', 'diy_entry', 5],
    ['SQL 引用', '', 6], ['调用', '', 7], ['读取', '', 8],
  ])
  assert.equal(call('Impact', { Target: 'diy_entry' }).Data.Results[0].Edges.length, 2)
  assert.equal(call('Lineage', { EngineKey: 'biz-metrics' }, authorized).ErrorCode, 'FORBIDDEN')
})

test('manifests close over code, unique model identities and hosted route', async () => {
  const manifest = await buildBusinessModelManifest()
  assert.equal(manifest.engines[0].allowAnonymous, false)
  assert.deepEqual(manifest.ResourcePolicies.ApiEngines['platform-business-model'], { Ownership: 'Application', UpgradePolicy: 'Managed' })
  assert.equal(manifest.modules.find(module => module.openType === 'MicroService').microServiceRoutePath, '/business-model')
  assert.deepEqual(manifest.tables[0].indexes[0].columns, ['TenantKey', 'ModelKey'])
  assert.ok(manifest.tables[1].fields.some(field => field.name === 'RestoredFromId'))
  await assert.rejects(buildBusinessModelStorePackage(undefined), /ApplicationBundle/)
  const pkg = await buildBusinessModelStorePackage({
    Application: { AppKey: 'microi-ai-workflow' }, Routes: [{ RoutePath: '/business-model' }],
  })
  assert.equal(pkg.SysMenus[1].MicroServiceKey, pkg.ApplicationBundle.Application.AppKey)
  assert.equal(pkg.SysApiEngines[0].ApiRole, '["$authenticated"]')
  assert.deepEqual(pkg.DataSets, [])
  const installer = readFileSync(new URL('./import-package.js', import.meta.url), 'utf8')
  const ddlBegin = installer.indexOf('function readDeclarativePackageDdl(')
  const ddlEnd = installer.indexOf('/* SPARSE_TABLE_IMPORT_PREFLIGHT_V2')
  assert.ok(ddlBegin > 0 && ddlEnd > ddlBegin)
  vm.runInNewContext(installer.slice(ddlBegin, ddlEnd) + '\nvalidateDeclarativePackageDdl(pkg)', { pkg })
})

test('captures deterministic static evidence snapshots and isolates history to the active tenant', () => {
  const { call, records } = harness()
  const first = call('CaptureLineage', { EngineKey: 'biz-metrics' }).Data
  assert.equal(call('CaptureLineage', { EngineKey: 'biz-metrics' }).Data.Id, first.Id)
  records.sys_apiengine[0].ApiV8Code = `V8.FormEngine.GetTableData('${sourceTable}', {});`
  const second = call('CaptureLineage', { EngineKey: 'biz-metrics' }).Data
  assert.notEqual(first.Id, second.Id)
  assert.equal(call('ReadLineageSnapshot', { SnapshotId: first.Id }).Data.Lineage.Edges.length, 0)
  assert.equal(call('ReadLineageSnapshot', { SnapshotId: first.Id }, operator, 'different').ErrorCode, 'NOT_FOUND')
  assert.equal(call('CaptureLineage', { EngineKey: 'biz-metrics' }, authorized).ErrorCode, 'FORBIDDEN')
})

test('extracts data source, form, field and workflow references without returning source content', () => {
  const { call, records } = harness()
  records.diy_field[1].Config = '{"DataSource":"DataSource","DataSourceId":"pending_orders"}'
  records.diy_table[0].SubmitBeforeServerV8 = 'V8.FormEngine.UptFormData("diy_entry", {});'
  const queries = [
    ['datasource', 'datasource-orders', sourceTable, 'SqlDataSource'],
    ['form', 'table-order', 'diy_entry', 'SubmitBeforeServerV8'],
    ['field', 'field-status', 'pending_orders', 'Config.DataSourceId'],
    ['workflow', 'node-review', 'biz-review', 'EndV8Server'],
  ]
  for (const [kind, resourceId, target, field] of queries) {
    const result = call('Lineage', { SourceType: kind, ResourceId: resourceId })
    assert.equal(result.Code, 1)
    assert.equal(result.Data.Edges[0].Target, target)
    assert.equal(result.Data.Edges[0].SourceField, field)
    assert.equal(Object.hasOwn(result.Data, 'ApiV8Code'), false)
  }
  assert.equal(call('Lineage', { SourceType: 'sys_user', ResourceId: 'admin' }).Code, 0)
})

test('lineage overview pages by source key and projects evidence with table names', () => {
  const { call, records } = harness()
  for (let index = 1; index <= 29; index++) {
    records.sys_apiengine.push({ Id: `engine-${String(index).padStart(2, '0')}`, ApiEngineKey: `biz-graph-${index}`,
      ApiName: '车间生产', Category: '制造执行', ApiV8Code: `V8.FormEngine.GetTableData('${sourceTable}', {});` })
  }
  const first = call('LineageOverview', { SourceType: 'engine' }).Data
  assert.equal(first.Scanned, 24)
  assert.equal(first.HasMore, true)
  assert.ok(first.Results.some(scan => scan.SourceName === '车间生产' && scan.SourceCategory === '制造执行'))
  assert.equal(first.Tables[0].Name, sourceTable)
  assert.ok(first.Results.every(scan => !Object.hasOwn(scan, 'ApiV8Code')))
  const next = call('LineageOverview', { SourceType: 'engine', Cursor: first.Cursor }).Data
  assert.equal(next.HasMore, false)
  assert.equal(first.Scanned + next.Scanned, records.sys_apiengine.length)
  assert.equal(new Set([...first.Results, ...next.Results].map(scan => scan.ResourceId)).size, 29)
  assert.equal(call('LineageOverview', { SourceType: 'engine' }, authorized).ErrorCode, 'FORBIDDEN')
})
