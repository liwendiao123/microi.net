/*
 * V8 ApiEngine
 * ApiEngineKey: xjy-service-notification-binding
 * Version: v1.0.5
 * Function:
 * - 本人服务号通知状态、微信小程序原生确认绑定及旧版 OAuth 兼容；保留既有绑定与权限，保护微信身份和凭据。
 */

// 用户与租户只来自当前会话。小程序身份和公众号身份不能互相替代。
var action = String(V8.Param.Action || 'Status');
if (['Status', 'Prepare', 'Authorize', 'BindMiniProgram'].indexOf(action) < 0) return { Code: 0, Msg: '不支持的绑定动作。' };
var userId = String(V8.CurrentUser && V8.CurrentUser.Id || '').trim();
if (!userId) return { Code: 1001, Msg: '请先登录后开启服务号通知。' };

// 只提取本次需要的字段；读取失败与尚未绑定必须分开，不能把失败当作空数据。
function read(table, query, message) {
  var result = V8.FormEngine.GetFormData(table, query, V8.DbTrans);
  if (!result || result.Code !== 1 || !result.Data) throw { bindingMessage: message };
  return JSON.parse(JSON.stringify(result.Data));
}
function clean(value) { return String(value === null || typeof value === 'undefined' ? '' : value).trim(); }
function same(left, right) { return clean(left).toLowerCase() === clean(right).toLowerCase(); }

