/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【官方应用托管接口，请勿承载个性化代码】
 * 所属官方应用：系统日志/监控；ApiEngineKey：platform-ops-entry
 * Managed：安装、更新或重装应用会按官方包恢复本接口。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-ops-entry
 * Version: v1.0.1
 * Function:
 * - 通过可信运行时管理宿主更新；旧版部署保留原独立面板入口。
 */

if (!V8.CurrentUser || Number(V8.CurrentUser.Level || 0) < 9999) return { Code: 0, Msg: '只有平台管理员可以查看运维入口。' };
var model = V8.OsClientModel || {};
var param = V8.Param || {};
var action = String(param.Action || 'Inspect');
if (action !== 'Inspect' && action !== 'CheckNow' && action !== 'SetPolicy')
    return { Code: 0, Msg: '未知的宿主更新操作。' };
var result = V8.Method.RunPlatformApiRuntime({
    RuntimeKey: 'ServerOperations',
    Action: action,
    Param: action === 'SetPolicy' ? { Mode: param.Mode, ExpectedRevision: param.ExpectedRevision } : {}
});
if (action !== 'Inspect') return result;
return {
    Code: 1,
    Data: {
        Url: String(model.MicroiOpsUrl || ''), OsClient: V8.OsClient,
        Update: Number(result?.Code) === 1 && result.Data?.Configured === true ? result.Data : null
    }
};
