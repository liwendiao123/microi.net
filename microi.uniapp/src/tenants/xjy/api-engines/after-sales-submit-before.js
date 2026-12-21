/*
 * V8 Event
 * TableKey: Diy_ShouhouDD
 * EventType: SubmitBeforeServerV8
 * Version: v1.1.7
 * Function:
 * - 新增售后任务按手动、订单、客户顺序解析负责人并保存权威快照；普通任务将报修/返工唯一关联空值规范为 NULL，编辑将 PC 控件空值哨兵归一并从旧行恢复报修与验收流程字段，校验服务人员快照，兼容 Insert/Add 与 Update/Upt 及换芯服务类型。
 */

/*
 * 售后任务新增时初始化服务人员与后续客服的责任人快照。
 * 手动指定优先；来源订单优先于客户默认值。账号必须启用且属于任务商家。
 * 后续客服不存在时保留空值，由待分配队列处理，不以服务人员冒充客服。
 */
if (V8.Form && V8.FormSubmitAction !== 'Del' && V8.FormSubmitAction !== 'Delete') {
  if (V8.Form.Leixing === '换芯' || V8.Form.Leixing === '换芯+保养') {
    V8.Form.Leixing = '换芯+保养';
    V8.Form.LeixingZ = 11;
  }
}

var isInsertAction = V8.FormSubmitAction === 'Insert' || V8.FormSubmitAction === 'Add';
var isUpdateAction = V8.FormSubmitAction === 'Upt' || V8.FormSubmitAction === 'Update';

// 唯一索引允许多个 NULL，但空字符串只允许一条；接口生成的有效标识保留原值，空值统一落为 NULL。
function nullableUniqueValue(value) {
  if (value === null || value === undefined) return null;
  var text = String(value).trim();
  return text ? text : null;
}

function hasOwnField(target, fieldName) {
  return Object.prototype.hasOwnProperty.call(target || {}, fieldName);
}

// PC 的 Radio/Rate/Checkbox/上传控件会把数据库 NULL 投影为 0、空串或 []；这些哨兵值不能被当成流程动作。
function comparableFlowValue(value) {
  if (value === null || value === undefined) return '';
  var text = String(value).trim();
  return text === '' || text === '0' || text === '[]' ? '' : text;
}

