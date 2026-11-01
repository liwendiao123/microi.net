import {microiV8} from './microi'
import {createRequestId,fileToBase64} from './vision-api'

function abort(signal?:AbortSignal|null){if(signal?.aborted)throw new DOMException('请求已取消','AbortError')}
async function call(action:string,payload:Record<string,unknown>){
  const r=await microiV8.ApiEngine.Run('platform-vision-edge-relay',{Action:action,...payload}) as any
  if(r?.Code!==1)throw Error(r?.Msg||'视觉节点中继不可用')
  return r.Data
}
async function wait(ms:number,signal?:AbortSignal|null){
  abort(signal)
  await new Promise<void>((resolve,reject)=>{const stop=()=>{clearTimeout(timer);reject(new DOMException('请求已取消','AbortError'))};const timer=setTimeout(()=>{signal?.removeEventListener('abort',stop);resolve()},ms);signal?.addEventListener('abort',stop,{once:true})})
}
export async function relayRequest(path:string,options:RequestInit={}):Promise<any>{
  abort(options.signal)
  if(options.body instanceof Blob && path==='/assets')return upload(options.body as File,options.signal)
  const payload=typeof options.body==='string'?JSON.parse(options.body):{}
  const requestId=createRequestId('relay'),queued=await call('Submit',{Method:options.method||'GET',Path:path,Payload:payload,RequestId:requestId})
  const deadline=Date.now()+110000
  let consumed=false
  try{
  while(Date.now()<deadline){
    await wait(350,options.signal)
    const result=await call('Read',{JobNo:queued.JobNo});abort(options.signal)
    if(result.State==='Done'){
      consumed=true
      if(result.Response.Status<200||result.Response.Status>=300)throw Error(result.Response.Body?.detail||`视觉节点请求失败 (${result.Response.Status})`)
      return result.Response.Body
    }
  }
  throw Error('视觉节点响应超时，请检查节点连接')
  }finally{if(!consumed)void call('Cancel',{JobNo:queued.JobNo}).catch(()=>{})}
}
async function upload(file:File,signal?:AbortSignal|null):Promise<any>{
  const init=await relayRequest('/uploads',{method:'POST',body:JSON.stringify({name:file.name||'video.mp4',bytes:file.size}),signal})
  const transfer=new AbortController(),stop=()=>transfer.abort();signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)transfer.abort()
  // 四个有界传输通道，每段独立SHA-256；重试只投递相同数据，不重复创建整段录像。
  let next=0,complete=false
  try{await Promise.all(Array.from({length:4},async()=>{
    while(next<init.parts){
      abort(transfer.signal);const index=next++,part=file.slice(index*init.partBytes,(index+1)*init.partBytes),bytes=await part.arrayBuffer()
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')
      const body=JSON.stringify({index,data:await fileToBase64(part),sha256:digest})
      let last:unknown
      for(let attempt=0;attempt<3;attempt++)try{await relayRequest(`/uploads/${init.id}/part`,{method:'POST',body,signal:transfer.signal});last=null;break}catch(e){last=e;if((e as Error).name==='AbortError')throw e;await wait(1200,transfer.signal)}
      if(last)throw last
    }
  }))
    const result=await relayRequest(`/uploads/${init.id}/commit`,{method:'POST',signal:transfer.signal});complete=true;return result
  }finally{
    transfer.abort();signal?.removeEventListener('abort',stop)
    // 请求取消与掉线不撤销已接管的合并/转码；未完成分片尽力回收，离线时由节点闲置回收兜底。
    if(!complete)void relayRequest(`/uploads/${init.id}/cancel`,{method:'POST'}).catch(()=>{})
  }
}
