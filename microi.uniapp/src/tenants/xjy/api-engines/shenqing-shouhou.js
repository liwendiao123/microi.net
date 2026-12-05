/*
 * V8 ApiEngine
 * ApiEngineKey: shenqing_shouhou
 * Version: v1.1.6
 * Function:
 * - 设备报修，手选读取关联订单安装资料，扫码使用本人联系资料，兼容售后任务提交、本人回执及旧客户端。
 */

// 设备报修必须由服务端重新读取设备、客户和归属关系，不能信任前端传入的商家、客户字段。
if (!V8.CurrentUser || !V8.CurrentUser.Id) {
  return { Code: 0, Msg: '登录信息或设备编号无效，请重新进入设备列表后报修！' };
}

function text(value) { return String(value == null ? '' : value).trim(); }

var action = text(V8.Param.Action);
var scanPreview = action === 'ScanPreview';
var manualPreview = action === 'ManualPreview';
var legacyRequest = !action ? V8.Param._RowModel : null;
var requestId = text(V8.Param.RequestId != null ? V8.Param.RequestId : legacyRequest && legacyRequest.RequestId);
var currentUserId = text(V8.CurrentUser.Id);
var requestKey = /^[A-Za-z0-9_-]{8,100}$/.test(requestId)
  ? V8.EncryptHelper.Sha256Hex(currentUserId + ':' + requestId) : null;

if (action && ['Profile', 'ScanPreview', 'ManualPreview', 'Submit', 'Receipt'].indexOf(action) < 0) {
  return { Code: 0, Msg: '无效的报修操作' };
}
if ((requestId && !requestKey) || ((action === 'Receipt' || action === 'Submit') && !requestKey)) {
  return { Code: 0, Msg: '报修请求编号无效，请重新进入报修页！' };
}
function readReporter() {
  var reporter = V8.DbTrans.FromSql('SELECT Name,Phone FROM sys_user WHERE Id=@id AND State=1 AND IFNULL(IsDeleted,0)=0')
    .AddInParameter('@id', currentUserId).First();
  return reporter ? { Name: text(reporter.Name), Phone: text(reporter.Phone) } : null;
}
if (action === 'Profile') {
  var profile = readReporter();
  if (!profile) return { Code: 1001, Msg: '当前账号状态已变化，请重新登录' };
  return { Code: 1, Data: { Id: currentUserId, Name: profile.Name, Phone: profile.Phone, Protocol: 'AccountRepair/1' } };
}
if (action === 'Receipt') {
  var receipt = V8.FormEngine.GetFormData('Diy_ShouhouDD', {
    _Where: [['RepairRequestKey', '=', requestKey], ['TaskSource', '=', 'CustomerRepair']],
    _SelectFields: ['Id', 'ShouhouFWBH', 'Zhuangtai', 'CreateTime']
  });
  if (!receipt || Number(receipt.Code) !== 1) return { Code: 0, Msg: '暂未找到本人报修回执' };
  return { Code: 1, Data: {
    Number: text(receipt.Data.ShouhouFWBH || receipt.Data.Id),
    Status: text(receipt.Data.Zhuangtai), CreatedAt: text(receipt.Data.CreateTime)
  } };
}

var scan = scanPreview || (action === 'Submit' && V8.Param.RepairSource === 'Scan');
// 新协议使用独立设备参数，防止扫码预览被旧版接口当成建单请求。
var deviceId = text(action ? V8.Param.RepairDeviceId : V8.Param.KehuSBID);
var scanCode = text(V8.Param.RepairCode);
var scanError = { Code: 0, Msg: '该设备码无效或该设备未开放扫码报修，请确认后重扫' };
if (!deviceId || (scan && !(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(deviceId) ||
    /^[0-9A-HJKMNP-TV-Z]{26}$/i.test(deviceId))) || (scanCode && !/^[a-f0-9]{64}$/i.test(scanCode))) {
  return scan ? scanError : { Code: 0, Msg: '设备编号无效，请重新选择' };
}

if (scan) {
  var cooldownKey = 'RepairScan:' + action + ':' + currentUserId;
  if (!V8.Cache.SetIfNotExists(cooldownKey, '1', scanPreview ? 2 : 5)) {
    return { Code: 0, Msg: '操作过于频繁，请稍后重试' };
  }
}

// 扫码写入与设备归属回读共用行锁，设备在扫码后移交时以提交时的归属为准。
if (scan && !scanPreview) {
  var scanLockedDevice = V8.DbTrans.FromSql('SELECT Id FROM Diy_KehuSB WHERE Id=@id AND IFNULL(IsDeleted,0)=0 FOR UPDATE')
    .AddInParameter('@id', deviceId).First();
  if (!scanLockedDevice) return scanError;
}

