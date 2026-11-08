import {getMicroiContext,microiV8} from './microi'
import {createEdgeRegistration} from './edge-origin.js'
import {relayRequest} from './relay-client'
const registration=createEdgeRegistration()
export function registerEdgeBase(value:unknown){return registration.set(value)}

export async function monitorAction(action:string,payload:Record<string,unknown>={}) {
  const r=await microiV8.ApiEngine.Run('platform-vision-monitor',{Action:action,...payload}) as {Code:number;Data:any;Msg?:string}
  if(r?.Code!==1)throw Error(r?.Msg||'巡检会话服务未返回有效结果')
  return r.Data
}

export async function mediaAction(action:string,payload:Record<string,unknown>={}) {
  const r=await microiV8.ApiEngine.Run('platform-vision-media',{Action:action,...payload}) as {Code:number;Data:any;Msg?:string}
  if(r?.Code!==1)throw Error(r?.Msg||'可信录像服务未返回有效结果')
  return r.Data
}

export async function closeMonitorSession(session:string) {
  // keepalive lets a normal pagehide finish this small, idempotent owner-bound action.
  const context=getMicroiContext(),token=microiV8.getToken?.()||context.token
  const response=await fetch(context.apiBase.replace(/\/$/,'')+'/apiengine/platform-vision-monitor',{
    method:'POST',keepalive:true,headers:{'Content-Type':'application/json',Authorization:`Bearer ${String(token||'')}`,osclient:context.osClient,apiengine:'1'},
    body:JSON.stringify({Action:'Close',SessionNo:session})})
  const result=await response.json()
  if(!response.ok||result?.Code!==1)throw Error('巡检会话关闭未确认')
  return result.Data
}

export function edgeBase(value:string) {
  if(value==='platform')return getMicroiContext().apiBase.replace(/\/$/,'')
  return registration.resolve(value,location.origin)
}

// 只保留当前节点响应的状态和路径，不携带地址、Header或令牌。
export class EdgeHttpError extends Error {
  constructor(readonly status:number,readonly path:string,message:string){super(message);this.name='EdgeHttpError'}
}
export function isEdgeHttpError(error:unknown,status:number,path:string):error is EdgeHttpError {
  return error instanceof EdgeHttpError&&error.status===status&&error.path===path
}

export async function edgeFetch(base:string,path:string,options:RequestInit={}) {
  if(base==='platform')throw Error('连续播放识别需要已登记的HTTPS节点')
  const context=getMicroiContext()
  const token=microiV8.getToken?.()||context.token
  const r=await fetch(edgeBase(base)+path,{...options,headers:{Authorization:`Bearer ${String(token||'')}`,osclient:context.osClient,...options.headers}})
  const renewed=r.headers.get('authorization')
  if(renewed)microiV8.setToken?.(renewed.replace(/^Bearer\s+/i,''))
  return r
}
export async function edgeRequest(base:string,path:string,options:RequestInit={}) {
  if(base==='platform')return relayRequest(path,options)
  const r=await edgeFetch(base,path,options)
  if(!r.ok){const data=await r.json().catch(()=>({}));throw new EdgeHttpError(r.status,path,typeof data.detail==='string'?data.detail:`视觉节点请求失败 (${r.status})`)}
  return await r.json()
}

export function defaultEdgeBase(){return ['localhost','127.0.0.1'].includes(location.hostname)?'http://127.0.0.1:61502':'platform'}
