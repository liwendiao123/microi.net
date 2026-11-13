// 只平滑可信跟随投影的显示位置。短期校正不生成目标、不改变签名原框/人数/PTS，也不续期失联目标。
export const BOX_CORRECTION_SECONDS=.12;
const MAX_RENDER_GAP_SECONDS=.25,MAX_RENDER_GAP_MS=250;
const copy=box=>({x:box.x,y:box.y,w:box.w,h:box.h});
const bounded=box=>{
 const w=Math.min(1,Math.max(0,box.w)),h=Math.min(1,Math.max(0,box.h));
 return {x:Math.max(0,Math.min(1-w,box.x)),y:Math.max(0,Math.min(1-h,box.y)),w,h};
};
function continuous(a,b){
 // 同ID的大幅跳变或面积突变也可能是重关联；立即到新位置，不能画出跨人的飞框。
 const distance=Math.hypot(a.x+a.w/2-b.x-b.w/2,a.y+a.h/2-b.y-b.h/2);
 return a.w>0&&a.h>0&&b.w>0&&b.h>0&&b.w/a.w>=.5&&b.w/a.w<=2&&b.h/a.h>=.5&&b.h/a.h<=2
  &&distance<=Math.min(.15,Math.max(.04,Math.hypot(a.w,a.h,b.w,b.h)*.5));
}
export function createBoxMotion(){
 let scope='',revision=null,lastTime=null,lastAt=null;
 const rows=new Map();
 function clear(){rows.clear();scope='';revision=null;lastTime=lastAt=null;}
 return {
  clear,
  offer(packet){
   const nextScope=packet.session+':'+packet.source+':'+packet.generation;
   if(packet.reset||!packet.valid||scope!==nextScope)clear();
   scope=nextScope;revision=packet.sequence;
   const live=new Set(['people','faces'].flatMap(kind=>packet[kind].map(row=>kind+':'+row.id)));
   for(const key of rows.keys())if(!live.has(key))rows.delete(key);
  },
  sample(groups,{time,at,reducedMotion=false}){
   // 媒体倒退/长跳和后台RAF长停顿从新位置开始；暂停时媒体时钟不推进，不补播旧过渡。
   if(reducedMotion||lastTime!==null&&(time<lastTime||time-lastTime>MAX_RENDER_GAP_SECONDS||at<lastAt||at-lastAt>MAX_RENDER_GAP_MS))rows.clear();
   lastTime=time;lastAt=at;
   const result={};
   for(const kind of ['people','faces']){
    result[kind]=groups[kind].map(row=>{
     const key=kind+':'+row.id,target=row.displayBox,previous=rows.get(key);
     let motion=previous;
     if(!previous||reducedMotion||!continuous(previous.target,target))motion={revision,startedAt:time,offset:{x:0,y:0,w:0,h:0}};
     else if(previous.revision!==revision){
      motion={revision,startedAt:time,offset:{x:previous.display.x-target.x,y:previous.display.y-target.y,w:previous.display.w-target.w,h:previous.display.h-target.h}};
     }
     const elapsed=Math.max(0,time-motion.startedAt),remaining=Math.max(0,1-elapsed/BOX_CORRECTION_SECONDS)**3;
     const display=bounded({x:target.x+motion.offset.x*remaining,y:target.y+motion.offset.y*remaining,w:target.w+motion.offset.w*remaining,h:target.h+motion.offset.h*remaining});
     rows.set(key,{...motion,target:copy(target),display});
     return {...row,displayBox:display};
    });
   }
   return result;
  }
 };
}
