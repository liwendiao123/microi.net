import fs from 'node:fs';
import path from 'node:path';
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {platformPackageDirectories} from './platform-package-directories.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
// 发行包保留完整功能；仅此显式清单可进入启动恢复面，不能随平台包新增功能自动膨胀。
export const bootstrapEngines = [
  'platform-os-client-by-domain', 'platform-sys-config', 'platform-lang-bundle',
  'platform-current-user', 'platform-private-file-url', 'platform-sys-user-public-info',
  'platform-login-wallpapers', 'microi-init', 'platform-service-health',
  'platform-runtime-custom-hook', 'platform-sys-user-session',
  'platform_auth_login_event', 'platform_auth_login_hook',
  'platform-sys-menu', 'platform-background-task', 'platform-marketplace-source',
  'platform-marketplace-source-hook', 'platform-tenant-system-settings', 'platform-system-settings-custom-hook',
  'get-microi-store', 'get-microi-store-model',
  'get-microi-store-versions', 'get-microi-store-legacy-route',
  'import-microi-store-package', 'bulk-import-microi-store-packages', 'microi-store-package-storage'
];
export const bootstrapTables = [
  'diy_table', 'diy_field', 'sys_apiengine', 'sys_menu', 'sys_user', 'sys_role',
  'sys_rolelimit', 'sys_dept', 'sys_config', 'sys_osclients', 'diy_lang',
  'mci_system_setting', 'sys_microiservice', 'sys_microiservice_page',
  'sys_microistore', 'sys_microistoreversion', 'sys_microistore_changelog',
  'sys_microistore_package', 'mci_ai_app_file', 'mci_ai_app_version', 'mic_data_version'
];

// SaaS configuration is hydrated from the physical row by OsClient, before the
// form engine runs. Its complete administration UI belongs to the optional SaaS
// application, not to ordinary login or marketplace recovery. Physical columns
// remain intact for historical schemas and compiled entity compatibility.
export const bootstrapPhysicalOnlyTables = ['sys_osclients'];
// These are administration-UI definitions owned by the complete applications,
// not prerequisites for login or marketplace recovery. Keep their physical
// columns and CREATE TABLE definitions below: compiled entities still select
// those columns even when the optional form-design UI is not installed.
export const bootstrapApplicationOnlyFields = {
  sys_config: [
    'FileServerBakSizeMiB', 'ThemeMaterial', 'PwdForceFirstChange', 'FrameworkStatusWidgets',
    'WeComLoginEnabled', 'WeComCorpId', 'WeComAgentId', 'DisableLoginWeCom',
    'DingTalkLoginEnabled', 'DingTalkAppKey', 'DisableLoginDingTalk',
    'FeishuLoginEnabled', 'FeishuAppId', 'DisableLoginFeishu'
  ],
  // 企业目录身份是可选应用的内部状态；启动恢复仍保留其物理列和运行时校验。
  sys_user: ['LoginWallpaper', 'ThemeMaterial', 'PwdChangeRequired', 'PwdRevision', 'EnterpriseDirectoryOnly'],
  sys_role: ['RoleTablePermissionSection', 'RoleMcpPermissionSection'],
  sys_menu: ['HideFormFieldSearch', 'HideFormRecordSearch', 'HideFormRecordCount',
    'MobileRowEditPosition', 'MobileRowDeletePosition'],
  diy_field: ['TableAlign'],
  diy_table: [
    'FieldDescriptionMode', 'FormOpenHeight', 'FormStyle',
    'DataLogBeforeClientV8', 'DataLogBeforeServerV8', 'DataLogAfterServerV8', 'DataLogAfterClientV8',
    'DataCommentBeforeClientV8', 'DataCommentBeforeServerV8', 'DataCommentAfterServerV8', 'DataCommentAfterClientV8',
    'DataVersionBeforeClientV8', 'DataVersionBeforeServerV8', 'DataVersionAfterServerV8', 'DataVersionAfterClientV8'
  ]
};
export function isBootstrapApplicationOnlyField(tableName, field) {
  if (bootstrapApplicationOnlyFields[tableName]?.includes(field.Name) === true) return true;
  // Only form-property Divider metadata is optional UI. Other tables/controls
  // and legacy Divider fields with a declared physical type keep their scope.
  return tableName === 'diy_table' && field.Component === 'Divider'
    && (field.Type == null || (typeof field.Type === 'string' && field.Type.trim() === ''));
}
// SaaS referrals and user invitations are optional application features. Their
// indexes must not block login/marketplace recovery on an older core schema.
export const bootstrapIndexes = [
  'ux_microistore_package_content', 'ix_microistore_package_store_version',
  'ix_microistore_package_status'
];

