/*
 * V8 ApiEngine
 * ApiEngineKey: xjy-task-device-consumables
 * Version: v1.1.2
 * Function:
 * - 设备档案与售后任务设备详情共用耗材分页读取，按已授权的设备记录确定订单商品 ID。
 * - 共用耗材菜单下的其他关系继续使用标准 FormEngine 查询及授权。
 */

var taskField = '100f6020-9f93-4f54-aa01-e32837df149f';
var taskTable = '455f886c-9467-463e-8987-f6c3227bb37e';
var taskMenu = 'aab7df97-4009-4d9f-89f7-ed30e5eba3fb';
var deviceField = '46ae28b7-ef48-4513-b289-1762445fbda3';
var deviceTable = 'b98b7e58-80c3-422a-b712-dee7f68da3d8';
var deviceMenu = 'bbaae65e-2628-4a7d-81d0-a0cfa36ebc72';
var assetField = '1c22d256-0655-4b60-b142-aba7050b8898';
var assetTable = '5b8a8d3c-9417-4a97-b64a-53a95104b9e7';
var assetMenu = 'd89ca3bf-6f0a-4c9d-97f6-db1a115744f0';
var consumablesMenu = 'ae485545-447a-4147-b886-8d48dc9ff101';
var consumablesTable = 'diy_dingdansphc';
var listFields = ['Id', 'DingdanSPID', 'LvxinMC', 'LvxinXH', 'LvxinJS', 'Paixu', 'GenghuanZQ',
  'LvxinDJ', 'LvxinZJ', 'YouhuiFD', 'YouhuiHLXZJ', 'MeinianGHLXSL'];
var searchFields = ['LvxinMC', 'LvxinXH', 'LvxinJS', 'GenghuanZQ', 'Paixu', 'LvxinDJ'];

function denied() {
  return { Code: 0, Msg: '当前用户无权查看该设备的耗材。' };
}

function validId(id) {
  return typeof id === 'string' && /^[a-z0-9-]{1,50}$/i.test(id);
}

function textValue(value) {
  return typeof value === 'string' && value.length <= 200 ? value.trim() : '';
}

function pageValue(value, fallback, limit) {
  var number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? Math.min(number, limit) : fallback;
}

function addSearch(where, request) {
  var extra = Array.isArray(request._Where) ? request._Where.slice(0, 30) : [];
  extra.forEach(function (condition) {
    if (!condition) return;
    var field = Array.isArray(condition) ? condition[0] : condition.Name;
    var type = String(Array.isArray(condition) ? condition[1] : condition.Type || '=').toLowerCase();
    var value = Array.isArray(condition) ? condition[2] : condition.Value;
    var types = { '=': '=', '>=': '>=', '<=': '<=', '>': '>', '<': '<', like: 'Like' };
    var op = Object.prototype.hasOwnProperty.call(types, type) ? types[type] : '';
    if (searchFields.indexOf(field) < 0 || !op ||
        !(textValue(value) || typeof value === 'number' && Number.isFinite(value))) return;
    where.push([field, op, value]);
  });
  var search = request._Search || {};
  searchFields.forEach(function (field) {
    var value = search[field];
    if (textValue(value) || typeof value === 'number' && Number.isFinite(value)) {
      where.push([field, field === 'GenghuanZQ' || field === 'Paixu' || field === 'LvxinDJ' ? '=' : 'Like', value]);
    }
  });
  var keyword = textValue(request._Keyword || request.Keyword);
  if (keyword) {
    where.push(['AND', '(', 'LvxinMC', 'Like', keyword], ['OR', 'LvxinXH', 'Like', keyword, ')']);
  }
}

function orderBy(request) {
  var order = {};
  var supplied = request._OrderBys || {};
  Object.keys(supplied).forEach(function (field) {
    var direction = String(supplied[field]).toLowerCase();
    if (listFields.indexOf(field) >= 0 && (direction === 'asc' || direction === 'desc')) order[field] = direction;
  });
  if (!Object.keys(order).length) {
    var field = request._OrderBy;
    var direction = String(request._OrderByType || '').toLowerCase();
    if (listFields.indexOf(field) >= 0 && (direction === 'asc' || direction === 'desc')) order[field] = direction;
    else order.Paixu = 'asc';
  }
  if (!order.Id) order.Id = 'asc';
  return order;
}

function readAsCurrentUser(action, payload, token) {
  var response = V8.Http.PostResponse({
    Url: 'https://api.jifulii.com/api/FormEngine/' + action,
    Headers: { Authorization: 'Bearer ' + token, osclient: 'xjy' },
    ParamType: 'json', Timeout: 10, PostParamString: JSON.stringify(payload)
  });
  if (!response || Number(response.StatusCode) !== 200 || response.ErrorMessage) return null;
  try { return JSON.parse(String(response.Content || '{}')); } catch (_) { return null; }
}

function readStandardList(request, token) {
  // 共用菜单仍服务于合同订单商品等关系。固定目标，继续由标准 Client 入口执行原来的行列权限。
  var nativeQuery = request.ModuleEngineKey
    ? { ModuleEngineKey: consumablesMenu }
    : { FormEngineKey: consumablesTable };
  ['_SysMenuId', '_TableChildAuth', '_Where', '_SelectFields', '_SelectNotFields',
    '_Keyword', '_Search', '_SearchEqual', '_SearchDateTime', '_SearchNumber', '_SearchCheckbox',
    '_OrderBy', '_OrderByType', '_OrderBys', '_Lang', 'IsDeleted'].forEach(function (key) {
    if (Object.prototype.hasOwnProperty.call(request, key)) nativeQuery[key] = request[key];
  });
  nativeQuery._PageIndex = pageValue(request._PageIndex, 1, 100000);
  nativeQuery._PageSize = pageValue(request._PageSize, 15, 100);
  if (!nativeQuery._Keyword && request.Keyword) nativeQuery._Keyword = textValue(request.Keyword);
  return readAsCurrentUser('GetTableData', nativeQuery, token) || { Code: 0, Msg: '设备耗材读取失败。' };
}