//先查询客户设备详情
var kehuSBModelResult = scan
  ? V8.FormEngine.GetFormData('Diy_KehuSB', { Id: deviceId, _SelectFields: [
    'Id', 'KehuID', 'KehuZHID', 'UserId', 'TenantId', 'TenantName', 'ShebeiZT',
    'ShebeiEWMPath', 'ShebeiXH', 'ShebeiBH', 'ShangpinMC', 'AnzhuangWZ', 'DingdanSPID',
    'DingdanID', 'DingdanBH', 'ShangpinID', 'ShangpinBH', 'KehuMC', 'KehuGLZH', 'ShebeiWZID'
  ] }, V8.DbTrans)
  : V8.FormEngine.GetFormData({ FormEngineKey: 'Diy_KehuSB', Id: deviceId });
if(kehuSBModelResult.Code != 1){
  return scan ? scanError : {Code:0,Msg:'设备不存在或当前账号无权报修，请重新选择！'};
}
var kehuSBModel = kehuSBModelResult.Data;
var kehuResult = scan
  ? V8.FormEngine.GetFormData('Diy_Kehu', { Id: kehuSBModel.KehuID, _SelectFields: [
    'Id', 'LianxiR', 'LianxiDH', 'Chengshi', 'XiangxiDZ', 'TenantId', 'TenantName',
    'KehuZHID', 'FuzeRID', 'ShouhouRYID', 'ZhuanshuKFID', 'BaoxiuXYSJ', 'KehuGLZH'
  ] }, V8.DbTrans)
  : V8.FormEngine.GetFormData({ FormEngineKey: 'Diy_Kehu', Id: kehuSBModel.KehuID });
if(kehuResult.Code != 1){
  return scan ? scanError : {Code:0,Msg:'设备关联的客户资料不可用，请联系服务人员核查！'};
}
var kehuModel = kehuResult.Data;

// 与设备列表 SqlWhere 保持相同的授权口径：客户只能报修本人订单设备；
// 商家管理员、设备/客户负责人和客服角色仍按后台既有范围处理。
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
var hasDeviceScope = currentLevel >= 999 || isTenantManager || isCustomerDevice || isRelatedStaff || isServiceManager;
var deviceTenant = text(kehuSBModel.TenantId || kehuModel.TenantId);
var canReadInstallationContact = currentLevel >= 9999 || (deviceTenant &&
  (!currentTenantId || currentTenantId === deviceTenant) &&
  (isCustomerDevice || isRelatedStaff || isTenantManager ||
    (currentTenantId === deviceTenant && (currentLevel >= 999 || isServiceManager))));

function readInstallationAddress() {
  var address = text(kehuSBModel.AnzhuangWZ);
  if (address || !kehuSBModel.ShebeiWZID || !kehuSBModel.DingdanSPID) return address;
  var installation = V8.FormEngine.GetFormData('diy_shebeiwz', {
    Id: kehuSBModel.ShebeiWZID, _Where: [['DingdanSPID', '=', kehuSBModel.DingdanSPID]],
    _SelectFields: ['DingdanSPID', 'AnzhuangWZ']
  }, V8.DbTrans);
  return installation && Number(installation.Code) === 1 &&
    text(installation.Data.DingdanSPID) === text(kehuSBModel.DingdanSPID) ? text(installation.Data.AnzhuangWZ) : '';
}

function matchesScanCode(expected, provided) {
  if (!/^[a-f0-9]{64}$/i.test(expected) || expected.length !== provided.length) return false;
  var difference = 0;
  for (var index = 0; index < expected.length; index++) difference |= expected.charCodeAt(index) ^ provided.charCodeAt(index);
  return difference === 0;
}

function readScanPolicy() {
  var settings = V8.SysConfig && V8.SysConfig.ServerPrivateSettings;
  try { return JSON.parse(text(settings && settings['Repair.Scan.' + deviceId.toLowerCase()]) || 'null'); }
  catch (error) { return null; }
}

function readInstallationRegion(address, deviceTenant) {
  var settings = V8.SysConfig && V8.SysConfig.ServerPrivateSettings;
  var regionInfo;
  try { regionInfo = JSON.parse(text(settings && settings['Repair.Region.' + deviceId.toLowerCase()]) || 'null'); }
  catch (error) { return []; }
  if (!regionInfo || text(regionInfo.TenantId) !== deviceTenant ||
      text(regionInfo.CustomerId) !== text(kehuModel.Id) ||
      !address || text(regionInfo.InstallationAddress) !== address || !validRepairRegion(regionInfo.Region)) return [];
  return regionInfo.Region;
}

