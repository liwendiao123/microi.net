const RETRY_DELAYS = [5000, 15000];
const WINDOW_MS = 60000;
const MAX_REQUESTS = 6;
const MANUAL_COOLDOWN_MS = 5000;

function aborted() {
 const error = new Error('连接检查已取消');
 error.name = 'AbortError';
 return error;
}
function wait(ms, signal) {
 return new Promise((resolve, reject) => {
  const stop = () => { clearTimeout(timer); signal.removeEventListener('abort', stop); reject(aborted()); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
  signal.addEventListener('abort', stop, {once:true});
  if(signal.aborted)stop();
 });
}
function withAbort(promise, signal) {
 return new Promise((resolve, reject) => {
  const stop = () => { signal.removeEventListener('abort', stop); reject(aborted()); };
  signal.addEventListener('abort', stop, {once:true});
  Promise.resolve(promise).then(value => {
   signal.removeEventListener('abort', stop);
   if(signal.aborted)reject(aborted());else resolve(value);
  }, error => { signal.removeEventListener('abort', stop); reject(signal.aborted?aborted():error); });
  if(signal.aborted)stop();
 });
}
function transient(error, signal) {
 if(signal.aborted)return false;
 const code = String(error?.code || ''), status = Number(error?.status ?? error?.statusCode ?? error?.httpStatus);
 // 权限、策略、目录和签名失败保持原错误；不能被一个矛盾的5xx字段降成可重试。
 if(status>=400 && status<500)return false;
 if(code.startsWith('Trial') && !['TrialNodeUnavailable','TrialSharedStateUnavailable','TrialRequestFailed','TrialResponseInvalid'].includes(code))return false;
 if(['TrialNodeUnavailable','TrialSharedStateUnavailable'].includes(code))return true;
 if(status>=500 && status<=599)return true;
 return error?.name==='TypeError' || error?.name==='TimeoutError' || error?.name==='AbortError'
  || ['ECONNRESET','ECONNREFUSED','ETIMEDOUT','ENETUNREACH'].includes(code);
}

/**
 * 仅恢复匿名Bootstrap连通性；不改变试用票据、权限、播放会话或后端限额。
 * request须返回既有客户端已校验的Data，sleep/now仅供确定性时钟测试注入。
 * @param {{request:(signal:AbortSignal)=>Promise<any>,onState?:(state:any)=>void,now?:()=>number,sleep?:(ms:number,signal:AbortSignal)=>Promise<void>}} options
 */
export function createPublicBootstrapRecovery({request,onState=()=>{},now=Date.now,sleep=wait}) {
 if(typeof request!=='function'||typeof onState!=='function'||typeof now!=='function'||typeof sleep!=='function')throw new TypeError('连接恢复配置无效');
 let closed=false,generation=0,flight=null,controller=null,pendingRequests=0,blockedUntil=0;
 let state={status:'Idle',attempt:0,maxAttempts:3,error:null};
 const starts=[];
 function prune(){const t=now();while(starts.length&&t-starts[0]>=WINDOW_MS)starts.shift();return t;}
 function retryTime(){const t=prune();return Math.max(blockedUntil,starts.length>=MAX_REQUESTS?starts[0]+WINDOW_MS:0,t);}
 function getState(){const t=now(),retryAtMs=retryTime();return {...state,retryAtMs,retryAfterSeconds:Math.max(0,Math.ceil((retryAtMs-t)/1000)),canRetry:!closed&&!flight&&!pendingRequests&&retryAtMs<=t};}
 function emit(status,attempt,error=null,retryAtMs=undefined){
  state={status,attempt,maxAttempts:3,error};
  if(!closed){const value=getState();if(retryAtMs!==undefined){value.retryAtMs=retryAtMs;value.retryAfterSeconds=Math.max(0,Math.ceil((retryAtMs-now())/1000));value.canRetry=false;}onState(value);}
 }
 function cooldownError(code,until){const error=new Error(code==='TrialBootstrapDraining'?'上次连接检查正在结束，请稍后重试':'请稍后再重试连接');error.code=code;error.retryAfterSeconds=Math.max(1,Math.ceil((until-now())/1000));error.retryAtMs=until;return error;}
 function run(){
  if(closed)return Promise.reject(aborted());
  if(flight)return flight;
  // 即使非标准transport忽略abort，也不在旧请求真正settle前启动第二个请求。
  if(pendingRequests)return Promise.reject(cooldownError('TrialBootstrapDraining',now()+1000));
  const t=prune(),until=retryTime();
  if(until>t){const error=cooldownError(starts.length>=MAX_REQUESTS?'TrialLocalRateLimited':'TrialBootstrapCooldown',until);emit('Failed',0,error);return Promise.reject(error);}
  const token=++generation,own=new AbortController();controller=own;
  const alive=()=>!closed&&token===generation&&!own.signal.aborted;
  // 延到microtask启动，确保回调或并发run看到同一flight，而非另起一轮。
  const operation=Promise.resolve().then(async()=>{
   for(let attempt=1;attempt<=3;attempt++){
    if(!alive())throw aborted();
    const startedAt=prune();
    if(starts.length>=MAX_REQUESTS){const error=cooldownError('TrialLocalRateLimited',starts[0]+WINDOW_MS);blockedUntil=Math.max(blockedUntil,error.retryAtMs);emit('Failed',attempt-1,error);throw error;}
    starts.push(startedAt);emit('Loading',attempt);
    let data,error,failed=false;
    pendingRequests++;
    const transport=Promise.resolve().then(()=>{if(!alive())throw aborted();return request(own.signal);});
    transport.then(()=>{pendingRequests--;},()=>{pendingRequests--;});
    try{data=await withAbort(transport,own.signal);}catch(value){error=value;failed=true;}
    if(!alive())throw aborted();
    if(!failed){blockedUntil=Math.max(blockedUntil,now()+MANUAL_COOLDOWN_MS);emit('Ready',attempt);return data;}
    if(!transient(error,own.signal)||attempt===3){
     const rate=error?.code==='TrialRateLimited'||Number(error?.status)===429;
     const seconds=Number(error?.retryAfterSeconds);
     blockedUntil=Math.max(blockedUntil,now()+(rate?(Number.isFinite(seconds)&&seconds>0?Math.min(seconds,86400):60)*1000:MANUAL_COOLDOWN_MS));
     emit('Failed',attempt,error);throw error;
    }
    const delay=RETRY_DELAYS[attempt-1];emit('Retrying',attempt,error,now()+delay);
    await withAbort(sleep(delay,own.signal),own.signal);
   }
  });
  flight=operation.finally(()=>{
   if(token===generation){flight=null;controller=null;}
  });
  return flight;
 }
 function cancel(){
  if(closed)return;
  generation++;controller?.abort();controller=null;flight=null;
  state={status:'Idle',attempt:0,maxAttempts:3,error:null};onState(getState());
 }
 function close(){
  if(closed)return;
  closed=true;generation++;controller?.abort();controller=null;flight=null;
  state={status:'Closed',attempt:0,maxAttempts:3,error:null};
 }
 return {run,cancel,close,getState};
}
