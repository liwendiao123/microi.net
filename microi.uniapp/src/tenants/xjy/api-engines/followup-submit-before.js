/*
 * V8 Event
 * TableKey: Diy_GenjinJL
 * EventType: SubmitBeforeServerV8
 * Version: v1.1.8
 * Function:
 * - 校验拜访对象的归属，为合伙人生成本人联系人，校验供应商和商家选择的联系人，并保留既有回访来源。
 */

var submitAction = V8.FormSubmitAction || '';
if (submitAction === 'Delete' || submitAction === 'Del') {
  return;
}
var isInsert = submitAction === 'Insert' || submitAction === 'Add';

function normalizeText(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function getSubmittedOrOld(fieldName) {
  if (V8.Form[fieldName] !== undefined) return V8.Form[fieldName];
  return V8.OldForm ? V8.OldForm[fieldName] : undefined;
}

// 客户端只提供联系人编号。按目标外键在同一事务中回读联系人，防止跨商家串绑。
function verifiedPartyContacts(value, table, foreignKey, partyId) {
  if (typeof value === 'string' && value.trim()) {
    try { value = JSON.parse(value); }
    catch (error) { return null; }
  }
  if (value == null || value === '') return [];
  if (!Array.isArray(value)) return null;
  var ids = [];
  var seenIds = Object.create(null);
  for (var selectionIndex = 0; selectionIndex < value.length; selectionIndex++) {
    var selection = value[selectionIndex];
    var contactId = normalizeText(selection && typeof selection === 'object' ? selection.Id : selection);
    if (!contactId) return null;
    if (!seenIds[contactId]) {
      ids.push(contactId);
      seenIds[contactId] = true;
    }
  }

  var selected = [];
  for (var offset = 0; offset < ids.length; offset += 100) {
    var batch = ids.slice(offset, offset + 100);
    var current = V8.FormEngine.GetTableData(table, {
      _Where: [[foreignKey, '=', partyId], ['Id', 'In', batch]],
      _SelectFields: ['Id', 'Xingming', 'ShoujiH', 'GuanjianJCR'],
      _PageIndex: 1,
      _PageSize: batch.length
    }, V8.DbTrans);
    if (!current || current.Code !== 1 || !current.Data || current.Data.length !== batch.length) return null;
    var contactById = Object.create(null);
    for (var index = 0; index < current.Data.length; index++) {
      var contact = current.Data[index];
      contactById[contact.Id] = {
        Id: contact.Id, Xingming: contact.Xingming, ShoujiH: contact.ShoujiH || '', GuanjianJCR: contact.GuanjianJCR || ''
      };
    }
    for (var batchIndex = 0; batchIndex < batch.length; batchIndex++) {
      var selectedContact = contactById[batch[batchIndex]];
      if (!selectedContact) return null;
      selected.push(selectedContact);
    }
  }
  return selected;
}

var targetType = normalizeText(getSubmittedOrOld('BaifangDXLX'));
var targetName = normalizeText(getSubmittedOrOld('KehuMC')) || normalizeText(getSubmittedOrOld('BaifangDX'));
var customerId = normalizeText(getSubmittedOrOld('KehuID'));
var previousSupplierId = normalizeText(V8.OldForm && V8.OldForm.GongyingSID);
var supplierId = normalizeText(getSubmittedOrOld('GongyingSID')) || previousSupplierId;
var previousPartnerId = normalizeText(V8.OldForm && V8.OldForm.XiangmuHHRID);
var partnerId = normalizeText(getSubmittedOrOld('XiangmuHHRID')) || previousPartnerId;
var previousMerchantId = normalizeText(V8.OldForm && V8.OldForm.ShangjiaID);
var merchantId = normalizeText(getSubmittedOrOld('ShangjiaID')) || previousMerchantId;
var currentTenantId = normalizeText(V8.CurrentUser.TenantId);
var isPrivilegedAdmin = Number(V8.CurrentUser.Level || 0) >= 9999;
var originalTenantId = normalizeText(V8.OldForm && V8.OldForm.TenantId);
if (!isInsert && !isPrivilegedAdmin && originalTenantId && originalTenantId !== currentTenantId) {
  return { Code: 0, Msg: '无权修改其他商家的跟进记录。' };
}
var supplierTarget = null;
var partnerTarget = null;
var merchantTarget = null;

if (targetType === '项目合伙人' && !partnerId &&
    (isInsert || normalizeText(V8.OldForm && V8.OldForm.BaifangDXLX) !== '项目合伙人')) {
  return { Code: 0, Msg: '请选择要跟进的项目合伙人。' };
}

if (supplierId || targetType === '供应商') {
  if (customerId || partnerId || merchantId || (previousSupplierId && supplierId !== previousSupplierId)) {
    return { Code: 0, Msg: '供应商跟进记录只能属于当前供应商。' };
  }
  var supplierQuery = {
    ModuleEngineKey: 'Diy_ShangpinGYS',
    _SelectFields: ['Id', 'Mingcheng', 'TenantId', 'TenantName']
  };
  if (supplierId) {
    supplierQuery.Id = supplierId;
    var supplierResult = V8.FormEngine.GetFormData('Diy_ShangpinGYS', supplierQuery, V8.DbTrans);
    if (supplierResult && supplierResult.Code === 1) supplierTarget = supplierResult.Data;
  } else if (currentTenantId && targetName) {
    // 旧端可能只提交名称。只在当前商家有唯一同名供应商时补关联，避免重名误绑。
    supplierQuery._Where = [['TenantId', '=', currentTenantId], ['Mingcheng', '=', targetName]];
    supplierQuery._PageSize = 2;
    var supplierMatches = V8.FormEngine.GetTableData('Diy_ShangpinGYS', supplierQuery, V8.DbTrans);
    if (supplierMatches && supplierMatches.Code === 1 && supplierMatches.Data &&
        supplierMatches.Data.length === 1 && Number(supplierMatches.DataCount || 1) === 1) {
      supplierTarget = supplierMatches.Data[0];
    }
  }
  if (!supplierTarget || (supplierId && normalizeText(supplierTarget.Id) !== supplierId) || (!isPrivilegedAdmin &&
      (!currentTenantId || normalizeText(supplierTarget.TenantId) !== currentTenantId))) {
    return { Code: 0, Msg: '供应商不存在、存在重名或无权跟进，请从对应的供应商详情新增。' };
  }
  targetType = '供应商';
  targetName = normalizeText(supplierTarget.Mingcheng);
  V8.Form.GongyingSID = supplierTarget.Id;
} else if (partnerId) {
  if (customerId || merchantId || (previousPartnerId && partnerId !== previousPartnerId) ||
      (targetType && targetType !== '项目合伙人')) {
    return { Code: 0, Msg: '合伙人跟进记录只能属于当前合伙人。' };
  }
  var partnerResult = V8.FormEngine.GetFormData('diy_waibuxzr', {
    Id: partnerId,
    _SelectFields: ['Id', 'Xingming', 'Dianhua', 'TenantId', 'TenantName']
  }, V8.DbTrans);
  if (partnerResult && partnerResult.Code === 1) partnerTarget = partnerResult.Data;
  if (!partnerTarget || normalizeText(partnerTarget.Id) !== partnerId || (!isPrivilegedAdmin &&
      (!currentTenantId || normalizeText(partnerTarget.TenantId) !== currentTenantId))) {
    return { Code: 0, Msg: '项目合伙人不存在或无权跟进。' };
  }
  targetType = '项目合伙人';
  targetName = normalizeText(partnerTarget.Xingming);
  V8.Form.XiangmuHHRID = partnerTarget.Id;
} else if (merchantId || targetType === '商家') {
  if (!merchantId || customerId || (previousMerchantId && merchantId !== previousMerchantId) ||
      (targetType && targetType !== '商家')) {
    return { Code: 0, Msg: '商家跟进记录只能属于当前商家。' };
  }
  var merchantResult = V8.FormEngine.GetFormData('Diy_Tenant', {
    Id: merchantId,
    ModuleEngineKey: 'Diy_Tenant',
    _SelectFields: ['Id', 'TenantName']
  }, V8.DbTrans);
  if (merchantResult && merchantResult.Code === 1) merchantTarget = merchantResult.Data;
  if (!merchantTarget || normalizeText(merchantTarget.Id) !== merchantId ||
      (!isPrivilegedAdmin && (!currentTenantId || merchantTarget.Id !== currentTenantId))) {
    return { Code: 0, Msg: '商家不存在或无权跟进。' };
  }
  targetType = '商家';
  targetName = normalizeText(merchantTarget.TenantName);
  V8.Form.ShangjiaID = merchantTarget.Id;
}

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
  var customerTenantId = normalizeText(customer.TenantId);
  if (!isPrivilegedAdmin && currentTenantId && customerTenantId && currentTenantId !== customerTenantId) {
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
  var contacts = [];
  if (partnerTarget) {
    // 复用跟进记录的联系人对象数组契约，手机号统一保存为 ShoujiH。
    contacts = [{ Id: partnerTarget.Id, Xingming: targetName, ShoujiH: partnerTarget.Dianhua || '' }];
    V8.Form.GuanjianJCR = false;
  } else if (supplierTarget || merchantTarget) {
    var contactValue = getSubmittedOrOld('BeibaiFR');
    contacts = merchantTarget
      ? verifiedPartyContacts(contactValue, 'Diy_ShangjiaLXR', 'ShangjiaID', merchantTarget.Id)
      : verifiedPartyContacts(contactValue, 'Diy_GongyingsLXR', 'GongyingSID', supplierTarget.Id);
    if (!contacts) return { Code: 0, Msg: '所选联系人不属于当前' + targetType + '或已不可用，请重新选择。' };
    if (merchantTarget && !contacts.length) {
      return { Code: 0, Msg: '请选择当前商家的联系人。' };
    }
    V8.Form.GuanjianJCR = contacts.some(function (contact) {
      return contact.GuanjianJCR === '关键决策人' || contact.GuanjianJCR === '决策线';
    });
  }
  V8.Form.BeibaiFR = JSON.stringify(contacts);
  V8.Form.KehuHZZT = '';
  V8.Form.ZhuangtaiZ = '';
}

// 来源只由服务完成接口建立，普通新增不能伪造；编辑保留真实来源，兼容历史回访标记。
var oldSource = V8.OldForm || {};
V8.Form.RecordType = isInsert ? 'manual' : (Number(oldSource.ShifouYHFSC) === 1 ? 'return_visit' : (oldSource.RecordType || 'manual'));
V8.Form.ShifouYHFSC = V8.Form.RecordType === 'return_visit' ? 1 : 0;
V8.Form.SourceTaskId = isInsert ? null : (oldSource.SourceTaskId || null);
V8.Form.SourceTaskNo = isInsert ? '' : (oldSource.SourceTaskNo || '');
var hasExplicitTenant = normalizeText(V8.Form.TenantId) !== '';
var linkedTarget = supplierTarget || partnerTarget;
if (merchantTarget) {
  V8.Form.TenantId = merchantTarget.Id;
  V8.Form.TenantName = merchantTarget.TenantName || '';
} else if (linkedTarget) {
  V8.Form.TenantId = linkedTarget.TenantId || '';
  V8.Form.TenantName = linkedTarget.TenantName || '';
} else if (isPrivilegedAdmin && hasExplicitTenant) {
  V8.Form.TenantId = normalizeText(V8.Form.TenantId);
  V8.Form.TenantName = normalizeText(V8.Form.TenantName);
} else if (isInsert) {
  V8.Form.TenantId = V8.CurrentUser.TenantId || '';
  V8.Form.TenantName = V8.CurrentUser.TenantName || '';
} else {
  V8.Form.TenantId = (V8.OldForm && V8.OldForm.TenantId) || V8.CurrentUser.TenantId || '';
  V8.Form.TenantName = (V8.OldForm && V8.OldForm.TenantName) || V8.CurrentUser.TenantName || '';
}
