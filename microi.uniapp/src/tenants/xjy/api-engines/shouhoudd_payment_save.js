/*
 * V8 ApiEngine
 * ApiEngineKey: shouhoudd_payment_save
 * Version: v1.0.2
 * Function:
 * - 收款任务进度读取、临时保存和提交前版本校验；按任务归属授权，行锁内校验内容版本并原子保存过程快照，不推进任务状态或发送完成通知。
 */

var fields = ['ShouhouFY', 'YujiSKSJ', 'KaipiaoSJ', 'ShoukuanDZSJ', 'Jieguo', 'JieguoTP', 'ShipinSC'];
var input = JSON.parse(JSON.stringify(V8.Param || {}));
// 宿主传输元数据不作为业务输入或授权；只排除已知键，不放开任意下划线参数。
['_DeviceId','_RequestApiEngineKey','_RouteValues','_HttpMethod','_RequestPath','_RequestScheme','_RequestHost','_RequestPathBase','_RawBody','_ContentType','_HttpHeaders','_HttpContentType','_RawQuery'].forEach(function (key) { delete input[key]; });
if (Object.prototype.hasOwnProperty.call(input, 'TestParam1')) {
  var debugValue = input.TestParam1;
  if (debugValue !== null && debugValue !== undefined && !(typeof debugValue === 'string' && debugValue.length <= 200) && !(typeof debugValue === 'number' && isFinite(debugValue)) && typeof debugValue !== 'boolean') return { Code: 0, Msg: '调试参数格式无效。' };
  delete input.TestParam1;
}
var action = String(input.Action || 'Read');
var user = V8.CurrentUser;
function fail(message, reason) { return { Code: 0, Msg: message, Data: { Reason: reason || 'Invalid' } }; }
function own(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }
function text(value) { return value === undefined || value === null ? '' : String(value); }
// 字符串金额保留 decimal(18,2) 精度，禁止浮点计算、指数和静默舍入。
function money(value) {
  var raw = text(value).trim() || '0';
  if (!/^\d{1,16}(?:\.\d{1,2})?$/.test(raw)) throw new Error('金额须为非负数字，最多两位小数。');
  var pieces = raw.split('.');
  return pieces[0].replace(/^0+(?=\d)/, '') + '.' + ((pieces[1] || '') + '00').slice(0, 2);
}
function valuesOf(task) {
  var values = {};
  fields.forEach(function (field) { values[field] = text(task[field]); });
  values.ShouhouFY = money(task.ShouhouFY);
  values.JieguoTP = values.JieguoTP || '[]'; values.ShipinSC = values.ShipinSC || '[]';
  ['YujiSKSJ', 'KaipiaoSJ', 'ShoukuanDZSJ'].forEach(function (field) { values[field] = values[field].slice(0, 10); });
  return values;
}
// 版本绑定状态、负责人、修改时间及实际业务内容；不把摘要当作权限凭据。
function versionOf(task) {
  return V8.EncryptHelper.SHA256(JSON.stringify([
    text(task.Id), text(task.TenantId), text(task.ShouhouRYID), text(task.ZhuangtaiZ), text(task.UpdateTime), valuesOf(task)
  ]));
}
function readTask() {
  return V8.FormEngine.GetFormData('Diy_ShouhouDD', {
    Id: input.Id, _SelectFields: ['Id', 'TenantId', 'TenantName', 'ShouhouRYID', 'ShouhouFWBH', 'Leixing', 'LeixingZ', 'Zhuangtai', 'ZhuangtaiZ', 'UpdateTime'].concat(fields)
  }, V8.DbTrans);
}
function readHistory() {
  var result = V8.FormEngine.GetTableData('Diy_ShouhouFlowLog', {
    _Where: [['TaskId', '=', input.Id], ['ActionKey', '=', 'paymentProgressSaved']],
    _SelectFields: ['Id', 'CreateTime', 'OperatorName', 'ContextJson'],
    _OrderBy: 'CreateTime', _OrderByType: 'DESC', _PageSize: 5, _PageIndex: 1
  }, V8.DbTrans);
  if (!result || Number(result.Code) !== 1) throw new Error('暂存历史读取失败，请重试。');
  return (result.Data || []).map(function (row) {
    var snapshot = {}; try { snapshot = JSON.parse(text(row.ContextJson)); } catch (error) {}
    return { Id: row.Id, SavedAt: text(row.CreateTime), OperatorName: text(row.OperatorName), Values: snapshot.Values || {} };
  });
}
function response(task) {
  var history = readHistory();
  return { Code: 1, Data: { Values: valuesOf(task), Version: versionOf(task), CanEdit: Number(task.ZhuangtaiZ) === 2,
    SavedAt: history.length ? history[0].SavedAt : '', History: history }, Msg: '已读取收款进度。' };
}
// 只校验显式提交的业务字段；省略保留原值，空字符串表示主动清空。
function validateValues(submitted, task) {
  if (!submitted || typeof submitted !== 'object' || Array.isArray(submitted)) throw new Error('保存内容格式错误。');
  var values = valuesOf(task);
  Object.keys(submitted).forEach(function (field) {
    if (fields.indexOf(field) < 0) throw new Error('不允许保存字段：' + field);
    if (typeof submitted[field] !== 'string') throw new Error('保存字段必须为文本格式。');
    values[field] = submitted[field];
  });
  values.ShouhouFY = money(values.ShouhouFY);
  if (values.Jieguo.length > 1500) throw new Error('收款过程最多填写1500字。');
  ['YujiSKSJ', 'KaipiaoSJ', 'ShoukuanDZSJ'].forEach(function (field) {
    var value = values[field].trim();
    if (value) {
      var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      var date = p && new Date(Number(p[1]), Number(p[2]) - 1, Number(p[3]));
      if (!p || date.getFullYear() !== Number(p[1]) || date.getMonth() + 1 !== Number(p[2]) || date.getDate() !== Number(p[3])) throw new Error('请填写有效的日期。');
    }
    values[field] = value;
  });
  ['JieguoTP', 'ShipinSC'].forEach(function (field) {
    if (values[field].length > 50000) throw new Error('附件信息过大。');
    var items; try { items = JSON.parse(values[field] || '[]'); } catch (error) { throw new Error('附件格式错误。'); }
    if (!Array.isArray(items) || items.length > (field === 'JieguoTP' ? 9 : 3)) throw new Error('附件数量或格式错误。');
    items.forEach(function (item) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('附件信息错误。');
      var file = text(item.Path || item.FilePathName || item.Url);
      if (!file || /^(?:javascript|data|blob):/i.test(file) || file.length > 2000) throw new Error('附件路径无效。');
    });
    values[field] = JSON.stringify(items);
  });
  return values;
}

