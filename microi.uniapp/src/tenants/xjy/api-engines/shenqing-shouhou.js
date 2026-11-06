/*
 * V8 ApiEngine
 * ApiEngineKey: shenqing_shouhou
 * Version: v1.0.9
 * Function:
 * - 设备报修：设备行锁与请求摘要防重，兼容主表和设备明细关联的未完成维修，解析合同/客户责任人并在共享事务创建任务、明细和待投递事件，返回稳定任务编号。
 */

// 设备报修必须由服务端重新读取设备、客户和归属关系，不能信任前端传入的商家、客户字段。
if (!V8.CurrentUser || !V8.CurrentUser.Id || !V8.Param.KehuSBID) {
  return { Code: 0, Msg: '登录信息或设备编号无效，请重新进入设备列表后报修！' };
}

//先查询客户设备详情
var kehuSBModelResult = V8.FormEngine.GetFormData({
  FormEngineKey : 'Diy_KehuSB',
  Id : V8.Param.KehuSBID
});
if(kehuSBModelResult.Code != 1){
  return {Code:0,Msg:'设备不存在或当前账号无权报修，请重新选择！'};
}
var kehuSBModel = kehuSBModelResult.Data;
//获取客户信息
var kehuResult = V8.FormEngine.GetFormData({
  FormEngineKey : 'Diy_Kehu',
  Id : kehuSBModel.KehuID
});
if(kehuResult.Code != 1){
  return {Code:0,Msg:'设备关联的客户资料不可用，请联系服务人员核查！'};
}
var kehuModel = kehuResult.Data;

// 与设备列表 SqlWhere 保持相同的授权口径：客户只能报修本人订单设备；
// 商家管理员、设备/客户负责人和客服角色仍按后台既有范围处理。
var currentUserId = String(V8.CurrentUser.Id || '');
var currentTenantId = String(V8.CurrentUser.TenantId || '');
var currentLevel = Number(V8.CurrentUser.Level || 0);
var roleText = String(V8.CurrentUser.RoleName || '') + '|' + JSON.stringify(V8.CurrentUser.RoleIds || []);
function sameUser(value) {
  return !!value && String(value) === currentUserId;
}
var isCustomerDevice = sameUser(kehuSBModel.KehuZHID) || sameUser(kehuModel.KehuZHID);
var isRelatedStaff = sameUser(kehuSBModel.UserId) || sameUser(kehuModel.FuzeRID) ||
  sameUser(kehuModel.ShouhouRYID) || sameUser(kehuModel.ZhuanshuKFID);
var isTenantManager = currentLevel >= 998 && currentTenantId &&
  currentTenantId === String(kehuSBModel.TenantId || kehuModel.TenantId || '');
var isServiceManager = roleText.indexOf('客服') >= 0 || roleText.indexOf('售后主管') >= 0;
if (!(currentLevel >= 999 || isTenantManager || isCustomerDevice || isRelatedStaff || isServiceManager)) {
  return { Code : 0, Msg: '该设备不在当前账号的数据权限范围内，无法申请售后！' };
}
// 不向 Newtonsoft JObject/JToken 类型的 V8.Param 回写 JS 对象；该操作会触发
// “No valid constructors found for type Newtonsoft.Json.Linq.JToken”。
var requestRow = V8.Param._RowModel || null;
function requestValue(name, defaultValue) {
  var topValue = V8.Param[name];
  if (topValue !== undefined && topValue !== null) return topValue;
  if (requestRow) {
    var rowValue = requestRow[name];
    if (rowValue !== undefined && rowValue !== null) return rowValue;
  }
  return defaultValue;
}
var baoxiuXYSJ = kehuModel.BaoxiuXYSJ;
if(kehuModel.BaoxiuXYSJ){
  baoxiuXYSJ = kehuModel.BaoxiuXYSJ.replace('小时', '');
}else{
  baoxiuXYSJ = 4;
}
//2024-04-24 red 售后任务id。使用 V8 方法直接取得字符串，避免 CLR Guid 落入 JSON 对象。
var newId = V8.Method.NewGuid();
// 新客户端的上门联系信息保存到安装字段；旧客户端仍可用原参数报修。
// 普通客户联系方式独立保存，显式空的安装电话不回退到客户电话。
var contact = String(requestValue('KehuLXRR', requestValue('KehuLXR', kehuModel.LianxiR || '')) || '');
var phone = requestValue('KehuDH', kehuModel.LianxiDH || '');
var installationContact = String(requestValue('AnzhuangLXR', contact) || '');
var installationPhone = String(requestValue('AnzhuangLXRDH', phone) || '');
var requestId = String(requestValue('RequestId', '') || '');
if (requestId && !/^[A-Za-z0-9_-]{8,100}$/.test(requestId)) return { Code:0, Msg:'报修请求编号无效，请重新进入报修页！' };
var requestKey = requestId ? V8.EncryptHelper.Sha256Hex(currentUserId + ':' + requestId) : null;
var requestHash = V8.EncryptHelper.Sha256Hex(JSON.stringify([kehuSBModel.Id, contact, phone, installationContact,
  installationPhone, requestValue('Chengshi',''), requestValue('Dizhi',''), requestValue('BaoxiuLX','[]'),
  requestValue('Neirong',''), requestValue('KehuSCZP','[]'), requestValue('Shipin','[]'), requestValue('ShouhouLX','')]));
