import {createAssetTimeline} from './asset-timeline.js';

// 分析按整数媒体秒推进；播放、拖动或慢推理均不能跳过中间秒。
/** @param {{request?: (path:string, options:any)=>Promise<any>, createRequest?: ()=>((path:string, options:any)=>Promise<any>), readWindow?: ((payload:any)=>Promise<any>)|null, clock:()=>number, onState?:(state:any)=>void, onBehavior?:(meta:any)=>void, behavior?:()=>boolean, now?:()=>number, delay?:(ms:number)=>Promise<any>}} options */
export function createTimelineClient({request=undefined,createRequest=()=>request,readWindow=null,clock,onState=(_state)=>{},onBehavior=(_meta)=>{},behavior=()=>true,now=()=>performance.now(),delay=ms=>new Promise(r=>setTimeout(r,ms))}){
  const cache=createAssetTimeline();let run=0,generation=0,active=null,sequence=1,descriptor=null,session='',cacheLease=0,lastApplied=-1,lastPoint=null,binding=null,through=-1,ended=false,refreshing=false,refreshKey='',refreshFailedKey='',refreshView=0,pendingRefresh=null,inflightRefreshKey='';
  const current=r=>r===run&&!!descriptor&&!!session;
  const progress=()=>({through,acceptedCount:sequence-1,ended});
  function cancel(){run++;generation++;const previous=active;active=null;if(previous)void previous.request(`/timeline-jobs/${previous.id}`,{method:'DELETE'}).catch(()=>{});cache.reset();binding=null;lastApplied=-1;lastPoint=null;refreshKey='';refreshFailedKey='';refreshing=false;pendingRefresh=null;refreshView++;}
  // 每代连接固定一次；切换服务后，旧作业的清理仍请求原来获准的节点，不能发往新节点。
  function start(source,sessionNo){cancel();descriptor={...source};session=sessionNo;sequence=1;through=-1;ended=false;const r=run;void pump(r,createRequest());return r;}
  function accepted(job,target){
    const frame=job.frames?.[0];
    if(job.frames?.length!==1||frame?.sequence!==sequence||Math.abs(frame.time-target)>.150001||!cache.accept(job,cacheLease))return false;
    through=frame.time;sequence++;onBehavior(frame.behaviorReview);return true;
  }
  async function pump(r,request){
    while(current(r)){
      const target=sequence-1;
      if(target>=descriptor.duration){ended=true;onState({status:'End',...progress()});return;}
      const started=now();let job=null;
      try{
        onState({status:'Queued',requestedTime:target,...progress()});
        job=await request('/timeline-jobs',{method:'POST',body:JSON.stringify({assetId:descriptor.assetId,session,generation,sequenceStart:sequence,times:[target],behavior:behavior()})});
        if(!current(r)){if(job?.id)void request(`/timeline-jobs/${job.id}`,{method:'DELETE'}).catch(()=>{});return;}
        if(!/^[a-f0-9]{32}$/.test(job?.id||''))throw Error('时间轴作业回执无效');
        active={id:job.id,request};
        const same=p=>p&&p.assetId===descriptor.assetId&&p.objectId===descriptor.objectId&&p.sourceSha256===descriptor.sourceSha256&&p.session===session&&p.generation===generation;
        if(!same(job))throw Error('时间轴来源绑定不一致');
        if(sequence===1){binding=job;cacheLease=cache.reset(job);cache.seek(clock());}
        while(current(r)&&['Queued','Running'].includes(job.status)){
          if(now()-started>125000)throw Error('时间轴窗口超时');
          await delay(500);if(!current(r))return;
          job=await request(`/timeline-jobs/${job.id}`,{});if(!current(r))return;
          if(!same(job))throw Error('时间轴作业绑定已改变');
          onState({status:job.status,requestedTime:target,...progress()});
        }
        if(!current(r))return;
        if(job.status!=='Completed'||!accepted(job,target))throw Error(job.error||'当前时刻分析未完成');
        active=null;void request(`/timeline-jobs/${job.id}`,{method:'DELETE'}).catch(()=>{});
        onState({status:'Completed',time:through,elapsedMs:Math.round(now()-started),...progress()});
        // 让出事件循环；只有一个在途，下一张仍为下一媒体秒，不追赶播放时钟。
        await delay(100);
      }catch(error){
        if(!current(r))return;
        const previous=active;active=null;if(previous)void previous.request(`/timeline-jobs/${previous.id}`,{method:'DELETE'}).catch(()=>{});
        // 超时不撤销已落库帧；精确找回同序号后推进，未知结果不换图盲重试。
        let recovered=false;
        if(readWindow&&binding){
          try{
            const saved=await readWindow({SessionNo:session,Generation:generation,FromTime:Math.max(0,target-.151),ToTime:Math.min(descriptor.duration,target+.151)});
            if(!current(r))return;
            const frames=Array.isArray(saved?.frames)?saved.frames.filter(p=>p.sequence===sequence):[];
            recovered=accepted({...binding,frames},target);
          }catch{} // 查询失败或空数组不能当作已接受。
        }
        if(recovered){onState({status:'Recovered',time:through,...progress()});await delay(100);continue;}
        onState({status:'Failed',error:error instanceof Error?error.message:String(error),...progress()});return;
      }
    }
  }
  async function refresh(time,force=false){
    if(!readWindow||!binding||!Number.isFinite(time)||time<0||time>through+.151||(!ended&&sequence<2))return false;
    const key=String(Math.floor(time));
    if(refreshing){if(force||key!==inflightRefreshKey)pendingRefresh=time;return false;}
    if(!force&&(refreshKey===key||refreshFailedKey===key))return false;
    refreshing=true;inflightRefreshKey=key;const r=run,view=refreshView,from=Math.max(0,time-1.2);
    try{
      // 暂停时没有新视频回调，因此在本次读取中有限退避；失败不能永久占用“已缓存”键。
      for(let attempt=0;attempt<3;attempt++){
        if(attempt)await delay(500*2**(attempt-1));
        if(!current(r)||view!==refreshView)return false;
        try{
          const saved=await readWindow({SessionNo:session,Generation:generation,FromTime:from,ToTime:Math.min(descriptor.duration,from+6)});
          if(!current(r)||view!==refreshView)return false;
          const accepted=cache.accept({...binding,frames:saved?.frames},cacheLease);
          const point=accepted?cache.at(time):null;
          // 首帧已验收即可单独查看；连续播放的相邻帧门禁仍由hasWindow控制，不能补造第二帧。
          const originalFirst=sequence===2&&point?.point.sequence===1&&Math.abs(point.point.time-time)<=.15;
          if(accepted&&(cache.hasWindow(time,ended)||originalFirst)){
            refreshKey=key;refreshFailedKey='';onState({status:'Cached',...progress()});return true;
          }
        }catch{} // 空结果或暂时网络失败不能升级为成功缓存。
      }
      refreshFailedKey=key;onState({status:'ReadFailed',error:'原时刻结果暂不可读取，暂停后继续或重新定位可重试',...progress()});return false;
    }finally{
      if(current(r)){refreshing=false;inflightRefreshKey='';const latest=pendingRefresh;pendingRefresh=null;if(latest!==null)void refresh(latest,true);}
    }
  }
  function seek(time){cache.seek(time);lastApplied=-1;lastPoint=null;refreshKey='';refreshFailedKey='';refreshView++;void refresh(time,true);}
  function at(time){
    const point=cache.at(time);if(!point||point.needsAnalysis)void refresh(time);if(!point)return null;
    const fresh=point.point.sequence!==lastApplied;
    if(fresh)lastApplied=point.point.sequence;
    const displayFresh=lastPoint!==point.point;lastPoint=point.point;
    return {...point,fresh,displayFresh};
  }
  return {start,cancel,at,seek,refresh,progress,hasWindow:time=>cache.hasWindow(time,ended),diagnostics:()=>({active:!!active,sequence,generation,...progress(),...cache.diagnostics()})};
}
