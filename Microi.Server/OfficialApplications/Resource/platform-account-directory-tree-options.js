/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：系统账号
 * ApiEngineKey：platform-account-directory-tree-options
 * 从可信吾码官方应用源安装、更新或重新安装“系统账号”，都会以官方源码恢复此 Managed 接口。
 * 强烈建议仅修改该应用声明的 CreateIfMissing 个性化 Hook；若当前阶段没有 Hook，
 * 请新增独立租户接口并由官方接口通过受支持扩展点调用，禁止直接修改本接口。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-account-directory-tree-options
 * Version: v1.0.2
 * Function:
 * - 读取当前租户组织树呈现Hook，只投影有界隐藏标识与停用节点开关；不接收客户端身份或SQL，不授予组织数据权限。
 */

// 这里只投影无秘密的导航选项，不读取组织或账号，也不授予左树/右表权限。
if (!V8.CurrentUser || !V8.CurrentUser.Id) return { Code: 1001, Msg: '登录身份已过期。' };
var hook = V8.ApiEngine.Run('platform-account-directory-tree-hook', { Stage: 'ReadPresentationOptions' });
if (!hook || hook.Code !== 1) return { Code: 0, Msg: '组织树个性化规则读取失败。' };
var data = hook.Data || {}, source = data.ExcludedNodeIds;
var ids = [], seen = {};
if (source !== null && source !== undefined) {
    if (typeof source === 'string' || source.length === undefined || source.length > 100)
        return { Code: 0, Msg: '组织树隐藏节点规则不合法。' };
    for (var i = 0; i < source.length; i++) {
        var id = source[i];
        if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id) || seen['$' + id])
            return { Code: 0, Msg: '组织树隐藏节点规则不合法。' };
        seen['$' + id] = true; ids.push(id);
    }
}
if (data.IncludeInactive !== undefined && data.IncludeInactive !== null && typeof data.IncludeInactive !== 'boolean')
    return { Code: 0, Msg: '组织树停用节点规则不合法。' };
return { Code: 1, Data: { ExcludedNodeIds: ids, IncludeInactive: data.IncludeInactive === true } };
