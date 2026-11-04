// 缓存服务端已验签的原时刻投影；它不制造检测，也不把未来统计提前写进当前界面。
export function createAssetTimeline({maxFrames=64,maxAheadSeconds=30}={}) {
  let generation=0,binding=null,frames=[],lastTime=null;
  const matches=p=>binding&&['assetId','objectId','sourceSha256','session','rulesSha256','model','generation'].every(k=>p?.[k]===binding[k]);
  // 平台在封存校验后叠加当前姓名。只允许这两项显示文字变化，不放宽身份、框或统计的重复冲突检查。
  function immutable(point){
    const copy=JSON.parse(JSON.stringify(point));
    for(const person of [...(copy.result?.people||[]),...(copy.behaviorReview?.detections||[])]){delete person.subjectName;delete person.gallerySubjectName;}
    return JSON.stringify(copy);
  }
  function reset(next=null){generation++;binding=next?{...next}:null;frames=[];lastTime=null;return generation;}
  function accept(window,lease){
    if(lease!==generation||!matches(window)||!Array.isArray(window.frames)||window.frames.length>8)return false;
    const incoming=[];
    for(const p of window.frames){
      if(!matches(p)||p.accepted!==true||!Number.isFinite(p.time)||p.time<0||!Number.isSafeInteger(p.sequence)||p.sequence<1||typeof p.valid!=='boolean'||!p.result||p.result.time!==p.time||p.result.sequence!==p.sequence)return false;
      if(incoming.length&&p.time<=incoming.at(-1).time)return false;
      incoming.push(p);
    }
    for(const p of incoming){const old=frames.find(f=>f.sequence===p.sequence);if(old&&immutable(old)!==immutable(p))return false;}
    // 持久分析进度不受浏览器显示窗口限制。远处帧已被验证，但不常驻显示缓存。
    frames=[...frames.filter(f=>!incoming.some(p=>p.sequence===f.sequence)),...incoming]
      .filter(f=>lastTime===null||(f.time>=lastTime-6&&f.time<=lastTime+maxAheadSeconds))
      .sort((a,b)=>a.time-b.time).slice(-maxFrames);
    return true;
  }
  function at(mediaTime){
    if(!Number.isFinite(mediaTime)||mediaTime<0)return null;
    lastTime=mediaTime;
    frames=frames.filter(f=>f.time>=mediaTime-6&&f.time<=mediaTime+maxAheadSeconds);
    // 统计采用当前已覆盖时间；仅在真实解码帧时间附近建立纹理锚点，旧框不能静态续命。
    const point=frames.findLast(f=>f.time<=mediaTime+.001);
    if(!point)return null;
    return {generation,point,anchorEligible:Math.abs(point.time-mediaTime)<=.04,
      needsAnalysis:mediaTime-point.time>.5};
  }
  function seek(time){if(!Number.isFinite(time)||time<0)return;lastTime=time;frames=frames.filter(f=>f.time>=time-6&&f.time<=time+maxAheadSeconds);}
  function hasWindow(time,ended=false){
    const left=frames.findLast(f=>f.time<=time+.001)||frames.find(f=>f.sequence===1&&time<=f.time&&f.time-time<=.15);
    if(!left)return false;
    const right=frames.find(f=>f.sequence===left.sequence+1&&f.time>left.time&&f.time-left.time<=1.301);
    return !!right||(ended&&(time>=left.time||(left.sequence===1&&left.time-time<=.15))&&time-left.time<=1.151);
  }
  return {reset,accept,at,seek,hasWindow,get generation(){return generation;},diagnostics:()=>({frames:frames.length,generation})};
}
