/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：表单引擎。安装、更新或重新安装会恢复官方代码。
 * 本能力不提供租户业务 Hook；业务表单事件由加载后的表单设计维护。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-physical-tables
 * Version: v1.0.0
 * Function:
 * - 读取当前租户已启用数据库与物理结构，按数据库和物理表名幂等加载表单配置；仅允许有效平台管理员，拒绝 SQL、连接串或外部身份透传。
 */

var input = JSON.parse(JSON.stringify(V8.Param || {}));
var action = String(input.Action || 'Databases');
if (['Databases', 'Tables', 'Columns', 'Load'].indexOf(action) < 0)
    return { Code: 0, Msg: '不支持的物理表操作。' };
if (!V8.Method.IsCurrentPlatformAdministrator())
    return { Code: 1002, Msg: '只有当前租户有效的平台管理员可以加载物理表。' };
if (typeof V8.Method.ManagePhysicalTables !== 'function')
    return { Code: 0, Msg: '当前后端尚未包含物理表加载能力，请先更新后端源码或平台版本。' };
return V8.Method.ManagePhysicalTables({
    Action: action,
    DataBaseId: String(input.DataBaseId || ''),
    Name: String(input.Name || ''),
    ConfirmTableName: String(input.ConfirmTableName || '')
});
