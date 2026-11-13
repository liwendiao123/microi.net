/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：系统账号
 * ApiEngineKey：platform-first-password-change
 * 从可信吾码官方应用源安装、更新或重新安装“系统账号”，都会以官方源码恢复此 Managed 接口。
 * 强烈建议仅修改该应用声明的 CreateIfMissing 个性化 Hook；若当前阶段没有 Hook，
 * 请新增独立租户接口并由官方接口通过受支持扩展点调用，禁止直接修改本接口。
 */

/* V8 ApiEngine | ApiEngineKey: platform-first-password-change | Version: v1.0.0 */
var p = V8.Param || {};
if (String(p._HttpMethod || '').toUpperCase() !== 'POST') return { Code: 0, Msg: '首次改密仅支持POST请求。' };
if (p.Action !== 'Complete' && p.Action !== 'Inspect') return { Code: 0, Msg: '不支持的首次改密动作。' };
if (typeof V8.Method.ManageFirstPasswordChange !== 'function') return { Code: 0, Msg: '请先升级正式吾码后端至9.0.5后使用首次改密。' };
var request = { Action: p.Action, Challenge: p.Challenge, RequestId: p.RequestId };
if (p.Action === 'Complete') {
    request.NewPassword = p.NewPassword;
    request.ConfirmPassword = p.ConfirmPassword;
}
// 不把 CurrentUser/UserId/OsClient/编码密码/SQL/Hook/策略传给原子，不运行可编辑业务Hook。
return V8.Method.ManageFirstPasswordChange(request);
