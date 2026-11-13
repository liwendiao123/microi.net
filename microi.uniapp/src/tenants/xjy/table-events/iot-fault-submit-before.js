/*
 * V8 Event
 * TableKey: diy_xjy_iot_fault
 * EventType: SubmitBeforeServerV8
 * Version: v1.0.6
 * Function:
 * - 已获平台编辑或删除权限的角色按表单引擎授权操作已有报警；人工新增及未知动作拒绝。
 */

// 编辑授权由表单引擎按当前菜单、角色及字段权限校验；不再用派单资格或角色名称重复限制。
var faultSubmitAction = String(V8.FormSubmitAction || '').toLowerCase();
if (faultSubmitAction === 'update' || faultSubmitAction === 'upt') {
  // 通知归属和队列状态只由受控后台维护，不能通过普通编辑篡改收件范围或重开首次通知。
  var protectedFields=['SupportUserId','SupportName','SupportSource','WxNotifyState','WxNextCheckAt'];
  var oldFault=V8.OldForm||{},newFault=V8.Form||{};
  for(var i=0;i<protectedFields.length;i++){
    var key=protectedFields[i];
    if(Object.prototype.hasOwnProperty.call(newFault,key)&&String(newFault[key]||'')!==String(oldFault[key]||''))return {Code:0,Msg:'专属客服及服务号通知状态由系统维护，不能手工修改。'};
  }
  return { Code: 1 };
}
if (faultSubmitAction === 'add' || faultSubmitAction === 'insert') {
  return { Code: 0, Msg: '报警记录由设备上报生成，不能通过表单手工新增。' };
}
if (faultSubmitAction === 'del' || faultSubmitAction === 'delete') {
  // 删除权限和数据范围由表单引擎校验，沿用原生删除；不连带删除已有售后任务。
  return { Code: 1 };
}
return { Code: 0, Msg: '不支持的设备故障表单操作。' };