// The form designer persists defaults for every control in every field.Config.
// Copying unrelated upload/tree/map controls into a Text field costs hundreds of
// KB in the startup package. Keep shared/unknown settings and only remove known
// control-specific settings for a different control; do not infer empty defaults.
const componentConfigPrefixes = [
  ['NumberText', ['NumberText']], ['Textarea', ['Textarea']],
  ['Divider', ['Divider']], ['Text', ['Text']],
  ['DateTime', ['DateTime']], ['AutoNumber', ['AutoNumber']],
  ['ImgUpload', ['ImgUpload']], ['FileUpload', ['FileUpload']],
  ['Upload', ['ImgUpload', 'FileUpload']], ['DevComponent', ['DevComponent']],
  ['TableChild', ['TableChild']], ['Map', ['Map']], ['Button', ['Button']],
  ['Department', ['Department']], ['Cascader', ['Cascader']],
  ['SelectTree', ['SelectTree']], ['CodeEditor', ['CodeEditor']], ['RichText', ['RichText']]
];
const knownComponentConfigKeys = new Set([
  'AutoNumber', 'AutoNumberFields', 'AutoNumberFixed', 'AutoNumberLength',
  'Button', 'Cascader', 'CodeEditor', 'CodeEditorMode', 'DateTimeType', 'Department',
  'DevComponentName', 'DevComponentPath', 'Divider', 'DividerPosition',
  'FileUpload', 'FileUploadLimit', 'FileUploadMultiple', 'FileUploadTips',
  'ImgUpload', 'ImgUploadLimit', 'ImgUploadMultiple', 'ImgUploadTips', 'MapCompany',
  'NumberText', 'NumberTextBtn', 'NumberTextBtnPosition', 'NumberTextMath',
  'NumberTextMax', 'NumberTextMin', 'NumberTextPrecision', 'NumberTextStep',
  'RichText', 'SelectTree', 'TableChild', 'TableChildCallbackField',
  'TableChildFkFieldName', 'TableChildRowClickV8', 'TableChildSysMenuId',
  'TableChildSysMenuName', 'TableChildTableId', 'TextApend', 'TextApendPosition',
  'TextAutocomplete', 'TextIcon', 'TextIconPosition', 'TextShowPassword',
  'Textarea', 'Upload', 'UploadMaxCount'
]);

export function projectBootstrapField(field) {
  const result = structuredClone(field);
  // Composite/custom controls may deliberately reuse another control's settings.
  // Only the elementary controls with an independent value contract are compacted.
  if (!['Text', 'Textarea', 'NumberText', 'DateTime', 'Switch'].includes(field.Component)) return result;
  if (!result.Config || typeof result.Config !== 'string') return result;
  let config;
  try { config = JSON.parse(result.Config); }
  // Older packages can contain a legacy configuration literal with raw V8
  // newlines. This is a size optimization, not a migration of that format.
  catch { return result; }
  if (!config || typeof config !== 'object' || Array.isArray(config)) return result;
  for (const key of Object.keys(config)) {
    if (!knownComponentConfigKeys.has(key)) continue;
    const group = componentConfigPrefixes.find(([prefix]) => key.startsWith(prefix));
    if (group && !group[1].includes(field.Component)) delete config[key];
  }
  result.Config = JSON.stringify(config);
  return result;
}

