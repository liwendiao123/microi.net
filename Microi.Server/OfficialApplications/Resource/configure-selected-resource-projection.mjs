export const selectedProjectionHelpers = `
// OFFICIAL_SELECTED_PROJECTION_V1：显式选择已发布资源及其接口，避免覆盖并行开发的其它母版接口。
function readSelectedProjectionKeys() {
  if (text(PARAM.ProjectionScope).trim() !== 'Selected') return [];
  var input = asArray(PARAM.ApiEngineKeys), keys = [];
  if (!input.length || input.length > 32) throw new Error('SelectedProjectionKeysRequired');
  for (var index = 0; index < input.length; index++) {
    var key = text(input[index]).trim().toLowerCase();
    if (!/^[a-z0-9_.:-]{1,100}$/.test(key) || keys.indexOf(key) >= 0)
      throw new Error('SelectedProjectionKeyInvalid');
    keys.push(key);
  }
  return keys;
}
function requiredProjectionResources(scope) {
  if (scope === 'SystemLog') return ['app.microi.sys-log.json'];
  if (!scope) return officialApplicationResourceNames;
  if (scope !== 'Selected') throw new Error('升级资源接口投影作用范围无效：UnsupportedProjectionScope');
  var input = asArray(PARAM.Resources), names = [];
  if (!input.length || input.length > officialApplicationResourceNames.length)
    throw new Error('SelectedProjectionResourcesRequired');
  readSelectedProjectionKeys();
  for (var index = 0; index < input.length; index++) {
    var name = text(input[index].Name || input[index].ResourceName).trim();
    if (officialApplicationResourceNames.indexOf(name) < 0 || names.indexOf(name) >= 0)
      throw new Error('SelectedProjectionResourceInvalid');
    names.push(name);
  }
  return names.sort();
}
function selectPublishedProjections(projections) {
  var keys = readSelectedProjectionKeys();
  if (!keys.length) return projections;
  return keys.map(function(key) {
    var matches = projections.filter(function(row) { return text(row.Engine.ApiEngineKey).toLowerCase() === key; });
    if (matches.length !== 1) throw new Error('SelectedProjectionOwnerNotUnique:' + key);
    return matches[0];
  });
}
`;

/** 保留默认九包及系统日志范围；新范围只投影已验签包中的显式接口，不接受源码正文。 */
export function configureSelectedResourceProjection(source) {
  if (source.includes('OFFICIAL_SELECTED_PROJECTION_V1')) {
    if (!source.includes(selectedProjectionHelpers.trim())) throw new Error('SELECTED_PROJECTION_CONTRACT_CHANGED');
    return source;
  }
  const oldScope = `  // OFFICIAL_SYSTEM_LOG_PROJECTION_SCOPE_V1: exact optional owner, default nine unchanged.
  var projectionScope = text(PARAM.ProjectionScope).trim();
  if (projectionScope && projectionScope !== "SystemLog") {
    throw new Error("官方接口投影作用范围不支持");
  }
  var requiredResourceNames = projectionScope === "SystemLog"
    ? ["app.microi.sys-log.json"] : officialApplicationResourceNames;`;
  if (!source.includes(oldScope)
      || !source.includes('  // 三个发布控制面接口同时拥有独立资源副本。'))
    throw new Error('SELECTED_PROJECTION_BASELINE_CHANGED');
  return source.replace('function parseReconcileItems() {', selectedProjectionHelpers + '\nfunction parseReconcileItems() {')
    .replace(oldScope, "  var projectionScope = text(PARAM.ProjectionScope).trim();\n  var requiredResourceNames = requiredProjectionResources(projectionScope);")
    .replace('  // 三个发布控制面接口同时拥有独立资源副本。',
      '  projections = selectPublishedProjections(projections);\n\n  // 三个发布控制面接口同时拥有独立资源副本。');
}
