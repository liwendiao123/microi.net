import { readFile, readdir } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'

const field = (name, label, type, component = 'Text') => ({ name, label, type, component })
const tenantKey = field('TenantKey', '租户标识', 'varchar(64)')

export async function buildBusinessModelManifest() {
  const code = await readFile(new URL('./platform-business-model.js', import.meta.url), 'utf8')
  return {
    name: '业务本体工程',
    version: '1.1.0',
    tables: [
      {
        name: 'mic_business_model',
        description: '业务本体模型与当前发布指针',
        readPrimary: 1,
        formBanner: { titleField: 'Title' },
        fields: [
          tenantKey, field('ModelKey', '模型标识', 'varchar(64)'), field('Title', '模型名称', 'varchar(100)'),
          field('HeadToken', '并发版本', 'varchar(64)'), field('PublishedId', '已发布版本', 'varchar(64)'),
          field('DraftBody', '草稿正文', 'longtext', 'CodeEditor'),
        ],
        indexes: [{ name: 'ux_biz_model_tenant_key', columns: ['TenantKey', 'ModelKey'], unique: true }],
      },
      {
        name: 'mic_business_model_version',
        description: '业务本体不可变历史版本',
        readPrimary: 1,
        formBanner: { titleField: 'ContentHash' },
        fields: [
          tenantKey, field('ModelId', '业务模型', 'varchar(64)'), field('ContentHash', '版本摘要', 'varchar(64)'),
          field('VersionBody', '版本正文', 'longtext', 'CodeEditor'),
          field('ParentVersionId', '上一发布版本', 'varchar(64)'), field('RestoredFromId', '回退来源版本', 'varchar(64)'),
        ],
        indexes: [{ name: 'ix_biz_model_version_history', columns: ['TenantKey', 'ModelId', 'CreateTime'] }],
      },
      {
        name: 'mic_business_lineage_snapshot',
        description: '业务本体接口血缘证据快照',
        readPrimary: 1,
        formBanner: { titleField: 'EngineKey' },
        fields: [
          tenantKey, field('EngineKey', '接口标识', 'varchar(128)'), field('ContentHash', '快照摘要', 'varchar(64)'),
          field('SnapshotBody', '证据快照', 'longtext', 'CodeEditor'),
        ],
        indexes: [{ name: 'ix_biz_model_lineage_history', columns: ['TenantKey', 'EngineKey', 'CreateTime'] }],
      },
    ],
    modules: [
      { name: '业务架构', openType: 'SecondMenu', appDisplay: 0 },
      {
        name: '业务本体工程', parentName: '业务架构', openType: 'MicroService',
        microServiceKey: 'microi-ai-workflow', microServiceRoutePath: '/business-model',
        url: '/business-model', display: 1, appDisplay: 0,
      },
    ],
    engines: [{
      apiEngineKey: 'platform-business-model', name: '业务本体工程', code,
      allowAnonymous: false, stopHttp: false, apiRole: ['$authenticated'], logParam: false, logResult: false,
    }],
    ResourcePolicies: {
      ApiEngines: { 'platform-business-model': { Ownership: 'Application', UpgradePolicy: 'Managed' } },
    },
  }
}

