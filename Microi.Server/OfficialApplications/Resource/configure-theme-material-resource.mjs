import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MATERIAL_RELEASE_TITLE = '玻璃材质、账号目录与导航体验完善';
export const MATERIAL_RELEASE_TIME = '2026-11-06 10:00:00';
export const MATERIAL_RELEASE_CONTENT = Object.freeze({
  'sys-config': '新增独立界面材质设置，支持实色、普通玻璃、磨砂玻璃和液态玻璃；与显示模式及主题色组合，个人空值继续继承租户默认。',
  'sys_user': '新增独立界面材质偏好，支持实色、普通玻璃、磨砂玻璃和液态玻璃并继承租户配置；系统账号统一电脑与移动卡片的身份、组织、角色及创建信息，增加组织树筛选。',
  'saas-engine': '新租户初始化同步全局及个人界面材质字段与系统账号组织树元配置；默认实色、个人默认继承系统，不携带发布者的个人设置、组织、账号业务数据或租户配置值。',
});

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const normalized = value => String(value || '').toLowerCase();
function upsertExact(list, item, key) {
  const index = list.findIndex(row => key(row) === key(item));
  if (index < 0) list.push(item);
  else list[index] = item;
}

export function configureThemeMaterialPackage(input, source, preferenceSource, name, currentUserSource = fs.readFileSync(new URL('./platform-current-user.js', import.meta.url),'utf8')) {
  if (!Object.hasOwn(MATERIAL_RELEASE_CONTENT, name)) throw Error('未知的界面材质责任包。');
  const preferenceVersion = preferenceSource.match(/Version:\s*(v[\d.]+)/)?.[1];
  if (source.schema !== 1 || !preferenceVersion) throw Error('官方母版或偏好接口版本无效。');
  if (source.fields?.length !== 2 || source.columns?.length !== 2) throw Error('界面材质母版必须恰好包含两张责任表的字段与物理列。');
  const model = structuredClone(input);
  const tables = new Map((model.DiyTables || []).map(table => [normalized(table.Name), table]));
  const wanted = name === 'sys-config' ? ['sys_config'] : name === 'sys_user' ? ['sys_user'] : ['sys_config','sys_user'];
  // 投影只替换精确字段/列，不能覆盖共享表布局、账号目录、业务种子或其它母版接口。
  for (const tableName of wanted) {
    const table = tables.get(tableName);
    const original = source.fields.find(field => normalized(field.TableName) === tableName && field.Name === 'ThemeMaterial');
    const physical = source.columns.find(column => normalized(column.TABLE_NAME) === tableName && column.COLUMN_NAME === 'ThemeMaterial');
    const definition = source.columnDdl?.[`${tableName}.ThemeMaterial`];
    if (!table || !original || !physical || !definition) throw Error(`责任包或母版缺少 ${tableName}.ThemeMaterial。`);
    const keys = JSON.parse(original.Data).map(item => item.Key);
    const expected = tableName === 'sys_user' ? ['System','Solid','Glass','Frosted','Liquid'] : ['Solid','Glass','Frosted','Liquid'];
    if (!same(keys, expected) || original.Type !== 'varchar(25)' || original.Component !== 'Radio' || physical.IS_NULLABLE !== 'YES') throw Error('界面材质母版枚举、控件或可空物理类型漂移。');
    const field = {...original, TableId:table.Id, TableName:table.Name};
    upsertExact(model.DiyFields, field, row => `${normalized(row.TableId)}|${normalized(row.Name)}`);
    upsertExact(model.PhysicalColumns, {...physical,TABLE_NAME:table.Name}, row => `${normalized(row.TABLE_NAME)}|${normalized(row.COLUMN_NAME)}`);
    const ddl = model.DDLStatements.find(row => normalized(row.TableName) === tableName && /^CREATE TABLE/i.test(row.DDL));
    if (!ddl) throw Error(`责任包缺少 ${tableName} 建表DDL。`);
    const lines = ddl.DDL.split('\n');
    const lineIndex = lines.findIndex(line => /^\s*`ThemeMaterial`\s/i.test(line));
    if (lineIndex >= 0) {
      const comma = /,\s*$/.test(lines[lineIndex]) ? ',' : '';
      lines[lineIndex] = `  ${definition}${comma}`;
      ddl.DDL = lines.join('\n');
    } else {
      const closing = ddl.DDL.lastIndexOf('\n)');
      if (closing < 0) throw Error('不识别的官方建表DDL形状。');
      ddl.DDL = `${ddl.DDL.slice(0,closing)},\n  ${definition}${ddl.DDL.slice(closing)}`;
    }
  }
  const engines = (model.SysApiEngines || []).filter(engine => engine.ApiEngineKey === 'platform-user-update-preferences');
  if (name === 'sys_user') {
    if (engines.length !== 1) throw Error('系统账号必须唯一拥有个人偏好Managed接口。');
    const policy = model.ResourcePolicies?.ApiEngines?.['platform-user-update-preferences'];
    if (!policy || policy.UpgradePolicy !== 'Managed') throw Error('个人偏好接口必须保留官方Managed策略。');
    engines[0].ApiV8Code = preferenceSource.replaceAll('\r\n','\n');
    engines[0].Version = preferenceVersion;
    model.PackageInfo.RequiredPlatformCapabilities = (model.PackageInfo.RequiredPlatformCapabilities || []).map(value => String(value).startsWith('ApiEngine:platform-user-update-preferences@') ? `ApiEngine:platform-user-update-preferences@${preferenceVersion}` : value);
  } else if (engines.length) throw Error('个人偏好接口只能由系统账号应用拥有。');
  if (name === 'saas-engine') {
    const currentEngines = model.SysApiEngines.filter(engine => engine.ApiEngineKey === 'platform-current-user');
    const currentVersion = currentUserSource.match(/Version:\s*(v[\d.]+)/)?.[1];
    if (currentEngines.length !== 1 || !currentVersion || model.ResourcePolicies?.ApiEngines?.['platform-current-user']?.UpgradePolicy !== 'Managed') throw Error('SaaS必须唯一拥有当前用户Managed投影。');
    currentEngines[0].ApiV8Code = currentUserSource.replaceAll('\r\n','\n');
    currentEngines[0].Version = currentVersion;
  }
  for (const [count, resource] of Object.entries({MenuCount:'SysMenus',TableCount:'DiyTables',FieldCount:'DiyFields',DDLCount:'DDLStatements',PhysicalColumnCount:'PhysicalColumns',ApiEngineCount:'SysApiEngines'})) {
    model.PackageInfo[count] = (model[resource] || []).length;
  }
  const changed = !same(model, input);
  if (changed) {
    const content = MATERIAL_RELEASE_CONTENT[name];
    const previous = model.PackageInfo.ChangeLog;
    // 同一批账号卡片/组织树与材质生成器共用日志，串行生成只升一次版本且保留全部历史。
    const sameBatch = previous?.Title === MATERIAL_RELEASE_TITLE && previous?.Content === content && previous?.ReleaseTime === MATERIAL_RELEASE_TIME;
    const parts = String(model.PackageInfo.Version || '').replace(/^v/i,'').split('.').map(Number);
    if (parts.length < 3 || parts.some(value => !Number.isSafeInteger(value) || value < 0)) throw Error('责任包版本无效。');
    if (!sameBatch) parts[parts.length - 1]++;
    const version = `v${parts.join('.')}`;
    model.PackageInfo.Version = version;
    if (!sameBatch) model.PackageInfo.ChangeHistory = `${MATERIAL_RELEASE_TIME.slice(0,10)} ${version} ${content}\n${model.PackageInfo.ChangeHistory || ''}`;
    model.PackageInfo.ChangeLog = {Version:version,Title:MATERIAL_RELEASE_TITLE,ChangeType:'Feature',Content:content,ReleaseTime:MATERIAL_RELEASE_TIME};
  }
  return { model, changed };
}