var installationAddress = '';
var configuredRegion = [];
if (scan) {
  var policy = readScanPolicy();
  installationAddress = readInstallationAddress();
  var hasPolicy = String(V8.OsClient || '').toLowerCase() === 'xjy' && policy && deviceTenant &&
    text(policy.TenantId) === deviceTenant && text(policy.CustomerId) === text(kehuModel.Id) &&
    typeof policy.InstallationAddress === 'string' && text(policy.InstallationAddress) === installationAddress &&
    (!currentTenantId || currentTenantId === deviceTenant);
  var legacyAllowed = !scanCode && text(kehuSBModel.ShebeiEWMPath) &&
    (hasDeviceScope || (hasPolicy && policy.Mode === 'LegacyPublic'));
  var signedAllowed = hasPolicy && policy.Mode === 'Signed' &&
    matchesScanCode(text(policy.Code), scanCode);
  if (String(V8.OsClient || '').toLowerCase() !== 'xjy' || !deviceTenant ||
      ['待安装', '使用中'].indexOf(text(kehuSBModel.ShebeiZT)) < 0 ||
      !(legacyAllowed || signedAllowed)) return scanError;
  if (hasPolicy && validRepairRegion(policy.Region)) configuredRegion = policy.Region;
  if (!configuredRegion.length) configuredRegion = readInstallationRegion(installationAddress, deviceTenant);
} else if (!hasDeviceScope) {
  return { Code : 0, Msg: '该设备不在当前账号的数据权限范围内，无法申请售后！' };
}

// 只有能与设备安装点对上的客户地址才提供行政区，避免移机后仍沿用客户默认城市。
function validRepairRegion(region) {
  return Array.isArray(region) && region.length >= 2 && region.length <= 3 &&
    region.every(function(part) { return typeof part === 'string' && part.trim(); }) && JSON.stringify(region).length <= 100;
}

function parseRepairRegion(value) {
  var region;
  try { region = JSON.parse(text(value)); }
  catch (error) { return []; }
  if (!validRepairRegion(region)) return [];
  return region.map(function(part) { return part.trim(); });
}

function readRepairOrder(fields) {
  var orderId = text(kehuSBModel.DingdanID);
  var customerId = text(kehuModel.Id);
  if (!deviceTenant || !customerId) return null;
  var scope = [['TenantId', '=', deviceTenant], ['KehuID', '=', customerId]];
  // 存量设备没有订单主键时，只沿设备已关联的订单商品回查，不按客户或时间猜订单。
  if (!orderId && kehuSBModel.DingdanSPID) {
    var item = V8.FormEngine.GetFormData('Diy_DingdanSP', {
      _Where: [['Id', '=', kehuSBModel.DingdanSPID]].concat(scope),
      _SelectFields: ['DingdanID']
    }, V8.DbTrans);
    if (item && Number(item.Code) === 1 && item.Data) orderId = text(item.Data.DingdanID);
  }
  if (!orderId) return null;
  var order = V8.FormEngine.GetFormData('Diy_Dingdan', {
    _Where: [['Id', '=', orderId]].concat(scope),
    _SelectFields: fields
  }, V8.DbTrans);
  return order && Number(order.Code) === 1 ? order.Data : null;
}

