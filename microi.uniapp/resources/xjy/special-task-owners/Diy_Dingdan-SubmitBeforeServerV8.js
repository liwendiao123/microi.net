/*
 * V8 Event
 * TableKey: Diy_Dingdan
 * EventType: SubmitBeforeServerV8
 * Version: v1.2.3
 * Function:
 * - 保存订单前验证草稿及IoT占用，补齐客户快照和派生状态、汇总商品金额并校验续签关系；已审批且未终止的订单允许退回待审批并同步状态值，审批通过及终止仍由业务流程处理；存在续签的原订单禁止直接删除。
 */

// 将数据库空值、数字字符串统一转换为有限数值，异常值按 0 参与汇总。
function toFiniteNumber(value) {
  var numberValue = Number(value);
  return isFinite(numberValue) ? numberValue : 0;
}

// 计算百分比；基数无效或为 0 时返回 0，保证 decimal 字段始终可保存。
function safePercent(value, baseValue) {
  var numberValue = toFiniteNumber(value);
  var numberBaseValue = toFiniteNumber(baseValue);
  if (numberBaseValue == 0) return 0;
  var percent = numberValue / numberBaseValue * 100;
  return isFinite(percent) ? Number(percent.toFixed(2)) : 0;
}

// 新增请求必须把 Id 同时放在行模型中；兼容旧客户端时允许从请求外层恢复，但绝不允许用空 Id 查询子表。
function toNonEmptyText(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

// 上传字段兼容 JSON 字符串、数组、单对象和历史单路径，派生状态不信任客户端传值。
function hasUploadedFileItems(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') {
    var text = value.trim();
    if (!text || text === '[]' || text === '{}' || text === '正在上传中...') return false;
    try {
      value = JSON.parse(text);
    } catch (error) {
      return true;
    }
  }
  // 兼容 JS 数组和 Jint/.NET 数组；只有至少一项已经有持久化路径才算上传完成。
  if (value && typeof value.length === 'number') {
    for (var index = 0; index < value.length; index++) {
      if (hasUploadedFileItems(value[index])) return true;
    }
    return false;
  }
  if (value && typeof value === 'object') {
    return !!toNonEmptyText(
      value.Path || value.FilePathName || value.FilePath || value.FullPath ||
      value.path || value.filePathName || value.filePath || value.fullPath ||
      value.Url || value.url || value.src
    );
  }
  return false;
}



// 兼容只提交部分字段的客户端；显式 null/空值代表用户清空，只有 undefined 才回退旧记录。
function currentOrOldField(name) {
  if (V8.Form && typeof V8.Form[name] !== 'undefined') return V8.Form[name];
  return V8.OldForm ? V8.OldForm[name] : null;
}

var orderId = toNonEmptyText(V8.Form.Id);
if (!orderId && V8.Param) {
  orderId = toNonEmptyText(V8.Param.Id);
  if (!orderId && V8.Param._RowModel) orderId = toNonEmptyText(V8.Param._RowModel.Id);
  if (!orderId && V8.Param._FormData) orderId = toNonEmptyText(V8.Param._FormData.Id);
}
if (!orderId) {
  return { Code : 0, Msg : '订单Id为空，无法处理订单商品，请刷新页面后重试！' };
}
V8.Form.Id = orderId;

// 新增订单先锁定受控草稿，防止取消/过期回收与本次正式保存交叉；历史无草稿入口保持兼容。
if (V8.FormSubmitAction === 'Add' || V8.FormSubmitAction === 'Insert') {
  var registeredDraft = V8.DbTrans.FromSql('SELECT Id FROM diy_order_draft WHERE DingdanID=@id AND IFNULL(IsDeleted,0)<>1').AddInParameter('@id',orderId).First();
  if (registeredDraft) {
    var draftCheck = V8.ApiEngine.Run('xjy-order-draft-context',{Action:'Save',DingdanID:orderId,KehuID:V8.Form.KehuID},V8.DbTrans);
    if (!draftCheck || Number(draftCheck.Code) !== 1) return draftCheck || {Code:0,Msg:'订单草稿校验失败'};
  }
}

