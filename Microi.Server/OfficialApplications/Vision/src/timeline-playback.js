// 等待门只管理播放意图，不生成识别结果，也不把无效观测变成有效工位时间。
export function createTimelinePlayback(){
  let epoch=0,active=false,wanted=false,waiting=false,mode='accurate',through=-1,ended=false,count=0;
  function reset(){epoch++;active=false;wanted=false;waiting=false;through=-1;ended=false;count=0;return epoch;}
  function start(nextMode='accurate'){reset();active=true;wanted=true;mode=nextMode==='preview'?'preview':'accurate';return epoch;}
  function setMode(value){mode=value==='preview'?'preview':'accurate';}
  function intent(value){wanted=value===true;if(!wanted){epoch++;waiting=false;}}
  function progress(value){
    if(Number.isFinite(value?.through)&&value.through>=through)through=value.through;
    if(Number.isSafeInteger(value?.acceptedCount)&&value.acceptedCount>=count)count=value.acceptedCount;
    if(value?.ended===true)ended=true;
  }
  function decide(time,paused,displayReady=true){
    if(!active||!wanted)return {action:'none',waiting:false,epoch};
    // 已完成末尾采样后的不足一秒尾段允许观看，仍由原观测规则标记未覆盖，而非补造观测。
    const margin=waiting ? .8 : .08;
    const available=mode==='preview'||(displayReady&&((count>0&&ended)||(count>=2&&through-time>=margin)));
    if(!available){waiting=true;return {action:paused?'none':'pause',waiting:true,epoch};}
    waiting=false;return {action:paused?'play':'none',waiting:false,epoch};
  }
  const current=lease=>active&&wanted&&lease===epoch;
  return {reset,start,setMode,intent,progress,decide,current,get waiting(){return waiting;},get wanted(){return wanted;},diagnostics:()=>({active,wanted,waiting,mode,through,count,ended,epoch})};
}
