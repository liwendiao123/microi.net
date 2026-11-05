/*
 * V8 ApiEngine
 * ApiEngineKey: shenqing_shouhou
 * Version: v1.0.6
 * Function:
 * - 移动端设备报修：按当前账号设备数据权限校验归属，创建售后任务、安装联系快照并关联设备；兼容旧版联系参数，成功后返回稳定任务 Id。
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
  V8.Result = kehuSBModelResult;
  return;
}
var kehuSBModel = kehuSBModelResult.Data;
//获取客户信息
var kehuResult = V8.FormEngine.GetFormData({
  FormEngineKey : 'Diy_Kehu',
  Id : kehuSBModel.KehuID
});
if(kehuResult.Code != 1){
  return kehuResult;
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
//查询该设备有没有已经发起了售后订单
var shouhouDDModelResult = V8.FormEngine.GetFormData({
  FormEngineKey : 'Diy_ShouhouDD',
  _Where:[
    {
      Name : 'KehuSBID', Value : kehuSBModel.Id, Type : '='//Type传入【=、==、Equal】都一样
    },
    {
      Name : 'ZhuangtaiZ', Value : 9, Type : '!='//Type传入【!=、<>、NotEqual】都一样
    },
    {
      Name : 'ZhuangtaiZ', Value : 5, Type : '!='//Type传入【!=、<>、NotEqual】都一样
    }
  ]
});
V8.Result =shouhouDDModelResult;
/*
if(shouhouDDModelResult.Code == 1){
  V8.Result = { Code : 0, Msg: '该设备已经存在售后服务，无法重复申请！' };
  return;
}else if(shouhouDDModelResult.Code == 0){
  V8.Result = shouhouDDModelResult;
  return;
}
*/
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
var rowModel = {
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
var addResult = V8.FormEngine.AddFormData({
  FormEngineKey : 'Diy_ShouhouDD',
  Id:newId,
  _RowModel: rowModel
});
if(addResult.Code != 1){
  return addResult;
}

// 主表、设备状态、售后设备子表共享接口引擎事务；任一步失败均返回失败自动回滚。
var updateDeviceResult = V8.FormEngine.UptFormData({
  FormEngineKey : 'Diy_KehuSB',
  Id : kehuSBModel.Id,
  _RowModel:{ ShebeiGZZT:'维修中' }
});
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
});
if(addSBResult.Code != 1){
  return addSBResult;
}
return { Code: 1, Data: { Id: newId, TaskId: newId }, Msg: '报修提交成功' };
