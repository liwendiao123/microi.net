/*
 * V8 ApiEngine
 * ApiEngineKey: xjy-order-expiry-list
 * Version: v1.1.1
 * Function:
 * - 按原合同菜单及完整筛选分页展示订单，关联 Tab 沿用个人数据范围，临期优先；客户顶部完整统计使用独立查询。
 */

var MENU = 'fc56123e-cfa1-4690-a6a4-929f202a817b';
var API = 'https://api.jifulii.com/api/FormEngine/GetTableData';
var FIELDS = ['KehuMC','DingdanBH','XinLDD','DingdanHZFS','DingdanZT','IsDingdanHT','HetongZT','DingdanSFXQ','YewuY','YewuYDH','DingdanJE','YujiSKSJ','LianxiR','LianxiDH','Chengshi','XiangxiDZ','TenantName','FuwuKSSJ','FuwuJSSJ','HuanxinJE','HetongJSSJ','DingdanZTZ','Id','CreateTime','UpdateTime'];
var SORTS = ['CreateTime','UpdateTime','KehuMC','DingdanBH','DingdanJE','HetongJSSJ','HetongKSSJ','FuwuKSSJ','FuwuJSSJ','Id'];

// 仅接受正常列表协议；身份、SQL、表/菜单选择和服务器地址均不能由请求替换。
function input() {
  var p = JSON.parse(JSON.stringify(V8.Param || {}));
  var allowed = ['ModuleEngineKey','FormEngineKey','_SysMenuId','_PageIndex','_PageSize','_Where','Keyword','_Keyword','_Search','_SearchEqual','_SearchDateTime','_SearchNumber','_OrderBy','_OrderByType','_OrderBys','_SelectFields','_IsTree','IsDeleted','_TableChildAuth','OsClient','_Lang','TestParam1'];
  // HTTP 宿主在解析正文后自动注入这些元数据；内部 MCP 执行并不经过这段 HTTP 管线。
  // 明确丢弃完整宿主字段集，只转发下面白名单的列表参数，不解析原始正文或从路由取身份。
  var transport = ['ApiEngineKey','ApiAddress','_ClientType','_DeviceId','_InvokeType','_ClientIP',
    '_HttpMethod','_RequestMethod','_RequestPath','_RequestScheme','_RequestHost','_RequestPathBase',
    '_ContentType','_RawBody','_RouteValues','_RequestApiEngineKey'];
  Object.keys(p).forEach(function(k) {
    if (transport.indexOf(k) >= 0) { delete p[k]; return; }
    if (allowed.indexOf(k) < 0) throw new Error('不支持的列表参数：' + k);
  });
  // 小程序自定义列表使用 Keyword，PC 使用 _Keyword；统一后再进入原授权查询。
  // 空别名不覆盖有效搜索，冲突或非法结构拒绝，避免搜索被静默忽略而返回全列表。
  var keywords = ['_Keyword','Keyword'].map(function(k) {
    if (p[k] === undefined || p[k] === null) return '';
    if (typeof p[k] !== 'string' || p[k].length > 200) throw new Error('搜索关键词不正确');
    return p[k].trim();
  });
  if (keywords[0] && keywords[1] && keywords[0] !== keywords[1]) throw new Error('搜索关键词冲突');
  if (p.Keyword !== undefined || p._Keyword !== undefined) p._Keyword = keywords[0] || keywords[1];
  delete p.Keyword;
  if (p.OsClient && String(p.OsClient).toLowerCase() !== 'xjy') throw new Error('合同订单租户不匹配');
  // 标准 PC 请求自动附加语言标识，保留本地化协议但不把它作为身份或查询范围。
  if (p._Lang !== undefined && (typeof p._Lang !== 'string' || !/^[A-Za-z0-9_-]{0,35}$/.test(p._Lang))) throw new Error('语言参数不正确');
  if (p.TestParam1 !== undefined && p.TestParam1 !== null && ((typeof p.TestParam1 === 'object') || String(p.TestParam1).length > 200)) throw new Error('调试参数不正确');
  if (p.ModuleEngineKey && [MENU,'Diy_Dingdan'].indexOf(String(p.ModuleEngineKey)) < 0) throw new Error('合同订单菜单不匹配');
  if (p._SysMenuId && p._SysMenuId !== MENU) throw new Error('合同订单菜单不匹配');
  if (p.FormEngineKey && String(p.FormEngineKey).toLowerCase() !== 'diy_dingdan') throw new Error('合同订单表不匹配');
  if (p.IsDeleted && Number(p.IsDeleted) !== 0) throw new Error('临期列表不支持回收站');
  if (p._IsTree === true) throw new Error('临期列表不支持树查询');
  return p;
}