// 初始化标志由服务器草稿或旧正式记录恢复，客户端不能取消标志来绕过设备复用校验。
if (V8.FormSubmitAction !== 'Delete' && V8.FormSubmitAction !== 'Del') {
  var initializedDraft=V8.DbTrans.FromSql('SELECT RenewalParentID,RenewalInitialized FROM diy_order_draft WHERE DingdanID=@id AND IFNULL(IsDeleted,0)<>1').AddInParameter('@id',orderId).First();
  var persistedRenewal=Number(V8.OldForm&&V8.OldForm.RenewalInitialized)===1;
  var serverInitialized=persistedRenewal || initializedDraft&&Number(initializedDraft.RenewalInitialized)===1;
  if(serverInitialized){
    var expectedSource=persistedRenewal?V8.OldForm.XQDingdanID:initializedDraft.RenewalParentID;
    if(toNonEmptyText(currentOrOldField('XQDingdanID'))!==toNonEmptyText(expectedSource) || toNonEmptyText(currentOrOldField('XinLDD'))!=='老客户续签订单') return {Code:0,Msg:'已初始化的续签订单不能更换来源或订单类型，请关闭后重新新增'};
    V8.Form.RenewalInitialized=1;
  } else V8.Form.RenewalInitialized=V8.OldForm&&V8.OldForm.RenewalInitialized||null;
}

