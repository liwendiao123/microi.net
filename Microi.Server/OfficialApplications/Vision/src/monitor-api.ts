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

export function edgeBase(value:string) {
  if(value==='platform')return getMicroiContext().apiBase.replace(/\/$/,'')
  return registration.resolve(value,location.origin)
}

export async function edgeRequest(base:string,path:string,options:RequestInit={}) {
  if(base==='platform')return relayRequest(path,options)
  const context=getMicroiContext()
  const token=microiV8.getToken?.()||context.token
  const r=await fetch(edgeBase(base)+path,{...options,headers:{Authorization:`Bearer ${String(token||'')}`,osclient:context.osClient,...options.headers}})
  const renewed=r.headers.get('authorization')
  if(renewed)microiV8.setToken?.(renewed.replace(/^Bearer\s+/i,''))
  if(!r.ok){const data=await r.json().catch(()=>({}));throw Error(data.detail||`视觉节点请求失败 (${r.status})`)}
  return await r.json()
}

export function defaultEdgeBase(){return ['localhost','127.0.0.1'].includes(location.hostname)?'http://127.0.0.1:61502':'platform'}
