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
  model.PackageInfo = load('./ai-engine-pretrial-v9.1.0.package-info.json');
  const historicalAssistant = load('./ai-engine-pretrial-v9.1.0.assistant.json');
  model.SysApiEngines = model.SysApiEngines.map(engine =>
    engine.ApiEngineKey === historicalAssistant.ApiEngineKey ? historicalAssistant : engine);
  return model;
}
