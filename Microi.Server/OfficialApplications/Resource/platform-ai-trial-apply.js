/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：AI助手
 * ApiEngineKey：platform-ai-trial-apply
 * 从可信官方应用源安装、更新或重新安装“AI助手”，都会以官方源码恢复此 Managed 接口。
 * 租户扩展应使用独立接口，不在本接口加入个性化代码。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-ai-trial-apply
 * Version: v1.0.2
 * Function:
 * - 匿名领取一次 100000 Token 的官方中转凭据；按可信 IP 和上海自然日限制，
 * - 同一随机请求号幂等恢复原凭据；不创建登录账号，不接受调用方指定 IP 或额度。
 */

function applyTrial() {
var input = JSON.parse(JSON.stringify(V8.Param || {}));
if (input._HttpMethod && String(input._HttpMethod).toUpperCase() !== 'POST') {
  return { Code: 0, Msg: '请使用 POST 请求申请。', Data: { ReasonCode: 'METHOD_NOT_ALLOWED' } };
}
var requestId = String(input.RequestId || '');
var source = String(input.Source || 'manual');
var target = String(input.TargetOsClient || '');
if (!/^[0-9a-f]{64}$/.test(requestId)
    || !/^(manual|installer|saas)$/.test(source)
    || (target && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,49}$/.test(target))) {
  return { Code: 0, Msg: '请求号必须是 32 字节随机值的十六进制字符串，且来源和租户标识须有效。',
    Data: { ReasonCode: 'INVALID_REQUEST' } };
}
if (String(V8.OsClient || '').toLowerCase() !== 'itdos') {
  return { Code: 0, Msg: '请使用官方申请地址。', Data: { ReasonCode: 'OFFICIAL_ONLY' } };
}
var forbidden = ['IP', 'Ip', 'ClientIP', 'ClientIp', 'RemoteIpAddress', 'GiftTokens', 'RemainingTokens', 'ApiKey', 'ApiKeyHash'];
for (var forbiddenIndex = 0; forbiddenIndex < forbidden.length; forbiddenIndex++) {
  if (Object.prototype.hasOwnProperty.call(input, forbidden[forbiddenIndex])) {
    return { Code: 0, Msg: '客户端不能指定网络身份、密钥或额度。', Data: { ReasonCode: 'INVALID_REQUEST' } };
  }
}
if (!V8.Method || typeof V8.Method.GetTrustedClientIP !== 'function') {
  return { Code: 0, Msg: '官方节点尚未更新可信领取协议，请稍后重试。', Data: { ReasonCode: 'RUNTIME_UNAVAILABLE' } };
}
var address = V8.Method.GetTrustedClientIP();
if (!address || Number(address.Code) !== 1 || !address.Data) {
  return { Code: 0, Msg: '无法确认客户端地址。', Data: { ReasonCode: 'CLIENT_ADDRESS_UNAVAILABLE' } };
}
var digest = function (value) { return String(V8.EncryptHelper.Sha256Hex(value)).toLowerCase(); };
var ipHash = digest(String(address.Data));
var day = String(System.DateTime.UtcNow.AddHours(8).ToString('yyyy-MM-dd'));
var ipDayKey = digest(day + '\n' + ipHash);
var requestHash = digest(requestId);
var database = V8.DbTrans || V8.Db;
var existing = database.FromSql('SELECT Id,RequestHash,IpHash,Source,TargetOsClient,ApiKeyCipher,Status FROM mci_ai_trial_application WHERE RequestHash=@request')
  .AddInParameter('request', requestHash).First();

function restoreGrant(row) {
  if (String(row.IpHash) !== ipHash || String(row.Source) !== source
      || String(row.TargetOsClient || '') !== target || String(row.Status) !== 'Issued') {
    return { Code: 0, Msg: '请求号已绑定其它领取信息或凭据已停用。', Data: { ReasonCode: 'REQUEST_CONFLICT' } };
  }
  var key = String(V8.Method.UnprotectApiEngineSecret(String(row.ApiKeyCipher)));
  if (!/^sk-microi-trial-[0-9a-f]{64}$/.test(key)) throw new Error('领取凭据校验失败。');
  return { Code: 1, Msg: '已取得免费试用额度。', Data: {
    ApplicationId: String(row.Id), ApiKey: key, Endpoint: 'https://api.microi.net/v1',
    GiftTokens: 100000, Replayed: true
  } };
}
if (existing) return restoreGrant(existing);
var id = String(V8.Method.NewGuid());
var apiKey = 'sk-microi-trial-' + String(V8.Method.NewGuid()).replace(/-/g, '') + String(V8.Method.NewGuid()).replace(/-/g, '');
var cipher = String(V8.Method.ProtectApiEngineSecret(apiKey));
var now = String(System.DateTime.UtcNow.ToString('yyyy-MM-dd HH:mm:ss'));
// 两个唯一约束在同一数据库事务内裁决并发；不能以缓存先查后写代替额度约束。
var affected = database.FromSql('INSERT IGNORE INTO mci_ai_trial_application (Id,CreateTime,UpdateTime,IsDeleted,RequestHash,IpHash,IpDayKey,ApplyDay,Source,TargetOsClient,ApiKeyHash,ApiKeyCipher,KeySuffix,GiftTokens,Status) VALUES (@id,@now,@now,0,@request,@ip,@daily,@day,@source,@target,@keyHash,@cipher,@suffix,100000,@status)')
  .AddInParameter('id', id).AddInParameter('now', now).AddInParameter('request', requestHash)
  .AddInParameter('ip', ipHash).AddInParameter('daily', ipDayKey).AddInParameter('day', day)
  .AddInParameter('source', source).AddInParameter('target', target).AddInParameter('keyHash', digest(apiKey))
  .AddInParameter('cipher', cipher).AddInParameter('suffix', apiKey.slice(-6))
  .AddInParameter('status', 'Issued').ExecuteNonQuery();
if (Number(affected) !== 1) {
  var winner = database.FromSql('SELECT Id,RequestHash,IpHash,Source,TargetOsClient,ApiKeyCipher,Status FROM mci_ai_trial_application WHERE RequestHash=@request FOR UPDATE')
    .AddInParameter('request', requestHash).First();
  if (winner) return restoreGrant(winner);
  return { Code: 0, Msg: '此公网 IP 今天已领取免费额度，请明天再试。', Data: { ReasonCode: 'IP_DAILY_LIMIT', TimeZone: 'Asia/Shanghai' } };
}
return { Code: 1, Msg: '已领取 100000 Token 免费试用额度。', Data: {
  ApplicationId: id, ApiKey: apiKey, Endpoint: 'https://api.microi.net/v1',
  GiftTokens: 100000, Replayed: false
} };
}
var result = applyTrial();
var body = JSON.stringify(result);
result.DataAppend = { HttpResponse: {
  StatusCode: result.Data && result.Data.ReasonCode === 'METHOD_NOT_ALLOWED' ? 405 : 200,
  ContentType: 'application/json; charset=utf-8', Body: body,
  Headers: { 'Cache-Control': 'no-store', 'Pragma': 'no-cache', 'X-Content-Type-Options': 'nosniff' }
} };
return result;