export function configureThemeMaterialResources(directory, {check = false} = {}) {
  const source = JSON.parse(fs.readFileSync(path.join(directory,'theme-material-fields.json'),'utf8'));
  const preferenceSource = fs.readFileSync(path.join(directory,'platform-user-update-preferences.js'),'utf8');
  // 全量计算及验证通过后才写文件，避免第三包失败时把前两个包留在半更新状态。
  const planned = Object.keys(MATERIAL_RELEASE_CONTENT).map(name => {
    const filename = `app.microi.${name}.json`, file = path.join(directory, filename);
    return {file,filename,...configureThemeMaterialPackage(JSON.parse(fs.readFileSync(file,'utf8')),source,preferenceSource,name)};
  });
  if (check && planned.some(item => item.changed)) throw Error('责任包尚未同步官方界面材质母版。');
  if (!check) for (const item of planned) if (item.changed) fs.writeFileSync(item.file,`${JSON.stringify(item.model,null,2)}\n`);
  return planned.map(({filename,model,changed}) => ({file:filename,changed,version:model.PackageInfo.Version}));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--sync-base')) throw Error('共同基线只能由正式发布后真实回读推进。');
  const check = process.argv.includes('--check');
  console.log(JSON.stringify({check,reports:configureThemeMaterialResources(path.dirname(fileURLToPath(import.meta.url)),{check})},null,2));
}
