/*
 * V8 ApiEngine
 * ApiEngineKey: xjy-service-account-followers
 * Version: v1.0.4
 * Function:
 * - 定时同步集福鲤服务号粉丝身份，为本人关注状态和原生绑定核验小程序与服务号身份。
 */

// 内部引擎 StopHttp=1。VerifyBinding 只返回服务端复核后的身份，由绑定接口负责写入。
var param = V8.Param || {};
// Quartz 把 JobName 放在顶层；只从固定的内部任务入口启动同步。
var action = param.JobName === 'xjy-service-account-followers-sync' && V8.InvokeType !== 'Client' ? 'Sync' : param.Action;
if (String(V8.OsClient).toLowerCase() !== 'xjy' || ['Status', 'Sync', 'VerifyBinding'].indexOf(action) < 0) {
  return { Code: 0, Msg: '不支持的关注核验操作。' };
}
if (action === 'Sync' && (param.JobName !== 'xjy-service-account-followers-sync' || V8.InvokeType === 'Client')) {
  return { Code: 0, Msg: '粉丝同步只允许租户后台任务。' };
}

function clean(value) { return value == null ? '' : String(value).trim(); }
function validAppId(value) { return /^wx[a-f0-9]{16}$/i.test(value); }
function validIdentity(value) { return typeof value === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(value); }
function read(table, where, fields) {
  var result = V8.FormEngine.GetFormData(table, { _Where: where.concat([['IsDeleted', '=', 0]]), _SelectFields: fields });
  return result && Number(result.Code) === 1 ? result.Data : null;
}
function requestWechat(path, params, body) {
  var options = { Url: 'https://api.weixin.qq.com' + path, GetParam: params, Timeout: 3 };
  if (body) {
    options.PostParam = body;
    options.ParamType = 'json';
  }
  var raw = body ? V8.Http.Post(options) : V8.Http.Get(options);
  var result = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!result || typeof result !== 'object' || (result.errcode != null && Number(result.errcode) !== 0)) {
    throw new Error('微信用户接口查询失败');
  }
  return result;
}
function getAccessToken(accountId) {
  var result = V8.ApiEngine.Run('get_weixin_access_token', { WxMpId: accountId });
  var value = clean(result && Number(result.Code) === 1 && result.Data ? result.Data.access_token : '');
  if (!value) throw new Error('公众号凭据不可用');
  return value;
}
function save(key, value, ttl) {
  if (V8.Cache.Set(key, value, ttl) !== true) throw new Error('粉丝同步缓存写入失败');
}

