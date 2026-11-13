// 公开job cap与平台登录分离：永不读取/保存DiyToken，不向节点发送浏览器身份。
export function shouldUsePublicTrial({embedded,loginRequested}={}){
 // 独立入口由用户明确进入工作台；缓存或旧别名Token不能自动切到私有接口。
 return !embedded&&!loginRequested;
}
/** @param {{apiBase:string,tenant:string,fetcher?:typeof globalThis.fetch}} options */
export function createPublicTrialApi({apiBase,tenant,fetcher=globalThis.fetch}){
 const base=new URL(apiBase);
 if(base.username||base.password||base.search||base.hash||base.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(base.hostname))throw Error('公开试用地址无效');
 const url=base.href.replace(/\/$/,'')+'/apiengine/platform-vision-public-trial';
 return async(action,payload={},signal)=>{
  const controller=new AbortController(),cancel=()=>controller.abort();signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
  const timeout=setTimeout(()=>controller.abort(),15000);
  try{
   const response=await fetcher(url,{method:'POST',credentials:'omit',redirect:'error',signal:controller.signal,headers:{'Content-Type':'application/json',osclient:tenant,apiengine:'1'},body:JSON.stringify({Action:action,...payload})});
   let result;
   try{result=await response.json();}
   catch{
    // 代理5xx可能返回HTML；保留状态供有界恢复区分网络故障，不回显上游正文。
    const error=Error('公开试用服务返回了无效响应，请稍后重试');error.status=response.status;
    error.code=response.status===429?'TrialRateLimited':'TrialResponseInvalid';
    error.retryAfterSeconds=Number(response.headers?.get?.('Retry-After'))||0;throw error;
   }
   if(!response.ok||result?.Code!==1||!result.Data||typeof result.Data!=='object'){
    const error=Error(result?.Msg||'公开试用请求未完成');error.code=result?.DataAppend?.TrialError||'TrialRequestFailed';error.status=response.status;error.retryAfterSeconds=Number(result?.DataAppend?.RetryAfterSeconds)||0;throw error;
   }
   return result.Data;
  }finally{clearTimeout(timeout);signal?.removeEventListener('abort',cancel);}
 };
}
export function safeTrialExample(value){
 if(!value||!/^[a-f0-9]{32}$/.test(value.id)||typeof value.name!=='string'||typeof value.url!=='string')return null;
 try{const url=new URL(value.url);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)return null;return {id:value.id,name:value.name,url:url.href,duration:Number(value.duration)||0};}catch{return null;}
}
export function trialFrameMatches(frame,binding){
 return frame&&frame.session===binding.session&&frame.source===binding.source&&frame.generation===1&&frame.sequence===binding.sequence&&Math.abs(frame.sourceTime-binding.time)<.000001&&(!binding.imageSha256||frame.imageSha256===binding.imageSha256);
}
export async function publicTrialImageSha256(image){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(image))),value=>value.toString(16).padStart(2,'0')).join('');}
