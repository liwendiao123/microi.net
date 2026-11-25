/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：AI助手
 * ApiEngineKey：platform-local-media-limits
 * 从可信吾码官方应用源安装、更新或重新安装“AI助手”，都会以官方源码恢复此 Managed 接口。
 * 强烈建议仅修改该应用声明的 CreateIfMissing 个性化 Hook；若当前阶段没有 Hook，
 * 请新增独立租户接口并由官方接口通过受支持扩展点调用，禁止直接修改本接口。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-local-media-limits
 * Version: v1.2.0
 * Function:
 * - 管理员读取、预演并保存已有媒体池的图片/视频并发上限。
 * - 图片和视频的执行及等待时限各自配置，使用同一管理员及版本校验。
 * - 固定身份、租户、版本及持久锁交给可信原子处理；不接收完整运行配置。
 */

// 租户历史全局调试器会注入这个占位值；克隆前检查，防止 JSON 抹掉非法函数或归一化非有限数字。
// 它永远不参与动作、身份、版本或配置，不允许对象借调试占位绕过业务白名单。
var rawInput = V8.Param || {};
var debugPlaceholder = rawInput.TestParam1;
if (debugPlaceholder != null && !((typeof debugPlaceholder === 'string' && debugPlaceholder.length <= 200)
  || (typeof debugPlaceholder === 'number' && Number.isFinite(debugPlaceholder))
  || typeof debugPlaceholder === 'boolean')) {
  return { Code: 0, Msg: '媒体并发配置的历史调试参数格式不合法。' };
}
var input;
try { input = JSON.parse(JSON.stringify(rawInput)); }
catch (error) { return { Code: 0, Msg: '媒体并发配置参数不是合法的 JSON。' }; }
if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.Action !== 'string') {
  return { Code: 0, Msg: '媒体并发配置操作格式不合法。' };
}
var action = String(input.Action || '').trim();
var measurements = ['InspectMeasurement', 'PlanMeasurement', 'StartMeasurement',
  'GetMeasurement', 'CancelMeasurement', 'ApproveMeasurement'];
if (['Inspect', 'Plan', 'Save', 'PlanTimeouts', 'SaveTimeouts'].concat(measurements).indexOf(action) < 0) {
  return { Code: 0, Msg: '不支持的媒体并发配置操作。' };
}
// 只剥离此 HTTP 入口的固定传输字段；未知业务字段和伪造身份必须拒绝。
var transport = ['ApiEngineKey', 'ApiAddress', '_ClientType', '_InvokeType', '_Lang',
  'OsClient', 'OsClientType', 'OsClientNetwork', 'Did', '_DeviceId', '_HttpMethod',
  '_RequestPath', '_RequestScheme', '_RequestHost', '_RequestPathBase',
  '_RequestApiEngineKey', '_RouteValues', '_RawBody', '_ContentType', 'TestParam1'];
var allowed = action === 'Inspect' ? [] : action === 'Plan'
  ? ['ExpectedRevision', 'ImageConcurrency', 'VideoConcurrency']
  : ['ExpectedRevision', 'ConfirmExecution', 'ImageConcurrency', 'VideoConcurrency'];
if (action === 'PlanTimeouts') allowed = ['ExpectedRevision', 'Timeouts'];
if (action === 'SaveTimeouts') allowed = ['ExpectedRevision', 'ConfirmExecution', 'Timeouts'];
// 测量和生产批准使用不同动作；普通 V8 仅转交业务号及固定 worker，
// 完整原始采样复核、原单恢复、取消边界和审批数字均由可信原子处理。
if (measurements.indexOf(action) >= 0) {
  allowed = action === 'InspectMeasurement' ? [] : action === 'GetMeasurement' ? ['PlanId']
    : action === 'CancelMeasurement' ? ['PlanId', 'ConfirmExecution']
    : action === 'ApproveMeasurement' ? ['PlanId', 'ExpectedRevision', 'ConfirmExecution']
    : action === 'PlanMeasurement' ? ['RequestId', 'ExpectedRevision', 'Items']
    : ['RequestId', 'ExpectedRevision', 'Items', 'PlanSha256', 'ConfirmExecution'];
}
var parameters = {};
var keys = Object.keys(input);
for (var index = 0; index < keys.length; index++) {
  var key = keys[index];
  if (key === 'Action' || transport.indexOf(key) >= 0) continue;
  if (allowed.indexOf(key) < 0) {
    // 只返回有界安全键名供调用链排错，不返回原值、请求正文或秘密，也不按前缀宽放未知字段。
    return { Code: 0, Msg: '媒体并发配置包含不支持的参数。',
      Data: { UnsupportedParameter: String(key).replace(/[^A-Za-z0-9_.-]/g, '?').slice(0, 80) } };
  }
  parameters[key] = input[key];
}
return V8.Method.RunPlatformApiRuntime({
  RuntimeKey: 'LocalMediaLimits', Action: action, Param: parameters
});