export async function readBusinessModelBuildBundle(buildDirectory, routesFile, version = 'v1.0.7') {
  const routes = JSON.parse(await readFile(routesFile, 'utf8'))
  if (routes.filter(route => route.isHome).length !== 1 || new Set(routes.map(route => route.path)).size !== routes.length ||
    !routes.some(route => route.path === '/business-model' && route.sourceFile.endsWith('/BusinessModelPage.vue'))) {
    throw new Error('AI 工作流路由清单缺少业务本体工程入口或包含重复路由。')
  }
  if (!/^v\d+\.\d+\.\d+$/.test(version)) throw new Error('运行产物版本应使用 v1.2.3 格式。')
  const assets = []
  let bytes = 0
  async function collect(directory, parent = '') {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = `${parent}${entry.name}`
      if (!/^[a-zA-Z0-9_.-]+$/.test(entry.name) || entry.name.startsWith('.')) throw new Error(`运行产物路径无效 ${path}`)
      if (entry.isDirectory()) {
        await collect(resolve(directory, entry.name), `${path}/`)
        continue
      }
      if (!entry.isFile() || !['.html', '.css', '.js'].includes(extname(entry.name))) throw new Error(`运行产物类型不受支持 ${path}`)
      const content = await readFile(resolve(directory, entry.name))
      bytes += content.byteLength
      if (assets.length >= 120 || bytes > 8 * 1024 * 1024) throw new Error('运行产物超过本地候选包上限。')
      assets.push({ Path: path, Content: content.toString('utf8'), Size: content.byteLength,
        ContentHash: createHash('sha256').update(content).digest('hex') })
    }
  }
  await collect(resolve(buildDirectory))
  const html = assets.find(asset => asset.Path === 'index.html')
  if (!html || !/<script\b[^>]*src=/i.test(html.Content) ||
    !assets.some(asset => /^assets\/BusinessModelPage-.*\.js$/.test(asset.Path))) {
    throw new Error('编译目录缺少有效入口或业务本体工程分包。')
  }
  const pageRoutes = routes.map(route => ({ RoutePath: route.path, RouteName: route.name, Title: route.title,
    Sort: route.sort, IsHome: route.isHome ? 1 : 0 }))
  return {
    ApplicationType: 'MicroService', VersionNo: version, EntryPath: 'index.html', IncludeSource: false,
    Application: { AppKey: 'microi-ai-workflow', AppId: 'microi-ai-workflow', AppName: 'AI工作流', ApplicationType: 'MicroService' },
    MicroService: { MsKey: 'microi-ai-workflow', MsName: 'AI工作流', Version: version, StorageMode: 'hdfs' },
    AssetStoragePolicy: { Source: 'NotIncluded', Build: 'PublicHdfs' },
    Routes: pageRoutes, BuildAssets: assets.sort((left, right) => left.Path.localeCompare(right.Path)),
  }
}