// 关系由服务端回读原订单确认，不能只相信浏览器传来的编号或客户。
if (V8.FormSubmitAction !== 'Delete' && V8.FormSubmitAction !== 'Del') {
  var renewalParentId = toNonEmptyText(currentOrOldField('XQDingdanID'));
  var renewalParentNo = toNonEmptyText(currentOrOldField('XQDingdanBH'));
  var renewalType = toNonEmptyText(currentOrOldField('XinLDD'));
  var renewalCustomerId = toNonEmptyText(currentOrOldField('KehuID'));
  if (renewalParentId || renewalParentNo) {
    if (renewalType !== '老客户续签订单') return { Code: 0, Msg: '关联原订单时，订单类型必须为老客户续签订单！' };
    var renewalParentResult;
    if (renewalParentId) {
      renewalParentResult = V8.FormEngine.GetFormData('Diy_Dingdan', { Id: renewalParentId, _SelectFields: ['Id','DingdanBH','KehuID','TenantId','DingdanZTZ','XQDingdanID'] }, V8.DbTrans);
    } else {
      // 兼容旧入口选择编号；重复编号只在同一客户范围内解析，歧义必须停止。
      if (!renewalCustomerId) return { Code: 0, Msg: '请选择续签订单的客户！' };
      var renewalMatches = V8.FormEngine.GetTableData('Diy_Dingdan', {
        _Where: [['DingdanBH','=',renewalParentNo],['KehuID','=',renewalCustomerId]],
        _SelectFields: ['Id','DingdanBH','KehuID','TenantId','DingdanZTZ','XQDingdanID'], _PageIndex: 1, _PageSize: 2
      }, V8.DbTrans);
      if (!renewalMatches || renewalMatches.Code !== 1) return renewalMatches || { Code: 0, Msg: '原订单查询失败！' };
      if (!renewalMatches.Data || renewalMatches.Data.length !== 1) return { Code: 0, Msg: '原订单不存在或编号重复，请从原订单的相关订单中新增续签订单！' };
      renewalParentResult = { Code: 1, Data: renewalMatches.Data[0] };
    }
    if (!renewalParentResult || renewalParentResult.Code !== 1 || !renewalParentResult.Data) return { Code: 0, Msg: '关联的原订单不存在，请重新选择！' };
    var renewalParent = renewalParentResult.Data;
    if (renewalParent.Id === orderId) return { Code: 0, Msg: '订单不能续签自己！' };
    if (!renewalCustomerId || renewalParent.KehuID !== renewalCustomerId) return { Code: 0, Msg: '续签订单与原订单必须属于同一个客户！' };
    // 防止通过修改待审批订单形成 A→B→A 的续签环。
    var renewalVisited = {};
    var renewalCursor = renewalParent;
    for (var renewalDepth = 0; renewalCursor; renewalDepth++) {
      if (renewalDepth >= 64 || renewalCursor.Id === orderId || renewalVisited[renewalCursor.Id]) return { Code: 0, Msg: '原订单关联存在循环或层级过深，请检查续签关系！' };
      renewalVisited[renewalCursor.Id] = true;
      var renewalAncestorId = toNonEmptyText(renewalCursor.XQDingdanID);
      if (!renewalAncestorId) break;
      var renewalAncestor = V8.FormEngine.GetFormData('Diy_Dingdan', { Id: renewalAncestorId, _SelectFields: ['Id','XQDingdanID'] }, V8.DbTrans);
      if (!renewalAncestor || renewalAncestor.Code !== 1 || !renewalAncestor.Data) return { Code: 0, Msg: '续签历史中的原订单不存在，请检查关联！' };
      renewalCursor = renewalAncestor.Data;
    }
    V8.Form.XQDingdanID = renewalParent.Id;
    V8.Form.XQDingdanBH = renewalParent.DingdanBH;
    var targetTenant = toNonEmptyText(currentOrOldField('TenantId')) || toNonEmptyText(V8.CurrentUser.TenantId);
    if (toNonEmptyText(renewalParent.TenantId) !== targetTenant) return {Code:0,Msg:'续签订单与原订单必须属于同一商家'};
    var isNewRenewal = V8.FormSubmitAction === 'Add' || V8.FormSubmitAction === 'Insert';
    var renewalDraft = V8.DbTrans.FromSql('SELECT RenewalParentID,RenewalInitialized FROM diy_order_draft WHERE DingdanID=@id AND IFNULL(IsDeleted,0)<>1').AddInParameter('@id',orderId).First();
    if (isNewRenewal && (!renewalDraft || Number(renewalDraft.RenewalInitialized)!==1 || String(renewalDraft.RenewalParentID)!==String(renewalParent.Id))) {
      return {Code:0,Msg:'续签明细尚未初始化，请从原订单的相关订单入口重新新增'};
    }
    var modernRenewal = isNewRenewal || Number(V8.OldForm && V8.OldForm.RenewalInitialized) === 1;
    V8.Form.RenewalInitialized = modernRenewal ? 1 : (V8.OldForm && V8.OldForm.RenewalInitialized || null);
    if (modernRenewal) {
      if (!isNewRenewal && Number(V8.OldForm.DingdanZTZ)!==1) {
        var protectedFields=['XQDingdanID','KehuID','TenantId','FuwuKSSJ','FuwuJSSJ','HetongKSSJ','HetongJSSJ'];
        for(var pf=0;pf<protectedFields.length;pf++){
          var pk=protectedFields[pf];
          if(V8.Form[pk]!==undefined && String(V8.Form[pk]||'')!==String(V8.OldForm[pk]||'')) return {Code:0,Msg:'审批后不能直接修改续签来源、客户或服务期，请通过作废和重新续签处理'};
        }
      } else {
        var renewalCheck=V8.ApiEngine.Run('xjy-order-renewal-context',{Action:'Check',DingdanID:orderId,Form:V8.Form},V8.DbTrans);
        if(!renewalCheck || renewalCheck.Code!==1)return renewalCheck || {Code:0,Msg:'续签设备校验失败'};
      }
    }

  } else {
    V8.Form.XQDingdanID = null;
  }
} else {
  var activeServices=V8.DbTrans.FromSql("SELECT Id FROM diy_order_device_service WHERE OrderId=@id AND Status='Approved' AND IFNULL(IsDeleted,0)<>1 LIMIT 1").AddInParameter('@id',orderId).First();
  if(activeServices)return {Code:0,Msg:'该合同存在已审批设备服务记录，请先作废合同，不能直接删除客户设备'};
  // 有续签的原订单禁止直接删除；不会把真实续签订单当明细一起删除。
  var renewalChildren = V8.FormEngine.GetTableData('Diy_Dingdan', {
    _Where: [['XQDingdanID','=',orderId]], _SelectFields: ['Id'], _PageIndex: 1, _PageSize: 1
  }, V8.DbTrans);
  if (!renewalChildren || renewalChildren.Code !== 1) return renewalChildren || { Code: 0, Msg: '续签关系查询失败！' };
  if (renewalChildren.Data && renewalChildren.Data.length) return { Code: 0, Msg: '该订单存在相关续签订单，请先处理续签订单后再删除！' };
}


