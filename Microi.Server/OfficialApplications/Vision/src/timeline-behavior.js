// 候选只附加到原时间轴帧，不调用Process、不重算考勤，也不冒充当前画面的观测。
/** @param {{request?: (path:string, options:any)=>Promise<any>, createRequest?: ()=>((path:string, options:any)=>Promise<any>), save:(payload:any)=>Promise<any>, onState?:(state:any)=>void, onResult?:(value:any)=>void, now?:()=>number, delay?:(ms:number)=>Promise<any>}} options */
export function createTimelineReviewer({request=undefined,createRequest=()=>request,save,onState=(_state)=>{},onResult=()=>{},delay=ms=>new Promise(r=>setTimeout(r,ms)),now=()=>performance.now()}){
  let generation=0,current=null,accepted=[];
  function cancel(){generation++;const old=current;current=null;accepted=[];if(old)void old.request(`/behavior-jobs/${old.id}`,{method:'DELETE'}).catch(()=>{});}
  function offer(meta){
    if(!meta?.job){if(meta&&meta.status!=='Busy'&&meta.status!=='Cooldown')onState(meta);return;}
    const job=meta.job;if(current?.id===job.id)return;
    if(current||!/^[a-f0-9]{32}$/.test(job.id||''))return;
    const boundRequest=createRequest();current={...job,request:boundRequest};const lease=generation;void review(job,lease,boundRequest);
  }
  async function review(original,lease,request){
    const live=()=>lease===generation&&current?.id===original.id,started=now();let state=original,completed=false;
    try{
      while(live()){
        if(!['id','session','sequence','sourceTime','generation','assetId','objectId','sourceSha256','rulesSha256','sourceModel','originalObservationSha256'].every(k=>state[k]===original[k]))throw Error('候选与原时刻绑定不一致');
        onState(state);
        if(state.status==='Completed'){
          const packet=state.result,frame=JSON.parse(packet?.observation||'null');
          if(!packet?.signature||frame?.action!=='ReviewTimeline'||frame.session!==original.session||frame.sequence!==original.sequence||frame.time!==original.sourceTime||frame.generation!==original.generation||frame.originalObservationSha256!==original.originalObservationSha256||frame.behaviorAssurance!=='Candidate'||frame.validationStatus!=='Unvalidated')throw Error('候选缺少有效原帧回执');
          const result=await save({Observation:packet.observation,Signature:packet.signature});if(!live())return;
          const value=result?.behaviorReview;
          if(result?.accepted!==true||value?.assurance!=='Candidate'||value.validationStatus!=='Unvalidated'||value.formalBehaviorCount!==0||value.sourceTime!==original.sourceTime||value.sequence!==original.sequence||value.generation!==original.generation)throw Error('候选保存未通过平台校验');
          accepted=[...accepted,value].sort((a,b)=>a.sourceTime-b.sourceTime).slice(-8);completed=true;onResult(value);return;
        }
        if(['Failed','Expired','Cancelled'].includes(state.status))throw Error('本帧行为未完成，结果未知');
        if(!['Queued','Running'].includes(state.status)||now()-started>600000)throw Error('行为复核超时，结果未知');
        await delay(2000);if(!live())return;state=await request(`/behavior-jobs/${original.id}`,{});
      }
    }catch(error){if(live())onState({status:'Failed',error:error instanceof Error?error.message:String(error)});}
    finally{if(!completed)void request(`/behavior-jobs/${original.id}`,{method:'DELETE'}).catch(()=>{});if(live())current=null;}
  }
  return {offer,cancel,at:time=>accepted.findLast(p=>p.sourceTime<=time)||null};
}