function scanLocation() {
  var address = installationAddress;
  var customerAddress = text(kehuModel.XiangxiDZ);
  var region = configuredRegion;
  if (!region.length) {
    var parts = address.match(/^(.{2,12}?(?:省|自治区|特别行政区))(.{2,12}?(?:市|自治州|地区|盟))(.{2,16}?(?:区|县|旗|市))/);
    var municipality = address.match(/^(北京市|天津市|上海市|重庆市)(.{2,16}?(?:区|县))/);
    if (parts) region = parts.slice(1);
    else if (municipality) region = [municipality[1], municipality[1], municipality[2]];
  }
  if (!region.length) {
    var order = readRepairOrder(['Chengshi']);
    if (order) region = parseRepairRegion(order.Chengshi);
  }
  if (!region.length && address) {
    var candidate = parseRepairRegion(kehuModel.Chengshi);
    if (candidate.length && (candidate.every(function(part) { return address.indexOf(part) >= 0; }) ||
        (customerAddress.length >= 6 && address.indexOf(customerAddress) >= 0))) region = candidate;
  }
  var regionPrefix = region.filter(function(part, index) { return index === 0 || part !== region[index - 1]; }).join('');
  var detail = regionPrefix && address.indexOf(regionPrefix) === 0 ? text(address.slice(regionPrefix.length)) : address;
  return { Region: region, Address: detail || address };
}
if (manualPreview) {
  // 只有设备原有业务范围内的账号可读取订单安装联系人。
  if (!canReadInstallationContact) return { Code: 0, Msg: '当前账号无权读取该设备的订单安装资料' };
  var installationOrder = readRepairOrder(['AnzhuangLXR', 'AnzhuangLXRDH', 'Chengshi', 'XiangxiDZ']) || {};
  return { Code: 1, Data: {
    Id: text(kehuSBModel.Id),
    ShebeiXH: text(kehuSBModel.ShebeiXH),
    ShebeiMC: text(kehuSBModel.ShebeiMC || kehuSBModel.ShangpinMC),
    ShebeiBH: text(kehuSBModel.ShebeiBH),
    ShebeiZT: text(kehuSBModel.ShebeiZT),
    AnzhuangWZ: text(kehuSBModel.AnzhuangWZ),
    Contact: text(installationOrder.AnzhuangLXR),
    Phone: text(installationOrder.AnzhuangLXRDH),
    Region: parseRepairRegion(installationOrder.Chengshi),
    Address: text(installationOrder.XiangxiDZ)
  } };
}
if (scanPreview) {
  var location = scanLocation();
  return { Code: 1, Data: {
    Id: text(kehuSBModel.Id), ShebeiXH: text(kehuSBModel.ShebeiXH || kehuSBModel.ShangpinMC),
    ShebeiBH: text(kehuSBModel.ShebeiBH), Region: location.Region, Address: location.Address
  } };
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
var serviceAddress = requestValue('Dizhi', '');
if (action === 'Submit') {
  if (scan) {
    var reporter = readReporter();
    installationContact = text(reporter && reporter.Name);
    installationPhone = text(reporter && reporter.Phone);
    if (!installationContact || installationContact.length > 50 || !/^1\d{10}$/.test(installationPhone)) {
      return { Code: 0, Msg: '请先在个人资料中补全姓名和手机号' };
    }
  } else {
    var manualContact = requestValue('AnzhuangLXR', null);
    var manualPhone = requestValue('AnzhuangLXRDH', null);
    var manualOrder = canReadInstallationContact && (manualContact === null || manualPhone === null)
      ? readRepairOrder(['AnzhuangLXR', 'AnzhuangLXRDH']) : null;
    installationContact = text(manualContact === null ? manualOrder && manualOrder.AnzhuangLXR : manualContact);
    installationPhone = text(manualPhone === null ? manualOrder && manualOrder.AnzhuangLXRDH : manualPhone);
    if (!installationContact || installationContact.length > 50 || (installationPhone && !/^1\d{10}$/.test(installationPhone))) {
      return { Code: 0, Msg: '请填写联系人，手机号填写后须为11位有效号码' };
    }
  }
  // 客户信息保留为独立快照，账号本人资料只写工单的上门联系字段。
  contact = text(kehuModel.LianxiR);
  phone = text(kehuModel.LianxiDH);
  serviceAddress = text(serviceAddress);
  var validRegion = false;
  try {
    var submitRegion = JSON.parse(text(requestValue('Chengshi', '')));
    validRegion = validRepairRegion(submitRegion);
  } catch (error) {}
  if (!validRegion || !serviceAddress || serviceAddress.length > 200) {
    return { Code: 0, Msg: '请填写正确的省市区和详细地址，详细地址最多200字' };
  }
  var otherType = text(requestValue('ShouhouLX', ''));
  var hasTypes = false;
  try {
    var repairTypes = JSON.parse(text(requestValue('BaoxiuLX', '[]')));
    hasTypes = Array.isArray(repairTypes) && repairTypes.some(function(type) { return typeof type === 'string' && type.trim(); });
  } catch (error) {}
  if (!otherType && !hasTypes) return { Code: 0, Msg: '请选择或填写报修类型' };
}
var requestHash = V8.EncryptHelper.Sha256Hex(JSON.stringify([kehuSBModel.Id, contact, phone, installationContact,
  installationPhone, requestValue('Chengshi',''), serviceAddress, requestValue('BaoxiuLX','[]'),
  requestValue('Neirong',''), requestValue('KehuSCZP','[]'), requestValue('Shipin','[]'), requestValue('ShouhouLX','')]));
// 同设备的创建串行化；共享事务内重查，不能依赖先查再写或仅前端防连点。
var lockedDevice = scanLockedDevice || V8.DbTrans.FromSql('SELECT Id FROM Diy_KehuSB WHERE Id=@id AND IFNULL(IsDeleted,0)=0 FOR UPDATE')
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
  if (scan) return { Code: 0, Msg: '该设备已有维修任务正在处理，请联系售后补充问题' };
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
  AnzhuangWZ: action === 'Submit' ? serviceAddress : kehuSBModel.AnzhuangWZ,
  KehuLXRR : contact,
  KehuDH : phone,
  AnzhuangLXR : installationContact,
  AnzhuangLXRDH : installationPhone,
  Chengshi : requestValue('Chengshi', ''),
  Dizhi : action === 'Submit' ? Array.from(serviceAddress).slice(0, 50).join('') : serviceAddress,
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