function isInDeviceMenuScope(recordId, token) {
  // 列表菜单的 SQL 数据范围在模块列表中生效，单条设备详情不能代替该可见范围。
  var result = readAsCurrentUser('GetTableData', {
    ModuleEngineKey: assetMenu, _Where: [['Id', '=', recordId]],
    _SelectFields: ['Id'], _PageIndex: 1, _PageSize: 1
  }, token);
  return result && Number(result.Code) === 1 && Array.isArray(result.Data) &&
    result.Data.length === 1 && String(result.Data[0].Id) === recordId;
}

function resolveDeviceRead(device) {
  if (!validId(device.ParentRowId) || ['View', 'Edit'].indexOf(device.ParentFormMode) < 0) return null;
  if (device.ParentFieldId === assetField) {
    if (device.ParentTableId !== assetTable || device.ParentSysMenuId !== assetMenu || device.Parent) return null;
    return {
      FormEngineKey: 'diy_kehusb', Id: device.ParentRowId, _SysMenuId: assetMenu,
      _SelectFields: ['Id', 'DingdanSPID']
    };
  }
  var task = device.Parent;
  if (!task || task.Parent || device.ParentTableId !== deviceTable || device.ParentSysMenuId !== deviceMenu ||
      task.ParentFieldId !== taskField || task.ParentTableId !== taskTable || task.ParentSysMenuId !== taskMenu ||
      !validId(task.ParentRowId) || task.ParentValue !== task.ParentRowId ||
      ['View', 'Edit'].indexOf(task.ParentFormMode) < 0) return null;
  return {
    FormEngineKey: 'diy_shouhousp', Id: device.ParentRowId, _SysMenuId: deviceMenu,
    _TableChildAuth: {
      ParentFieldId: taskField, ParentTableId: taskTable, ParentSysMenuId: taskMenu,
      ParentRowId: task.ParentRowId, ParentValue: task.ParentRowId, ParentFormMode: 'View'
    },
    _SelectFields: ['Id', 'ShouhouDDID', 'DingdanSPID']
  };
}

if (String(V8.OsClient || '').toLowerCase() !== 'xjy' || !V8.CurrentUser || !V8.CurrentUser.Id) {
  return denied();
}

var request = JSON.parse(JSON.stringify(V8.Param || {}));
var device = request._TableChildAuth;
if ((request.FormEngineKey && String(request.FormEngineKey).toLowerCase() !== consumablesTable) ||
    (request.ModuleEngineKey && request.ModuleEngineKey !== consumablesMenu &&
      String(request.ModuleEngineKey).toLowerCase() !== consumablesTable) ||
    (request._SysMenuId && request._SysMenuId !== consumablesMenu)) return denied();
if (device ? !validId(device.ParentFieldId) : !(request.ModuleEngineKey || request._SysMenuId)) return denied();

var session = V8.Method.GetCurrentToken();
if (!session || !session.CurrentUser || String(session.CurrentUser.Id) !== String(V8.CurrentUser.Id) ||
    String(session.OsClient || '').toLowerCase() !== 'xjy') return denied();
var token = String(session.Token || '').replace(/^Bearer\s+/i, '').trim();
if (!token || /[\r\n]/.test(token)) return denied();
if (!/^https:\/\/api\.jifulii\.com\/?$/i.test(String(V8.SysConfig && V8.SysConfig.ApiBase || '').trim())) return denied();

if (!device || [assetField, deviceField].indexOf(device.ParentFieldId) < 0) return readStandardList(request, token);

// 两个设备入口都先以当前会话通过原详情授权。只有权威设备记录能确定耗材的外键。
var deviceRead = resolveDeviceRead(device);
if (!deviceRead) return denied();
if (device.ParentFieldId === assetField && !isInDeviceMenuScope(device.ParentRowId, token)) return denied();
var record = readAsCurrentUser('GetFormData', deviceRead, token);
var row = record && record.Data;
if (!record || Number(record.Code) !== 1 || !row || String(row.Id) !== device.ParentRowId ||
    (deviceRead._TableChildAuth && String(row.ShouhouDDID) !== deviceRead._TableChildAuth.ParentRowId) ||
    !Object.prototype.hasOwnProperty.call(row, 'DingdanSPID')) return denied();

var productId = String(row.DingdanSPID || '').trim();
if (!productId) return { Code: 1, Data: [], DataCount: 0 };
if (!validId(productId) || productId.toLowerCase() !== String(device.ParentValue || '').toLowerCase()) return denied();

// 服务端只按权威关联键查耗材。筛选、排序和投影使用本子表的固定列，禁止调用方改变数据范围。
var where = [['DingdanSPID', '=', productId]];
addSearch(where, request);
var result = V8.FormEngine.GetTableData(consumablesTable, {
  _Where: where, _SelectFields: listFields, _OrderBys: orderBy(request),
  _PageIndex: pageValue(request._PageIndex, 1, 100000), _PageSize: pageValue(request._PageSize, 15, 100)
});
if (!result || Number(result.Code) !== 1) return { Code: 0, Msg: '设备耗材读取失败。' };
return { Code: 1, Data: result.Data || [], DataCount: result.DataCount };
