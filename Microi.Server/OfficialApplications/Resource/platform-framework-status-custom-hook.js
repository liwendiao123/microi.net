/* OFFICIAL_CREATE_IF_MISSING_API_ENGINE_NOTICE_V1
 * 租户配置扩展，ResourcePolicies=Tenant/CreateIfMissing。升级不可覆盖已有同Key（含显式空正文）。
 */
/*
 * V8 ApiEngine
 * ApiEngineKey: platform-framework-status-custom-hook
 * Version: v1.0.0
 * Function: 默认无额外业务provider。租户管理员可在本独立Hook登记已安装的受保护只读接口。
 */
if(!V8.CurrentUser||!V8.CurrentUser.Id)return {Code:1001,Msg:'请先登录'};
if(String(V8.Param&&V8.Param.Stage)==='Catalog')return {Code:1,Data:{Providers:[]}};
return {Code:0,Msg:'不支持的状态扩展阶段'};
