/*
 * V8 Event
 * TableKey: Diy_GenjinJL
 * EventType: InFormV8
 * Version: v1.2.2
 * Function:
 * - 初始化跟进表单；按客户、供应商或商家的真实关联加载联系人，为合伙人自动带出本人，锁定已绑定的供应商、合伙人和商家。
 */

if (V8.LoadMode === 'Design') return;
if (V8.FormMode === 'Add') {
  V8.FormSet('ShenpiZT','待审批');
  V8.FormSet('ShenpiZTZ',2);
}
function parseSelectObjects(value, labelField) {
  var result = [];
  var seen = {};

  function append(item) {
    if (item === null || item === undefined || item === '') return;
    if (Array.isArray(item)) {
      item.forEach(append);
      return;
    }
    if (typeof item === 'string') {
      var text = item.trim();
      if ((text.charAt(0) === '[' && text.charAt(text.length - 1) === ']') ||
          (text.charAt(0) === '{' && text.charAt(text.length - 1) === '}')) {
        try {
          append(JSON.parse(text));
          return;
        } catch (e) {}
      }
      var textItem = {};
      textItem[labelField] = item;
      item = textItem;
    }
    if (!item || typeof item !== 'object') return;
    var identity = item.Id || item.id || item[labelField];
    if (!identity || seen[identity]) return;
    seen[identity] = true;
    result.push(item);
  }

  append(value);
  return result;
}

function mergeOptions(latestOptions, savedOptions) {
  var result = [];
  var seen = {};
  (latestOptions || []).concat(savedOptions || []).forEach(function (item) {
    if (!item || typeof item !== 'object') return;
    var identity = item.Id || item.id || item.Xingming || item.Name;
    if (!identity || seen[identity]) return;
    seen[identity] = true;
    result.push(item);
  });
  return result;
}

function visitTargetDataSource(targetType) {
  if (targetType === '项目合伙人') {
    return { table: 'diy_waibuxzr', label: 'Xingming' };
  }
  if (targetType === '供应商') {
    return { table: 'Diy_ShangpinGYS', label: 'Mingcheng' };
  }
  if (targetType === '商家') {
    return { table: 'Diy_Tenant', label: 'TenantName', allTenants: true };
  }
  return { table: 'Diy_Kehu', label: 'KehuMC', moduleEngineKey: 'Diy_Kehu' };
}

async function loadVisitTargetOptions(targetType) {
  var source = visitTargetDataSource(targetType);
  V8.FieldSet('KehuMC', 'Config.DataSource', 'Data');
  V8.FieldSet('KehuMC', 'Config.DataSourceSqlRemote', false);
  V8.FieldSet('KehuMC', 'Config.EnableSearch', true);
  V8.FieldSet('KehuMC', 'Config.SelectLabel', 'KehuMC');
  V8.FieldSet('KehuMC', 'Config.SelectSaveField', 'KehuMC');
  var where = [];
  if (Number(V8.CurrentUser.Level || 0) < 9999 && V8.CurrentUser.TenantId) {
    where.push({ Name: source.allTenants ? 'Id' : 'TenantId', Value: V8.CurrentUser.TenantId, Type: '=' });
  }
  try {
    var query = {
      FormEngineKey: source.table,
      _Where: where,
      _SelectFields: ['Id', source.label],
      _OrderBy: source.label,
      _OrderByType: 'ASC',
      _PageIndex: 1,
      _PageSize: 2000
    };
    // 客户表绑定了多个数据范围不同的菜单，固定使用客户管理模块，避免无菜单上下文推断产生歧义。
    if (source.moduleEngineKey) query.ModuleEngineKey = source.moduleEngineKey;
    var result = await V8.FormEngine.GetTableData(query);
    if (V8.Form.BaifangDXLX !== targetType) return;
    var rows = result && result.Code === 1 ? result.Data || [] : [];
    var options = rows.map(function (row) {
      var name = row[source.label] || '';
      return { Id: row.Id, KehuMC: name, Name: name, TargetType: targetType };
    }).filter(function (row) { return row.Id && row.KehuMC; });
    V8.FieldSet('KehuMC', 'Data', options);
  } catch (e) {
    if (V8.Form.BaifangDXLX !== targetType) return;
    V8.FieldSet('KehuMC', 'Data', []);
    console.log('拜访对象下拉加载失败：' + e);
  }
}