export async function buildBusinessModelStorePackage(applicationBundle) {
  const manifest = await buildBusinessModelManifest()
  const appKey = applicationBundle?.Application?.AppKey || applicationBundle?.AppKey || applicationBundle?.MicroService?.MsKey
  if (appKey !== 'microi-ai-workflow' || !applicationBundle?.Routes?.some(route => route.RoutePath === '/business-model')) {
    throw new Error('商城菜单需要已核验的 AI 工作流 ApplicationBundle，其中须包含 /business-model 路由。')
  }
  if (applicationBundle.PackageAssets?.SourceZip || applicationBundle.SourceFiles?.length || applicationBundle.IncludeSource) {
    throw new Error('官方商城包仅分发已提交的前端运行产物。')
  }
  const stableId = key => {
    const hex = createHash('sha256').update(`app.microi.business-model:${key}`).digest('hex')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
  }
  const auditColumns = [
    field('Id', '主键', 'varchar(36)', 'Guid'), field('CreateTime', '创建时间', 'datetime', 'DateTime'),
    field('UpdateTime', '修改时间', 'datetime', 'DateTime'), field('UserId', '创建人 ID', 'varchar(36)'),
    field('UserName', '创建人', 'varchar(255)'), field('IsDeleted', '删除标记', 'int'),
  ]
  const tables = []
  const fields = []
  const physicalColumns = []
  const statements = []
  for (const table of manifest.tables) {
    const id = stableId(table.name)
    const columns = [...auditColumns, ...table.fields]
    tables.push({ Id: id, Name: table.name, Description: table.description, ReadPrimary: 1,
      FormBannerTitleField: table.formBanner.titleField, IsDeleted: 0 })
    const nullable = column => column.name !== 'Id' && column.name !== 'TenantKey' && column.name !== 'HeadToken' && column.name !== 'ModelKey'
    const dbDefault = column => column.name === 'IsDeleted' ? '0' : null
    columns.forEach((column, index) => {
      fields.push({ Id: stableId(`${table.name}:${column.name}`), TableId: id, TableName: table.name, Name: column.name,
        Label: column.label, Type: column.type, Component: column.component, Visible: 0, AppVisible: 0,
        Sort: index + 1, Readonly: 1, IsDeleted: 0 })
      physicalColumns.push({ TABLE_NAME: table.name, COLUMN_NAME: column.name, COLUMN_TYPE: column.type,
        DATA_TYPE: column.type.split('(')[0], IS_NULLABLE: nullable(column) ? 'YES' : 'NO',
        COLUMN_DEFAULT: dbDefault(column), COLUMN_COMMENT: column.label, COLUMN_KEY: column.name === 'Id' ? 'PRI' : '',
        EXTRA: '', ORDINAL_POSITION: index + 1 })
    })
    const definitions = columns.map(column => {
      const options = [nullable(column) ? 'NULL' : 'NOT NULL']
      if (dbDefault(column) !== null) options.push(`DEFAULT ${dbDefault(column)}`)
      if (column.name === 'Id') options.push('PRIMARY KEY')
      return `  \`${column.name}\` ${column.type} ${options.join(' ')} COMMENT '${column.label}'`
    })
    statements.push({ TableName: table.name, TableId: id, DDL: `CREATE TABLE IF NOT EXISTS \`${table.name}\` (\n${definitions.join(',\n')}\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;` })
    for (const index of table.indexes) {
      const columnsSql = index.columns.map(column => `\`${column}\``).join(', ')
      statements.push({ TableName: table.name, TableId: id, IndexName: index.name,
        DDL: `CREATE ${index.unique ? 'UNIQUE ' : ''}INDEX \`${index.name}\` ON \`${table.name}\` (${columnsSql});` })
    }
  }
  const [rootMenu, workbench] = manifest.modules
  const parentId = stableId('menu:root')
  const menus = [
    { Id: parentId, Name: rootMenu.name, Url: '/business-architecture', OpenType: 'SecondMenu', Display: 1, AppDisplay: 0, HasChild: 1 },
    { Id: stableId('menu:workbench'), ParentId: parentId, Name: workbench.name, Url: workbench.url, OpenType: workbench.openType,
      Display: 1, AppDisplay: 0, HasChild: 0, IsMicroiService: 1,
      MicroServiceKey: workbench.microServiceKey, MicroServiceRoutePath: workbench.microServiceRoutePath },
  ]
  const [engine] = manifest.engines
  const version = `v${manifest.version}`
  return {
    PackageInfo: {
      AppId: 'app.microi.business-model', Name: manifest.name, Version: version, ApplicationType: 'Platform',
      IncludeSource: false, TableCount: tables.length, FieldCount: fields.length, MenuCount: menus.length,
      DDLCount: statements.length, PhysicalColumnCount: physicalColumns.length, ApiEngineCount: 1, DataSetCount: 0, DataRowCount: 0,
      ChangeLog: { Version: version, Title: '数据血缘工作台', ChangeType: 'Feature', Content: '新增三栏血缘画布，支持分批扫描、搜索筛选、上下游邻域、证据查看与快照回读。' },
    },
    DiyTables: tables, DiyFields: fields, PhysicalColumns: physicalColumns, DDLStatements: statements,
    SysMenus: menus,
    SysApiEngines: [{
      Id: stableId(engine.apiEngineKey), ApiEngineKey: engine.apiEngineKey, ApiName: engine.name,
      ApiAddress: `/apiengine/${engine.apiEngineKey}`, ApiV8Code: engine.code, Category: '业务本体工程', Version: version,
      IsEnable: 1, AllowAnonymous: 0, StopHttp: 0, ApiRole: JSON.stringify(engine.apiRole), LogParam: 0, LogResult: 0, IsDeleted: 0,
    }],
    ResourcePolicies: manifest.ResourcePolicies,
    ApplicationBundle: applicationBundle,
    DataSets: [],
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const packageIndex = process.argv.indexOf('--store-package')
  const buildIndex = process.argv.indexOf('--from-build')
  const result = buildIndex >= 0 ? await buildBusinessModelStorePackage(await readBusinessModelBuildBundle(
    process.argv[buildIndex + 1], process.argv[buildIndex + 2], process.argv[buildIndex + 3],
  )) : packageIndex < 0 ? await buildBusinessModelManifest() :
    await buildBusinessModelStorePackage(JSON.parse(await readFile(process.argv[packageIndex + 1], 'utf8')))
  process.stdout.write(JSON.stringify(result, null, 2) + '\n')
}
