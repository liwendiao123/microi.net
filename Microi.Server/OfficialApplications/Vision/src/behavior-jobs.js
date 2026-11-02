// 候选复核作业不阻塞取帧；退出时尽力取消已知作业，节点TTL兜底断网清理。
function wait(ms,signal){return new Promise((resolve,reject)=>{if(signal?.aborted){reject(new DOMException('已取消','AbortError'));return;}const stop=()=>{clearTimeout(timer);reject(new DOMException('已取消','AbortError'));},timer=setTimeout(()=>{signal?.removeEventListener('abort',stop);resolve();},ms);signal?.addEventListener('abort',stop,{once:true});});}
/**
 * @param {Function} request
 * @param {{observation: string, [key: string]: any}} payload
 * @param {{signal?: AbortSignal, onStatus?: (state: any) => void, pollMs?: number, timeoutMs?: number}} options
 */
export async function runBehaviorJob(request,payload,options={}){
 const {signal,onStatus=(_state)=>{},pollMs=2000,timeoutMs=600000}=options;
 let id='',completed=false,timedOut=false;const original=JSON.parse(payload.observation),abort=new AbortController(),stop=()=>abort.abort();
 signal?.addEventListener('abort',stop,{once:true});if(signal?.aborted)abort.abort();
 const deadline=setTimeout(()=>{timedOut=true;abort.abort();},Math.max(1,Math.min(timeoutMs,600000)));
 try{
  const created=await request('/behavior-jobs',{method:'POST',body:JSON.stringify(payload),signal:abort.signal});
  if(!/^[a-f0-9]{32}$/.test(String(created.id||'')))throw Error('行为作业编号无效');
  id=created.id;let state=created;
  while(true){
   if(abort.signal.aborted)throw new DOMException('已取消','AbortError');
   if(state.id!==id||state.session!==original.session||state.sequence!==original.sequence||state.sourceTime!==original.time)throw Error('行为作业与原始帧不匹配');
   onStatus(state);
   if(state.status==='Completed'){
    if(!state.result?.observation||!state.result?.signature)throw Error('行为作业缺少签名结果');
    const frame=JSON.parse(state.result.observation);
    if(frame.action!=='Review'||frame.session!==original.session||frame.sequence!==original.sequence||frame.time!==original.time||frame.behaviorAssurance!=='Candidate'||frame.validationStatus!=='Unvalidated')throw Error('行为作业与原始帧或候选口径不匹配');
    completed=true;return state.result;
   }
   if(['Failed','Cancelled','Expired'].includes(state.status))throw Error(({Failed:'行为复核失败',Cancelled:'行为复核已取消',Expired:'行为作业已过期'})[state.status]);
   if(!['Queued','Running'].includes(state.status))throw Error('行为作业状态无效');
   await wait(pollMs,abort.signal);state=await request('/behavior-jobs/'+id,{signal:abort.signal});
  }
 }catch(error){if(timedOut)throw Error('行为候选复核超时');throw error;}
 finally{clearTimeout(deadline);signal?.removeEventListener('abort',stop);if(id&&!completed)await request('/behavior-jobs/'+id,{method:'DELETE'}).catch(()=>{});}
}
