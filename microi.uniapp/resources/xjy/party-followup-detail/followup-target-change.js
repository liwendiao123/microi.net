if (V8.LoadMode === 'Design') return;

var targetType = String(V8.Form.BaifangDXLX || '客户');
var selectedTarget = V8.ThisValue;
var selectedCustomerId = selectedTarget && typeof selectedTarget === 'object'
  ? String(selectedTarget.Id || selectedTarget.id || '')
  : '';
var targetName = selectedTarget && typeof selectedTarget === 'object'
  ? String(selectedTarget.KehuMC || selectedTarget.Name || '')
  : String(selectedTarget === undefined ? V8.Form.KehuMC || '' : selectedTarget || '');
var targetField = targetType === '供应商' ? 'GongyingSID' : targetType === '项目合伙人' ? 'XiangmuHHRID' :
  targetType === '商家' ? 'ShangjiaID' : 'KehuID';
if (V8.Field.KehuMC.Readonly && V8.Form[targetField]) return;
['GongyingSID', 'XiangmuHHRID', 'ShangjiaID', 'KehuID'].forEach(function (fieldName) {
  if (fieldName !== targetField && V8.Form[fieldName]) V8.FormSet(fieldName, '');
});
V8.FormSet('BaifangDX', targetName);
V8.FormSet('BeibaiFR', []);
V8.FieldSet('BeibaiFR', 'Data', []);
function stillCurrentCustomer() {
  return String(V8.Form.BaifangDXLX || '客户') === '客户' && V8.Form.BaifangDX === targetName &&
    String(V8.Form.KehuID || '') === selectedCustomerId;
}

// 联系人选项由当前客户动态加载，不再使用字段中遗留的空 SQL 数据源。
V8.FieldSet('BeibaiFR', 'Config.DataSource', 'Data');
V8.FieldSet('BeibaiFR', 'Config.DataSourceSqlRemote', false);
V8.FieldSet('BeibaiFR', 'Config.SelectLabel', 'Xingming');

if (targetType === '供应商' || targetType === '项目合伙人' || targetType === '商家') {
  // 名称格式的选择只认下拉中的唯一真实对象，避免同名造成误关联。
  var candidates = (V8.Field.KehuMC.Data || []).filter(function (row) {
    return row.KehuMC === targetName && (!row.TargetType || row.TargetType === targetType);
  });
  var partyId = selectedCustomerId || (candidates.length === 1 ? candidates[0].Id : '');
  V8.FormSet(targetField, partyId || '');
  V8.FormSet('KehuID', '');
  V8.FormSet('KehuMCCD', '');
  if (targetType === '项目合伙人' || targetType === '商家') {
    await loadLinkedFollowupContactOptions(targetType, partyId);
  } else if (partyId) {
    var suppliersContacts = await V8.FormEngine.GetTableData({
      FormEngineKey: 'Diy_GongyingsLXR',
      _Where: [{ Name: 'GongyingSID', Value: partyId, Type: '=' }],
      _SelectFields: ['Id', 'Xingming', 'GuanjianJCR', 'GongyingSID'],
      _PageIndex: 1,
      _PageSize: 200
    });
    if (V8.Form.BaifangDXLX !== targetType || V8.Form.GongyingSID !== partyId) return;
    if (suppliersContacts && suppliersContacts.Code === 1) {
      V8.FieldSet('BeibaiFR', 'Data', suppliersContacts.Data || []);
    } else {
      V8.Tips(suppliersContacts && suppliersContacts.Msg || '供应商联系人加载失败，请重选拜访对象。', false);
    }
  }
  return;
}

if (targetType !== '客户' || !targetName) {
  V8.FormSet('KehuID', '');
  V8.FormSet('KehuMCCD', '');
  return;
}

var customer = null;
V8.FormSet('KehuID', selectedCustomerId);
if (selectedCustomerId) {
  var customerResult = await V8.FormEngine.GetFormData({
    FormEngineKey: 'Diy_Kehu',
    Id: selectedCustomerId
  });
  customer = customerResult && customerResult.Code === 1 && customerResult.Data &&
    String(customerResult.Data.Id) === selectedCustomerId ? customerResult.Data : null;
} else {
  var customerWhere = [{ Name: 'KehuMC', Value: targetName, Type: '=' }];
  if (Number(V8.CurrentUser.Level || 0) < 9999 && V8.CurrentUser.TenantId) {
    customerWhere.push({ Name: 'TenantId', Value: V8.CurrentUser.TenantId, Type: '=' });
  }
  var customersResult = await V8.FormEngine.GetTableData({
    FormEngineKey: 'Diy_Kehu',
    _Where: customerWhere,
    _SelectFields: ['Id', 'KehuMC', 'Zhuangtai', 'ZhuangtaiZ'],
    _PageIndex: 1,
    _PageSize: 2
  });
  var customers = customersResult && customersResult.Code === 1 ? customersResult.Data || [] : [];
  customer = customers.length === 1 ? customers[0] : null;
}

if (!stillCurrentCustomer()) return;
if (!customer || !customer.Id) {
  V8.FormSet('KehuID', '');
  V8.FormSet('KehuMCCD', targetName);
  V8.FormSet('BeibaiFR', []);
  V8.FieldSet('BeibaiFR', 'Data', []);
  return;
}

selectedCustomerId = String(customer.Id);
V8.FormSet('KehuID', selectedCustomerId);
V8.FormSet('KehuMCCD', customer.KehuMC || targetName);
V8.FormSet('KehuHZZT', customer.Zhuangtai || '');
V8.FormSet('ZhuangtaiZ', customer.ZhuangtaiZ || '');

var contactsResult = await V8.FormEngine.GetTableData({
  FormEngineKey: 'Diy_LianxiR',
  _Where: [{ Name: 'KehuID', Value: customer.Id, Type: '=' }],
  _SelectFields: ['Id', 'Xingming', 'GuanjianJCR', 'KehuID'],
  _OrderBy: 'CreateTime',
  _OrderByType: 'ASC',
  _PageIndex: 1,
  _PageSize: 200
});
if (!stillCurrentCustomer()) return;
V8.FieldSet('BeibaiFR', 'Data', contactsResult && contactsResult.Code === 1 ? contactsResult.Data || [] : []);
