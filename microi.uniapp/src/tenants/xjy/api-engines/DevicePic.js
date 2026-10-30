/*
 * V8 ApiEngine
 * ApiEngineKey: DevicePic
 * Version: v1.0.1
 * Function:
 * - 按设备编号及所属订单保存结果照片，并在同一事务中将客户设备和订单安装位置同步为使用中。优先使用订单安装位置Id，兼容旧数据按订单商品Id和完整设备编号唯一匹配；关联异常时整次回滚。
 */

// 参数只参与精确匹配，空订单不能退化为 Like 全表更新；商家身份始终取当前登录会话。
var deviceNumber = String(V8.Param.ShebeiBH || '').trim();
var orderId = String(V8.Param.DingdanID || '').trim();
var user = V8.CurrentUser || {};
if (!user.Id) return { Code: 0, Msg: '请先登录后再保存设备结果！' };
if (!deviceNumber || deviceNumber.length > 50 || orderId.length > 50) {
  return { Code: 0, Msg: '设备编号或订单Id无效！' };
}
if (!V8.DbTrans) return { Code: 0, Msg: '设备结果保存事务不可用！' };

var deviceWhere = [['ShebeiBH', '=', deviceNumber]];
if (orderId) deviceWhere.push(['DingdanID', '=', orderId]);
if (Number(user.Level || 0) < 9999) {
  var tenantId = String(user.TenantId || '').trim();
  if (!tenantId) return { Code: 0, Msg: '当前账号缺少所属商家，不能保存设备结果！' };
  deviceWhere.push(['TenantId', '=', tenantId]);
}
var devices = V8.FormEngine.GetTableData('Diy_KehuSB', {
  _Where: deviceWhere,
  _SelectFields: ['Id', 'TenantId', 'KehuID', 'ShebeiBH', 'ShebeiWZID', 'DingdanID', 'DingdanSPID'],
  _PageSize: 2
}, V8.DbTrans);
if (!devices || Number(devices.Code) !== 1) return devices || { Code: 0, Msg: '客户设备读取失败！' };
if (!devices.Data || devices.Data.length !== 1 || Number(devices.DataCount || 0) > 1) {
  return { Code: 0, Msg: '未找到唯一的客户设备，请核对设备编号和订单！' };
}
var device = devices.Data[0];
if (device.DingdanID && !orderId) return { Code: 0, Msg: '合同设备必须提供所属订单Id！' };

var position = null;
if (device.DingdanSPID || device.ShebeiWZID) {
  if (!device.DingdanSPID || !device.DingdanID) return { Code: 0, Msg: '客户设备的订单商品关联不完整！' };
  // 校验真实商品归属，不能仅凭编号把另一个订单、客户或商家的位置改成使用中。
  var productResult = V8.FormEngine.GetFormData('Diy_DingdanSP', {
    Id: device.DingdanSPID,
    _SelectFields: ['Id', 'DingdanID', 'KehuID', 'TenantId']
  }, V8.DbTrans);
  if (!productResult || Number(productResult.Code) !== 1) {
    return { Code: 0, Msg: '订单商品不存在或读取失败，设备状态未更新！' };
  }
  var product = productResult.Data;
  if (!product || String(product.DingdanID || '') !== String(device.DingdanID || '') ||
      String(product.KehuID || '') !== String(device.KehuID || '') ||
      String(product.TenantId || '') !== String(device.TenantId || '')) {
    return { Code: 0, Msg: '客户设备与订单商品归属不一致，设备状态未更新！' };
  }
  var positionWhere = [['DingdanSPID', '=', device.DingdanSPID], ['ShangpinBH', '=', deviceNumber]];
  if (device.ShebeiWZID) positionWhere.push(['Id', '=', device.ShebeiWZID]);
  var positions = V8.FormEngine.GetTableData('diy_shebeiwz', {
    _Where: positionWhere,
    _SelectFields: ['Id', 'DingdanSPID', 'ShangpinBH', 'Zhuangtai'],
    _PageSize: 2
  }, V8.DbTrans);
  if (!positions || Number(positions.Code) !== 1) return positions || { Code: 0, Msg: '安装位置读取失败！' };
  if (!positions.Data || positions.Data.length !== 1 || Number(positions.DataCount || 0) > 1) {
    return { Code: 0, Msg: '订单安装位置关联缺失或不唯一，设备状态未更新！' };
  }
  position = positions.Data[0];
}

// 服务端默认不触发表单事件，必须显式保存两张表并共享事务；失败交给接口引擎统一回滚。
var devicePatch = { Id: device.Id, ShebeiZT: '使用中', ShebeiZTZ: 3, ShebeiGZZT: '正常' };
if (V8.Param.JieguoZP !== undefined && V8.Param.JieguoZP !== null) devicePatch.JieguoZP = V8.Param.JieguoZP;
if (position && !device.ShebeiWZID) devicePatch.ShebeiWZID = position.Id;
var deviceUpdate = V8.FormEngine.UptFormData('Diy_KehuSB', devicePatch, V8.DbTrans);
if (!deviceUpdate || Number(deviceUpdate.Code) !== 1) return deviceUpdate || { Code: 0, Msg: '客户设备保存失败！' };
if (position && position.Zhuangtai !== '使用中') {
  var positionUpdate = V8.FormEngine.UptFormData('diy_shebeiwz', {
    Id: position.Id, Zhuangtai: '使用中'
  }, V8.DbTrans);
  if (!positionUpdate || Number(positionUpdate.Code) !== 1) return positionUpdate || { Code: 0, Msg: '订单安装位置状态同步失败！' };
}
return { Code: 1, Data: { Id: device.Id, ShebeiWZID: position ? position.Id : '', ShebeiZT: '使用中' }, Msg: '设备结果已同步' };
