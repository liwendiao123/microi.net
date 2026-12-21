import{createFrameworkStatusClient}from'./framework-status-client.mjs';
import{isFrameworkStatusHidden}from'./framework-functions.mjs';
import { directWebSocketOptions } from './realtime-connection.js';
const sessions=new WeakMap();
/** 状态组件已有同租户 HTTP 快照回退，直连失败交给上层处理，避免叠加多轮重试。 */
export function createStatusSocket(context, { loadSignalR = () => import('@microsoft/signalr') } = {}) {
    let connection = null;
    let stopped = false;
    return {
        async start() {
            const api = new URL(context.apiBase);
            if (!['http:', 'https:'].includes(api.protocol) || api.username || api.password || api.search || api.hash) {
                throw Error('InvalidStatusApiBase');
            }
            const lib = await loadSignalR();
            if (stopped) throw Error('StatusConnectionCancelled');
            const query = new URLSearchParams({ OsClient: context.tenant, ApiEngineKey: 'platform-framework-status-live' });
            const url = context.apiBase.replace(/\/+$/, '') + '/api-engine-socket?' + query;
            connection = new lib.HubConnectionBuilder().withUrl(url, {
                ...directWebSocketOptions(lib),
                accessTokenFactory: () => String(context.token).replace(/^Bearer\s+/i, '')
            }).configureLogging(lib.LogLevel.None).build();
            if (stopped) {
                await connection.stop();
                throw Error('StatusConnectionCancelled');
            }
            await connection.start();
            if (stopped) {
                await connection.stop();
                throw Error('StatusConnectionCancelled');
            }
        },
        invoke(...args) {
            if (stopped || !connection) throw Error('StatusConnectionUnavailable');
            return connection.invoke(...args);
        },
        async stop() {
            stopped = true;
            if (connection) await connection.stop();
        }
    };
}
/** A single entry per Pinia store survives Navbar/Sidebar remounts. No persisted token, values, or preferences. */
export function getFrameworkStatusRuntime(store,{DiyCommon,watch,document:doc=globalThis.document,loadSignalR}={}){
 if(sessions.has(store))return sessions.get(store);
 const getContext=()=>({apiBase:DiyCommon.GetApiBase(),tenant:DiyCommon.GetOsClient(),userId:String(store.CurrentUser?.Id||''),token:String(store.Token||'')});
 // 复用原PostAsync鉴权/租户/续签，关闭该只读观察请求Toast；异常仍交共享状态及API故障观察器。
 const client=createFrameworkStatusClient({http:action=>DiyCommon.PostAsync('/apiengine/platform-framework-status',{ApiEngineKey:'platform-framework-status',Action:action},null,null,'json',{suppressErrorNotification:true,timeout:10000}),createSocket:c=>createStatusSocket(c,{loadSignalR}),getContext});
 const consumers=new Set();let unwatch=null,releaseClient=null,identity='';
 const currentIdentity=()=>JSON.stringify([store.ApiBase,store.OsClient,store.CurrentUser?.Id,store.Token]);
 function sync(){
  const active=[...consumers].some(c=>!isFrameworkStatusHidden(store.SysConfig,c.placement));
  client.setVisible(doc?.hidden!==true&&active);
  if(active&&!releaseClient)releaseClient=client.acquire(value=>{for(const c of consumers)c.listener(value);});
  else if(!active&&releaseClient){releaseClient();releaseClient=null;}
 }
 function changed(){const next=currentIdentity();if(next!==identity){identity=next;client.identityChanged();}sync();}
 const runtime={read:()=>client.read(),retry:()=>client.retry(),acquire(listener,{placement='top'}={}){
  const c={listener,placement};consumers.add(c);
  if(consumers.size===1){identity=currentIdentity();unwatch=watch(()=>[store.ApiBase,store.OsClient,store.CurrentUser?.Id,store.Token,JSON.stringify(store.SysConfig?.HideFrameworkFunctions)],changed,{flush:'sync'});doc?.addEventListener('visibilitychange',sync);}
  sync();listener(client.read());let done=false;
  return()=>{if(done)return;done=true;consumers.delete(c);sync();if(!consumers.size){unwatch?.();unwatch=null;doc?.removeEventListener('visibilitychange',sync);}};
 }};
 sessions.set(store,runtime);return runtime;
}
