/*
 * V8 ApiEngine
 * ApiEngineKey: xjy-repair-notices
 * Version: v1.0.0
 * Function:
 * - 按当前任务菜单授权只读统计客户报修待接单、待分派和任务跳转
 */

if(!V8.CurrentUser || !V8.CurrentUser.Id)return {Code:0,Msg:'请先登录'};
if(V8.Param.Action && String(V8.Param.Action)!=='Metrics')return {Code:0,Msg:'仅支持报修提醒查询'};
return V8.ApiEngine.Run('xjy-repair-notify-runtime',{Action:'Metrics'},V8.DbTrans);

