/* V8 ApiEngine | ApiEngineKey: xjy-service-account-follow-status | Version: v1.0.0 */
// 首页只开放本人查询。请求只传一次性微信码，外部不能选择同步动作、用户或服务号。
if (String(V8.OsClient).toLowerCase() !== 'xjy' || !V8.CurrentUser || !V8.CurrentUser.Id) {
  return { Code: 0, Msg: '关注状态暂不可用。' };
}
try {
  return V8.ApiEngine.Run('xjy-service-account-followers', {
    Action: 'Status', LoginCode: V8.Param && V8.Param.LoginCode
  });
} catch (error) {
  return { Code: 0, Msg: '关注状态暂不可用。' };
}