// 平台新增事件使用 Insert；兼容 Add 调用，确保故障接单创建任务时立即初始化责任人快照。
if (isInsertAction) {
  var task = V8.Form || {};
  // 普通任务的返工来源必须为 NULL；空字符串会占用唯一索引，真实返工任务由受控接口创建。
  task.ReworkSourceTaskId = null;
  // 报修接口生成的请求标识要保留；其它任务不能以空字符串占用报修请求唯一索引。
  if (String(task.TaskSource || '').trim() === 'CustomerRepair') {
    task.RepairRequestKey = nullableUniqueValue(task.RepairRequestKey);
    task.RepairRequestHash = task.RepairRequestKey ? nullableUniqueValue(task.RepairRequestHash) : null;
  } else {
    task.RepairRequestKey = null;
    task.RepairRequestHash = null;
  }
  var tenantId = String(task.TenantId || '').trim();
  var order = null;
  var customer = null;
  if (task.DingdanID) {
    var orderResult = V8.FormEngine.GetFormData({
      FormEngineKey: 'Diy_Dingdan', Id: task.DingdanID,
      _SelectFields: ['Id', 'TenantId', 'ShouhouRYID', 'ZhaunshuKFID']
    }, V8.DbTrans);
    if (orderResult && Number(orderResult.Code) === 1) order = orderResult.Data;
  }
  if (task.KehuID) {
    var customerResult = V8.FormEngine.GetFormData({
      FormEngineKey: 'Diy_Kehu', Id: task.KehuID,
      _SelectFields: ['Id', 'TenantId', 'ShouhouRYID', 'ZhuanshuKFID',
        'LianxiR', 'LianxiDH', 'Chengshi', 'XiangxiDZ', 'KehuDT_Lng', 'KehuDT_Lat']
    }, V8.DbTrans);
    if (customerResult && Number(customerResult.Code) === 1) customer = customerResult.Data;
  }
  if (!tenantId) tenantId = String((order && order.TenantId) || (customer && customer.TenantId) || '').trim();
  if (order && order.TenantId && tenantId !== String(order.TenantId)) return { Code: 0, Msg: '任务与订单所属商家不一致！' };
  if (customer && customer.TenantId && tenantId !== String(customer.TenantId)) return { Code: 0, Msg: '任务与客户所属商家不一致！' };

  // 新增时只补默认值，避免覆盖本次手动修改；编辑时保持历史服务快照。
  if (customer) {
    var customerDefaultFields = {
      KehuLXRR: 'LianxiR', KehuDH: 'LianxiDH', Chengshi: 'Chengshi',
      Dizhi: 'XiangxiDZ', KehuDT_Lng: 'KehuDT_Lng', KehuDT_Lat: 'KehuDT_Lat'
    };
    for (var customerDefaultField in customerDefaultFields) {
      var incomingDefaultValue = task[customerDefaultField];
      if (incomingDefaultValue == null || String(incomingDefaultValue).trim() === '' ||
          String(incomingDefaultValue).trim() === '[]') {
        var sourceDefaultValue = customer[customerDefaultFields[customerDefaultField]];
        task[customerDefaultField] = sourceDefaultValue == null ? '' : sourceDefaultValue;
      }
    }
  }

  // 固定至多三层来源；普通服务人员保持原规则，客服资格另外做一次批量权限查询。
  function activeEmployee(userId) {
    if (!userId || !tenantId) return null;
    var found = V8.FormEngine.GetFormData({
      FormEngineKey: 'Sys_User', Id: String(userId).trim(),
      _SelectFields: ['Id', 'Name', 'Account', 'Phone', 'TenantId', 'State', 'RoleIds']
    }, V8.DbTrans);
    var user = found && Number(found.Code) === 1 ? found.Data : null;
    return user && Number(user.State) === 1 && String(user.TenantId || '') === tenantId ? user : null;
  }
  function selectEmployee(candidates, manualLabel, requireSupportRole) {
    for (var i = 0; i < candidates.length; i++) {
      var candidate = candidates[i];
      if (!candidate.Id) continue;
      var user = activeEmployee(candidate.Id);
      var roles = String(user && user.RoleIds || '');
      var isSupport = roles.indexOf('e757d4f5-e204-4039-9624-960bc3c60cbf') >= 0 ||
        roles.indexOf('1c4283aa-68c4-4680-a066-f931f593435e') >= 0;
      if (user && (!requireSupportRole || (isSupport && eligibleSupportIds.indexOf(String(user.Id)) >= 0))) return { User: user, Source: candidate.Source };
      if (candidate.Source === manualLabel) return { Error: manualLabel + '账号未启用、不属于任务商家或不具备所需角色及客服验收权限！' };
    }
    return null;
  }

  var service = selectEmployee([
    { Id: task.ShouhouRYID, Source: '任务手动指定售后人员' },
    { Id: order && order.ShouhouRYID, Source: '合同订单售后人员' },
    { Id: customer && customer.ShouhouRYID, Source: '客户默认售后人员' }
  ], '任务手动指定售后人员');
  if (service && service.Error) return { Code: 0, Msg: service.Error };
  if (service) {
    task.ShouhouRYID = service.User.Id;
    task.ShouhouRY = service.User.Name || service.User.Account || '';
    task.ShouhouRYDH = service.User.Phone || '';
  }

  var supportCandidates = [
    { Id: task.HouxuFZRID, Source: '任务手动指定客服' },
    { Id: order && order.ZhaunshuKFID, Source: '合同订单专属客服' },
    { Id: customer && customer.ZhuanshuKFID, Source: '客户专属客服' }
  ];
  // 客服资格查询块由 form-config/after-sales-support.mjs 中的同源 SQL 生成，修改后需同步配置与回归。
  var eligibleSupportIds = [];
  var supportCandidateIds = supportCandidates.map(function (candidate) { return String(candidate.Id || '').trim(); });
  if (supportCandidateIds.some(function (id) { return !!id; }) && tenantId) {
    // 三个来源合并为一次权限查询，参数化 ID 与商家，不接受客户端角色或权限声明。
    var eligibleRows = V8.DbTrans.FromSql("SELECT u.Id FROM sys_user u WHERE u.TenantId = @p3 AND u.Id IN (@p0,@p1,@p2) AND u.IsDeleted = 0 AND u.State = 1\nAND EXISTS (\n  SELECT 1 FROM sys_role r\n  JOIN sys_rolelimit p ON p.RoleId = r.Id AND p.IsDeleted = 0\n  WHERE r.IsDeleted = 0\n    AND r.Id IN ('e757d4f5-e204-4039-9624-960bc3c60cbf','1c4283aa-68c4-4680-a066-f931f593435e')\n    AND LOCATE(CONCAT('\"',r.Id,'\"'),u.RoleIds) > 0\n    AND p.FkId = 'aab7df97-4009-4d9f-89f7-ed30e5eba3fb' AND p.Type = 'Menu'\n    AND LOCATE('\"Read\"',p.Permission) > 0\n    AND LOCATE('\"56b9d9f5-667d-45d4-a4d4-17d9bf541172\"',p.Permission) > 0\n    AND LOCATE('\"7e9589d9-e7b3-4870-a4d9-a614a48bfee9\"',p.Permission) > 0\n    AND EXISTS (SELECT 1 FROM Diy_ShouhouFlowRule f WHERE f.IsDeleted = 0 AND f.Enabled = 1\n      AND f.FlowKey = 'AfterSaleTask' AND f.StateValue = 11 AND f.ActionKey = 'merchantPass'\n      AND f.RoleId = r.Id AND f.ScopeMode IN ('AssignedPostServiceUser','TaskTenant','Any'))\n    AND EXISTS (SELECT 1 FROM Diy_ShouhouFlowRule f WHERE f.IsDeleted = 0 AND f.Enabled = 1\n      AND f.FlowKey = 'AfterSaleTask' AND f.StateValue = 11 AND f.ActionKey = 'merchantReject'\n      AND f.RoleId = r.Id AND f.ScopeMode IN ('AssignedPostServiceUser','TaskTenant','Any'))\n)")
      .AddInParameter('@p0', supportCandidateIds[0])
      .AddInParameter('@p1', supportCandidateIds[1])
      .AddInParameter('@p2', supportCandidateIds[2])
      .AddInParameter('@p3', tenantId).ToArray();
    for (var eligibleIndex = 0; eligibleIndex < eligibleRows.length; eligibleIndex++) {
      eligibleSupportIds.push(String(eligibleRows[eligibleIndex].Id));
    }
  }
  var support = selectEmployee(supportCandidates, '任务手动指定客服', true);
  if (support && support.Error) return { Code: 0, Msg: support.Error };
  if (support) {
    task.HouxuFZRID = support.User.Id;
    task.HouxuFZR = support.User.Name || support.User.Account || '';
    task.HouxuFZRDH = support.User.Phone || '';
    task.HouxuFPLY = support.Source;
    task.HouxuFPSJ = V8.Action.GetDateTimeNow();
  } else {
    // 清空选择表示恢复自动分配；无合格来源时不能残留姓名、电话或伪造的分配说明。
    task.HouxuFZRID = '';
    task.HouxuFZR = '';
    task.HouxuFZRDH = '';
    task.HouxuFPLY = '';
    task.HouxuFPSJ = '';
  }
}