// 同设备的创建串行化；共享事务内重查，不能依赖先查再写或仅前端防连点。
var lockedDevice = V8.DbTrans.FromSql('SELECT Id FROM Diy_KehuSB WHERE Id=@id AND IFNULL(IsDeleted,0)=0 FOR UPDATE')
  .AddInParameter('@id',kehuSBModel.Id).First();
if (!lockedDevice) return { Code:0, Msg:'设备已不可用，请重新选择！' };
if (requestKey) {
  var replay = V8.FormEngine.GetFormData('Diy_ShouhouDD',{_Where:[['RepairRequestKey','=',requestKey]],_SelectFields:['Id','RepairRequestHash']},V8.DbTrans);
  if (!replay || [1,2].indexOf(Number(replay.Code))<0) return replay || {Code:0,Msg:'报修请求核查失败'};
  if (Number(replay.Code)===1) {
    if (String(replay.Data.RepairRequestHash)!==requestHash) return {Code:0,Msg:'相同请求编号的报修内容不一致，请重新提交！'};
    return {Code:1,Data:{Id:replay.Data.Id,TaskId:replay.Data.Id,Replayed:true},Msg:'报修已提交'};
  }
}
// 同时检查主表与设备明细，物联网任务可能只在明细中关联设备；其它服务类型不受影响。
var activeTask = V8.DbTrans.FromSql("SELECT t.Id FROM Diy_ShouhouDD t WHERE IFNULL(t.IsDeleted,0)=0 AND t.TenantId=@tenant AND t.LeixingZ=4 AND t.ZhuangtaiZ NOT IN (5,9) AND (t.KehuSBID=@device OR EXISTS (SELECT 1 FROM diy_shouhousp s WHERE s.ShouhouDDID=t.Id AND s.KehuSBID=@device AND IFNULL(s.IsDeleted,0)=0)) ORDER BY t.CreateTime DESC,t.Id DESC LIMIT 1")
  .AddInParameter('@tenant',kehuSBModel.TenantId || kehuModel.TenantId).AddInParameter('@device',kehuSBModel.Id).First();