// 当前会话重新进入普通 HTTP 授权链，避免服务端可信 FormEngine 调用扩大客服数据范围。
function headers() {
  if (String(V8.OsClient || '').toLowerCase() !== 'xjy' || !V8.CurrentUser || !V8.CurrentUser.Id) throw new Error('请登录后查看合同订单');
  var session = V8.Method.GetCurrentToken();
  if (!session || !session.CurrentUser || String(session.CurrentUser.Id) !== String(V8.CurrentUser.Id) || String(session.OsClient).toLowerCase() !== 'xjy') throw new Error('当前登录会话不可用');
  var token = String(session.Token || '').replace(/^Bearer\s+/i,'').trim();
  if (!token || /[\r\n]/.test(token)) throw new Error('当前登录会话不可用');
  return {Authorization:'Bearer ' + token,osclient:'xjy'};
}

// 查询日固定为上海自然日；同一次请求的计数、分页和标签使用同一日期。
// 关联 Tab 沿用合同菜单的个人范围，目标表单 Read/字段权限仍由普通客户端入口重新核验。
// Id 为 NULL 的空查询只验证能力，不借用“我的订单”结果范围或读取任何客户业务行。
function requireRelatedOrderRead(headers, requireAmount) {
  var response = V8.Http.PostResponse({
    Url: 'https://api.jifulii.com/api/FormEngine/GetTableData', Headers: headers, ParamType: 'json',
    PostParamString: JSON.stringify({ FormEngineKey: 'Diy_Dingdan', _SysMenuId: 'fc56123e-cfa1-4690-a6a4-929f202a817b',
      _Where: [['Id', '=', null]], _SelectFields: ['Id'], _PageIndex: 1, _PageSize: 1, _IsTree: false }), Timeout: 10
  });
  if (!response || Number(response.StatusCode) !== 200 || response.ErrorMessage) throw new Error('合同读取权限校验失败');
  var result = JSON.parse(String(response.Content || '{}'));
  if (Number(result.Code) !== 1) throw new Error(result.Msg || '当前账号没有合同表单读取权限');
  var access = result.DataAppend && result.DataAppend.FieldAccess;
  var amountKey = access && access.Fields && Object.keys(access.Fields).filter(function(key) { return key.toLowerCase() === 'dingdanje'; })[0];
  var amount = amountKey ? access.Fields[amountKey] : null;
  if (requireAmount && (amount ? amount.Visible === false : access && access.DefaultVisible === false)) {
    throw new Error('当前账号没有合同金额字段查看权限');
  }
}

function todayShanghai() { return new Date(Date.now() + 8*3600000).toISOString().slice(0,10); }
function plusDays(day, n) { return new Date(Date.parse(day + 'T00:00:00Z') + n*86400000).toISOString().slice(0,10); }
function term(name,type,value) { return {Name:name,Type:type,Value:value,AndOr:'AND'}; }
function group(items,connector) {
  var rows = JSON.parse(JSON.stringify(items));
  if (!rows.length) return rows;
  rows[0].AndOr = connector || 'AND';
  rows[0].GroupStart = true;
  rows[rows.length-1].GroupEnd = true;
  return rows;
}

// 每条条件先转为同一协议，再把完整用户表达式括起来，防止顶层 OR 越过临期分组。
function userWhere(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 100) throw new Error('搜索条件格式或数量不正确');
  var result = [], depth = 0;
  raw.forEach(function(item) {
    var parsed = JSON.parse(JSON.stringify(V8.Method.ParseWhere(JSON.stringify([item]))));
    if (!Array.isArray(parsed) || parsed.length !== 1) throw new Error('搜索条件解析失败');
    var c = parsed[0];
    if (!/^(?:Diy_Dingdan\.|A\.)?[A-Za-z_][A-Za-z0-9_]*$/.test(String(c.Name || ''))) throw new Error('搜索字段不正确');
    if (c.GroupStart) depth++;
    if (c.GroupEnd) depth--;
    if (depth < 0) throw new Error('搜索条件分组不正确');
    result.push(c);
  });
  if (depth) throw new Error('搜索条件分组不正确');
  // 多包一层必须用首尾已有的布尔括号之外的实际节点，不能覆盖原有 GroupStart/End。
  return result;
}

