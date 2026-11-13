/*
 * V8 Event
 * TableKey: diy_xjy_iot_fault
 * EventType: ServerDataV8
 * Version: v1.0.7
 * Function:
 * - 按当前数据库帐号保护报警数据并输出操作能力及关联售后任务入口。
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
  var ids = faultRoleIds(user.RoleIds), result = { Admin: false, CanAssign: false };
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
var faultFound=V8.FormEngine.GetFormData('Sys_User',{Id:faultActor.Id,_SelectFields:['Id','TenantId','Level','State','RoleIds']},V8.DbTrans);
var faultUser=faultFound&&Number(faultFound.Code)===1?faultFound.Data:null;
if(!faultUser||Number(faultUser.State)!==1)throw new Error('帐号不可用');
var faultAuthorization=faultMenuPermission(faultUser);
var faultAdmin=faultAuthorization.Admin;
var faultManager=faultAuthorization.CanAssign||Number(faultUser.Level)>=9998||/b88f4300-839a-49ef-bbfc-97edf8366579|1c4283aa-68c4-4680-a066-f931f593435e|e757d4f5-e204-4039-9624-960bc3c60cbf|db047458-c721-40f7-8191-bf46ee090d6e|18b082ac-b146-4175-a64c-3ada653bcbea|01KKXHE2XYV2AP8DH2VNYV7B01/.test(String(faultUser.RoleIds||''));
if(!faultAdmin&&!(faultUser.TenantId&&String(faultUser.TenantId)===String(faultRow.TenantId)&&(faultManager||String(faultRow.RecipientId)===String(faultUser.Id)||String(faultRow.SupportUserId)===String(faultUser.Id))))throw new Error('无权查看此报警记录');
// 能力字段只用于界面显隐，所有写操作在处理接口重新鉴权，不能伪造字段扩权。
faultRow.CanAssign=!faultRow.TaskId&&faultAuthorization.CanAssign&&['待接单','待人工分派'].indexOf(faultRow.Status)>=0?1:0;
faultRow.CanAcknowledge=!faultRow.TaskId&&String(faultRow.RecipientId)===String(faultUser.Id)&&['待接单','处理中'].indexOf(faultRow.Status)>=0?1:0;
// 旧版页面仍可能缓存转交按钮；显隐与后端动作同时关闭，避免旧客户端继续操作。
faultRow.CanTransfer=0;
faultRow.TaskMobileUrl=faultRow.TaskId?'/pages/task/detail?id='+encodeURIComponent(String(faultRow.TaskId)):'';

// 原生表单只收集指派输入；提交由租户适配器调用指派接口，不通过普通编辑保存。
faultRow.AssignmentMobileUrl=faultRow.CanAssign===1?'/pages/native-form/index?table=diy_xjy_iot_fault&mode=Edit&related=0&title='+encodeURIComponent('指派接单')+'&id='+encodeURIComponent(String(faultRow.Id))+'&menuId=01M6D9BGBVYEA0BF6EBJ9W1GTS&fields='+encodeURIComponent(JSON.stringify(['AssignUserId','AssignUserPhone','PlannedServiceAt','AssignmentReason']))+'&defaults='+encodeURIComponent(JSON.stringify({FaultCommand:'xjy-iot-fault-assign'})):'';