// 授权地址只能由固定平台网关产生，额外核对发送AppId、回调和一次性state；不接受前端URL。
function validAuthorizeUrl(url, account) {
  if (!/^https:\/\/open\.weixin\.qq\.com\/connect\/oauth2\/authorize\?[^#]+#wechat_redirect$/.test(url)) return false;
  var values = {}, parts = url.split('?')[1].split('#')[0].split('&');
  try {
    for (var index = 0; index < parts.length; index++) {
      var pair = parts[index].split('='), key = decodeURIComponent(pair.shift());
      if (Object.prototype.hasOwnProperty.call(values, key)) return false;
      values[key] = decodeURIComponent(pair.join('='));
    }
  } catch (error) { return false; }
  var callback = clean(V8.SysConfig.ApiBase).replace(/\/$/, '') + '/WeChat/UserInfoCallback?OsClient=' + encodeURIComponent(V8.OsClient);
  return values.appid === account.AppId && values.redirect_uri === callback
    && values.response_type === 'code' && values.scope === 'snsapi_userinfo'
    && /^[a-f0-9]{32}$/i.test(values.state || '');
}

try {
  var user = read('sys_user', { Id: userId, _Where: [['State', '=', 1], ['IsDeleted', '=', 0]],
    _SelectFields: ['Id', 'State', 'IsDeleted', 'WxMpId', 'WxOpenId'] }, '账号不存在、已停用或暂时无法读取。');
  if (Number(user.State) !== 1 || Number(user.IsDeleted || 0) !== 0) return { Code: 0, Msg: '账号已停用。' };
  var rule = read('mic_msgset', { _Where: [['Key', '=', 'xjy_repair_wechat'], ['IsDeleted', '=', 0]],
    _SelectFields: ['Id', 'WxTplMsgId', 'IsEnable'] }, '服务号通知尚未配置，请联系管理员。');
  if (!clean(rule.WxTplMsgId)) return { Code: 0, Msg: '服务号通知模板尚未配置，请联系管理员。' };
  var template = read('wx_tpl_msg', { Id: rule.WxTplMsgId, _Where: [['IsDeleted', '=', 0]],
    _SelectFields: ['Id', 'WxMpId'] }, '服务号通知模板尚未配置，请联系管理员。');
  if (!clean(template.WxMpId)) return { Code: 0, Msg: '通知模板未指定发送服务号，请联系管理员。' };
  var account = read('wx_mp', { Id: template.WxMpId, _Where: [['IsDeleted', '=', 0]],
    _SelectFields: ['Id', 'Name', 'AppId', 'GongzhonghaoID'] }, '通知发送服务号暂时不可用，请联系管理员。');
  if (!account.Id || !account.AppId || !/^gh_[a-zA-Z0-9]{6,40}$/.test(clean(account.GongzhonghaoID))) {
    return { Code: 0, Msg: '通知发送服务号配置不完整，请联系管理员。' };
  }
  var bound = same(user.WxMpId, account.Id) && Boolean(clean(user.WxOpenId));
  var conflict = !same(user.WxMpId, account.Id) && Boolean(clean(user.WxOpenId));
  var data = { AccountName: clean(account.Name), Username: account.GongzhonghaoID,
    BindingStatus: conflict ? 'conflict' : bound ? 'bound' : 'authorization_required',
    FollowStatus: 'unknown', Ready: false,
    NotificationEnabled: rule.IsEnable === true || Number(rule.IsEnable) === 1 };

  if (action === 'Status') {
    if (bound) {
      // 只核验当前账号在指定服务号的关注状态；凭据不进入返回、日志或客户端。
      try {
        var tokenResult = V8.ApiEngine.Run('get_weixin_access_token', { WxMpId: account.Id });
        var token = clean(tokenResult && tokenResult.Code === 1 && tokenResult.Data && tokenResult.Data.access_token);
        if (token) {
          var raw = V8.Http.Get({ Url: 'https://api.weixin.qq.com/cgi-bin/user/info',
            GetParam: { access_token: token, openid: clean(user.WxOpenId), lang: 'zh_CN' }, Timeout: 8 });
          var info = typeof raw === 'string' ? JSON.parse(raw) : raw;
          if (info && !info.errcode && (info.subscribe === 0 || info.subscribe === 1)) {
            data.FollowStatus = info.subscribe === 1 ? 'followed' : 'not_followed';
          } else if (info && Number(info.errcode) === 40003) {
            // 微信明确拒绝旧OpenId时才引导重新授权；令牌/网络异常仍保留unknown。
            data.BindingStatus = 'authorization_required';
          }
        }
      } catch (error) { /* 微信不可达时保持unknown，允许用户重试，不能伪报未关注或已开启。 */ }
    }
    data.Ready = bound && data.FollowStatus === 'followed';
    return { Code: 1, Data: data };
  }

  if (conflict) return { Code: 0, Msg: '当前账号已有其它或归属不明的服务号绑定，请联系管理员核对后再授权。' };
  if (action === 'BindMiniProgram') {
    var code = V8.Param.LoginCode;
    if (clean(V8.OsClient).toLowerCase() !== 'xjy' || typeof code !== 'string' || !/^[A-Za-z0-9_-]{8,512}$/.test(code)) {
      return { Code: 0, Msg: '未取得有效的微信身份，请从小程序重新确认绑定。' };
    }
    var verified = V8.ApiEngine.Run('xjy-service-account-followers', { Action: 'VerifyBinding', LoginCode: code }, V8.DbTrans);
    if (!verified || Number(verified.Code) !== 1) return { Code: 0, Msg: '微信身份核验暂时失败，请稍后重试。' };
    var verifiedOpenId = clean(verified.Data && verified.Data.WxOpenId);
    if (!verified.Data || !same(verified.Data.WxMpId, account.Id) || !/^[A-Za-z0-9_-]{8,128}$/.test(verifiedOpenId)) {
      return { Code: 0, Msg: '暂未匹配到当前微信的关注记录。请用同一个微信关注服务号，稍后再试。' };
    }
    if (bound && clean(user.WxOpenId) !== verifiedOpenId) {
      return { Code: 0, Msg: '当前账号已有另一微信绑定，请联系管理员核对。' };
    }
    // 入口按租户与接口 Key 串行。先检查服务号身份的归属，再条件更新本人，保护已有绑定和并发修改。
    var duplicate = V8.FormEngine.GetFormData('sys_user', {
      _Where: [['WxMpId', '=', account.Id], ['WxOpenId', '=', verifiedOpenId], ['State', '=', 1],
        ['IsDeleted', '=', 0], ['Id', '<>', userId]],
      _SelectFields: ['Id']
    }, V8.DbTrans);
    if (!duplicate || Number(duplicate.Code) !== 2) {
      return { Code: 0, Msg: duplicate && Number(duplicate.Code) === 1
        ? '当前微信已绑定其他业务账号。' : '暂时无法核验微信绑定归属，请稍后重试。' };
    }
    if (!bound) {
      var bindingSave = V8.FormEngine.UptFormDataByWhere('sys_user', {
        _Where: [['Id', '=', userId], ['State', '=', 1], ['IsDeleted', '=', 0],
          ['WxMpId', '=', user.WxMpId == null ? null : user.WxMpId],
          ['WxOpenId', '=', user.WxOpenId == null ? null : user.WxOpenId]],
        WxMpId: account.Id, WxOpenId: verifiedOpenId
      }, V8.DbTrans);
      if (!bindingSave || Number(bindingSave.Code) !== 1) return { Code: 0, Msg: '绑定保存失败，请稍后重试。' };
      var bindingReadback = read('sys_user', {
        Id: userId, _Where: [['State', '=', 1], ['IsDeleted', '=', 0]], _SelectFields: ['WxMpId', 'WxOpenId']
      }, '绑定回读失败，请稍后重试。');
      if (!same(bindingReadback.WxMpId, account.Id) || clean(bindingReadback.WxOpenId) !== verifiedOpenId) {
        return { Code: 0, Msg: '账号绑定已变化，请重新核验。' };
      }
      var bindingRefresh = V8.Method.RefreshLoginUser(userId, V8.OsClient);
      if (!bindingRefresh || Number(bindingRefresh.Code) !== 1) return { Code: 0, Msg: '绑定身份刷新失败，请稍后重试。' };
    }
    return { Code: 1, Data: { BindingStatus: 'bound' } };
  }
  if (action === 'Prepare') {
    if (!same(user.WxMpId, account.Id)) {
      // 仅在用户主动开启后补空身份的服务号归属，不写入/清空任何OpenId；条件更新保护并发变更。
      var saved = V8.FormEngine.UptFormDataByWhere('sys_user', {
        _Where: [['Id', '=', userId], ['State', '=', 1], ['IsDeleted', '=', 0],
          ['WxMpId', '=', user.WxMpId == null ? null : user.WxMpId],
          ['WxOpenId', '=', user.WxOpenId == null ? null : user.WxOpenId]], WxMpId: account.Id
      }, V8.DbTrans);
      if (!saved || saved.Code !== 1) return { Code: 0, Msg: '绑定准备失败，请重试。' };
      var after = read('sys_user', { Id: userId, _SelectFields: ['WxMpId', 'WxOpenId'] }, '绑定准备回读失败。');
      if (!same(after.WxMpId, account.Id) || clean(after.WxOpenId)) return { Code: 0, Msg: '账号绑定已变化，请刷新后重试。' };
    }
    var refreshed = V8.Method.RefreshLoginUser(userId, V8.OsClient);
    if (!refreshed || refreshed.Code !== 1) return { Code: 0, Msg: '登录身份刷新失败，请稍后重试。' };
    // 先返回并提交，客户端下一次请求才进入OAuth，避免同事务读取尚未提交的账号归属。
    return { Code: 1, Data: { Prepared: true } };
  }
  if (!same(user.WxMpId, account.Id)) return { Code: 0, Msg: '请先完成绑定准备。' };
  var projection = V8.Method.RefreshLoginUser(userId, V8.OsClient);
  if (!projection || projection.Code !== 1) return { Code: 0, Msg: '登录身份刷新失败，请稍后重试。' };
  var oauth = V8.ApiEngine.Run('platform-wechat-oauth', { Action: 'BindSysUser', OsClient: V8.OsClient, ReturnUrl: '' });
  var response = oauth && oauth.Code === 1 && oauth.DataAppend && oauth.DataAppend.HttpResponse;
  var authorizeUrl = clean(response && response.Headers && response.Headers.Location);
  if (!response || Number(response.StatusCode) !== 302 || !validAuthorizeUrl(authorizeUrl, account)) {
    return { Code: 0, Msg: '服务号授权入口暂不可用，请稍后重试或联系管理员检查授权回调配置。' };
  }
  return { Code: 1, Data: { AuthorizeUrl: authorizeUrl } };
} catch (error) {
  return { Code: 0, Msg: error.bindingMessage || '服务号绑定暂不可用，请重试。' };
}
