/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1 | 系统设置 | platform-framework-status-live */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-framework-status-live
 * Version: v1.0.2
 * Function:
 * - 复用通用双向SignalR及逐次会话校验，从真实同级消息信封读取固定Snapshot，只允许只读状态查询。
 */

var proof=V8.Method.RequireApiEngineSocketContext();
if(!proof||proof.Code!==1)return proof||{Code:0,Msg:'状态实时通道不可用'};
var socket=V8.Param&&V8.Param.Socket;
if(!socket||!V8.CurrentUser||!V8.CurrentUser.Id)return {Code:1001,Msg:'请先登录'};
if(socket.Event==='Disconnected')return {Code:1,Data:{Disconnected:true}};
if(socket.Event==='Connected')return V8.ApiEngine.Run('platform-framework-status',{Action:'Bootstrap'});
// RunSocketAsync 把业务消息放在 Param.Message；Socket 只含可信连接元数据，不能自造另一层消息信封。
var message=V8.Param.Message?JSON.parse(JSON.stringify(V8.Param.Message)):null;
if(!message||Object.keys(message).length!==1||message.Action!=='Snapshot')return {Code:0,Msg:'实时状态仅支持Snapshot'};
var result=V8.ApiEngine.Run('platform-framework-status',{Action:'Snapshot'});
if(result&&result.Code===1&&result.Data&&result.Data.Snapshot)result.Data.Snapshot.transport='ws';
return result;