if (V8.FormSubmitAction != 'Delete') {
  V8.Form.IsDingdanHT = hasUploadedFileItems(currentOrOldField('HetongFJ')) ? '已上传' : '未上传';
  // 合同状态只接受已保存的实际断约事实；日期变化不能伪造或清除断约。
  V8.Form.HetongZT = V8.OldForm && V8.OldForm.HetongZT || '未断约';
  V8.Form.TerminationPreviousStatus=V8.OldForm && V8.OldForm.TerminationPreviousStatus || null;
  V8.Form.TerminationPreviousStatusValue=V8.OldForm && V8.OldForm.TerminationPreviousStatusValue || null;

  // 客户资料只负责初始化快照。用户在新增页或编辑页明确提交的值必须保留，不能在服务端再次强制覆盖。
  var customerId = toNonEmptyText(currentOrOldField('KehuID'));
  if (customerId) {
    var isAddAction = V8.FormSubmitAction == 'Add' || V8.FormSubmitAction == 'Insert';
    var customerResult = V8.FormEngine.GetFormData({
      FormEngineKey: 'Diy_Kehu',
      Id: customerId,
      _SelectFields: isAddAction ? [
        'Id', 'KehuMC', 'LianxiR', 'LianxiDH', 'Chengshi', 'XiangxiDZ',
        'FuzeR', 'FuzeRID', 'FuzeRDH',
        'ZhuanshuKF', 'ZhuanshuKFID', 'ZhuanshuKFDH',
        'ZhuanxiangYSR', 'ZhuanxiangYSRID', 'ZhuanxiangYSRDH',
        'ShouhouRY', 'ShouhouRYID', 'ShouhouRYDH'
      ] : ['Id']
    }, V8.DbTrans);
    if (!customerResult || customerResult.Code != 1 || !customerResult.Data) {
      return { Code: 0, Msg: (customerResult && customerResult.Msg) || '所选客户不存在或无权读取，请重新选择客户！' };
    }
    if (isAddAction) {
      var customer = customerResult.Data;
      var customerDefaults = {
        KehuMC: customer.KehuMC || '', LianxiR: customer.LianxiR || '',
        LianxiDH: customer.LianxiDH || '', Chengshi: customer.Chengshi || '',
        XiangxiDZ: customer.XiangxiDZ || '', YewuY: customer.FuzeR || '',
        YewuYID: customer.FuzeRID || '', YewuYDH: customer.FuzeRDH || '',
        ZhaunshuKF: customer.ZhuanshuKF || '', ZhaunshuKFID: customer.ZhuanshuKFID || '',
        ZhuanshuKFDH: customer.ZhuanshuKFDH || '',
        ZhuanxiangYSR: customer.ZhuanxiangYSR || '', ZhuanxiangYSRID: customer.ZhuanxiangYSRID || '',
        ZhuanxiangYSRDH: customer.ZhuanxiangYSRDH || '', ShouhouRY: customer.ShouhouRY || '',
        ShouhouRYID: customer.ShouhouRYID || '', ShouhouRYDH: customer.ShouhouRYDH || ''
      };
      for (var defaultField in customerDefaults) {
        if (Object.prototype.hasOwnProperty.call(customerDefaults, defaultField) &&
            !Object.prototype.hasOwnProperty.call(V8.Form, defaultField)) {
          V8.Form[defaultField] = customerDefaults[defaultField];
        }
      }
    }
  }
}

if(!V8.CurrentUser.TenantId){
    //V8.Result = { Code : 0, Msg :'您不属于任何商家，无法新增订单，无法添加数据！' };
}
if(V8.FormSubmitAction == 'Insert' || V8.FormSubmitAction == 'Add'){
    V8.Form.DingdanZT = '待审批';
    V8.Form.DingdanZTZ = 1;
    //合作方式
    if(V8.Form.HezuoFSZ){
        V8.Form.HezuoFS = V8.Action.GetSysBaseDataKey('DingDanHZFS', V8.Form.HezuoFSZ);
    }
    //V8.Form.ShangjiaID = V8.CurrentUser.TenantId;
    //V8.Form.SuoshuSJ = V8.CurrentUser.TenantName;
    //2023-11-08red 
    V8.Form.TenantId = V8.CurrentUser.TenantId;
    V8.Form.TenantName = V8.CurrentUser.TenantName;
}

//DingdanJE
//获取子表数据
//获取子表数据
var childListResult = V8.FormEngine.GetTableData({
  FormEngineKey : 'Diy_DingdanSP',
  _Where : [{ Name : 'DingdanID', Value : orderId, Type : '=', }],
}, V8.DbTrans);

// 金额只能由当前订单商品汇总产生；查询失败时阻止保存，避免沿用表单或数据库中的历史默认金额。
if (V8.FormSubmitAction != 'Delete' && childListResult.Code != 1) {
  return childListResult;
}

// 先清零再汇总，确保空订单不会保留客户端、字段配置或数据库中的旧金额。
if (V8.FormSubmitAction != 'Delete') {
  V8.Form.DingdanJE = 0;
  V8.Form.YouhuiHHTZJ = 0;
  V8.Form.DingdanXJ = 0;
  V8.Form.YouhuiFD = 0;
  V8.Form.HuanxinJE = 0;
}

