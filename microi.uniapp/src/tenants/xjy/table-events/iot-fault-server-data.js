/*
 * V8 Event
 * TableKey: diy_xjy_iot_fault
 * EventType: ServerDataV8
 * Version: v1.1.0
 * Function:
 * - 按设备关联订单客服、订单未配置时的客户专属客服及有效角色保护报警详情和操作入口。
 */

// 当前账号、有效角色和菜单按钮授权均来自主库；不使用客户端角色或固定派单角色名单。
function faultRoleIds(value) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch (e) { value = value.split(/[,|]/); }
  }
  var ids = [];
  if (!value || typeof value.length !== 'number') return ids;
  for (var i = 0; i < value.length && i < 200; i++) {
    var id = String(value[i] && value[i].Id || value[i] || '').trim();
    if (/^[A-Za-z0-9-]{20,50}$/.test(id) && ids.indexOf(id) < 0) ids.push(id);
  }
  return ids;
}

// 返回管理身份和指派能力；缓存仅使用当前数据处理请求的 CacheData，不跨请求保留撤权结果。
function faultMenuPermission(user) {
  // 列表/详情数据处理事件可能没有写事务，仍从主库读取当前授权事实。
  var permissionDb = V8.DbTrans || V8.Db;
  var ids = faultRoleIds(user.RoleIds), result = { Admin: false, CanAssign: false, SupportSupervisor: false };
  if (!ids.length || Number(user.State) !== 1 || Number(user.IsDeleted) === 1) return result;
  var cache = V8.CacheData, key = 'FaultAssign:' + String(user.Id);
  if (cache && cache[key]) return cache[key];
  var tokens = ids.map(function (_, i) { return '@fr' + i; }).join(',');
  var rolesQuery = permissionDb.FromSql('SELECT Id,Level FROM sys_role WHERE IFNULL(IsDeleted,0)=0 AND Id IN (' + tokens + ')');
  ids.forEach(function (id, i) { rolesQuery = rolesQuery.AddInParameter('@fr' + i, id); });
  var roles = rolesQuery.ToArray(), active = [];
  for (var n = 0; n < roles.length; n++) {
    active.push(String(roles[n].Id));
    if (Number(user.Level) >= 9999 && Number(roles[n].Level) >= 9999) result.Admin = true;
    if (String(roles[n].Id) === '1c4283aa-68c4-4680-a066-f931f593435e') result.SupportSupervisor = true;
  }
  if (result.Admin) result.CanAssign = true;
  if (!result.Admin && active.length) {
    var grants = permissionDb.FromSql("SELECT r.Permission FROM sys_rolelimit r INNER JOIN sys_menu m ON m.Id=r.FkId WHERE r.Type='Menu' AND r.FkId=@fm AND m.DiyTableId=@ft AND IFNULL(m.IsDeleted,0)=0 AND IFNULL(r.IsDeleted,0)=0 AND r.RoleId IN (" + active.map(function (_, i) { return '@fa' + i; }).join(',') + ')')
      .AddInParameter('@fm', '01M6D9BGBVYEA0BF6EBJ9W1GTS').AddInParameter('@ft', '01M6D9B88YJPX6T07JR4J29SHV');
    active.forEach(function (id, i) { grants = grants.AddInParameter('@fa' + i, id); });
    var limits = grants.ToArray();
    for (var j = 0; j < limits.length; j++) {
      var permission;
      try { permission = JSON.parse(String(limits[j].Permission || '[]')); } catch (e) { continue; }
      if (!permission || typeof permission === 'string' || typeof permission.length !== 'number') continue;
      for (var p = 0; p < permission.length; p++) {
        if (permission[p] === 'iotfault-assign' || permission[p] === '指派接单') result.CanAssign = true;
      }
    }
  }
  if (cache) cache[key] = result;
  return result;
}

var faultActor=V8.CurrentUser||{},faultRow=V8.Form||{};
if(!faultActor.Id)throw new Error('帐号不可用');
var faultFound=V8.FormEngine.GetFormData('Sys_User',{Id:faultActor.Id,_SelectFields:['Id','TenantId','Level','State','IsDeleted','RoleIds']},V8.DbTrans);
var faultUser=faultFound&&Number(faultFound.Code)===1?faultFound.Data:null;
if(!faultUser||Number(faultUser.State)!==1||Number(faultUser.IsDeleted)===1)throw new Error('帐号不可用');
var faultAuthorization=faultMenuPermission(faultUser);
if(!faultAuthorization.Admin){
  if(!faultUser.TenantId||String(faultUser.TenantId)!==String(faultRow.TenantId))throw new Error('无权查看此报警记录');
  if(!faultAuthorization.SupportSupervisor&&String(faultRow.RecipientId)!==String(faultUser.Id)){
    // 详情可从通知链接直接打开，也需要按当前订单鉴权。以报警 Id 回查，兼容部分字段投影。
    var owned=(V8.DbTrans||V8.Db).FromSql("SELECT orders.Id FROM diy_xjy_iot_fault fault INNER JOIN Diy_KehuSB device ON device.Id=fault.ParentId AND device.TenantId=fault.TenantId AND IFNULL(device.IsDeleted,0)=0 INNER JOIN Diy_Dingdan orders ON orders.Id=device.DingdanID AND orders.TenantId=device.TenantId AND orders.KehuID=device.KehuID AND IFNULL(orders.IsDeleted,0)=0 LEFT JOIN Diy_Kehu customer ON customer.Id=orders.KehuID AND customer.TenantId=orders.TenantId AND IFNULL(customer.IsDeleted,0)=0 WHERE fault.Id=@fault AND fault.TenantId=@tenant AND IFNULL(fault.IsDeleted,0)=0 AND COALESCE(NULLIF(TRIM(orders.ZhaunshuKFID),''),NULLIF(TRIM(customer.ZhuanshuKFID),''))=@user")
      .AddInParameter('@fault',faultRow.Id).AddInParameter('@tenant',faultUser.TenantId).AddInParameter('@user',faultUser.Id).First();
    if(!owned)throw new Error('无权查看此报警记录');
  }
}
// 能力字段只用于界面显隐，所有写操作在处理接口重新鉴权，不能伪造字段扩权。
faultRow.CanAssign=!faultRow.TaskId&&faultAuthorization.CanAssign&&['待接单','待人工分派'].indexOf(faultRow.Status)>=0?1:0;
faultRow.CanAcknowledge=!faultRow.TaskId&&String(faultRow.RecipientId)===String(faultUser.Id)&&['待接单','处理中'].indexOf(faultRow.Status)>=0?1:0;
// 旧版页面仍可能缓存转交按钮；显隐与后端动作同时关闭，避免旧客户端继续操作。
faultRow.CanTransfer=0;
faultRow.TaskMobileUrl=faultRow.TaskId?'/pages/task/detail?id='+encodeURIComponent(String(faultRow.TaskId)):'';

// 原生表单只收集指派输入；提交由租户适配器调用指派接口，不通过普通编辑保存。
faultRow.AssignmentMobileUrl=faultRow.CanAssign===1?'/pages/native-form/index?table=diy_xjy_iot_fault&mode=Edit&related=0&title='+encodeURIComponent('指派接单')+'&id='+encodeURIComponent(String(faultRow.Id))+'&menuId=01M6D9BGBVYEA0BF6EBJ9W1GTS&fields='+encodeURIComponent(JSON.stringify(['AssignUserId','AssignUserPhone','PlannedServiceAt','AssignmentReason']))+'&defaults='+encodeURIComponent(JSON.stringify({FaultCommand:'xjy-iot-fault-assign'})):'';