if (isUpdateAction) {
  var protectedFlowFields = [
    'ShangjiaYSZT', 'ShangjiaYSYJ', 'ShangjiaYSSJ',
    'KehuYSZT', 'KehuYSYJ', 'KehuYSSJ',
    'Pingjia', 'ShebeiPJ', 'RenyuanPJ', 'PingjiaNR', 'PingjiaBQ', 'PingjiaSJ',
    'ZhuipingNR', 'ZhuipingT'
  ];
  var incoming = V8.Form || {};
  var existing = V8.OldForm || {};
  var hasSubmittedProtectedFlowFields = protectedFlowFields.some(function (fieldName) {
    return hasOwnField(incoming, fieldName);
  });
  // 表单编辑通常只提交变更字段；唯一关联字段若被旧客户端带成空串，必须从同一事务的旧行恢复，不能接受客户端值。
  var hasRepairRequestFields = hasOwnField(incoming, 'RepairRequestKey') || hasOwnField(incoming, 'RepairRequestHash');
  var hasReworkSourceField = hasOwnField(incoming, 'ReworkSourceTaskId');
  var hasServiceSnapshotFields = hasOwnField(incoming, 'ShouhouRYID') ||
    hasOwnField(incoming, 'ShouhouRY') || hasOwnField(incoming, 'ShouhouRYDH');
  var supportSnapshotFields = ['HouxuFZRID', 'HouxuFZR', 'HouxuFZRDH', 'HouxuFPLY', 'HouxuFPSJ'];
  var immutableFields = ['TaskSource', 'TenantId'];
  var needsSnapshot = immutableFields.concat(supportSnapshotFields).some(function (name) {
    return hasOwnField(incoming, name) && !hasOwnField(existing, name);
  }) || (hasServiceSnapshotFields && (!hasOwnField(existing, 'TenantId') ||
    (!hasOwnField(incoming, 'ShouhouRYID') && !hasOwnField(existing, 'ShouhouRYID'))));
  var needsRepairRelationReload = hasRepairRequestFields &&
    ['TaskSource', 'RepairRequestKey', 'RepairRequestHash'].some(function (fieldName) {
      return !hasOwnField(existing, fieldName);
    });
  var needsReworkRelationReload = hasReworkSourceField && !hasOwnField(existing, 'ReworkSourceTaskId');
  var needsProtectedFlowReload = hasSubmittedProtectedFlowFields && protectedFlowFields.some(function (fieldName) {
    return hasOwnField(incoming, fieldName) && !hasOwnField(existing, fieldName);
  });
  var needsTaskReload = needsRepairRelationReload || needsReworkRelationReload || needsProtectedFlowReload || needsSnapshot;
  if (existing.Id && incoming.Id && String(existing.Id) !== String(incoming.Id)) {
    return { Code: 0, Msg: '售后任务标识不一致，请刷新后重试！' };
  }
  if (needsTaskReload) {
    var taskId = existing.Id || incoming.Id;
    var taskResult = taskId && V8.FormEngine && V8.FormEngine.GetFormData
      ? V8.FormEngine.GetFormData('Diy_ShouhouDD', {
        Id: taskId,
        _SelectFields: ['Id', 'TaskSource', 'RepairRequestKey', 'RepairRequestHash', 'ReworkSourceTaskId',
          'TenantId', 'ShouhouRYID'].concat(protectedFlowFields, supportSnapshotFields)
      }, V8.DbTrans)
      : null;
    if (!taskResult || Number(taskResult.Code) !== 1 || !taskResult.Data || String(taskResult.Data.Id) !== String(taskId)) {
      return { Code: 0, Msg: '售后任务原始关联信息缺失，请刷新后重试！' };
    }
    existing = taskResult.Data;
  }
  for (var ownerIndex = 0; ownerIndex < immutableFields.length; ownerIndex++) {
    var ownerField = immutableFields[ownerIndex];
    if (!hasOwnField(incoming, ownerField)) continue;
    if (String(incoming[ownerField] || '').trim() !== String(existing[ownerField] || '').trim()) {
      return { Code: 0, Msg: '任务来源和所属商家不可更改，请刷新后重试！' };
    }
    incoming[ownerField] = existing[ownerField] == null ? null : existing[ownerField];
  }
  if (hasRepairRequestFields) {
    if (String(existing.TaskSource || '').trim() === 'CustomerRepair') {
      incoming.RepairRequestKey = nullableUniqueValue(existing.RepairRequestKey);
      incoming.RepairRequestHash = incoming.RepairRequestKey ? nullableUniqueValue(existing.RepairRequestHash) : null;
    } else {
      incoming.RepairRequestKey = null;
      incoming.RepairRequestHash = null;
    }
  }
  if (hasReworkSourceField) {
    incoming.ReworkSourceTaskId = nullableUniqueValue(existing.ReworkSourceTaskId);
  }

  // 编辑时只接受同商家、启用账号的权威姓名和电话，避免 PC 表单携带伪造快照或跨商家账号。
  if (hasServiceSnapshotFields) {
    var editTenantId = String(existing.TenantId || '').trim();
    var requestedServiceId = hasOwnField(incoming, 'ShouhouRYID')
      ? String(incoming.ShouhouRYID || '').trim()
      : String(existing.ShouhouRYID || '').trim();
    if (!requestedServiceId) {
      incoming.ShouhouRY = '';
      incoming.ShouhouRYDH = '';
    } else if (!editTenantId) {
      return { Code: 0, Msg: '售后任务商家信息缺失，请刷新后重试！' };
    } else {
      var serviceResult = V8.FormEngine.GetFormData('Sys_User', {
        Id: requestedServiceId,
        _SelectFields: ['Id', 'Name', 'Account', 'Phone', 'TenantId', 'State', 'IsDeleted']
      }, V8.DbTrans);
      var serviceUser = serviceResult && Number(serviceResult.Code) === 1 ? serviceResult.Data : null;
      if (!serviceUser || String(serviceUser.Id) !== requestedServiceId ||
          Number(serviceUser.State) !== 1 || Number(serviceUser.IsDeleted || 0) === 1 ||
          String(serviceUser.TenantId || '') !== editTenantId) {
        return { Code: 0, Msg: '售后人员账号未启用或不属于任务商家！' };
      }
      incoming.ShouhouRY = serviceUser.Name || serviceUser.Account || '';
      incoming.ShouhouRYDH = serviceUser.Phone || '';
    }
  }

  // 客服转交接口以可信服务端调用写入并记录原因；普通表单不能绕过该入口修改责任归属。
  for (var supportIndex = 0; supportIndex < supportSnapshotFields.length; supportIndex++) {
    var supportField = supportSnapshotFields[supportIndex];
    if (Object.prototype.hasOwnProperty.call(incoming, supportField) &&
        String(incoming[supportField] == null ? '' : incoming[supportField]) !==
        String(existing[supportField] == null ? '' : existing[supportField])) {
      return { Code: 0, Msg: '客服负责人及电话请通过“转交客服”修改！' };
    }
  }
  for (var fieldIndex = 0; fieldIndex < protectedFlowFields.length; fieldIndex++) {
    var fieldName = protectedFlowFields[fieldIndex];
    if (Object.prototype.hasOwnProperty.call(incoming, fieldName)) {
      var incomingFlowValue = comparableFlowValue(incoming[fieldName]);
      var protectedFlowValue = comparableFlowValue(existing[fieldName]);
      if (incomingFlowValue !== protectedFlowValue) {
        // 普通表单编辑不能绕过六项流程权限；专用接口在服务端授权并以可信调用写入。
        return { Code: 0, Msg: '验收与评价字段请通过售后任务流程操作提交！' };
      }
      incoming[fieldName] = existing[fieldName] === undefined ? null : existing[fieldName];
    }
  }
}