if (!user || !user.Id) return fail('请先登录。', 'Unauthorized');
if (typeof input.Id !== 'string' || !input.Id.trim() || input.Id.length > 50) return fail('缺少有效的任务编号。');
input.Id = input.Id.trim();
if (['Read', 'Save', 'Check'].indexOf(action) < 0) return fail('不支持的收款进度操作。');
var allowed = ['Id', 'Action', 'ExpectedVersion', 'RequestId', 'Values', 'ApiEngineKey', 'ApiAddress', '_SysMenuId', 'OsClient', 'OsClientType', 'OsClientNetwork', 'InvokeType', '_InvokeType', '_Lang'];
if (Object.keys(input).some(function (key) { return allowed.indexOf(key) < 0; })) return fail('收款进度请求含不允许的参数。');
// Save 与最终完成接口锁定同一任务行，避免不同节点交错覆盖。
if (action !== 'Read') {
  var locked = V8.DbTrans.FromSql('SELECT Id FROM Diy_ShouhouDD WHERE Id=@taskId AND IsDeleted=0 FOR UPDATE')
    .AddInParameter('@taskId', input.Id).First();
  if (!locked) return fail('任务不存在。');
}
var taskResult = readTask();
if (!taskResult || Number(taskResult.Code) !== 1 || !taskResult.Data) return fail('任务不存在或无权读取。', 'Unauthorized');
var task = taskResult.Data;
if (Number(user.Level || 0) < 9999 && (!task.TenantId || text(user.TenantId) !== text(task.TenantId) ||
    (text(user.Id) !== text(task.ShouhouRYID) && Number(user.Level || 0) < 999))) return fail('仅当前服务人员或同商家管理员可处理收款进度。', 'Unauthorized');