if(V8.FormSubmitAction != 'Delete' && childListResult.Data.length > 0){
  var price = 0;
  var xianjia = 0;
  var huanxinJE = 0;
  childListResult.Data.forEach(item => {
    if (item.HezuoFS=='包年换芯' || item.RenewalChargeMode==='Service') {
      price += toFiniteNumber(item.LvxinZJ);
      xianjia += toFiniteNumber(item.LvxinSJDJ) * toFiniteNumber(item.Shuliang);
      huanxinJE += toFiniteNumber(item.LvxinZJ);
    }else{
      price += toFiniteNumber(item.Zongjia);
      xianjia += toFiniteNumber(item.Xianjia) * toFiniteNumber(item.Shuliang);
      huanxinJE += toFiniteNumber(item.LvxinZJ);
    }
    /*
    price += item.Zongjia;
    xianjia += item.Xianjia * item.Shuliang;
    huanxinJE += item.LvxinZJ;
    */
  });
  V8.Form.DingdanJE = price;
  V8.Form.YouhuiHHTZJ = price;
  //DingdanXJ 新增订单现价
  V8.Form.DingdanXJ = xianjia;
  V8.Form.YouhuiFD = safePercent(price, xianjia);
  //新增换芯金额  HuanxinJE
  V8.Form.HuanxinJE = huanxinJE;
  // 新增合作方式
  V8.Form.DingdanHZFS = childListResult.Data[0].HezuoFS;
  if (childListResult.Data.every(function(item){return item.RenewalChargeMode==='Service';})) V8.Form.DingdanHZFS='包年换芯';
}

// 如果是删除订单，则同步删除订单商品子表


if(V8.FormSubmitAction == 'Delete'){
  var result1 = V8.FormEngine.DelFormDataByWhere({
    FormEngineKey : 'Diy_DingdanSP',
    _Where : [{ Name : 'DingdanID', Value : orderId, Type : '=' }],
  }, V8.DbTrans);
  
  //zhy删除订单时也删除客户设备列表中对应的设备
  if(V8.Form.DingdanZT != "待审批"){
    //  V8.FormEngine.DelFormDataByWhere('Diy_KehuSB', {
    //     _Where : [
    //         ['DingdanlD', '=', V8.Form.Id]
    //     ],
    // });
    var result2 = V8.FormEngine.DelFormDataByWhere({
      FormEngineKey : 'Diy_KehuSB',
      _Where : [{ Name : 'DingdanID', Value : orderId, Type : '=' }],
    }, V8.DbTrans);
  }
  
  
}
// // 获取客户合作订单总金额
// V8.ApiEngine.Run('GetCustomOderJinE', { 
//   KehuID : V8.Form.KehuID,
// });

// // 客户列表同步订单数量
// V8.ApiEngine.Run('UptKeHuOrderCount', {
//   KehuID:V8.Form.KehuID
// });


// 已审批的有效订单允许退回待审批；审批通过和终止仍由各自业务入口完成。
if(V8.FormSubmitAction!=='Delete' && V8.FormSubmitAction!=='Del'){
  var statusBefore=Number(V8.OldForm && V8.OldForm.DingdanZTZ) || 1;
  // 单选标签是用户操作入口，隐藏状态值可能仍为旧值；服务端统一写回标签和数字。
  var pendingRequested = V8.Form.DingdanZT === '待审批' ||
    (typeof V8.Form.DingdanZT === 'undefined' && Number(V8.Form.DingdanZTZ) === 1);
  var updateOrder = ['Update', 'Upt', 'Edit'].indexOf(V8.FormSubmitAction) >= 0;
  if (updateOrder && pendingRequested && statusBefore !== 1) {
    // 已断约或终止审批中的订单不能靠普通保存复活；仅恢复已审批订单的退回能力。
    if ([2, 3, 7].indexOf(statusBefore) < 0 || V8.Form.HetongZT === '已断约') {
      return { Code: 0, Msg: '已终止或终止待审批的订单不能直接退回待审批，请先处理终止流程！' };
    }
    statusBefore = 1;
  }
  var resolvedStatus=V8.ApiEngine.Run('xjy-order-status-policy',{Order:{DingdanZTZ:statusBefore,HetongZT:V8.Form.HetongZT,FuwuJSSJ:currentOrOldField('FuwuJSSJ'),HetongJSSJ:currentOrOldField('HetongJSSJ')}},V8.DbTrans);
  if(!resolvedStatus || Number(resolvedStatus.Code)!==1)return resolvedStatus;
  V8.Form.DingdanZT=resolvedStatus.Data.DingdanZT;V8.Form.DingdanZTZ=resolvedStatus.Data.DingdanZTZ;
}

