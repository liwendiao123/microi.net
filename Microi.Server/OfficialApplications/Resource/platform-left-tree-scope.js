/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：模块引擎
 * ApiEngineKey：platform-left-tree-scope
 * 从可信吾码官方应用源安装、更新或重新安装“模块引擎”，都会以官方源码恢复此 Managed 接口。
 * 强烈建议仅修改该应用声明的 CreateIfMissing 个性化 Hook；若当前阶段没有 Hook，
 * 请新增独立租户接口并由官方接口通过受支持扩展点调用，禁止直接修改本接口。
 */

/* V8 ApiEngine | ApiEngineKey: platform-left-tree-scope | Version: v1.0.0 */
// 仅本地候选：固定登录 Managed 动作；业务筛选不授予右表数据权限，所有读取仍走 Client 管线。
if (!V8.Method || typeof V8.Method.ResolveLeftTreeScope !== 'function')
    return { Code: 0, Msg: '当前后端缺少树范围能力，请升级平台至9.0.5。' };
var p = V8.Param || {};
return V8.Method.ResolveLeftTreeScope({ SysMenuId: p.SysMenuId, SelectedId: p.SelectedId });