export function buildBootstrapPackage(resourceDirectory = directory) {
  const names = ['form-engine', 'module-engine', 'sys_user', 'sys-config', 'saas-engine', 'store'];
  // 隔离候选只覆写本轮已核验的 SaaS/商城包；其它登录必需责任包仍读取原事实源。
  const packages = names.map(name => {
    const candidate = path.join(resourceDirectory, `app.microi.${name}.json`);
    const requiredCandidate = ['saas-engine', 'store'].includes(name);
    const filename = resourceDirectory === directory || requiredCandidate || fs.existsSync(candidate)
      ? candidate : path.join(directory, `app.microi.${name}.json`);
    return JSON.parse(fs.readFileSync(filename));
  });
  const store = packages.at(-1);
  const tables = new Map(), engines = new Map(), fields = new Map(), columns = new Map(), ddl = new Map(), tableDdlCandidates = new Map();
  const policies = {};
  for (const pkg of packages) {
    for (const table of pkg.DiyTables || []) {
      if (!bootstrapTables.includes(table.Name.toLowerCase())) continue;
      const tableName = table.Name.toLowerCase();
      const physicalOnly = bootstrapPhysicalOnlyTables.includes(tableName);
      // Omitted UI properties are not retirement instructions: an already
      // installed SaaS application's metadata and tenant settings stay owned by it.
      tables.set(tableName, physicalOnly ? {Id:table.Id, Name:table.Name, Description:table.Description} : structuredClone(table));
      if (!physicalOnly) for (const field of pkg.DiyFields || []) {
        // Only explicit UI definitions are omitted; this is not a retirement or
        // a physical-schema filter, and does not mutate the owning full package.
        const optionalApplicationField = isBootstrapApplicationOnlyField(tableName, field);
        if (field.TableId === table.Id && !optionalApplicationField) {
          fields.set(`${tableName}/${field.Name}`, projectBootstrapField(field));
        }
      }
    }
    for (const column of pkg.PhysicalColumns || []) if (bootstrapTables.includes(column.TABLE_NAME.toLowerCase())) columns.set(`${column.TABLE_NAME.toLowerCase()}/${column.COLUMN_NAME}`, column);
    for (const row of pkg.DDLStatements || []) {
      // 门禁转换是可选操作，不能将旧索引或数据冲突扩大为登录和商城启动障碍。
      if (row.ApplicationStreamGateContract === true) continue;
      if (!bootstrapTables.includes(row.TableName.toLowerCase())) continue;
      const index = row.DDL.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+[`\[]?([^`\]\s]+)/i);
      const identity = `${row.TableName.toLowerCase()}/${index ? index[1] : 'table'}`;
      if (index) {
        if (bootstrapIndexes.includes(index[1])) ddl.set(identity, row);
      }
      else {
        const candidates = tableDdlCandidates.get(row.TableName.toLowerCase()) || [];
        candidates.push(row);
        tableDdlCandidates.set(row.TableName.toLowerCase(), candidates);
      }
    }
    for (const engine of pkg.SysApiEngines || []) {
      if (!bootstrapEngines.includes(engine.ApiEngineKey)) continue;
      if (engines.has(engine.ApiEngineKey)) throw Error(`恢复接口存在多个所有者：${engine.ApiEngineKey}`);
      engines.set(engine.ApiEngineKey, engine);
      policies[engine.ApiEngineKey] = pkg.ResourcePolicies.ApiEngines[engine.ApiEngineKey];
    }
  }
  for (const [table, candidates] of tableDdlCandidates) {
    const physical = new Set([...columns.values()].filter(c => c.TABLE_NAME.toLowerCase() === table).map(c => c.COLUMN_NAME.toLowerCase()));
    const compatible = candidates.filter(row => [...row.DDL.matchAll(/(?:^|[,\n(])\s*`([A-Za-z_][A-Za-z0-9_]*)`\s+[A-Za-z]/g)].every(([, name]) => physical.has(name.toLowerCase())));
    if (!compatible.length) throw Error(`恢复表没有与物理列一致的建表契约：${table}`);
    // 历史 UI 分组和按钮不属于物理表；只消费列闭合的现行基础定义。
    let selected = structuredClone(compatible.at(-1));
    // 企业目录身份状态属于 sys_user 物理兼容结构；旧 SaaS 建表快照不含该列。
    // 只投影经完整账号包声明的固定列，避免把表单分组等非物理字段带入启动 DDL。
    if (table === 'sys_user' && physical.has('enterprisedirectoryonly')
        && !/`EnterpriseDirectoryOnly`/i.test(selected.DDL)) {
      const marker = '  `PwdChangeRequired` int NULL DEFAULT 0\n)';
      if (!selected.DDL.includes(marker)) throw Error('账号启动建表基础契约已变化，不能推测身份列位置');
      selected.DDL = selected.DDL.replace(marker,
        "  `PwdChangeRequired` int NULL DEFAULT 0,\n  `EnterpriseDirectoryOnly` int(11) NULL COMMENT '企业目录专用身份'\n)");
    }
    ddl.set(`${table}/table`, selected);
  }
  for (const key of bootstrapEngines) if (!engines.has(key)) throw Error(`恢复接口缺失：${key}`);
  for (const name of bootstrapTables) if (!tables.has(name)) throw Error(`恢复表缺失：${name}`);
  const importer = structuredClone(engines.get('import-microi-store-package'));
  importer.ApiV8Code = fs.readFileSync(path.join(directory, 'import-package.js'), 'utf8');
  engines.set('import-microi-store-package', importer);
  // 从完整官方包投影，沿用原接口的资源策略和正文；不制造第二份可编辑业务源码。
  const pkg = {
    PackageInfo: {Name:'启动与应用商城恢复基础', AppId:'app.microi.bootstrap', Version:'v1.0.2',
      ApplicationType:'Platform', IncludeSource:false, RequiredPlatformCapabilities:[]},
    // 空库必须先创建表，再创建独立索引；Map 的收集顺序不代表 DDL 依赖顺序。
    DDLStatements:[...ddl.entries()].filter(([key]) => key.endsWith('/table')).map(([, row]) => row)
      .concat([...ddl.entries()].filter(([key]) => !key.endsWith('/table')).map(([, row]) => row)),
    PhysicalColumns:[...columns.values()],
    DiyTables:[...tables.values()], DiyFields:[...fields.values()],
    SysMenus:store.SysMenus.filter(menu => menu.ModuleEngineKey === 'sys_microistore' || menu.ModuleEngineKey === 'sys_microistore_changelog'),
    SysApiEngines:bootstrapEngines.map(key => engines.get(key)),
    DataSets:[], ScheduleJobs:[],
    ApplicationBundles:structuredClone(store.ApplicationBundles),
    ResourcePolicies:{ApiEngines:policies}
  };
  for (const bundle of pkg.ApplicationBundles) {
    bundle.Routes = bundle.Routes.filter(route => route.RoutePath === '/marketplace');
    const snapshot = JSON.stringify(bundle.Routes);
    bundle.MicroService.RouteSnapshotJson = snapshot;
    bundle.MicroService.RouteSnapshotHash = createHash('sha256').update(snapshot).digest('hex');
    bundle.MicroService.RouteCount = bundle.Routes.length;
    for (const asset of bundle.BuildAssets) {
      if (asset.Path === bundle.MicroService.EntryPath) continue;
      const content = Buffer.from(asset.FileByteBase64, 'base64');
      const compressed = gzipSync(content, { level: 9 }).toString('base64');
      if (compressed.length < asset.FileByteBase64.length) {
        asset.GzipFileByteBase64 = compressed;
        delete asset.FileByteBase64;
      }
    }
  }
  // 空库也须拥有商城菜单的最小祖先链，不携带同级的 SSO/AI/备份等菜单。
  const menus = new Map(packages.flatMap(pkg => pkg.SysMenus || []).map(menu => [menu.Id, menu]));
  for (const menu of [...pkg.SysMenus]) {
    let parent = menu.ParentId;
    const visited = new Set([menu.Id]);
    while (parent && !/^0+$/.test(parent.replaceAll('-', ''))) {
      if (visited.has(parent)) throw Error('商城菜单祖先形成循环');
      visited.add(parent);
      const ancestor = menus.get(parent);
      if (!ancestor) throw Error(`商城菜单祖先缺失：${parent}`);
      if (!pkg.SysMenus.some(item => item.Id === parent)) pkg.SysMenus.unshift(structuredClone(ancestor));
      parent = ancestor.ParentId;
    }
  }
  const tableIds = new Map(pkg.DiyTables.map(table => [table.Name.toLowerCase(), table.Id]));
  for (const [identity, field] of fields) field.TableId = tableIds.get(identity.split('/')[0]);
  return pkg;
}