// 利用 AND 查询与其完整补集划分两个不重叠分组；显式处理 SQL NULL 的三值逻辑。
function partition(day, urgent) {
  var dates = [day,plusDays(day,1),plusDays(day,2),plusDays(day,3)];
  var active = [2,3];
  if (urgent) return [term('HetongJSSJ','In',dates),term('DingdanZTZ','In',active)]
    .concat(group([term('HetongZT','<>','已断约'),Object.assign(term('HetongZT','=',null),{AndOr:'OR'})]))
    .concat(group([term('DingdanSFXQ','<>','已续签'),Object.assign(term('DingdanSFXQ','=',null),{AndOr:'OR'})]))
    .concat(group([term('FuwuJSSJ','>=',day),Object.assign(term('FuwuJSSJ','=',null),{AndOr:'OR'}),Object.assign(term('FuwuJSSJ','=',''),{AndOr:'OR'})]));
  var terms = [term('HetongJSSJ','NotIn',dates),term('HetongJSSJ','=',null),term('DingdanZTZ','NotIn',active),term('DingdanZTZ','=',null),term('HetongZT','=','已断约'),term('DingdanSFXQ','=','已续签')];
  terms.forEach(function(c,i) { c.AndOr = i ? 'OR' : 'AND'; });
  return terms.concat(group([term('FuwuJSSJ','<',day),term('FuwuJSSJ','<>',''),term('FuwuJSSJ','<>',null)],'OR'));
}

// 主键非空恒真节点承载额外括号，避免覆盖用户首尾条件已有的嵌套括号。
function combine(a,b) {
  if (!a.length) return b;
  if (!b.length) return a;
  var left = JSON.parse(JSON.stringify(a)), right = JSON.parse(JSON.stringify(b));
  var open = term('Id','<>',null), close = term('Id','<>',null);
  open.GroupStart = true; close.GroupEnd = true;
  left[0].AndOr = 'AND'; right[0].AndOr = 'AND';
  return [open].concat(left,[close,open],right,[close]);
}

// 只允许服务器白名单中的排序字段，不能执行客户端传来的 ORDER BY 文本。
function ordering(p,urgent) {
  var out = {};
  if (urgent) out.HetongJSSJ = 'asc';
  var requested = p._OrderBys || {};
  if (p._OrderBy) requested[p._OrderBy] = p._OrderByType || 'desc';
  Object.keys(requested).forEach(function(k) {
    var dir = String(requested[k]).toLowerCase();
    if (SORTS.indexOf(k) < 0 || ['asc','desc'].indexOf(dir) < 0) throw new Error('不支持的排序字段或方向');
    if (!Object.prototype.hasOwnProperty.call(out,k)) out[k] = dir;
  });
  if (!Object.keys(requested).length) out.CreateTime = 'desc';
  if (!out.Id) out.Id = 'desc';
  return out;
}