if (activeTask) {
  // 已有任务的跳转仍通过原菜单权限核验，不能因持有设备编号就返回任意任务编号。
  var existing = V8.FormEngine.GetFormData('Diy_ShouhouDD',{Id:String(activeTask.Id),_SysMenuId:'aab7df97-4009-4d9f-89f7-ed30e5eba3fb',_SelectFields:['Id']},V8.DbTrans);
  return {Code:0,Data:existing && Number(existing.Code)===1?{ExistingTaskId:existing.Data.Id}:{},Msg:'已有未完成维修任务，请在原任务中补充问题或联系服务人员'};
}
var rowModel = {
  TaskSource: 'CustomerRepair',
  RepairRequestKey: requestKey,
  RepairRequestHash: requestHash,
  KehuSBID : kehuSBModel.Id,
  KehuZHID : kehuSBModel.KehuZHID || kehuModel.KehuZHID,
  KehuID : kehuSBModel.KehuID,
  TenantId : kehuSBModel.TenantId || kehuModel.TenantId,
  TenantName : kehuSBModel.TenantName || kehuModel.TenantName,
  DingdanSPID : kehuSBModel.DingdanSPID,
  DingdanID : kehuSBModel.DingdanID,
  DingdanBH : kehuSBModel.DingdanBH,
  ShangpinID : kehuSBModel.ShangpinID,
  ShangpinBH : kehuSBModel.ShangpinBH,
  ShangpinMC : kehuSBModel.ShangpinMC,
  KehuMC : kehuSBModel.KehuMC,
  AnzhuangWZ:kehuSBModel.AnzhuangWZ,
  KehuLXRR : contact,
  KehuDH : phone,
  AnzhuangLXR : installationContact,
  AnzhuangLXRDH : installationPhone,
  Chengshi : requestValue('Chengshi', ''),
  Dizhi : requestValue('Dizhi', ''),
  BaoxiuLX : requestValue('BaoxiuLX', '[]'),
  Neirong : requestValue('Neirong', ''),
  KehuSCZP : requestValue('KehuSCZP', '[]'),
  Shipin : requestValue('Shipin', '[]'),
  ShouhouLX : requestValue('ShouhouLX', ''),
  KehuGLZH : kehuSBModel.KehuGLZH || kehuModel.KehuGLZH || '',
  ShifouZQXSH : 0,
  ShouhouFWBH : '',
  Zhuangtai:'待接单',
  ZhuangtaiZ:1,
  Leixing:'维修',
  LeixingZ:4,
  YujiSHSJ : DateAdd(DateNow('yyyy-MM-dd HH:mm'), 'h', baoxiuXYSJ),//计划服务时间=当前时间+报修响应时间
  //YuyueSJ : V8.Action.GetDateTimeNow(),
};
var stageOwners = V8.ApiEngine.Run('shouhoudd_resolve_stage_owners', { Row: rowModel }, V8.DbTrans);
if (!stageOwners || Number(stageOwners.Code) !== 1) return stageOwners || { Code: 0, Msg: '售后任务阶段负责人解析失败！' };
var ownerFields = stageOwners.Data || {};
for (var ownerField in ownerFields) if (Object.prototype.hasOwnProperty.call(ownerFields, ownerField)) rowModel[ownerField] = ownerFields[ownerField];
// 报修人员还需具备实际菜单/动作权限；合同配置失效时分别回退客户工程师和客服。
var repairOwners = V8.ApiEngine.Run('xjy-repair-notify-runtime',{Action:'Resolve',Row:rowModel},V8.DbTrans);
if (!repairOwners || Number(repairOwners.Code)!==1) return repairOwners || {Code:0,Msg:'报修责任人核查失败'};
var repairFields = repairOwners.Data || {};
for (var repairField in repairFields) if (Object.prototype.hasOwnProperty.call(repairFields,repairField)) rowModel[repairField]=repairFields[repairField];
var addResult = V8.FormEngine.AddFormData({
  FormEngineKey : 'Diy_ShouhouDD',
  Id:newId,
  _RowModel: rowModel
},V8.DbTrans);
if(addResult.Code != 1){
  return addResult;
}

// 主表、设备状态、售后设备子表共享接口引擎事务；任一步失败均返回失败自动回滚。
var updateDeviceResult = V8.FormEngine.UptFormData({
  FormEngineKey : 'Diy_KehuSB',
  Id : kehuSBModel.Id,
  _RowModel:{ ShebeiGZZT:'维修中' }
},V8.DbTrans);
if(updateDeviceResult.Code != 1){
  return updateDeviceResult;
}
//将设备信息插入到售后的设备列表中2024-04-24red
var addSBResult=V8.FormEngine.AddFormData({
  FormEngineKey:'diy_shouhousp',
  _RowModel:{
    KehuSBID:kehuSBModel.Id,
    ShebeiMC:kehuSBModel.ShangpinMC,
    ShebeiXH:kehuSBModel.ShebeiXH,
    ShebeiBH:kehuSBModel.ShebeiBH,
    AnzhuangWZ:kehuSBModel.AnzhuangWZ,
    DingdanSPID:kehuSBModel.DingdanSPID,
    ShouhouDDID:newId
  }
},V8.DbTrans);
if(addSBResult.Code != 1){
  return addSBResult;
}
// 待投递记录与报修任务共同提交；提交前不调用消息中心，回滚不会产生幽灵通知。
var queued = V8.FormEngine.AddFormData('diy_xjy_repair_notice',{
  Id:newId,TaskId:newId,TenantId:rowModel.TenantId,Signature:'',State:'Pending',RetryCount:0,
  NextAttemptAt:DateNow('yyyy-MM-dd HH:mm:ss'),LastError:'',NotifiedUserIds:'[]'
},V8.DbTrans);
if (!queued || Number(queued.Code)!==1) return queued || {Code:0,Msg:'报修通知登记失败'};
return { Code: 1, Data: { Id: newId, TaskId: newId }, Msg: '报修提交成功' };