if (!(task.Leixing ? task.Leixing === '收款' : Number(task.LeixingZ) === 10)) return fail('当前任务不是收款任务。');
if (action === 'Read') return response(task);
if (Number(task.ZhuangtaiZ) !== 2) return fail('任务已流转，不能继续修改收款进度。', 'StateChanged');
var currentVersion = versionOf(task);
if (action === 'Check') {
  if (!input.ExpectedVersion || input.ExpectedVersion !== currentVersion) return fail('收款进度已被修改，请刷新后重新提交。', 'Conflict');
  return { Code: 1, Data: { Version: currentVersion } };
}
if (typeof input.RequestId !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(input.RequestId)) return fail('缺少有效的保存请求编号。');
var values;
try { values = validateValues(input.Values, task); } catch (error) { return fail(error.message); }
var requestHash = V8.EncryptHelper.SHA256(JSON.stringify(values));
var receiptHex = V8.EncryptHelper.SHA256(text(V8.OsClient) + '|' + text(task.Id) + '|' + text(user.Id) + '|' + input.RequestId).slice(0, 32);
var receiptId = receiptHex.slice(0, 8) + '-' + receiptHex.slice(8, 12) + '-' + receiptHex.slice(12, 16) + '-' + receiptHex.slice(16, 20) + '-' + receiptHex.slice(20);
var receipt = V8.FormEngine.GetFormData('Diy_ShouhouFlowLog', { Id: receiptId, _SelectFields: ['Id', 'TaskId', 'ActionKey', 'ContextJson'] }, V8.DbTrans);
if (!receipt || [1, 2].indexOf(Number(receipt.Code)) < 0) return fail('保存回执读取失败。');
if (Number(receipt.Code) === 1) {
  var previous; try { previous = JSON.parse(text(receipt.Data.ContextJson)); } catch (error) { return fail('保存回执格式错误。'); }
  if (text(receipt.Data.TaskId) !== input.Id || receipt.Data.ActionKey !== 'paymentProgressSaved' || previous.RequestHash !== requestHash) return fail('保存请求编号已被其他内容使用。');
  if (previous.VersionAfter !== currentVersion) return fail('此前保存已成功，但进度又有更新，请刷新核对。', 'Conflict');
  return response(task);
}
if (!input.ExpectedVersion || input.ExpectedVersion !== currentVersion) return fail('收款进度已被修改，请刷新后重新保存。', 'Conflict');
if (JSON.stringify(values) === JSON.stringify(valuesOf(task))) return response(task);
var update = { Id: task.Id }; fields.forEach(function (field) { update[field] = values[field]; });
var saved = V8.FormEngine.UptFormData('Diy_ShouhouDD', update, V8.DbTrans);
if (!saved || Number(saved.Code) !== 1) return saved || fail('临时保存失败。');
var updated = readTask();
if (!updated || Number(updated.Code) !== 1) return fail('保存后读取失败。');
// 内容快照和任务更新共用事务；日志失败则本次保存整体回滚。
var log = V8.FormEngine.AddFormData('Diy_ShouhouFlowLog', {
  Id: receiptId, TaskId: task.Id, TaskNo: task.ShouhouFWBH || '', ActionKey: 'paymentProgressSaved', ActionName: '临时保存收款进度',
  FromState: task.Zhuangtai || '待服务', ToState: task.Zhuangtai || '待服务', OperatorName: user.Name || user.Account || '', TenantName: task.TenantName || '',
  ContextJson: JSON.stringify({ RequestId: input.RequestId, RequestHash: requestHash, OperatorId: text(user.Id), VersionBefore: currentVersion, VersionAfter: versionOf(updated.Data), Values: values })
}, V8.DbTrans);
if (!log || Number(log.Code) !== 1) return log || fail('收款进度历史保存失败。');
var result = response(updated.Data); result.Msg = '已临时保存至服务器，任务尚未完成。';
return result;
