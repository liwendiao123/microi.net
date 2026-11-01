import {iou} from './monitoring-rules.js';

export function projectTrustedPeople(result,local,time,online,valid=true) {
  if(!online||!valid||!result||Math.abs(time-result.time)>=2.5)return null;
  const used=new Set();
  return result.people.map(person=>{
    const matched=local?.people?.find(p=>!used.has(p.id)&&Math.abs(time-local.time)<.5&&iou(p.box,person.box)>.35);
    if(matched)used.add(matched.id);
    return matched?{...person,box:matched.box}:person;
  });
}

// 小模型分数不是正确率。只有连续命中同一目标才公开人员框，漏帧不外推“幽灵人员”。
export function createPersonConfirmation() {
  let candidates=[],lastTime=null;
  return {
    reset(){candidates=[];lastTime=null;},
    step(detections,time,{camera=false,valid=true}={}) {
      if(!valid||lastTime!==null&&(time<=lastTime||time-lastTime>1.2))candidates=[];
      lastTime=time;if(!valid)return {detections:[],pending:false};
      const used=new Set(),next=[],confirmed=[];
      for(const d of detections.filter(d=>d.label==='person').sort((a,b)=>b.score-a.score)) {
        const b=d.box;
        if(!b||![b.x,b.y,b.w,b.h,d.score].every(Number.isFinite)||b.w<=0||b.h<=0)continue;
        let prior=null,best=.3;
        for(const c of candidates){if(used.has(c))continue;const overlap=iou(b,c.box);if(overlap>best){prior=c;best=overlap;}}
        // 低分只允许短暂关联已确认框；不能靠反复低分把物品“养成”人员轨迹。
        const threshold=prior?.confirmed ? .5 : camera ? .6 : .5;
        if(d.score<threshold)continue;
        if(prior)used.add(prior);
        const hits=(prior?.hits||0)+1,first=prior?.first??time;
        const accepted=prior?.confirmed||hits>=3&&time-first>=.24;
        next.push({box:b,first,hits,confirmed:accepted});
        if(accepted)confirmed.push(d);
      }
      candidates=next;
      return {detections:[...confirmed,...detections.filter(d=>d.label==='cell phone'&&d.score>=.6)],pending:next.some(c=>!c.confirmed)&&!confirmed.length};
    }
  };
}
