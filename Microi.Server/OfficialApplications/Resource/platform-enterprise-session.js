/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：系统账号
 * ApiEngineKey：platform-enterprise-session
 * 从可信吾码官方应用源安装、更新或重新安装“系统账号”，都会以官方源码恢复此 Managed 接口。
 * 强烈建议仅修改该应用声明的 CreateIfMissing 个性化 Hook；若当前阶段没有 Hook，
 * 请新增独立租户接口并由官方接口通过受支持扩展点调用，禁止直接修改本接口。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-enterprise-session
 * Version: v1.0.3
 * Function:
 * - 企业统一目录、选择性纳管、可靠同步及本人系统切换。官方系统账号应用Managed核心，升级恢复官方代码；个性化使用独立租户接口。
 */

return V8.Method.EnterpriseDirectorySessionAtom(JSON.stringify(V8.Param));
