/*
 * V8 ApiEngine
 * ApiEngineKey: xjy-after-sales-timeliness
 * Version: v1.0.7
 * Function:
 * - 在原售后任务菜单权限范围内实时筛选、分页和计数，按同一时效规则下载完整 XLSX。
 */

var input = V8.Param || {};
var menuId = 'aab7df97-4009-4d9f-89f7-ed30e5eba3fb';
var tableId = '455f886c-9467-463e-8987-f6c3227bb37e';
var mode = String(input.Timeliness || input.ListQueryOption || '');
if (!V8.CurrentUser || !V8.CurrentUser.Id) return { Code: 0, Msg: '请登录后查询售后任务' };
if (mode !== 'overdue' && mode !== 'onTime') return { Code: 0, Msg: '请选择有效的任务时效' };
if (String(input._SysMenuId || '') !== menuId) return { Code: 0, Msg: '售后任务模块不可用' };

var orderFields = ['YujiSHSJ', 'YuyueSJ', 'JiedanSJ', 'ShangmenSJ', 'FinishTime', 'RenwuPX', 'CreateTime', 'UpdateTime'];
var orderBy = String(input._OrderBy || 'YujiSHSJ');
var orderType = String(input._OrderByType || 'ASC');
if (orderFields.indexOf(orderBy) < 0 || (orderType !== 'ASC' && orderType !== 'DESC')) {
  return { Code: 0, Msg: '请选择有效的任务排序' };
}
var pageIndex = Number(input._PageIndex || 1);
var pageSize = Number(input._PageSize || 15);
if (!Number.isSafeInteger(pageIndex) || pageIndex < 1 ||
    !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 500) {
  return { Code: 0, Msg: '无效的任务分页参数' };
}

// 字段当前为文本。先验证格式和当月天数，再用同一时区、同一精度比较，避免无效值被归为未超时。
function minuteExpression(field) {
  var value = 'TRIM(A.`' + field + '`)';
  var format = '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])[ Tt]([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9]([.][0-9]{1,3})?)?$';
  return "(CASE WHEN " + value + " REGEXP '" + format + "' THEN CASE WHEN " +
    "CAST(SUBSTRING(" + value + ",9,2) AS UNSIGNED) <= DAY(LAST_DAY(CONCAT(LEFT(" + value + ",7),'-01'))) " +
    "THEN CONCAT(LEFT(" + value + ",10),' ',SUBSTRING(" + value + ",12,5)) END END)";
}

// 服务端取一次北京时间，列表与总数跨过整分钟时仍使用同一个截止比较时点。
var now = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 16).replace('T', ' ');
var due = minuteExpression('YujiSHSJ');
var finish = minuteExpression('FinishTime');
// 退回服务阶段时原完成时间可能还在，待办分支始终比较当前时间。
var actual = "(CASE WHEN A.`ZhuangtaiZ` IN (1,2,10) THEN '" + now + "' " +
  "WHEN A.`ZhuangtaiZ` IN (3,9,11,12) THEN " + finish + " " +
  "WHEN A.`ZhuangtaiZ` IS NULL OR A.`ZhuangtaiZ` = '' THEN CASE " +
  "WHEN A.`Zhuangtai` IN ('待接单','待服务','暂停') THEN '" + now + "' " +
  "WHEN A.`Zhuangtai` IN ('待客服验收','待商家验收','待客户验收','待评价','已结束','已完成') THEN " + finish + " END " +
  "END)";
var comparison = mode === 'overdue' ? ' > ' : ' <= ';
var match = "(CASE WHEN COALESCE(A.`Zhuangtai`, '') <> '已取消' AND " + actual + comparison + due +
  " THEN 1 ELSE 0 END) AS XjyTaskTimelinessMatch";

// 仅传原模块支持的结构化参数；SQL 投影和筛选全部由服务端定义。
var where = input._Where == null ? [] : JSON.parse(JSON.stringify(input._Where));
var fields = input._SelectFields == null ? [] : JSON.parse(JSON.stringify(input._SelectFields));
if (!Array.isArray(where) || where.length > 100 || !Array.isArray(fields) || fields.length > 80 ||
    fields.some(function (field) { return typeof field !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(field); })) {
  return { Code: 0, Msg: '无效的售后任务筛选参数' };
}
var countOnly = input.CountOnly === true;
var orderBys = input._OrderBys == null ? {} : JSON.parse(JSON.stringify(input._OrderBys));
if (!orderBys || Array.isArray(orderBys) || typeof orderBys !== 'object' ||
    Object.keys(orderBys).some(function (field) {
      return orderFields.indexOf(field) < 0 || !/^(ASC|DESC)$/i.test(String(orderBys[field]));
    })) return { Code: 0, Msg: '请选择有效的任务排序' };

