/*
 * V8 Event
 * TableKey: Diy_ShangjiaLXR
 * EventType: SubmitBeforeServerV8
 * Version: v1.0.1
 * Function:
 * - 核对父商家权限和归属，同事务回填商家名称，禁止把已有联系人转移给其它商家。
 */

var action = V8.FormSubmitAction;
var form = V8.Form || {};
var previous = V8.OldForm || {};
var creating = action === 'Insert' || action === 'Add';
if (!creating && !previous.ShangjiaID) {
  var contactId = previous.Id || form.Id;
  var stored = contactId && V8.FormEngine.GetFormData('Diy_ShangjiaLXR', {
    Id: contactId, _SelectFields: ['Id', 'ShangjiaID']
  }, V8.DbTrans);
  if (!stored || Number(stored.Code) !== 1 || !stored.Data || stored.Data.Id !== contactId) {
    return { Code: 0, Msg: '无法核验联系人的原商家，请刷新后重试。' };
  }
  previous = stored.Data;
}
var merchantId = String((creating ? form.ShangjiaID : previous.ShangjiaID) || '').trim();
if (!merchantId || (form.Id && previous.Id && form.Id !== previous.Id) ||
    (form.ShangjiaID !== undefined && String(form.ShangjiaID || '').trim() !== merchantId)) {
  return { Code: 0, Msg: '请从对应的商家详情维护联系人。' };
}

var merchantResult = V8.FormEngine.GetFormData('Diy_Tenant', {
  Id: merchantId,
  ModuleEngineKey: 'Diy_Tenant',
  _SelectFields: ['Id', 'TenantName']
}, V8.DbTrans);
var merchant = merchantResult && merchantResult.Data;
if (!merchantResult || merchantResult.Code !== 1 || !merchant || merchant.Id !== merchantId ||
    (Number(V8.CurrentUser.Level || 0) < 9999 && merchant.Id !== V8.CurrentUser.TenantId)) {
  return { Code: 0, Msg: '无权维护该商家的联系人。' };
}

if (action === 'Delete' || action === 'Del') return;
V8.Form.ShangjiaID = merchant.Id;
V8.Form.TenantId = merchant.Id;
V8.Form.TenantName = merchant.TenantName || '';