try {
  var p = input(), auth = headers(), day = todayShanghai();
  if (p._TableChildAuth) requireRelatedOrderRead(auth, false);
  var page = p._PageIndex === undefined ? 1 : Number(p._PageIndex), size = p._PageSize === undefined ? 15 : Number(p._PageSize);
  if (!Number.isInteger(page) || page < 1 || page > 100000 || !Number.isInteger(size) || size < 1 || size > 100) throw new Error('分页参数超出范围');
  var filters = userWhere(p._Where), base = {FormEngineKey:'Diy_Dingdan',_SysMenuId:MENU,_SelectFields:FIELDS,_IsTree:false};
  ['_Keyword','_Search','_SearchEqual','_SearchDateTime','_SearchNumber','_TableChildAuth','_Lang'].forEach(function(k) { if (p[k] !== undefined) base[k] = p[k]; });
  // Tab 恢复原合同菜单的个人范围；顶部客户统计另走父客户表单查询，不调用本列表。
  // 保留原始父子授权链与外键，身份、菜单及字段权限仍由普通客户端入口验证。
  var queryApi = API;
  if (p._TableChildAuth) {
    delete base._SysMenuId;
    base.ModuleEngineKey = MENU;
    base.Action = 'GetTableData';
    queryApi = 'https://api.jifulii.com/apiengine/platform-module-data';
  }

  // 每次至多五次有界查询，与合同总数量无关；同一入口始终重新校验字段、角色和行权限。
  function read(extra,index,count,sort,expected) {
    var payload = Object.assign({},base,{_Where:combine(filters,extra),_PageIndex:index,_PageSize:count,_OrderBys:sort});
    var response = V8.Http.PostResponse({Url:queryApi,Headers:auth,ParamType:'json',PostParamString:JSON.stringify(payload),Timeout:15});
    if (!response || Number(response.StatusCode) !== 200 || response.ErrorMessage) throw new Error('合同订单授权查询失败');
    var r = JSON.parse(String(response.Content || '{}'));
    if (Number(r.Code) !== 1 || !Array.isArray(r.Data)) throw new Error(r.Msg || '没有合同订单查看权限');
    if (!Number.isInteger(Number(r.DataCount)) || Number(r.DataCount) < 0) throw new Error('合同订单计数无效');
    r.DataCount = Number(r.DataCount);
    if (expected !== undefined && r.DataCount !== expected) throw new Error('订单范围已变化，请刷新重试');
    var wanted = Math.min(count,Math.max(0,r.DataCount-(index-1)*count));
    if (r.Data.length !== wanted) throw new Error('合同订单返回不完整，请刷新重试');
    return r;
  }
  function windowRows(where,offset,take,sort,total) {
    if (!take) return [];
    var first = Math.floor(offset/size)+1, skip = offset%size;
    var rows = read(where,first,size,sort,total).Data.slice(skip,skip+take);
    if (rows.length < take) rows = rows.concat(read(where,first+1,size,sort,total).Data.slice(0,take-rows.length));
    return rows;
  }
  var normalSort = ordering(p,false), urgentSort = ordering(p,true);
  var all = read([],1,1,normalSort), positive = partition(day,true), negative = partition(day,false);
  var urgentCount = read(positive,1,1,urgentSort).DataCount;
  if (urgentCount > all.DataCount) throw new Error('订单范围已变化，请刷新重试');
  var offset = (page-1)*size, takeUrgent = Math.max(0,Math.min(size,urgentCount-offset));
  var rows = windowRows(positive,offset,takeUrgent,urgentSort,urgentCount);
  rows.forEach(function(row) {
    var days = Math.round((Date.parse(String(row.HetongJSSJ).slice(0,10)+'T00:00:00Z')-Date.parse(day+'T00:00:00Z'))/86400000);
    if (!Number.isInteger(days) || days < 0 || days > 3) throw new Error('临期字段不可用，请联系管理员检查字段权限');
    row.ContractExpiryAlert = {Days:days,EndDate:String(row.HetongJSSJ).slice(0,10),Label:days===0?'今天到期':'剩余 '+days+' 天'};
  });
  var takeNormal = Math.max(0,Math.min(size-takeUrgent,all.DataCount-offset-takeUrgent));
  rows = rows.concat(windowRows(negative,Math.max(0,offset-urgentCount),takeNormal,normalSort,all.DataCount-urgentCount));
  var seen = {};
  rows.forEach(function(row) { if (!row.Id || seen[row.Id]) throw new Error('合同订单分页重复，请刷新重试'); seen[row.Id]=true; });
  // 只保留公开列表附加信息；不把调试 SQL、身份和内部查询计划交给客服。
  var append = {ContractExpiry:{Today:day,TimeZone:'Asia/Shanghai',Days:3,UrgentCount:urgentCount}};
  if (all.DataAppend && all.DataAppend.StatisticsFields) append.StatisticsFields = all.DataAppend.StatisticsFields;
  if (all.DataAppend && all.DataAppend.FieldAccess) append.FieldAccess = all.DataAppend.FieldAccess;
  return {Code:1,Data:rows,DataCount:all.DataCount,DataAppend:append};
} catch(error) { return {Code:0,Msg:error.message || '合同订单临期查询失败'}; }
