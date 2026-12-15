/*
 * V8 ApiEngine
 * ApiEngineKey: DevicePic
 * Version: v1.0.4
 * Function:
 * - 按设备编号及所属订单保存结果照片，并在同一事务中将客户设备和订单安装位置同步为使用中。优先使用订单安装位置Id，兼容旧数据按订单商品Id和完整设备编号唯一匹配；关联异常时整次回滚。
 * - 小程序设备完成动作按当前负责人锁定任务，分别校验负责人所属商家和客户关联，再保存处理资料、同步设备档案和安装位置并返回回执。
 */

function completionText(value) {
  return value == null ? '' : String(value).trim();
}

function hasCompletionField(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function validCompletionText(value, maximum) {
  return value == null || (typeof value === 'string' && value.length <= maximum);
}

function completionReceipt(service, alreadySubmitted) {
  return {
    Code: 1,
    Data: {
      Id: service.Id, ShouhouDDID: service.ShouhouDDID, FuwuZT: '已完成', FuwuZTZ: '1',
      AlreadySubmitted: alreadySubmitted
    }
  };
}

function completeTaskDevice(payload, owner) {
  if (JSON.stringify(owner.BaseLimit || '').indexOf('OnlyGet') >= 0 ||
      /^(true|1)$/i.test(completionText(owner._AccessKeySession))) {
    return { Code: 0, Msg: '当前会话没有提交售后设备的权限' };
  }
  var rowId = completionText(payload.Id);
  var taskId = completionText(payload.TaskId);
  var values = payload.Values;
  var context = payload.TableChildAuth;
  if (!rowId || rowId.length > 50 || !taskId || taskId.length > 50 ||
      !values || typeof values !== 'object' || Array.isArray(values) ||
      (context && (completionText(context.ParentRowId) !== taskId || completionText(context.ParentValue) !== taskId))) {
    return { Code: 0, Msg: '售后设备提交参数无效，请从任务设备重新进入' };
  }
  var installationPhotos = ['ZhengmianZP', 'LvxinZP', 'GuanluZP', 'MingpaiCSZP', 'TiaoxingMZP', 'JixieBHZP'];
  var permitted = installationPhotos.concat([
    'ChuliJG', 'AnzhuangWZ', 'AnzhuangWZ_Lat', 'AnzhuangWZ_Lng', 'JieguoTP', 'ShipinSC', 'farZP', 'XianchangZP'
  ]);
  if (Object.keys(values).some(function (key) { return permitted.indexOf(key) < 0; }) ||
      !validCompletionText(values.ChuliJG, 1500) || !validCompletionText(values.AnzhuangWZ, 200) ||
      !validCompletionText(payload.Remark, 1500) ||
      (hasCompletionField(payload, 'LocationUpdated') && typeof payload.LocationUpdated !== 'boolean')) {
    return { Code: 0, Msg: '请检查设备处理资料、安装位置或备注' };
  }
  var latitude = values.AnzhuangWZ_Lat;
  var longitude = values.AnzhuangWZ_Lng;
  var hasCoordinates = latitude !== undefined || longitude !== undefined;
  if (hasCoordinates && (typeof latitude !== 'number' || typeof longitude !== 'number' ||
      !isFinite(latitude) || !isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 ||
      (latitude === 0 && longitude === 0))) {
    return { Code: 0, Msg: '安装位置坐标无效，请重新定位' };
  }

  // 提交与改派、流程流转共享工单行锁，负责人、商家及设备归属均从主库确定。
  var service = V8.DbTrans.FromSql([
    'SELECT s.Id, s.ShouhouDDID, s.KehuSBID, s.ShebeiBH, s.DingdanSPID, s.DingdanID, s.FuwuZT, s.FuwuZTZ,',
    't.KehuID, t.TenantId, t.DingdanID AS TaskOrderId, t.ZhuangtaiZ, t.Leixing, t.LeixingZ, u.TenantId AS OperatorTenantId',
    'FROM Diy_ShouhouDD t',
    'INNER JOIN diy_shouhousp s ON s.ShouhouDDID=t.Id AND IFNULL(s.IsDeleted,0)<>1',
    'INNER JOIN sys_user u ON u.Id=t.ShouhouRYID',
    'WHERE s.Id=@rowId AND t.Id=@taskId AND u.Id=@userId AND u.State=1 AND IFNULL(u.IsDeleted,0)<>1',
    'AND IFNULL(t.IsDeleted,0)<>1 FOR UPDATE'
  ].join(' ')).AddInParameter('@rowId', rowId).AddInParameter('@taskId', taskId)
    .AddInParameter('@userId', owner.Id).First();
  if (!service) return { Code: 0, Msg: '仅当前售后负责人可提交本单设备的处理结果' };
  if (!completionText(service.TenantId) || completionText(service.OperatorTenantId) !== completionText(service.TenantId)) {
    return { Code: 0, Msg: '当前服务人员不属于工单所属商家，请在电脑端重新指派' };
  }
  if (!completionText(service.KehuID)) {
    return { Code: 0, Msg: '工单未关联客户，请在电脑端补齐客户后再提交设备处理结果' };
  }
  if (completionText(service.FuwuZTZ) === '1' || completionText(service.FuwuZT) === '已完成') {
    return completionReceipt(service, true);
  }
  if (Number(service.ZhuangtaiZ) !== 2) return { Code: 0, Msg: '当前工单已不在待服务阶段，请刷新后查看' };

  var number = completionText(service.ShebeiBH);
  var deviceId = completionText(service.KehuSBID);
  var deviceOrderId = completionText(service.DingdanID);
  var taskOrderId = completionText(service.TaskOrderId);
  if ((!deviceId && !number) || (deviceOrderId && taskOrderId && deviceOrderId !== taskOrderId)) {
    return { Code: 0, Msg: '售后设备关联不完整，请核对任务设备' };
  }
  var deviceRows = V8.DbTrans.FromSql([
    'SELECT Id, DingdanID, DingdanSPID, ShebeiWZID, ShebeiBH FROM Diy_KehuSB',
    'WHERE TenantId=@tenantId AND KehuID=@customerId AND IFNULL(IsDeleted,0)<>1',
    "AND (@deviceId='' OR Id=@deviceId) AND (@deviceNumber='' OR ShebeiBH=@deviceNumber)",
    "AND (@orderId='' OR DingdanID=@orderId) ORDER BY Id LIMIT 2 FOR UPDATE"
  ].join(' ')).AddInParameter('@tenantId', service.TenantId).AddInParameter('@customerId', service.KehuID)
    .AddInParameter('@deviceId', deviceId).AddInParameter('@deviceNumber', number)
    .AddInParameter('@orderId', deviceOrderId || taskOrderId).ToArray();
  if (!deviceRows || deviceRows.length !== 1) return { Code: 0, Msg: '未找到唯一的客户设备档案，请核对任务设备关联' };
  var linkedDevice = deviceRows[0];
  var productId = completionText(linkedDevice.DingdanSPID);
  if (completionText(service.DingdanSPID) && completionText(service.DingdanSPID) !== productId) {
    return { Code: 0, Msg: '设备与任务的订单商品不一致，请核对关联' };
  }

  var linkedPosition = null;
  if (productId || completionText(linkedDevice.ShebeiWZID)) {
    if (!productId || !completionText(linkedDevice.DingdanID) || !completionText(linkedDevice.ShebeiBH)) {
      return { Code: 0, Msg: '订单设备的安装位置关联不完整' };
    }
    var positionRows = V8.DbTrans.FromSql([
      'SELECT z.Id FROM Diy_Dingdan o',
      'INNER JOIN Diy_DingdanSP p ON p.DingdanID=o.Id AND p.KehuID=o.KehuID AND p.TenantId=o.TenantId',
      'INNER JOIN diy_shebeiwz z ON z.DingdanSPID=p.Id',
      'WHERE o.Id=@orderId AND o.TenantId=@tenantId AND o.KehuID=@customerId AND p.Id=@productId',
      "AND z.ShangpinBH=@deviceNumber AND (@positionId='' OR z.Id=@positionId)",
      'AND IFNULL(o.IsDeleted,0)<>1 AND IFNULL(p.IsDeleted,0)<>1 AND IFNULL(z.IsDeleted,0)<>1',
      'ORDER BY z.Id LIMIT 2 FOR UPDATE'
    ].join(' ')).AddInParameter('@orderId', linkedDevice.DingdanID).AddInParameter('@tenantId', service.TenantId)
      .AddInParameter('@customerId', service.KehuID).AddInParameter('@productId', productId)
      .AddInParameter('@deviceNumber', linkedDevice.ShebeiBH)
      .AddInParameter('@positionId', completionText(linkedDevice.ShebeiWZID)).ToArray();
    if (!positionRows || positionRows.length !== 1) return { Code: 0, Msg: '未找到唯一的订单安装位置，请核对设备所属订单' };
    linkedPosition = positionRows[0];
  }

  var archivePatch = { Id: linkedDevice.Id, ShebeiZT: '使用中', ShebeiZTZ: 3, ShebeiGZZT: '正常' };
  var locationPatch = linkedPosition ? { Id: linkedPosition.Id, Zhuangtai: '使用中' } : null;
  if (hasCompletionField(values, 'AnzhuangWZ')) {
    archivePatch.AnzhuangWZ = values.AnzhuangWZ || '';
    if (locationPatch) locationPatch.AnzhuangWZ = archivePatch.AnzhuangWZ;
    if (payload.LocationUpdated === true && completionText(values.AnzhuangWZ)) {
      archivePatch.KehuSB = JSON.stringify({ Name: completionText(values.AnzhuangWZ), Detail: '' });
      if (archivePatch.KehuSB.length > 255) return { Code: 0, Msg: '地图位置名称过长，请缩短后提交' };
    }
  }
  if (hasCoordinates) {
    archivePatch.KehuSB_Lat = latitude;
    archivePatch.KehuSB_Lng = longitude;
    if (locationPatch) {
      locationPatch.AnzhuangWZ_Lat = latitude;
      locationPatch.AnzhuangWZ_Lng = longitude;
    }
  }
  if (hasCompletionField(payload, 'Remark')) archivePatch.Beizhu = payload.Remark || '';
  if (linkedPosition && !completionText(linkedDevice.ShebeiWZID)) archivePatch.ShebeiWZID = linkedPosition.Id;
  if (payload.DryRun === true) return { Code: 1, Data: { Id: service.Id, ShouhouDDID: service.ShouhouDDID, DryRun: true } };

  // 保留 FormEngine 的客户端事件和字段处理语义，状态由这个完成动作写入，不依赖扩展动作参数的透传。
  var servicePatch = Object.assign({}, values, {
    Id: service.Id, FuwuZT: '已完成', FuwuZTZ: '1', _InvokeType: 'Client'
  });
  if (context) {
    servicePatch._TableChildAuth = {
      ParentFieldId: completionText(context.ParentFieldId),
      ParentTableId: completionText(context.ParentTableId),
      ParentSysMenuId: completionText(context.ParentSysMenuId),
      ParentRowId: taskId,
      ParentValue: taskId,
      ParentFormMode: 'View'
    };
  } else if (payload.SysMenuId) {
    servicePatch._SysMenuId = completionText(payload.SysMenuId);
  }
  var serviceSaved = V8.FormEngine.UptFormData('diy_shouhousp', servicePatch, V8.DbTrans);
  if (!serviceSaved || Number(serviceSaved.Code) !== 1) {
    return { Code: 0, Msg: (serviceSaved && serviceSaved.Msg) || '售后设备处理资料保存失败' };
  }
  var saved = V8.DbTrans.FromSql(
    'SELECT FuwuZT, FuwuZTZ, JieguoTP, ZhengmianZP, LvxinZP, GuanluZP, MingpaiCSZP, TiaoxingMZP, JixieBHZP ' +
    'FROM diy_shouhousp WHERE Id=@rowId AND ShouhouDDID=@taskId AND IFNULL(IsDeleted,0)<>1'
  ).AddInParameter('@rowId', service.Id).AddInParameter('@taskId', service.ShouhouDDID).First();
  if (!saved || completionText(saved.FuwuZT) !== '已完成' || completionText(saved.FuwuZTZ) !== '1') {
    return { Code: 0, Msg: '设备完成状态写入未生效，本次提交已取消' };
  }
  if (hasCompletionField(values, 'JieguoTP')) archivePatch.JieguoZP = saved.JieguoTP;
  if (Number(service.LeixingZ) === 1 || completionText(service.Leixing) === '安装') {
    installationPhotos.forEach(function (field) {
      if (hasCompletionField(values, field)) archivePatch[field] = saved[field];
    });
  }
  var archiveSaved = V8.FormEngine.UptFormData('Diy_KehuSB', archivePatch, V8.DbTrans);
  if (!archiveSaved || Number(archiveSaved.Code) !== 1) {
    return { Code: 0, Msg: (archiveSaved && archiveSaved.Msg) || '客户设备同步失败' };
  }
  if (locationPatch) {
    var locationSaved = V8.FormEngine.UptFormData('diy_shebeiwz', locationPatch, V8.DbTrans);
    if (!locationSaved || Number(locationSaved.Code) !== 1) {
      return { Code: 0, Msg: (locationSaved && locationSaved.Msg) || '订单安装位置同步失败' };
    }
  }
  return completionReceipt(service, false);
}

var user = V8.CurrentUser || {};
if (completionText(V8.Param.Action) === 'CompleteTaskDevice') {
  if (!user.Id || !V8.DbTrans) return { Code: 0, Msg: '当前会话无法提交售后设备，请重新登录' };
  var completionJson = JSON.stringify(V8.Param.TaskDevice || null);
  if (!completionJson || completionJson.length > 128 * 1024) return { Code: 0, Msg: '售后设备提交数据无效或过大' };
  var completionInput = JSON.parse(completionJson);
  if (!completionInput || typeof completionInput !== 'object' || Array.isArray(completionInput)) {
    return { Code: 0, Msg: '缺少售后设备提交资料' };
  }
  return completeTaskDevice(completionInput, user);
}

// 参数只参与精确匹配，空订单不能退化为 Like 全表更新；商家身份始终取当前登录会话。
var deviceNumber = String(V8.Param.ShebeiBH || '').trim();
var orderId = String(V8.Param.DingdanID || '').trim();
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
