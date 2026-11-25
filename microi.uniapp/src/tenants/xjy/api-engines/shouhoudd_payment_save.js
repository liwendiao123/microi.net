/*
 * V8 ApiEngine
 * ApiEngineKey: shouhoudd_payment_save
 * Version: v1.0.9
 * Function:
 * - 收款进度读取、分页历史和临时保存；更正覆盖对应跟进的展示与结果汇总，审计留痕与任务字段同事务，兼容历史更正链、旧快照、权限、幂等及版本校验。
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
function versionOf(task, historyCount) {
  return V8.EncryptHelper.SHA256(JSON.stringify([
    text(task.Id), text(task.TenantId), text(task.ShouhouRYID), text(task.ZhuangtaiZ), text(task.UpdateTime), valuesOf(task), historyCount
  ]));
}
function readTask() {
  return V8.FormEngine.GetFormData('Diy_ShouhouDD', {
    Id: input.Id, _SelectFields: ['Id', 'TenantId', 'TenantName', 'ShouhouRYID', 'ShouhouFWBH', 'Leixing', 'LeixingZ', 'Zhuangtai', 'ZhuangtaiZ', 'UpdateTime'].concat(fields)
  }, V8.DbTrans);
}
// 按固定字段稳定分页；计数同时参与版本，避免同一秒内两次相同内容留痕使用同一版本。
function readHistory(page, ascending) {
  var result = V8.FormEngine.GetTableData('Diy_ShouhouFlowLog', {
    _Where: [['TaskId', '=', input.Id], ['ActionKey', '=', 'paymentProgressSaved']],
    _SelectFields: ['Id', 'CreateTime', 'OperatorName', 'ContextJson'],
    _OrderBys: { CreateTime: ascending ? 'ASC' : 'DESC', Id: ascending ? 'ASC' : 'DESC' },
    _OrderBy: 'CreateTime', _OrderByType: ascending ? 'ASC' : 'DESC', _PageSize: ascending ? 1 : 5, _PageIndex: page || 1
  }, V8.DbTrans);
  if (!result || Number(result.Code) !== 1) throw new Error('暂存历史读取失败，请重试。');
  var rows = (result.Data || []).map(function (row) {
    var snapshot = {}; try { snapshot = JSON.parse(text(row.ContextJson)); } catch (error) {}
    return historyRow({ Id: row.Id, Time: text(row.CreateTime), OperatorName: row.OperatorName, Snapshot: snapshot || {} });
  });
  return { Rows: rows, TotalCount: Number(result.DataCount || 0) };
}
function historyRow(record) {
  var snapshot = record.Snapshot;
  var entry = snapshot.Followup || null;
  if (snapshot.SchemaVersion !== 2 && snapshot.Values && text(snapshot.Values.Jieguo).trim()) entry = { Text: text(snapshot.Values.Jieguo), CorrectsId: '', Legacy: true };
  return { Id: record.Id, SavedAt: record.Time, OperatorName: text(record.OperatorName), Values: snapshot.Values || {}, Entry: entry, OriginalContent: snapshot.OriginalContent || '' };
}
function currentHistory(records) {
  var rows = [], references = {};
  records.forEach(function (record) {
    var row = historyRow(record);
    var target = row.Entry && references['$' + text(row.Entry.CorrectsId)];
    if (target && target.Entry) {
      target.Entry = { Text: row.Entry.Text, Corrected: true, Sequence: target.Entry.Sequence };
      references['$' + row.Id] = target;
    } else {
      references['$' + row.Id] = row;
      rows.push(row);
    }
  });
  return rows.reverse();
}
function response(task) {
  var page = action === 'History' ? input.HistoryPage : 1;
  var history, oldest, visibleCount, savedAt;
  try {
    var records = completeHistory();
    var rows = currentHistory(records);
    history = { Rows: rows.slice((page - 1) * 5, page * 5), TotalCount: records.length };
    oldest = records.length ? historyRow(records[0]) : null;
    visibleCount = rows.length;
    savedAt = records.length ? records[records.length - 1].Time : '';
  } catch (error) {
    history = readHistory(page);
    oldest = readHistory(1, true).Rows[0];
    visibleCount = history.TotalCount;
    savedAt = history.Rows.length ? history.Rows[0].SavedAt : '';
  }
  if (action === 'History' && input.ExpectedVersion && input.ExpectedVersion !== versionOf(task, history.TotalCount)) return fail('收款进度已更新，请刷新后查看历史。', 'Conflict');
  return { Code: 1, Data: { ProtocolVersion: 2, Values: valuesOf(task), Version: versionOf(task, history.TotalCount), CanEdit: Number(task.ZhuangtaiZ) === 2,
    OriginalContent: oldest ? oldest.OriginalContent : text(task.Jieguo),
    SavedAt: savedAt, History: history.Rows,
    HistoryPage: page, HistoryHasMore: page * 5 < visibleCount }, Msg: '已读取收款进度。' };
}
// 只追加审计回执；收款过程按原记录位置显示，目标必须属于当前任务。
function followupOf(value, task, sequence) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(function (key) { return ['Text', 'CorrectsId'].indexOf(key) < 0; }) || typeof value.Text !== 'string') throw new Error('本次跟进格式错误。');
  var body = value.Text.trim(), id = own(value, 'CorrectsId') ? value.CorrectsId : '';
  if (typeof id !== 'string' || id.length > 50 || value.Text.length > 1500) throw new Error('本次跟进最多填写1500字，更正编号须有效。');
  if (!body) { if (id) throw new Error('更正内容不能为空。'); return null; }
  var entry = { Text: body, CorrectsId: id, Sequence: sequence };
  if (id) {
    var target = V8.FormEngine.GetFormData('Diy_ShouhouFlowLog', { Id: id, _SelectFields: ['Id', 'TaskId', 'ActionKey', 'ContextJson', 'CreateTime', 'OperatorName'] }, V8.DbTrans);
    if (!target || Number(target.Code) !== 1 || text(target.Data.TaskId) !== text(task.Id) || target.Data.ActionKey !== 'paymentProgressSaved') throw new Error('原跟进不存在或不属于当前任务。');
    var snapshot; try { snapshot = JSON.parse(text(target.Data.ContextJson)); } catch (error) { throw new Error('原跟进内容无法读取。'); }
    var original = snapshot.Followup ? text(snapshot.Followup.Text) : snapshot.SchemaVersion !== 2 && snapshot.Values ? text(snapshot.Values.Jieguo) : '';
    if (!original.trim()) throw new Error('该记录没有可更正的跟进内容。');
    entry.OriginalText = original; entry.OriginalSavedAt = text(target.Data.CreateTime); entry.OriginalOperatorName = text(target.Data.OperatorName);
  }
  return entry;
}
// 结果供任务详情、PC 和验收共同读取，必须由完整日志重建，不能依赖手机只加载的五条记录。
// 一次有界读取完成聚合；达到边界或日志损坏时明确失败，绝不截断历史再覆盖原汇总。
function completeHistory() {
  var history = V8.FormEngine.GetTableData('Diy_ShouhouFlowLog', {
    _Where: [['TaskId', '=', input.Id], ['ActionKey', '=', 'paymentProgressSaved']],
    _SelectFields: ['Id', 'CreateTime', 'OperatorName', 'ContextJson'],
    _OrderBys: { CreateTime: 'ASC', Id: 'ASC' }, _OrderBy: 'CreateTime', _OrderByType: 'ASC', _PageSize: 1000, _PageIndex: 1
  }, V8.DbTrans);
  if (!history || Number(history.Code) !== 1) throw new Error('完整收款历史读取失败，请重试。');
  var rows = history.Data || [];
  if (!isFinite(Number(history.DataCount)) || Number(history.DataCount) !== rows.length) throw new Error('收款历史过多或读取不完整，请联系管理员核对，原结果未覆盖。');
  var records = rows.map(function (row) {
    var snapshot;
    try { snapshot = JSON.parse(text(row.ContextJson)); } catch (error) { throw new Error('存在无法读取的收款历史，原结果未覆盖，请联系管理员。'); }
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw new Error('收款历史结构无效，原结果未覆盖，请联系管理员。');
    return { Id: text(row.Id), Time: text(row.CreateTime), OperatorName: row.OperatorName, Snapshot: snapshot };
  });
  records.sort(function (a, b) {
    if (a.Time !== b.Time) return a.Time < b.Time ? -1 : 1;
    var seqA = Number(a.Snapshot.Followup && a.Snapshot.Followup.Sequence) || 0;
    var seqB = Number(b.Snapshot.Followup && b.Snapshot.Followup.Sequence) || 0;
    if (seqA !== seqB) return seqA - seqB;
    return a.Id < b.Id ? -1 : a.Id === b.Id ? 0 : 1;
  });
  return records;
}
function paymentSummary(task, records, pending, pendingId, savedAt) {
  var items = [], legacySeen = {}, snapshotsSeen = {}, references = {};
  // 只移除明确的短序号，保留正文开头的日期、小数及金额原文。
  function cleanOrdinal(value) { return text(value).trim().replace(/^\d{1,3}[.、．](?!\d)\s*/, ''); }
  // 只有旧的整段累计文档按明确的行首编号拆分；独立跟进即使正文相同，也仍是不同次联系。
  function addLegacy(value, time) {
    var full = text(value).trim();
    if (!full) return [];
    var parts = full.split(/\r?\n|[;；](?=\s*\d+[.、．])/).filter(function (part) { return part.trim(); });
    if (!parts.every(function (part) { return /^\s*\d+[.、．]/.test(part); })) parts = [full];
    return parts.map(function (part) {
      var body = cleanOrdinal(part), key = body.replace(/[;；]+\s*$/, '').trim(), mapKey = '$' + key;
      if (!own(legacySeen, mapKey)) { legacySeen[mapKey] = items.length; items.push({ Text: body, Time: time }); }
      return legacySeen[mapKey];
    });
  }
  function addEntry(entry, id, time) {
    var targets = references['$' + text(entry.CorrectsId)] || [];
    if (targets.length) {
      var first = targets[0];
      items[first].Text = cleanOrdinal(entry.Text);
      targets.forEach(function (index) { if (index !== first) items[index].Hidden = true; });
      references['$' + id] = [first];
    } else {
      references['$' + id] = [items.length];
      items.push({ Text: cleanOrdinal(entry.Text), Time: time });
    }
  }
  var original = records.length ? text(records[0].Snapshot.OriginalContent) : text(task.Jieguo);
  addLegacy(original, '');
  records.forEach(function (record) {
    var snapshot = record.Snapshot, full = text(snapshot.Values && snapshot.Values.Jieguo).trim(), snapshotKey = '$' + full;
    if (snapshot.SchemaVersion === 2 && snapshot.Followup && text(snapshot.Followup.Text).trim()) {
      addEntry(snapshot.Followup, record.Id, record.Time);
      snapshotsSeen[snapshotKey] = references['$' + record.Id];
      // 兼容旧版本把字段写成最后一条正文的存量任务，不把该正文再次当成未留痕内容追加。
      snapshotsSeen['$' + text(snapshot.Followup.Text).trim()] = references['$' + record.Id];
    } else if (snapshot.SchemaVersion !== 2 && full) {
      references['$' + record.Id] = own(snapshotsSeen, snapshotKey) ? snapshotsSeen[snapshotKey] : addLegacy(full, record.Time);
      snapshotsSeen[snapshotKey] = references['$' + record.Id];
    } else if (full) snapshotsSeen[snapshotKey] = [];
  });
  // PC 曾直接修改但尚未进入暂存日志的文字也要保留，不把新的权威字段静默覆盖掉。
  if (text(task.Jieguo).trim() && !own(snapshotsSeen, '$' + text(task.Jieguo).trim())) addLegacy(task.Jieguo, '');
  if (pending) addEntry(pending, pendingId, savedAt);
  var summary = items.filter(function (item) { return !item.Hidden; }).map(function (item, index) {
    return (index + 1) + '. [' + (item.Time || '时间未记录') + '] ' + item.Text;
  }).join('\n');
  if (summary.length > 200000) throw new Error('收款汇总内容过长，原结果未覆盖，请联系管理员。');
  return summary;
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
  if (own(submitted, 'Jieguo') && values.Jieguo.length > 1500) throw new Error('收款过程最多填写1500字。');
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
if (['Read', 'History', 'Save', 'Check'].indexOf(action) < 0) return fail('不支持的收款进度操作。');
var allowed = ['Id', 'Action', 'ExpectedVersion', 'RequestId', 'Values', 'Followup', 'HistoryPage', 'ApiEngineKey', 'ApiAddress', '_SysMenuId', 'OsClient', 'OsClientType', 'OsClientNetwork', 'InvokeType', '_InvokeType', '_Lang'];
if (Object.keys(input).some(function (key) { return allowed.indexOf(key) < 0; })) return fail('收款进度请求含不允许的参数。');
if (action === 'History' && (typeof input.HistoryPage !== 'number' || input.HistoryPage < 1 || input.HistoryPage > 10000 || input.HistoryPage % 1 !== 0)) return fail('历史页码无效。');
// Save 与最终完成接口锁定同一任务行，避免不同节点交错覆盖。
if (action === 'Save' || action === 'Check') {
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
if (action === 'Read' || action === 'History') return response(task);
if (Number(task.ZhuangtaiZ) !== 2) return fail('任务已流转，不能继续修改收款进度。', 'StateChanged');
var historyCount = readHistory(1).TotalCount;
var currentVersion = versionOf(task, historyCount);
if (action === 'Check') {
  if (!input.ExpectedVersion || input.ExpectedVersion !== currentVersion) return fail('收款进度已被修改，请刷新后重新提交。', 'Conflict');
  return { Code: 1, Data: { Version: currentVersion } };
}
if (typeof input.RequestId !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(input.RequestId)) return fail('缺少有效的保存请求编号。');
var values, followup = null, entryMode = own(input, 'Followup');
try {
  values = validateValues(input.Values, task);
  if (entryMode) {
    if (own(input.Values, 'Jieguo')) throw new Error('独立跟进不能同时覆盖收款过程汇总。');
    followup = followupOf(input.Followup, task, historyCount + 1);
  }
} catch (error) { return fail(error.message); }
// 新版请求摘要只绑定原始白名单业务输入，不受重试时当前任务内容或序号变化影响。
var requestHash = V8.EncryptHelper.SHA256(JSON.stringify(entryMode ? [input.Values, input.Followup] : values));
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
var savedAt = DateNow('yyyy-MM-dd HH:mm:ss');
if (entryMode) {
  try { values.Jieguo = paymentSummary(task, completeHistory(), followup, receiptId, savedAt); } catch (error) { return fail(error.message); }
}
if (!followup && JSON.stringify(values) === JSON.stringify(valuesOf(task))) return response(task);
// 每条新快照携带同一份存量说明，确保同秒排序或分页也不会丢失升级前的正文。
var firstHistory = readHistory(1, true);
var originalContent = firstHistory.Rows.length ? firstHistory.Rows[0].OriginalContent : text(task.Jieguo);
var update = { Id: task.Id }; fields.forEach(function (field) { update[field] = values[field]; });
var saved = V8.FormEngine.UptFormData('Diy_ShouhouDD', update, V8.DbTrans);
if (!saved || Number(saved.Code) !== 1) return saved || fail('临时保存失败。');
var updated = readTask();
if (!updated || Number(updated.Code) !== 1) return fail('保存后读取失败。');
// 内容快照和任务更新共用事务；日志失败则本次保存整体回滚。
var log = V8.FormEngine.AddFormData('Diy_ShouhouFlowLog', {
  Id: receiptId, CreateTime: savedAt, TaskId: task.Id, TaskNo: task.ShouhouFWBH || '', ActionKey: 'paymentProgressSaved', ActionName: followup && followup.CorrectsId ? '更正收款跟进' : '临时保存收款进度',
  FromState: task.Zhuangtai || '待服务', ToState: task.Zhuangtai || '待服务', OperatorName: user.Name || user.Account || '', TenantName: task.TenantName || '',
  ContextJson: JSON.stringify({ SchemaVersion: entryMode ? 2 : 1, OriginalContent: originalContent, Followup: followup, RequestId: input.RequestId, RequestHash: requestHash, OperatorId: text(user.Id), VersionBefore: currentVersion, VersionAfter: versionOf(updated.Data, historyCount + 1), Values: values })
}, V8.DbTrans);
if (!log || Number(log.Code) !== 1) return log || fail('收款进度历史保存失败。');
var result = response(updated.Data); result.Msg = '已临时保存至服务器，任务尚未完成。';
return result;
