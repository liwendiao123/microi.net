/*
 * V8 Event
 * TableKey: diy_shouhousp
 * EventType: SubmitBeforeServerV8
 * Version: v1.0.1
 * Function:
 * - 小程序完成设备服务时，核验当前负责人和设备归属，在表单事务内保存设备档案与合同安装位置。
 * - 已完成设备返回提交回执，普通表单保存沿用现有行为。
 */

function text(value) {
  return value == null ? '' : String(value).trim();
}

function has(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function validOptionalText(value, maximum) {
  return value == null || (typeof value === 'string' && value.length <= maximum);
}

// 备注属于客户设备，放在动作参数中，避免将非表单字段传进售后设备写入。
var actionPrefix = 'xjy-complete-task-device:';
var action = text(V8.Param && V8.Param._RowAction);
if (action.indexOf(actionPrefix) !== 0) return;
if (action.length > 10000) return { Code: 0, Msg: '售后设备提交参数无效' };
var details;
try {
  details = JSON.parse(action.slice(actionPrefix.length));
} catch (error) {
  return { Code: 0, Msg: '售后设备提交参数无效' };
}
if (!details || typeof details !== 'object' || Array.isArray(details) ||
    Object.keys(details).some(function (key) { return key !== 'Remark' && key !== 'LocationUpdated'; }) ||
    !validOptionalText(details.Remark, 1500) ||
    (has(details, 'LocationUpdated') && typeof details.LocationUpdated !== 'boolean')) {
  return { Code: 0, Msg: '请检查设备备注或定位参数' };
}

var currentUserId = text(V8.CurrentUser && V8.CurrentUser.Id);
var rowId = text((V8.OldForm && V8.OldForm.Id) || V8.Param.Id || V8.Form.Id);
if (!currentUserId || !rowId || !V8.DbTrans || (V8.Param._NotSaveField && V8.Param._NotSaveField.length) ||
    (V8.FormSubmitAction !== 'Update' && V8.FormSubmitAction !== 'Upt') ||
    (text(V8.Param.Id) && text(V8.Param.Id) !== rowId) ||
    (text(V8.Form.Id) && text(V8.Form.Id) !== rowId)) {
  return { Code: 0, Msg: '无法确认本次售后设备提交，请刷新后重试' };
}

// 先锁定任务及任务设备。提交、重新指派、设备完成等并发操作以主库当前状态为准。
var service = V8.DbTrans.FromSql([
  'SELECT s.Id, s.ShouhouDDID, s.KehuSBID, s.ShebeiBH, s.DingdanSPID, s.DingdanID,',
  's.FuwuZT, s.FuwuZTZ, t.KehuID, t.TenantId, t.DingdanID AS TaskOrderId,',
  't.ZhuangtaiZ, t.Leixing, t.LeixingZ',
  'FROM Diy_ShouhouDD t',
  'INNER JOIN diy_shouhousp s ON s.ShouhouDDID=t.Id AND IFNULL(s.IsDeleted,0)<>1',
  'INNER JOIN sys_user u ON u.Id=t.ShouhouRYID AND u.TenantId=t.TenantId',
  'WHERE s.Id=@id AND u.Id=@userId AND u.State=1 AND IFNULL(u.IsDeleted,0)<>1',
  "AND IFNULL(t.IsDeleted,0)<>1 AND IFNULL(t.TenantId,'')<>'' AND IFNULL(t.KehuID,'')<>'' FOR UPDATE"
].join(' ')).AddInParameter('@id', rowId).AddInParameter('@userId', currentUserId).First();
if (!service) return { Code: 0, Msg: '仅当前售后负责人可提交这台设备的处理结果' };
if (text(service.FuwuZTZ) === '1' || text(service.FuwuZT) === '已完成') {
  // 阻止外层表单再次写入，客户端会把这个已完成回执当作成功并刷新。
  return { Code: 0, Msg: '这台设备已提交，已保留原处理结果' };
}
if (Number(service.ZhuangtaiZ) !== 2) return { Code: 0, Msg: '当前工单已不在待服务阶段，请刷新后查看' };

var request = JSON.parse(JSON.stringify(V8.Param._FormData || V8.Param._RowModel || V8.Form));
var form = V8.Form;
var installationPhotoFields = ['ZhengmianZP', 'LvxinZP', 'GuanluZP', 'MingpaiCSZP', 'TiaoxingMZP', 'JixieBHZP'];
var permitted = installationPhotoFields.concat([
  'Id', 'ChuliJG', 'AnzhuangWZ', 'AnzhuangWZ_Lat', 'AnzhuangWZ_Lng', 'JieguoTP',
  'ShipinSC', 'farZP', 'XianchangZP'
]);
if (Object.keys(request).some(function (key) { return permitted.indexOf(key) < 0; })) {
  return { Code: 0, Msg: '售后设备提交包含不允许修改的字段' };
}
if (!validOptionalText(request.ChuliJG, 1500) || !validOptionalText(request.AnzhuangWZ, 200)) {
  return { Code: 0, Msg: '请检查处理结果或安装位置的长度' };
}
var latitude = request.AnzhuangWZ_Lat;
var longitude = request.AnzhuangWZ_Lng;
var hasCoordinates = latitude !== undefined || longitude !== undefined;
if (hasCoordinates && (typeof latitude !== 'number' || typeof longitude !== 'number' ||
    !isFinite(latitude) || !isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 ||
    (latitude === 0 && longitude === 0))) {
  return { Code: 0, Msg: '安装位置坐标无效，请重新定位' };
}

// 档案 ID 及订单归属来自任务设备。旧任务可用同一客户的设备编号唯一匹配。
var deviceNumber = text(service.ShebeiBH);
var deviceId = text(service.KehuSBID);
var orderId = text(service.DingdanID) || text(service.TaskOrderId);
if ((!deviceId && !deviceNumber) || (text(service.DingdanID) && text(service.TaskOrderId) &&
    text(service.DingdanID) !== text(service.TaskOrderId))) return { Code: 0, Msg: '售后设备关联不完整，请核对任务设备' };
var deviceQuery = V8.DbTrans.FromSql([
  'SELECT Id, DingdanID, DingdanSPID, ShebeiWZID, ShebeiBH FROM Diy_KehuSB',
  'WHERE TenantId=@tenantId AND KehuID=@customerId AND IFNULL(IsDeleted,0)<>1',
  "AND (@deviceId='' OR Id=@deviceId) AND (@deviceNumber='' OR ShebeiBH=@deviceNumber)",
  "AND (@orderId='' OR DingdanID=@orderId) ORDER BY Id LIMIT 2 FOR UPDATE"
].join(' ')).AddInParameter('@tenantId', service.TenantId).AddInParameter('@customerId', service.KehuID)
  .AddInParameter('@deviceId', deviceId).AddInParameter('@deviceNumber', deviceNumber).AddInParameter('@orderId', orderId);
var devices = deviceQuery.ToArray();
if (!devices || devices.length !== 1) return { Code: 0, Msg: '未找到唯一的客户设备档案，请核对任务设备关联' };
var device = devices[0];
var productId = text(device.DingdanSPID);
if (text(service.DingdanSPID) && text(service.DingdanSPID) !== productId) {
  return { Code: 0, Msg: '设备与任务的订单商品不一致，请核对关联' };
}

var position = null;
if (productId || text(device.ShebeiWZID)) {
  if (!productId || !text(device.DingdanID) || !text(device.ShebeiBH)) {
    return { Code: 0, Msg: '订单设备的安装位置关联不完整' };
  }
  var positions = V8.DbTrans.FromSql([
    'SELECT z.Id, z.Zhuangtai FROM Diy_Dingdan o',
    'INNER JOIN Diy_DingdanSP p ON p.DingdanID=o.Id AND p.KehuID=o.KehuID AND p.TenantId=o.TenantId',
    'INNER JOIN diy_shebeiwz z ON z.DingdanSPID=p.Id',
    'WHERE o.Id=@orderId AND o.TenantId=@tenantId AND o.KehuID=@customerId AND p.Id=@productId',
    "AND z.ShangpinBH=@deviceNumber AND (@positionId='' OR z.Id=@positionId)",
    'AND IFNULL(o.IsDeleted,0)<>1 AND IFNULL(p.IsDeleted,0)<>1 AND IFNULL(z.IsDeleted,0)<>1',
    'ORDER BY z.Id LIMIT 2 FOR UPDATE'
  ].join(' ')).AddInParameter('@orderId', device.DingdanID).AddInParameter('@tenantId', service.TenantId)
    .AddInParameter('@customerId', service.KehuID).AddInParameter('@productId', productId)
    .AddInParameter('@deviceNumber', device.ShebeiBH).AddInParameter('@positionId', text(device.ShebeiWZID)).ToArray();
  if (!positions || positions.length !== 1) return { Code: 0, Msg: '未找到唯一的订单安装位置，请核对设备所属订单' };
  position = positions[0];
}

var devicePatch = { Id: device.Id, ShebeiZT: '使用中', ShebeiZTZ: 3, ShebeiGZZT: '正常' };
var positionPatch = position ? { Id: position.Id, Zhuangtai: '使用中' } : null;
if (has(request, 'AnzhuangWZ')) {
  devicePatch.AnzhuangWZ = request.AnzhuangWZ || '';
  if (positionPatch) positionPatch.AnzhuangWZ = devicePatch.AnzhuangWZ;
  if (details.LocationUpdated === true && text(request.AnzhuangWZ)) {
    devicePatch.KehuSB = JSON.stringify({ Name: text(request.AnzhuangWZ), Detail: '' });
    if (devicePatch.KehuSB.length > 255) return { Code: 0, Msg: '地图位置名称过长，请缩短后提交' };
  }
}
if (hasCoordinates) {
  devicePatch.KehuSB_Lat = latitude;
  devicePatch.KehuSB_Lng = longitude;
  if (positionPatch) {
    positionPatch.AnzhuangWZ_Lat = latitude;
    positionPatch.AnzhuangWZ_Lng = longitude;
  }
}
if (has(details, 'Remark')) devicePatch.Beizhu = details.Remark || '';
if (has(request, 'JieguoTP')) devicePatch.JieguoZP = form.JieguoTP;
if (Number(service.LeixingZ) === 1 || text(service.Leixing) === '安装') {
  installationPhotoFields.forEach(function (field) {
    if (has(request, field)) devicePatch[field] = form[field];
  });
}
if (position && !text(device.ShebeiWZID)) devicePatch.ShebeiWZID = position.Id;

// 仅同步已核验设备的字段。沿用后端写入语义，不触发合同编辑、IoT 绑定等通用表单事件。
var savedDevice = V8.FormEngine.UptFormData('Diy_KehuSB', devicePatch, V8.DbTrans);
if (!savedDevice || Number(savedDevice.Code) !== 1) return { Code: 0, Msg: savedDevice && savedDevice.Msg || '客户设备同步失败' };
if (positionPatch) {
  var savedPosition = V8.FormEngine.UptFormData('diy_shebeiwz', positionPatch, V8.DbTrans);
  if (!savedPosition || Number(savedPosition.Code) !== 1) return { Code: 0, Msg: savedPosition && savedPosition.Msg || '订单安装位置同步失败' };
}

form.FuwuZT = '已完成';
form.FuwuZTZ = '1';
