// 节点来源属于凭据发送边界，默认只信任当前站点、环回及租户后端登记的来源。
export function normalizeEdgeBase(value,hostOrigin,registeredOrigin=''){
 const u=new URL(value,hostOrigin);
 if(u.username||u.password||u.search||u.hash)throw Error('视觉节点地址不能包含帐号、密码或查询参数');
 const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
 if(u.protocol!=='https:'&&!(u.protocol==='http:'&&local))throw Error('远程视觉节点必须使用HTTPS');
 if(!local&&u.origin!==new URL(hostOrigin).origin&&u.origin!==registeredOrigin)throw Error('请使用同源视觉节点，或由租户管理员登记获授权的HTTPS节点');
 return u.href.replace(/\/$/,'');
}