var fixedPartyId = V8.Form.GongyingSID || V8.Form.XiangmuHHRID || V8.Form.ShangjiaID;
if (fixedPartyId) {
  V8.FieldSet('BaifangDXLX', 'Readonly', true);
  V8.FieldSet('KehuMC', 'Readonly', true);
  var fixedType = V8.Form.GongyingSID ? '供应商' : V8.Form.XiangmuHHRID ? '项目合伙人' : '商家';
  if (fixedType === '项目合伙人') V8.FieldSet('BeibaiFR', 'Readonly', true);
  if (V8.Form.BaifangDXLX !== fixedType) V8.FormSet('BaifangDXLX', fixedType);
} else if (!V8.Form.BaifangDXLX) {
  V8.FormSet('BaifangDXLX', '客户');
}
V8.FieldSet('BeibaiFR', 'Config.DataSource', 'Data');
V8.FieldSet('BeibaiFR', 'Config.DataSourceSqlRemote', false);
V8.FieldSet('BeibaiFR', 'Config.SelectLabel', 'Xingming');
if (!V8.Form.KehuMC && V8.Form.BaifangDX) {
  V8.FormSet('KehuMC', V8.Form.BaifangDX);
}
if (fixedPartyId) {
  V8.FieldSet('KehuMC', 'Config.DataSource', 'Data');
  V8.FieldSet('KehuMC', 'Data', [{ Id: fixedPartyId, KehuMC: V8.Form.KehuMC }]);
} else {
  await loadVisitTargetOptions(V8.Form.BaifangDXLX || '客户');
}

if (V8.FormMode === 'Add') {
  var savedVisitors = parseSelectObjects(V8.Form.BaifangR, 'Name');
  if (savedVisitors.length > 0) {
    V8.FieldSet('BaifangR', 'Data', savedVisitors);
    V8.FormSet('BaifangR', savedVisitors);
  } else {
    var currentVisitor = { Id: V8.CurrentUser.Id, Name: V8.CurrentUser.Name };
    V8.FieldSet('BaifangR', 'Data', [currentVisitor]);
    V8.FormSet('BaifangR', [currentVisitor]);
  }
}

if (V8.Form.KehuID) {
  try {
    var customerResult = await V8.FormEngine.GetFormData({
      FormEngineKey: 'Diy_Kehu',
      ModuleEngineKey: 'Diy_Kehu',
      Id: V8.Form.KehuID
    });
    if (customerResult && customerResult.Code === 1 && customerResult.Data) {
      var customer = customerResult.Data;
      V8.FormSet('BaifangDXLX', '客户');
      V8.FormSet('KehuMC', customer.KehuMC || V8.Form.KehuMC || '');
      V8.FormSet('BaifangDX', customer.KehuMC || V8.Form.KehuMC || '');
      V8.FormSet('KehuMCCD', customer.KehuMC || '');
      V8.FormSet('KehuHZZT', customer.Zhuangtai || '');
      V8.FormSet('ZhuangtaiZ', customer.ZhuangtaiZ || '');
    }
  } catch (e) {
    console.log('跟进记录加载客户失败：' + e);
  }
}

var savedContacts = parseSelectObjects(V8.Form.BeibaiFR, 'Xingming');
var supplierContactScope = V8.Form.BaifangDXLX === '供应商' && V8.Form.GongyingSID;
var contactParentId = supplierContactScope || V8.Form.KehuID;
if (V8.Form.XiangmuHHRID || V8.Form.ShangjiaID) {
  await loadLinkedFollowupContactOptions(V8.Form.BaifangDXLX, V8.Form.XiangmuHHRID || V8.Form.ShangjiaID, savedContacts);
} else if (contactParentId) {
  try {
    var foreignKey = supplierContactScope ? 'GongyingSID' : 'KehuID';
    var contactResult = await V8.FormEngine.GetTableData({
      FormEngineKey: supplierContactScope ? 'Diy_GongyingsLXR' : 'Diy_LianxiR',
      _Where: [{ Name: foreignKey, Value: contactParentId, Type: '=' }],
      _SelectFields: ['Id', 'Xingming', 'GuanjianJCR', foreignKey],
      _OrderBy: 'CreateTime',
      _OrderByType: 'ASC',
      _PageIndex: 1,
      _PageSize: 200
    });
    if (contactResult && contactResult.Code === 1) {
      var latestContacts = contactResult.Data || [];
      V8.FieldSet('BeibaiFR', 'Data', mergeOptions(latestContacts, savedContacts));
      V8.FormSet('BeibaiFR', savedContacts);
    } else {
      V8.FieldSet('BeibaiFR', 'Data', savedContacts);
      V8.Tips(contactResult && contactResult.Msg || '联系人加载失败，请重新打开表单。', false);
    }
  } catch (e) {
    V8.FieldSet('BeibaiFR', 'Data', savedContacts);
    console.log('跟进记录加载联系人失败：' + e);
  }
} else {
  V8.FieldSet('BeibaiFR', 'Data', []);
  V8.FormSet('KehuHZZT', '');
  V8.FormSet('ZhuangtaiZ', '');
}

if (V8.FormMode === 'Add') {
  V8.FormSet('GenjinSJ', V8.Extend.GetDateTimeNow('yyyy-MM-dd HH:mm'));
}
