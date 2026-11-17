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
 * Version: v1.0.0
 * 功能说明：管理员读取、预演并保存已有媒体池的图片/视频并发上限。
 * 固定身份、租户、版本及持久锁交给可信原子处理；不接收完整运行配置。
 */
var input = JSON.parse(JSON.stringify(V8.Param || {}));
var action = String(input.Action || '').trim();
if (['Inspect', 'Plan', 'Save'].indexOf(action) < 0) {
  return { Code: 0, Msg: '不支持的媒体并发配置操作。' };
}
// 只剥离此 HTTP 入口的固定传输字段；未知业务字段和伪造身份必须拒绝。
var transport = ['ApiEngineKey', 'ApiAddress', '_ClientType', '_InvokeType', '_Lang',
  'OsClient', 'OsClientType', 'OsClientNetwork', 'Did'];
var allowed = action === 'Inspect' ? [] : action === 'Plan'
  ? ['ExpectedRevision', 'ImageConcurrency', 'VideoConcurrency']
  : ['ExpectedRevision', 'ConfirmExecution', 'ImageConcurrency', 'VideoConcurrency'];
var parameters = {};
var keys = Object.keys(input);
for (var index = 0; index < keys.length; index++) {
  var key = keys[index];
  if (key === 'Action' || transport.indexOf(key) >= 0) continue;
  if (allowed.indexOf(key) < 0) return { Code: 0, Msg: '媒体并发配置包含不支持的参数。' };
  parameters[key] = input[key];
}
return V8.Method.RunPlatformApiRuntime({
  RuntimeKey: 'LocalMediaLimits', Action: action, Param: parameters
});
