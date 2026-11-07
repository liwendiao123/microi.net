/*
 * V8 Event
 * TableKey: Diy_GenjinJL
 * EventType: SubmitBeforeServerV8
 * Version: v1.1.0
 * Function:
 * - 校验客户与商家归属；普通新增固定普通跟进，编辑保留真实来源并兼容历史回访标记。
 */

var submitAction = V8.FormSubmitAction || '';
if (submitAction === 'Delete' || submitAction === 'Del') {
  return;
}

function normalizeText(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function getSubmittedOrOld(fieldName) {
  if (V8.Form[fieldName] !== undefined) return V8.Form[fieldName];
  return V8.OldForm ? V8.OldForm[fieldName] : undefined;
}

var targetType = normalizeText(getSubmittedOrOld('BaifangDXLX'));
var targetName = normalizeText(getSubmittedOrOld('KehuMC')) || normalizeText(getSubmittedOrOld('BaifangDX'));
var customerId = normalizeText(getSubmittedOrOld('KehuID'));

if (!targetType && customerId) targetType = '客户';

if (targetType === '客户' && customerId) {
  var customerResult = V8.FormEngine.GetFormData({
    FormEngineKey: 'Diy_Kehu',
    Id: customerId,
    _SelectFields: ['Id', 'KehuMC', 'TenantId', 'Zhuangtai', 'ZhuangtaiZ']
  }, V8.DbTrans);

  if (!customerResult || customerResult.Code !== 1 || !customerResult.Data) {
    return { Code: 0, Msg: '所选客户不存在或已被删除，请重新选择。' };
  }

  var customer = customerResult.Data;
  var currentTenantId = normalizeText(V8.CurrentUser.TenantId);
  var customerTenantId = normalizeText(customer.TenantId);
  if (Number(V8.CurrentUser.Level || 0) < 9999 && currentTenantId && customerTenantId && currentTenantId !== customerTenantId) {
    return { Code: 0, Msg: '无权把跟进记录关联到其他商家的客户。' };
  }

  var selectedCustomerName = normalizeText(customer.KehuMC);
  V8.Form.BaifangDXLX = '客户';
  V8.Form.BaifangDX = selectedCustomerName;
  V8.Form.KehuID = customer.Id;
  V8.Form.KehuMC = selectedCustomerName;
  V8.Form.KehuMCCD = selectedCustomerName;
  V8.Form.KehuHZZT = customer.Zhuangtai || '';
  V8.Form.ZhuangtaiZ = customer.ZhuangtaiZ || '';
} else {
  V8.Form.BaifangDXLX = targetType;
  V8.Form.BaifangDX = targetName;
  V8.Form.KehuID = '';
  V8.Form.KehuMC = targetName;
  V8.Form.KehuMCCD = '';
  V8.Form.BeibaiFR = '[]';
  V8.Form.KehuHZZT = '';
  V8.Form.ZhuangtaiZ = '';
}

var isInsert = submitAction === 'Insert' || submitAction === 'Add';
// 来源只由服务完成接口建立，普通新增不能伪造；编辑保留真实来源，兼容历史回访标记。
var oldSource = V8.OldForm || {};
V8.Form.RecordType = isInsert ? 'manual' : (Number(oldSource.ShifouYHFSC) === 1 ? 'return_visit' : (oldSource.RecordType || 'manual'));
V8.Form.ShifouYHFSC = V8.Form.RecordType === 'return_visit' ? 1 : 0;
V8.Form.SourceTaskId = isInsert ? null : (oldSource.SourceTaskId || null);
V8.Form.SourceTaskNo = isInsert ? '' : (oldSource.SourceTaskNo || '');
var isPrivilegedAdmin = Number(V8.CurrentUser.Level || 0) >= 9999;
var hasExplicitTenant = normalizeText(V8.Form.TenantId) !== '';
if (isPrivilegedAdmin && hasExplicitTenant) {
  V8.Form.TenantId = normalizeText(V8.Form.TenantId);
  V8.Form.TenantName = normalizeText(V8.Form.TenantName);
} else if (isInsert) {
  V8.Form.TenantId = V8.CurrentUser.TenantId || '';
  V8.Form.TenantName = V8.CurrentUser.TenantName || '';
} else {
  V8.Form.TenantId = (V8.OldForm && V8.OldForm.TenantId) || V8.CurrentUser.TenantId || '';
  V8.Form.TenantName = (V8.OldForm && V8.OldForm.TenantName) || V8.CurrentUser.TenantName || '';
}
