import { createHash } from 'node:crypto';
import { compareSemanticVersions } from './application-store-replica-sync.mjs';
import { readOfficialApiSource } from './official-api-source.mjs';

export const reviewedAiTrialKey = 'platform-ai-trial-apply';
export const reviewedAiTrialTable = 'mci_ai_trial_application';
export const reviewedAiTrialCapabilities = Object.freeze([
  'ApiEngine:platform-ai-trial-apply@v1.0.2',
  'ServerFeature:OfficialAiTrialGrantV1', 'V8.Method.GetTrustedClientIP',
]);
// 摘要来自已鉴权正式 v9.0.10 的完整结构副本；发布工具不额外依赖复制一个数据文件才能启动。
const tableId = '01M7KVA3MDGWDPQESS76CAYMD3', menuId = '01M7KVSEAPP32VW7GB9N35Y60F';
const reviewedSections = {
  DiyTables: [1, 'af158291c0a9a431f2a86eb27d077e9edc3ae5e0f7d40451a80f90425bfc9ba6'],
  DiyFields: [17, 'ee8b7d644e6159c1cb85a8ea7f3d7d8ee744e82f4cc42a25580e0d90303186a0'],
  PhysicalColumns: [17, '91238b95ca91862f4b966a51f08e29cc991d49c390bc38927fb89812a7b2af08'],
  DDLStatements: [4, '33e81e1cc664874c2c145798cc5180a999a893ce721e146f3442c2d81f8a68d8'],
  SysMenus: [1, '74356222f762c95aecb2a37a6f01aaa8bc18d8066ba53de293ce5174991160d4'],
};
const normalize = value => Array.isArray(value) ? value.map(normalize)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, normalize(value[key])])) : value;
const sectionHash = rows => createHash('sha256')
  .update(JSON.stringify(rows.map(row => JSON.stringify(normalize(row))).sort())).digest('hex');
const lower = value => String(value || '').toLowerCase();

/**
 * 保留已经独立发布的试用扩展，不给历史六接口包凭空添加发放能力。
 * 只出现接口、能力或表的半套声明均在任何包变更前拒绝，不能静默删除新能力来满足旧闭包。
 */
export function validateGeneratorAiTrialPackage(model) {
  const keys = model.PackageInfo?.RequiredPlatformCapabilities || [];
  const engines = (model.SysApiEngines || []).filter(row => lower(row.ApiEngineKey) === reviewedAiTrialKey);
  const declared = keys.some(value => reviewedAiTrialCapabilities.includes(value));
  const hasTable = (model.DiyTables || []).some(row => lower(row.Name) === reviewedAiTrialTable);
  const policy = model.ResourcePolicies?.ApiEngines?.[reviewedAiTrialKey];
  if (!declared && !engines.length && !hasTable && !policy) return [];
  if (!declared || engines.length !== 1 || !hasTable
      || compareSemanticVersions(model.PackageInfo.Version, 'v9.0.10') < 0
      || compareSemanticVersions(model.PackageInfo.ServerMinVersion, '9.1.11') < 0
      || reviewedAiTrialCapabilities.some(value => keys.filter(item => item === value).length !== 1))
    throw Error('AiTrialReviewedExtensionIncomplete');
  const engine = engines[0], reviewed = {
    Id: '01M7KVT5VWPEV480WH3N18JH2R', ApiEngineKey: reviewedAiTrialKey, Version: 'v1.0.2',
    ApiAddress: '/apiengine/' + reviewedAiTrialKey, AllowAnonymous: 1, StopHttp: 0,
    EnableLog: 0, ResponseType: 'HTTP', IsEnable: 1, IsDeleted: 0, ApiRole: '[]',
  };
  for (const name of ['Id', 'ApiEngineKey', 'Version', 'ApiAddress', 'AllowAnonymous',
    'StopHttp', 'EnableLog', 'ResponseType', 'IsEnable', 'IsDeleted', 'ApiRole']) {
    if (engine[name] !== reviewed[name]) throw Error('AiTrialReviewedIssuerIdentityOrPolicyChanged');
  }
  if (engine.ApiV8Code !== readOfficialApiSource(reviewedAiTrialKey)
      || policy?.Ownership !== 'Platform' || policy?.UpgradePolicy !== 'Managed')
    throw Error('AiTrialReviewedIssuerSourceOrOwnershipChanged');
  const selections = {
    DiyTables: row => lower(row.Name) === reviewedAiTrialTable || row.Id === tableId,
    DiyFields: row => row.TableId === tableId || lower(row.TableName) === reviewedAiTrialTable,
    PhysicalColumns: row => lower(row.TABLE_NAME) === reviewedAiTrialTable,
    DDLStatements: row => lower(row.TableName) === reviewedAiTrialTable,
    SysMenus: row => row.Id === menuId || row.DiyTableId === tableId,
  };
  for (const [name, select] of Object.entries(selections)) {
    const rows = (model[name] || []).filter(select), [count, hash] = reviewedSections[name];
    if (rows.length !== count || sectionHash(rows) !== hash)
      throw Error('AiTrialReviewedSchemaOrMenuChanged:' + name);
  }
  if ((model.DataSets || []).some(set => (lower(set.TableName) === reviewedAiTrialTable || set.TableId === tableId)
      && ((set.Rows || []).length || (set.Data || []).length)))
    throw Error('AiTrialBusinessDataProhibited');
  return [reviewedAiTrialKey];
}
