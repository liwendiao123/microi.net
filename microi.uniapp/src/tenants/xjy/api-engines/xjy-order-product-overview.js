/*
 * V8 ApiEngine
 * ApiEngineKey: xjy-order-product-overview
 * Version: v1.0.0
 * Function:
 * - 按当前合同订单的子表授权完整读取商品，按商品身份与设备型号汇总数量；仅只读，不更新订单或商品。
 */

var PAGE_SIZE = 1000;
var MAX_ROWS = 10000;

// 只使用可信活动会话；客户端传入的身份、Token、SQL 均不参与数据读取。
function trustedHeaders() {
  if (String(V8.OsClient || '').toLowerCase() !== 'xjy' || !V8.CurrentUser || !V8.CurrentUser.Id) throw new Error('当前租户或登录身份不正确');
  var session = V8.Method.GetCurrentToken();
  if (!session || !session.CurrentUser || String(session.CurrentUser.Id) !== String(V8.CurrentUser.Id) || String(session.OsClient || '').toLowerCase() !== 'xjy') throw new Error('当前登录会话不可用');
  var token = String(session.Token || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || /[\r\n]/.test(token)) throw new Error('当前登录会话不可用');
  return { Authorization: 'Bearer ' + token, osclient: 'xjy' };
}

// 业务编号仅作为固定查询的值；空编号不能退化成全表统计。
function identifier(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128 || /[\u0000-\u001f]/.test(value)) throw new Error(label + '不合法');
  return value.trim();
}

// 空值不是零台；异常数量保留待核对状态，避免伪造准确的整单合计。
function quantity(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^\d+$/.test(String(value).trim())) return null;
  var count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

try {
  var orderId = identifier(V8.Param.OrderId, '订单编号');
  var menuId = identifier(V8.Param.OrderSysMenuId, '订单菜单');
  var headers = trustedHeaders();
  var groups = Object.create(null), items = [], seen = Object.create(null);
  var totalRows = -1, readRows = 0, totalQuantity = 0, missing = 0;
  // 分页覆盖当前订单全部商品，不逐商品查库；授权、隐藏字段与父记录范围由普通 Client 入口重新验证。
  for (var page = 1; page <= MAX_ROWS / PAGE_SIZE; page++) {
    var payload = {
      FormEngineKey: 'Diy_DingdanSP',
      _Where: [['DingdanID', '=', orderId]],
      _SelectFields: ['Id', 'DingdanID', 'ShangpinID', 'ShangpinMC', 'ShebeiBH', 'Shuliang'],
      _PageIndex: page, _PageSize: PAGE_SIZE, _OrderBy: 'Id', _OrderByType: 'asc',
      _TableChildAuth: {
        ParentFieldId: '3fa956ab-f4a0-4ec2-baaa-c2c001e00fb9',
        ParentTableId: 'bf52f9ef-8fb9-482a-9271-0445f075c58b',
        ParentSysMenuId: menuId, ParentRowId: orderId, ParentValue: orderId, ParentFormMode: 'View'
      }
    };
    var response = V8.Http.PostResponse({
      Url: 'https://api.jifulii.com/api/FormEngine/GetTableData', Headers: headers,
      ParamType: 'json', PostParamString: JSON.stringify(payload), Timeout: 10
    });
    if (!response || !Number.isFinite(Number(response.StatusCode)) || Number(response.StatusCode) < 200 || Number(response.StatusCode) >= 300 || response.ErrorMessage) throw new Error('商品概览授权读取失败');
    var result = JSON.parse(String(response.Content || '{}'));
    if (Number(result.Code) !== 1 || !Array.isArray(result.Data)) throw new Error(result.Msg || '当前账号没有订单商品查看权限');
    var count = Number(result.DataCount);
    if (result.DataCount === null || result.DataCount === undefined || !Number.isSafeInteger(count) || count < 0 || count > MAX_ROWS) throw new Error('订单商品数量超限或响应不完整');
    if (totalRows !== -1 && totalRows !== count) throw new Error('订单商品发生变化，请重试');
    totalRows = count;
    if (result.Data.length !== Math.min(PAGE_SIZE, count - readRows)) throw new Error('订单商品未完整读取，请重试');
    for (var i = 0; i < result.Data.length; i++) {
      var row = result.Data[i], id = identifier(row.Id, '商品记录编号');
      if (seen[id] || String(row.DingdanID || '') !== orderId) throw new Error('订单商品范围不正确或记录重复');
      if (row.ShangpinMC === undefined || row.ShebeiBH === undefined || row.Shuliang === undefined) throw new Error('订单商品字段未完整获取');
      seen[id] = true;
      var name = String(row.ShangpinMC || '').trim();
      var model = String(row.ShebeiBH || '').trim();
      var productId = String(row.ShangpinID || '').trim();
      // 有真实商品 Id 时不按同名商品合并；历史缺 Id 的记录按名称与型号归组。
      var key = JSON.stringify([productId ? 'id' : 'name', productId || name, model]);
      if (!groups[key]) {
        groups[key] = { Key: key, ProductName: name || '未填写商品名称', Model: model || '未填写设备型号', Quantity: 0, RowCount: 0 };
        items.push(groups[key]);
      }
      var group = groups[key], value = quantity(row.Shuliang);
      group.RowCount++;
      if (value === null) { group.Quantity = null; missing++; }
      else {
        totalQuantity += value;
        if (group.Quantity !== null) group.Quantity += value;
        if (!Number.isSafeInteger(totalQuantity)) throw new Error('设备数量超过安全汇总范围');
      }
      readRows++;
    }
    if (readRows === totalRows) return { Code: 1, Data: {
      OrderId: orderId, Items: items, TotalQuantity: missing ? null : totalQuantity,
      MissingQuantityCount: missing, RowCount: readRows, Complete: true
    } };
  }
  throw new Error('订单商品未完整读取，请重试');
} catch (error) {
  return { Code: 0, Msg: error.message || '商品概览加载失败' };
}