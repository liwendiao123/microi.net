/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：模块引擎
 * ApiEngineKey：platform-module-actions
 * 从可信吾码官方应用源安装、更新或重新安装“模块引擎”，都会以官方源码恢复此 Managed 接口。
 * 强烈建议仅修改该应用声明的 CreateIfMissing 个性化 Hook；若当前阶段没有 Hook，
 * 请新增独立租户接口并由官方接口通过受支持扩展点调用，禁止直接修改本接口。
 */

/* V8 ApiEngine | ApiEngineKey: platform-module-actions | Version: v1.0.0 */
// 前端批量读取已授权按钮。业务接口在写入前用固定模块 Key、固定按钮 Id 调用 Require。
var request = V8.Param || {};
var action = String(request.Action || 'List');
var button = String(request.ButtonId || '').trim();
if (action !== 'List' && action !== 'Require') return { Code: 0, Msg: '操作无效' };
if (action === 'Require' && !button) return { Code: 0, Msg: '缺少按钮标识' };
if (typeof V8.Method.ResolveModuleActions !== 'function') return { Code: 0, Msg: '请升级后端以启用模块按钮授权。' };
return V8.Method.ResolveModuleActions(String(request.SysMenuId || ''), String(request.ModuleEngineKey || ''), action === 'Require' ? button : '');