export function bootstrapOutputs(resourceDirectory = directory) {
  const model = buildBootstrapPackage(resourceDirectory);
  if (model.DiyFields.length > 800) {
    throw new Error(`启动恢复包字段超过 800 条容量上限：${model.DiyFields.length}。`);
  }
  const content = `${JSON.stringify(model, null, 2)}\n`;
  if (Buffer.byteLength(content) >= 4 * 1024 * 1024) {
    throw new Error('启动恢复包超过 4 MiB 容量上限。');
  }
  return new Map([
    ['app.microi.bootstrap.json', content],
    ['import-package.js', fs.readFileSync(path.join(directory, 'import-package.js'), 'utf8')]
  ]);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const directories = platformPackageDirectories(directory, args);
  const input = directories.inputDirectory;
  const target = args.some(value => value.startsWith('--output-dir='))
    ? directories.outputDirectory : directories.bootstrapOutputDirectory;
  if (!process.argv.includes('--check')) fs.mkdirSync(target, {recursive:true});
  for (const [name, content] of bootstrapOutputs(input)) {
    const filename = path.join(target, name);
    if (process.argv.includes('--check')) {
      if (!fs.existsSync(filename) || fs.readFileSync(filename, 'utf8') !== content) throw Error(`启动资源漂移，请先重新生成：${name}`);
    } else if (!fs.existsSync(filename) || fs.readFileSync(filename, 'utf8') !== content) {
      fs.writeFileSync(filename, content);
    }
  }
  console.log('启动与商城恢复资源一致：2 个文件；可选应用不进入升级程序集。');
}