var verifyingBinding = action === 'VerifyBinding';
var data = { FollowStatus: 'unknown', FollowStatusVerified: false, NotificationEnabled: false };
var stage = 'Config';
try {
  var user = null;
  if (action !== 'Sync') {
    var userId = clean(V8.CurrentUser && V8.CurrentUser.Id);
    if (userId) user = read('sys_user', [['Id', '=', userId], ['State', '=', 1]], ['Id', 'WxMpId', 'WxOpenId']);
    if (!user) return { Code: 0, Msg: '关注状态暂不可用。' };
  }
  var rule = read('mic_msgset', [['Key', '=', 'xjy_repair_wechat']], ['WxTplMsgId', 'IsEnable']);
  var template = rule && clean(rule.WxTplMsgId) && read('wx_tpl_msg', [['Id', '=', rule.WxTplMsgId]], ['WxMpId', 'MiniProgramAppId']);
  var account = template && clean(template.WxMpId) && read('wx_mp', [['Id', '=', template.WxMpId]], ['Id', 'AppId', 'Name', 'GongzhonghaoID']);
  var miniAppId = clean(V8.SysConfig && V8.SysConfig.MiniProgramAppId);
  var mpAppId = clean(account && account.AppId);
  if (!account || !account.Id || !validAppId(miniAppId) || !validAppId(mpAppId) || miniAppId === mpAppId
      || miniAppId !== clean(template.MiniProgramAppId) || !/^gh_[a-zA-Z0-9]{6,40}$/.test(clean(account.GongzhonghaoID))) {
    return { Code: 0, Msg: '服务号或小程序配置待核对。' };
  }

  // 绑定范围包括两端 AppID；换发送号或换小程序时不会复用旧的微信身份。
  var prefix = 'ServiceAccountFollow:v1:' + miniAppId + ':' + mpAppId + ':';
  data.AccountName = clean(account.Name);
  data.Username = clean(account.GongzhonghaoID);
  data.NotificationEnabled = rule.IsEnable === true || Number(rule.IsEnable) === 1;

  if (action !== 'Sync') {
    if (!verifyingBinding && !data.NotificationEnabled) return { Code: 1, Data: data };
    if (!verifyingBinding && clean(user.WxMpId).toLowerCase() === clean(account.Id).toLowerCase() && validIdentity(clean(user.WxOpenId))) {
      // 已显式绑定目标服务号的业务账号与设置页共用核验结果，避免依赖开发者工具微信身份或粉丝缓存。
      var binding = V8.ApiEngine.Run('xjy-service-notification-binding', { Action: 'Status' });
      var bindingStatus = binding && Number(binding.Code) === 1 ? binding.Data : null;
      if (bindingStatus && bindingStatus.BindingStatus === 'bound' && clean(bindingStatus.Username) === data.Username
          && ['followed', 'not_followed'].indexOf(bindingStatus.FollowStatus) >= 0) {
        data.FollowStatus = bindingStatus.FollowStatus;
        data.FollowStatusVerified = true;
      }
      return { Code: 1, Data: data };
    }
    var loginCode = typeof param.LoginCode === 'string' ? param.LoginCode : '';
    var secret = clean(V8.SysConfig && V8.SysConfig.MiniProgramSec);
    if (!/^[A-Za-z0-9_-]{8,512}$/.test(loginCode) || !secret) return { Code: 1, Data: data };
    var session = requestWechat('/sns/jscode2session', {
      appid: miniAppId, secret: secret, js_code: loginCode, grant_type: 'authorization_code'
    });
    if (!validIdentity(session.openid)) return { Code: 1, Data: data };
    var miniKey = prefix + 'Mini:' + session.openid;
    // 微信本次未给 UnionID 时，只复用同一小程序 OpenID 曾经经微信核验的身份。
    var unionId = session.unionid == null || session.unionid === '' ? clean(V8.Cache.Get(miniKey)) : session.unionid;
    var openId = '';
    if (unionId !== '') {
      if (!validIdentity(unionId)) return { Code: 1, Data: data };
      openId = clean(V8.Cache.Get(prefix + 'Union:' + unionId));
    }
    if (!openId) {
      // 已取得微信身份但缺少服务号映射时，只允许首页引导。关注状态和绑定授权仍需微信核验。
      if (!verifyingBinding && !clean(user.WxOpenId)) data.FollowPromptEligible = true;
      return { Code: 1, Data: data };
    }
    if (!validIdentity(openId)) return { Code: 1, Data: data };
    var info = requestWechat('/cgi-bin/user/info', { access_token: getAccessToken(account.Id), openid: openId });
    if (verifyingBinding) {
      // 绑定需要微信实时返回同一 UnionID；仅有缓存和关注状态不能授权写入。
      if (info.openid === openId && info.unionid === unionId && info.subscribe === 1) {
        return { Code: 1, Data: { WxMpId: clean(account.Id), WxOpenId: openId } };
      }
      return { Code: 1, Data: data };
    }
    if (info.openid === openId && (info.subscribe === 0 || info.subscribe === 1)
        && (!info.unionid || info.unionid === unionId)) {
      data.FollowStatus = info.subscribe === 1 ? 'followed' : 'not_followed';
      data.FollowStatusVerified = true;
      if (session.unionid === unionId) {
        // 只缓存标识映射，不写业务账号或小程序会话。写缓存失败不丢弃本次已核验结果。
        try { V8.Cache.Set(miniKey, unionId, 180 * 86400); } catch (cacheError) {}
      }
    }
    return { Code: 1, Data: data };
  }

  // 每分钟最多读一页和三个资料批次，分布式门闩到期自动恢复。正常请求路径只查询一人。
  stage = 'Cursor';
  if (!data.NotificationEnabled || V8.Cache.Get(prefix + 'SyncInterval')
      || !V8.Cache.SetIfNotExists(prefix + 'SyncLease', '1', 55)) return { Code: 1, Data: { Skipped: true } };
  var cursorKey = prefix + 'SyncCursor';
  var savedCursor = V8.Cache.Get(cursorKey);
  var checkpoint = savedCursor ? JSON.parse(String(savedCursor)) : { cursor: '', page: null, offset: 0 };
  stage = 'AccessToken';
  var token = getAccessToken(account.Id);
  if (!checkpoint.page) {
    stage = 'FollowersPage';
    var page = requestWechat('/cgi-bin/user/get', { access_token: token, next_openid: checkpoint.cursor });
    var ids = page.data && Array.isArray(page.data.openid) ? page.data.openid : [];
    if (!Number.isInteger(page.count) || page.count !== ids.length || ids.length > 10000
        || ids.some(function(id) { return !validIdentity(id); })) throw new Error('粉丝页回包不完整');
    var next = clean(page.next_openid);
    if (ids.length && next && (!validIdentity(next) || next === checkpoint.cursor)) throw new Error('粉丝页游标无效');
    checkpoint = { cursor: checkpoint.cursor, next: '', offset: 0, page: { ids: ids, next: ids.length ? next : '' } };
    save(cursorKey, JSON.stringify(checkpoint), 7 * 86400);
  }

  var mapped = 0;
  for (var chunk = 0; chunk < 3 && checkpoint.offset < checkpoint.page.ids.length; chunk++) {
    stage = 'FollowerDetails';
    var batch = checkpoint.page.ids.slice(checkpoint.offset, checkpoint.offset + 100);
    var response = requestWechat('/cgi-bin/user/info/batchget', { access_token: token }, {
      user_list: batch.map(function(id) { return { openid: id, lang: 'zh_CN' }; })
    });
    var users = response.user_info_list;
    if (!Array.isArray(users) || users.length !== batch.length) throw new Error('粉丝批次回包不完整');
    var remaining = new Set(batch);
    for (var index = 0; index < users.length; index++) {
      var row = users[index];
      if (!row || !remaining.delete(row.openid) || (row.subscribe !== 0 && row.subscribe !== 1)) {
        throw new Error('粉丝批次身份不匹配');
      }
    }
    for (var index = 0; index < users.length; index++) {
      var row = users[index];
      if (row.subscribe !== 1 || !validIdentity(row.unionid)) continue;
      var key = prefix + 'Union:' + row.unionid;
      var previous = clean(V8.Cache.Get(key));
      // 遇到身份冲突不猜测，不让此记录参与后续提醒。已取关的身份保留至过期。
      save(key, previous && previous !== row.openid ? '!' : row.openid, 180 * 86400);
      if (!previous || previous === row.openid) mapped++;
    }
    checkpoint.offset += batch.length;
    save(cursorKey, JSON.stringify(checkpoint), 7 * 86400);
  }

  var pageComplete = checkpoint.offset === checkpoint.page.ids.length;
  var cycleComplete = pageComplete && !checkpoint.page.next;
  stage = 'Checkpoint';
  if (pageComplete) save(cursorKey, JSON.stringify({ cursor: checkpoint.page.next, page: null, offset: 0 }), 7 * 86400);
  if (cycleComplete) save(prefix + 'SyncInterval', '1', 600);
  return { Code: 1, Data: { Mapped: mapped, PageComplete: pageComplete, CycleComplete: cycleComplete } };
} catch (error) {
  // 上游故障、缓存不可用或格式异常不会变成未关注，也不会让首页触发会话失效。
  if (verifyingBinding) return { Code: 0, Msg: '微信身份核验暂时失败，请稍后重试。' };
  if (action === 'Status') return { Code: 1, Data: data };
  return { Code: 0, Msg: '服务号粉丝同步失败，将从已保存游标重试。', DataAppend: { Stage: stage } };
}
