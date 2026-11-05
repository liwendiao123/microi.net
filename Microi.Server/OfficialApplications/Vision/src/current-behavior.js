// 当前原帧自动进入独立候选队列。只显示带原时刻的结果，不提交历史考勤或身份数据。
/** @param {{createRequest:()=>((path:string,options:any)=>Promise<any>),onState?:(state:any)=>void,onResult?:(frame:any)=>void,now?:()=>number,delay?:(ms:number)=>Promise<any>}} options */
export function createCurrentReviewer({createRequest,onState=(_state)=>{},onResult=(_frame)=>{},now=()=>performance.now(),delay=ms=>new Promise(r=>setTimeout(r,ms))}){
 let generation=0,current=null,nextAt=0;
 function cancel(){generation++;const old=current;current=null;nextAt=0;onResult(null);if(old){old.abort.abort();if(old.id)void old.request('/behavior-jobs/'+old.id,{method:'DELETE'}).catch(()=>{});}}
 function offer(meta){
  if(!meta?.reviewFrameId||current||now()<nextAt)return;
  if(!/^[a-f0-9]{32}$/.test(meta.reviewFrameId)||meta.frameId!==meta.reviewFrameId||!Number.isFinite(meta.time)||!Number.isInteger(meta.sequence)||!meta.imageSha256?.match(/^[a-f0-9]{64}$/))return;
  const own=generation,request=createRequest(),lease={request,id:'',abort:new AbortController()};current=lease;void review(meta,own,lease);
 }
 async function review(meta,own,lease){
  const live=()=>own===generation&&current===lease;let complete=false;
  try{
   onState({status:'Submitting',sourceTime:meta.time});
   let state=await lease.request('/current-behavior-jobs',{method:'POST',body:JSON.stringify({reviewFrameId:meta.reviewFrameId}),signal:lease.abort.signal});
   if(!live()){if(state?.id?.match(/^[a-f0-9]{32}$/))void lease.request('/behavior-jobs/'+state.id,{method:'DELETE'}).catch(()=>{});return;}
   if(state.kind!=='CurrentFrame'||state.session!==meta.session||state.sequence!==meta.sequence||state.sourceTime!==meta.time)throw Error('当前行为原帧绑定无效');
   if(state.status==='DetailInsufficient'){onState(state);nextAt=now()+5000;complete=true;return;}
   if(!state.id?.match(/^[a-f0-9]{32}$/))throw Error('当前行为作业编号无效');lease.id=state.id;
   const fingerprint=state.originalObservationSha256,started=now();
   while(live()){
    if(state.id!==lease.id||state.kind!=='CurrentFrame'||state.session!==meta.session||state.sequence!==meta.sequence||state.sourceTime!==meta.time||state.sourceFrameId!==meta.frameId||state.sourceImageSha256!==meta.imageSha256||state.sourceModel!==meta.model||state.originalObservationSha256!==fingerprint||!fingerprint?.match(/^[a-f0-9]{64}$/))throw Error('当前行为原帧绑定无效');
    onState(state);
    if(state.status==='Completed'){
     const packet=state.result,frame=JSON.parse(packet?.observation||'null');
     if(!packet?.signature||packet.assurance!=='Candidate'||frame?.action!=='ReviewCurrent'||frame.behaviorAssurance!=='Candidate'||frame.validationStatus!=='Unvalidated'||frame.session!==meta.session||frame.sequence!==meta.sequence||frame.time!==meta.time||frame.frameId!==meta.frameId||frame.imageSha256!==meta.imageSha256||frame.model!==meta.model||frame.modelSha256!==meta.modelSha256||frame.originalObservationSha256!==fingerprint||!Array.isArray(frame.detections)||frame.detections.length>100)throw Error('当前行为回执无效');
     onResult(frame);complete=true;nextAt=now()+30000;return;
    }
    if(['Failed','Expired','Cancelled'].includes(state.status))throw Error(state.errorCode==='ReviewTimedOut'?'当前画面复核超时，行为未知':'当前画面复核未完成，行为未知');
    if(!['Queued','Running'].includes(state.status)||now()-started>600000)throw Error('当前画面复核超时，行为未知');
    await delay(2000);if(!live())return;state=await lease.request('/behavior-jobs/'+lease.id,{signal:lease.abort.signal});
   }
  }catch(error){if(live()){nextAt=now()+5000;onState({status:'Failed',error:error instanceof Error?error.message:String(error),sourceTime:meta.time});}}
  finally{if(lease.id&&!complete)void lease.request('/behavior-jobs/'+lease.id,{method:'DELETE'}).catch(()=>{});if(live())current=null;}
 }
 return {offer,cancel};
}
