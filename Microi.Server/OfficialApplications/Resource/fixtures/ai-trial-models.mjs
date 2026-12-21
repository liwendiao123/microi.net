import { readFileSync } from 'node:fs';
const load = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const extension = load('../ai-trial-native-schema.source.json');
const capabilities = new Set(['ApiEngine:platform-ai-trial-apply@v1.0.2',
  'ServerFeature:OfficialAiTrialGrantV1', 'V8.Method.GetTrustedClientIP']);
const identity = {
  DiyTables: row => row.Name, DiyFields: row => row.TableId + ':' + row.Name,
  PhysicalColumns: row => row.TABLE_NAME + ':' + row.COLUMN_NAME,
  DDLStatements: row => row.TableName + ':' + (row.IndexName || ''),
  SysMenus: row => row.Id, SysApiEngines: row => row.ApiEngineKey,
};
/** 历史媒体合同只移除独立试用声明，不把当前七接口包伪装成旧版六接口包。 */
export function withoutReviewedTrial(input) {
  const model = structuredClone(input);
  for (const [name, identify] of Object.entries(identity)) {
    const keys = new Set(extension[name].map(identify));
    model[name] = model[name].filter(row => !keys.has(identify(row)));
  }
  delete model.ResourcePolicies.ApiEngines['platform-ai-trial-apply'];
  model.PackageInfo.RequiredPlatformCapabilities = model.PackageInfo.RequiredPlatformCapabilities
    .filter(value => !capabilities.has(value));
  for (const [count, name] of Object.entries({ TableCount: 'DiyTables', FieldCount: 'DiyFields',
    DDLCount: 'DDLStatements', PhysicalColumnCount: 'PhysicalColumns', MenuCount: 'SysMenus', ApiEngineCount: 'SysApiEngines' }))
    model.PackageInfo[count] = model[name].length;
  return model;
}
/** 历史验证继续使用明确版本的实际媒体正文。 */
export function withoutMediaTimeouts(input) {
  const model = structuredClone(input);
  const engine = model.SysApiEngines.find(row => row.ApiEngineKey === 'platform-local-media-limits');
  engine.Version = 'v1.1.0';
  engine.ApiV8Code = readFileSync(new URL('./local-media-limits-v1.1.0.js', import.meta.url), 'utf8');
  model.PackageInfo.RequiredPlatformCapabilities = model.PackageInfo.RequiredPlatformCapabilities
    .filter(value => value !== 'AiLocalMediaTimeouts/1')
    .map(value => value === 'ApiEngine:platform-local-media-limits@v1.2.0' ? 'ApiEngine:platform-local-media-limits@v1.1.0' : value);
  return model;
}
export function historicalAiModel() {
  const model = withoutMediaTimeouts(withoutReviewedTrial(load('../app.microi.ai-engine.json')));
  const names = new Set(['mci_ai_skill', 'mci_ai_mcp_server']);
  const ids = new Set(model.DiyTables.filter(table => names.has(table.Name)).map(table => table.Id));
  model.DiyTables = model.DiyTables.filter(table => !ids.has(table.Id));
  model.SysMenus = model.SysMenus.filter(menu => !ids.has(menu.DiyTableId));
  model.DiyFields = model.DiyFields.filter(field => !ids.has(field.TableId));
  model.DDLStatements = model.DDLStatements.filter(ddl => !names.has(ddl.TableName));
  model.PhysicalColumns = model.PhysicalColumns.filter(column => !names.has(column.TABLE_NAME));
  const runtime = model.SysApiEngines.find(engine => engine.ApiEngineKey === 'platform-ai-runtime');
  runtime.Version = 'v1.1.8';
  runtime.ApiV8Code = readFileSync(new URL('./ai-runtime-v1.1.8.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  model.PackageInfo = load('./ai-engine-pretrial-v9.1.0.package-info.json');
  const historicalAssistant = load('./ai-engine-pretrial-v9.1.0.assistant.json');
  model.SysApiEngines = model.SysApiEngines.map(engine =>
    engine.ApiEngineKey === historicalAssistant.ApiEngineKey ? historicalAssistant : engine);
  return model;
}
