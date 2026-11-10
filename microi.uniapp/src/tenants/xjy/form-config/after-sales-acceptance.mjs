// PC 验收交互的可维护源码；稳定按钮 ID 及显隐、权限由现有模块保留。
export const pcAcceptancePassV8 = String.raw`
// 收款到账日期由商家验收人员填写，替换提交事件以便与验收状态原子保存。
if (V8.LoadMode === 'Design' || V8.FormMode === 'Design') return;
var isPaymentTask = V8.Form.Leixing ? V8.Form.Leixing === '收款' : Number(V8.Form.LeixingZ) === 10;
if (isPaymentTask && Number(V8.Form.ZhuangtaiZ) === 11) {
  var acceptingTaskId = V8.Form.Id;
  V8.OpenAnyForm({
    TableName: 'Diy_ShouhouDD', DialogType: 'Dialog', Id: acceptingTaskId, FormMode: 'Edit',
    // 类型供现有表单显隐事件读取，只让验收人员编辑到账日期。
    SelectFields: ['ShoukuanDZSJ', 'Leixing', 'LeixingZ'], HideFields: ['Leixing', 'LeixingZ'], Width: '480px',
    EventReplace: {
      Submit: async function(v8, param, callback) {
        var value = String(v8.Form.ShoukuanDZSJ || '').trim();
        var parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
        var date = parts && new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
        if (!parts || date.getFullYear() !== Number(parts[1]) || date.getMonth() + 1 !== Number(parts[2]) || date.getDate() !== Number(parts[3])) {
          callback({ Code: 0, Msg: '请选择有效的收款到账日期！' });
          return;
        }
        try {
          var result = await V8.ApiEngine.Run({ ApiEngineKey: 'shouhou_yanshou', Id: acceptingTaskId, type: 1, ShoukuanDZSJ: value });
          callback(result);
          if (result && Number(result.Code) === 1) V8.RefreshTable({ _PageIndex: 1 });
        } catch (error) {
          callback({ Code: 0, Msg: error.message || '验收失败，请重试！' });
        }
      }
    }
  });
  return;
}

// 普通验收只收集确认，不再展示不会被通过分支保存的不通过意见。
var acceptanceState = Number(V8.Form.ZhuangtaiZ);
if (acceptanceState !== 11 && acceptanceState !== 12) {
  V8.Tips('当前任务状态不允许验收！', false);
  return;
}
var acceptanceTaskId = V8.Form.Id;
var acceptanceType = acceptanceState === 11 ? 1 : 2;
V8.ConfirmTips(acceptanceType === 1 ? '确认服务结果符合要求并通过商家验收吗？' : '确认服务结果符合要求并通过客户验收吗？', async function() {
  try {
    var result = await V8.ApiEngine.Run({
      ApiEngineKey: 'shouhou_yanshou', Id: acceptanceTaskId, type: acceptanceType
    });
    if (!result || Number(result.Code) !== 1) {
      V8.Tips(result && result.Msg || '验收失败，请重试！', false);
      return;
    }
    V8.Tips('验收通过！', true);
    V8.RefreshTable({ _PageIndex: -1 });
    if (typeof V8.ReloadForm === 'function') V8.ReloadForm({ Id: acceptanceTaskId }, 'View');
  } catch (error) {
    V8.Tips(error.message || '验收失败，请重试！', false);
  }
});
`.trim()

export const pcAcceptanceRejectV8 = String.raw`
if (V8.LoadMode === 'Design' || V8.FormMode === 'Design') return;
var rejectionState = Number(V8.Form.ZhuangtaiZ);
if (rejectionState !== 11 && rejectionState !== 12) {
  V8.Tips('当前任务状态不允许退回！', false);
  return;
}
var rejectionTaskId = V8.Form.Id;
var rejectionType = rejectionState === 11 ? 3 : 4;
var rejectionField = rejectionType === 3 ? 'ShangjiaYSYJ' : 'KehuYSYJ';
// 专用弹窗只收集本次问题和返工要求；详情仍保留上一次已提交意见供查阅。
V8.OpenAnyForm({
  TableName: 'Diy_ShouhouDD', DialogType: 'Dialog', Id: rejectionTaskId, FormMode: 'Edit',
  SelectFields: [rejectionField], Width: '600px',
  DataAppend: { Type: 'AcceptanceReject', AcceptanceOpinionField: rejectionField },
  EventReplace: {
    Submit: async function(v8, param, callback) {
      var reason = String(v8.Form[rejectionField] || '').trim();
      if (!reason || reason.length > 500) {
        callback({ Code: 0, Msg: !reason ? '请填写具体问题和返工要求！' : '问题和返工要求不能超过500字！' });
        return;
      }
      var request = { ApiEngineKey: 'shouhou_yanshou', Id: rejectionTaskId, type: rejectionType };
      request[rejectionField] = reason;
      try {
        var result = await V8.ApiEngine.Run(request);
        callback(result);
        if (result && Number(result.Code) === 1) {
          V8.RefreshTable({ _PageIndex: -1 });
          // 明确成功后回读父详情，显示已保存意见及服务端最终状态。
          if (typeof V8.ReloadForm === 'function') V8.ReloadForm({ Id: rejectionTaskId }, 'View');
        }
      } catch (error) {
        callback({ Code: 0, Msg: error.message || '退回失败，请重试！' });
      }
    }
  }
});
`.trim()

export function buildAfterSalesAcceptancePatch(module) {
  const codes = {
    'a5e16b3d-c542-4f0c-9685-71b1c8aed403': pcAcceptancePassV8,
    '21f0baea-8134-406e-8585-e8057458193b': pcAcceptancePassV8,
    '5ad7790d-41cd-416f-aeeb-e861d4b497d5': pcAcceptanceRejectV8,
    'bdd83ec6-ee16-44d1-9dca-d8d80a916e22': pcAcceptanceRejectV8
  }
  const patch = { Id: module.Id }
  for (const field of ['FormBtns', 'MoreBtns']) {
    const buttons = typeof module[field] === 'string' ? JSON.parse(module[field]) : module[field]
    patch[field] = buttons.map(button => codes[button.Id] ? { ...button, V8Code: codes[button.Id] } : { ...button })
  }
  return patch
}