// PC 的关键词、普通搜索和时间范围仍交原生查询解释，客户端不能提供 SQL 或更换模块。
var query = {
  _SysMenuId: menuId,
  OsClient: V8.OsClient,
  _CurrentUser: JSON.parse(JSON.stringify(V8.CurrentUser)),
  _InvokeType: 'Client',
  _IsAnonymous: false,
  _PageIndex: pageIndex,
  _PageSize: countOnly ? 1 : pageSize,
  _OnlyDataCount: countOnly,
  _OrderBy: orderBy,
  _OrderByType: orderType,
  _OrderBys: orderBys,
  _Keyword: String(input._Keyword || '').slice(0, 200),
  _Where: where,
  _SelectFields: countOnly ? ['Id'] : fields,
  _AppendHavingSelect: [match],
  _AppendHaving: ['AND XjyTaskTimelinessMatch = 1']
};
if (!input._OrderBy && Object.keys(orderBys).length) {
  delete query._OrderBy;
  delete query._OrderByType;
}
if (input._Search != null) query._Search = JSON.parse(JSON.stringify(input._Search));
if (input._SearchDateTime != null) query._SearchDateTime = JSON.parse(JSON.stringify(input._SearchDateTime));
if (input._SearchNumber != null) query._SearchNumber = JSON.parse(JSON.stringify(input._SearchNumber));

if (input.ListQueryDownload === true) {
  return exportFilteredTasks(query);
}

var result = V8.FormEngine.GetTableData('Diy_ShouhouDD', query);
if (!result || Number(result.Code) !== 1) {
  return { Code: result ? Number(result.Code) || 0 : 0, Msg: '无法读取当前范围的售后任务，请刷新后重试' };
}

// 仅返回列表使用的内容，避免向客户端透出诊断 SQL、额外投影或其它字段。
var rows = countOnly ? [] : JSON.parse(JSON.stringify(result.Data || []));
for (var i = 0; i < rows.length; i++) delete rows[i].XjyTaskTimelinessMatch;
if (result.DataCount == null || !Number.isFinite(Number(result.DataCount))) {
  return { Code: 0, Msg: '任务时效总数读取失败' };
}
var response = { Code: 1, Data: rows, DataCount: Number(result.DataCount) };
if (result.DataAppend && result.DataAppend.FieldAccess) {
  response.DataAppend = { FieldAccess: result.DataAppend.FieldAccess };
}
return response;

function exportFilteredTasks(query) {
  // 标准导出原生校验 Export、列表权限及字段权限。只向集福鲤同源地址转发本次活动会话。
  var session = V8.Method.GetCurrentToken();
  if (!session || String(V8.OsClient).toLowerCase() !== 'xjy' ||
      String(session.OsClient).toLowerCase() !== 'xjy' ||
      !session.CurrentUser || String(session.CurrentUser.Id) !== String(V8.CurrentUser.Id)) {
    return { Code: 0, Msg: '当前登录会话不可用，请重新登录后导出' };
  }
  var token = String(session.Token || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || /[\r\n]/.test(token)) return { Code: 0, Msg: '当前登录会话不可用，请重新登录后导出' };
  var authorization = 'Bearer ' + token;

  // 保留服务器生成的时效条件和用户原有筛选，移除列表分页与内部身份对象。
  var payload = Object.assign({}, query, { TableId: tableId, authorization: authorization });
  delete payload._CurrentUser;
  delete payload._InvokeType;
  delete payload._IsAnonymous;
  delete payload._PageIndex;
  delete payload._PageSize;
  delete payload._OnlyDataCount;
  delete payload._SelectFields;
  var response = V8.Http.PostResponse({
    Url: 'https://api.jifulii.com/api/DiyTable/ExportDiyTableRowFromBody',
    Headers: { Authorization: authorization, osclient: 'xjy' },
    PostParamString: JSON.stringify(payload),
    ParamType: 'json',
    Timeout: 120
  });
  if (!response || Number(response.StatusCode) !== 200 || !response.RawBytes) {
    return { Code: 0, Msg: '售后任务导出失败，请稍后重试' };
  }
  var bytes = System.Convert.ToBase64String(response.RawBytes);
  // 旧版标准接口可能用 HTTP 200 返回权限错误文本。只有工作簿字节能成为下载结果。
  if (!bytes || bytes.indexOf('UEsDB') !== 0) {
    return { Code: 0, Msg: '当前范围无法导出，请检查售后任务导出权限和筛选条件' };
  }
  return {
    Code: 1,
    Data: {
      FileName: '售后任务-' + (mode === 'overdue' ? '超时' : '未超时') + '-' + now.replace(/[^0-9]/g, '') + '.xlsx',
      ContentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      FileByteBase64: bytes
    }
  };
}