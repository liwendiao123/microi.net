import { normalizeOfficialPackageExecutionLimits, validateOfficialPackageChangeLog } from './resource-sync-core.mjs';

export const trialEngineKey = 'platform-ai-trial-apply';
export const trialTableName = 'mci_ai_trial_application';

function mergeBy(existing = [], incoming = [], identify) {
  const merged = new Map(existing.map(row => [identify(row), structuredClone(row)]));
  for (const row of incoming) merged.set(identify(row), { ...merged.get(identify(row)), ...structuredClone(row) });
  return [...merged.values()];
}

/** 只合并通过官方 MCP 导出的结构与接口；申请、凭据、余额和租户配置均不进发行包。 */
export function configureAiTrialPackage(baseline, mother, version, releaseTime) {
  if (mother.DiyTables.length !== 1 || mother.DiyTables[0].Name !== trialTableName
      || mother.SysApiEngines.length !== 1 || mother.SysApiEngines[0].ApiEngineKey !== trialEngineKey
      || mother.DataSets.length !== 0) throw new Error('AI_TRIAL_MOTHER_SELECTION_INVALID');
  const model = structuredClone(baseline);
  const managedMother = structuredClone(mother);
  const api = managedMother.SysApiEngines[0];
  if (!api.ApiV8Code.startsWith('/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1')) {
    api.ApiV8Code = `/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：AI助手
 * ApiEngineKey：${trialEngineKey}
 * 从可信官方应用源安装、更新或重新安装“AI助手”，都会以官方源码恢复此 Managed 接口。
 * 租户扩展应使用独立接口，不在本接口加入个性化代码。
 */

` + api.ApiV8Code;
  }
  const tableId = mother.DiyTables[0].Id;
  for (const [name, incoming, identity] of [
    ['DiyTables', mother.DiyTables, row => row.Name],
    ['DiyFields', mother.DiyFields.filter(row => row.TableId === tableId), row => row.TableId + ':' + row.Name],
    ['DDLStatements', mother.DDLStatements.filter(row => row.TableName === trialTableName), row => row.TableName + ':' + (row.IndexName || '')],
    ['PhysicalColumns', mother.PhysicalColumns.filter(row => row.TABLE_NAME === trialTableName), row => row.TABLE_NAME + ':' + row.COLUMN_NAME],
    ['SysMenus', mother.SysMenus, row => row.Id],
    ['SysApiEngines', managedMother.SysApiEngines, row => row.ApiEngineKey],
  ]) model[name] = mergeBy(model[name], incoming, identity);
  model.ResourcePolicies ||= {};
  model.ResourcePolicies.ApiEngines ||= {};
  model.ResourcePolicies.ApiEngines[trialEngineKey] = { Ownership: 'Platform', UpgradePolicy: 'Managed' };
  model.PackageInfo.ServerMinVersion = '9.1.11';
  model.PackageInfo.RequiredPlatformCapabilities = [...new Set([
    ...(model.PackageInfo.RequiredPlatformCapabilities || []), 'ApiEngine:' + trialEngineKey + '@v1.0.2',
    'ServerFeature:OfficialAiTrialGrantV1', 'V8.Method.GetTrustedClientIP'
  ])];
  const content = '新增官方匿名中转试用申请、上海自然日每IP一次100000 Token、随机请求幂等恢复及管理员申请台账。只交付结构、唯一索引和受管接口，不包含申请、密钥、余额或租户配置。配套后端9.1.11提供可信IP、试用密钥鉴权和开源部署官方中转普通对话；应用包不替代二进制部署或产品License。';
  setRelease(model, version, releaseTime, '官方中转免费试用申请', content);
  return JSON.parse(normalizeOfficialPackageExecutionLimits('app.microi.ai-engine.json', JSON.stringify(model)));
}

export function configureSaasStoragePackage(baseline, workerSource, version, releaseTime) {
  if (!workerSource.includes('EMPTY_DATABASE_STORAGE_OPTIONS_V1')) throw new Error('EMPTY_DATABASE_STORAGE_FIX_MISSING');
  const model = structuredClone(baseline);
  const worker = model.SysApiEngines.find(row => row.ApiEngineKey === 'admin_build_sanitized_empty_database');
  if (!worker) throw new Error('EMPTY_DATABASE_WORKER_MISSING');
  worker.ApiV8Code = workerSource;
  worker.Version = workerSource.match(/Version:\s*(v[\d.]+)/)?.[1];
  worker.UpdateTime = releaseTime;
  setRelease(model, version, releaseTime, '空库物理存储选项兼容',
    '制作空库时只读发现源表存储选项，在固定隔离副本恢复默认行格式，兼容旧跨库转换器；保留脱敏、版本、发布及零残留门禁，不修改源主库业务表。标准空库免费AI初始化需配套后端9.1.11，限额或网络失败返回独立配置状态，不回滚已就绪租户。');
  return JSON.parse(normalizeOfficialPackageExecutionLimits('app.microi.saas-engine.json', JSON.stringify(model)));
}

function setRelease(model, version, releaseTime, title, content) {
  const info = model.PackageInfo;
  info.Version = version;
  info.ChangeLog = { Version: version, Title: title, ChangeType: 'Feature', Content: content, ReleaseTime: releaseTime };
  info.ChangeHistory = `${releaseTime.slice(0, 10)} ${version} ${content}\n${info.ChangeHistory || ''}`;
  info.ApiEngineCount = model.SysApiEngines.length;
  info.MenuCount = model.SysMenus.length;
  info.TableCount = model.DiyTables.length;
  info.FieldCount = model.DiyFields.length;
  info.DDLCount = model.DDLStatements.length;
  info.PhysicalColumnCount = model.PhysicalColumns.length;
  validateOfficialPackageChangeLog('app.microi.' + (info.Name === 'SaaS引擎' ? 'saas' : 'ai') + '-engine.json', JSON.stringify(model));
}
