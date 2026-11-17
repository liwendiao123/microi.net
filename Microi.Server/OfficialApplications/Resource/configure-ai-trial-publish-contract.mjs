export const trialPackageContract = `
// OFFICIAL_AI_TRIAL_PACKAGE_CONTRACT_V1：仅接受已声明的新赠额协议；历史包闭包保持原样。
function validateOfficialAiTrialPackage(model) {
  var info = model.PackageInfo || {}, key = 'platform-ai-trial-apply';
  var capabilities = asArray(info.RequiredPlatformCapabilities);
  var declared = capabilities.indexOf('ServerFeature:OfficialAiTrialGrantV1') >= 0;
  var present = findEngine(model, key);
  if (!declared && !present) {
    if (compareVersions(info.Version, 'v9.0.10') === 0) throw new Error('AiTrialPackageContractMissing');
    return [];
  }
  if (!declared || !present || compareVersions(info.Version, 'v9.0.10') < 0
      || compareVersions(info.ServerMinVersion, '9.1.11') < 0
      || capabilities.indexOf('V8.Method.GetTrustedClientIP') < 0
      || capabilities.indexOf('ApiEngine:' + key + '@v1.0.2') < 0)
    throw new Error('AiTrialPackageContractIncomplete');
  var policy = model.ResourcePolicies && model.ResourcePolicies.ApiEngines && model.ResourcePolicies.ApiEngines[key];
  if (text(present.Id) !== '01M7KVT5VWPEV480WH3N18JH2R' || text(present.Version) !== 'v1.0.2'
      || text(present.ApiAddress) !== '/apiengine/' + key || Number(present.AllowAnonymous) !== 1
      || Number(present.IsEnable) !== 1 || Number(present.IsDeleted) !== 0
      || Number(present.StopHttp) !== 0 || Number(present.EnableLog) !== 0
      || text(present.ResponseType) !== 'HTTP'
      || !policy || policy.Ownership !== 'Platform' || policy.UpgradePolicy !== 'Managed'
      || sha256(present.ApiV8Code) !== '49e3d443bb2bf19a16be069cadfd2d1fae5370adec0afbb026b4b1cbb24b6b33')
    throw new Error('AiTrialPackageSourceOrIdentityMismatch');
  var tables = asArray(model.DiyTables).filter(function(row) { return row.Name === 'mci_ai_trial_application'; });
  var indexes = asArray(model.DDLStatements).filter(function(row) { return row.TableName === 'mci_ai_trial_application' && row.IndexName; });
  if (tables.length !== 1 || ['uk_ai_trial_request','uk_ai_trial_ip_day','uk_ai_trial_key'].some(function(name) {
    return indexes.filter(function(row) { return row.IndexName === name; }).length !== 1;
  })) throw new Error('AiTrialPackageSchemaIncomplete');
  asArray(model.DataSets).forEach(function(set) {
    if (set.TableName === 'mci_ai_trial_application' && (set.Rows || set.Data || []).length)
      throw new Error('AiTrialPackageBusinessDataProhibited');
  });
  return [key];
}
`;

/** 只给声明新协议的 AI 包增加精确接口身份，不放宽历史数量、源码或权限门禁。 */
export function configureAiTrialPublishContract(source) {
  if (source.includes('OFFICIAL_AI_TRIAL_PACKAGE_CONTRACT_V1')) {
    if (!source.includes(trialPackageContract.trim())) throw new Error('AI_TRIAL_CONTRACT_CHANGED');
    return source;
  }
  const anchor = 'function validateV8FirstPackage(name, packageModel) {';
  const closure = '    assertExactEngineKeys(packageModel, expectedAiEngineKeys, name);';
  if (!source.includes(anchor) || source.split(closure).length !== 2)
    throw new Error('AI_TRIAL_PUBLISH_CONTROL_BASELINE_CHANGED');
  return source.replace(anchor, trialPackageContract + '\n' + anchor)
    .replace(closure, '    expectedAiEngineKeys = expectedAiEngineKeys.concat(validateOfficialAiTrialPackage(packageModel));\n' + closure);
}
