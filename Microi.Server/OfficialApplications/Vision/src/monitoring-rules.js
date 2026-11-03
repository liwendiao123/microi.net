// 工位统计只累计连续、有效的媒体时间；暂停、跳播和采集故障不制造离岗事实。
export function withDefaultMonitoringRules(input={}){
  const defaults={graceSeconds:3,confirmSeconds:1,maxGapSeconds:5,monitorHelmet:true,monitorPhotography:true,...input}
  if(!defaults.zones?.length)defaults.zones=[{id:'whole-frame',name:'全画面工位',kind:'Workstation',automatic:true,points:[{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}]}]
  return validateRules(defaults)
}
export function validateRules(input) {
  // 不先JSON序列化数值；NaN/Infinity会被序列化成null并错误落入默认值。
  const rules = { ...(input || {}), zones: (input?.zones || []).map(z => ({...z, points:z.points?.map(p=>({...p}))})) };
  rules.graceSeconds = bounded(rules.graceSeconds ?? 3, 0, 120);
  rules.maxGapSeconds = bounded(rules.maxGapSeconds ?? 3, 0.1, 30);
  rules.confirmSeconds = bounded(rules.confirmSeconds ?? 1, 0, 30);
  if(rules.recordedAt && (!/(Z|[+-]\d{2}:\d{2})$/.test(rules.recordedAt)||!Number.isFinite(Date.parse(rules.recordedAt))))throw Error('录像开始时间需要有效的明确时区');
  rules.zones = rules.zones || [];
  if (!Array.isArray(rules.zones) || rules.zones.length > 32) throw Error('区域最多32个');
  const keys = new Set();
  for (const zone of rules.zones) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(zone.id) || keys.has(zone.id)) throw Error('区域编号无效或重复');
    keys.add(zone.id);
    zone.name = String(zone.name || zone.id).slice(0, 60);
    if(zone.personId && !/^[A-Za-z0-9_-]{1,80}$/.test(zone.personId))throw Error('工位绑定人员编号无效');
    if (!['Workstation', 'Restricted', 'NoPhotography', 'Helmet'].includes(zone.kind)) throw Error('区域类型无效');
    if (!Array.isArray(zone.points) || zone.points.length < 3 || zone.points.length > 24) throw Error('区域需要3至24个点');
    zone.points.forEach(p => { bounded(p.x, 0, 1); bounded(p.y, 0, 1); });
    const area = zone.points.reduce((v,p,i) => { const q=zone.points[(i+1)%zone.points.length]; return v+p.x*q.y-q.x*p.y; }, 0);
    if (Math.abs(area) < 0.0002) throw Error('区域面积过小');
  }
  return rules;
}

function bounded(v, min, max) { if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw Error('参数超出有效范围'); return v; }

// 边界点归入区域，避免同一脚点因浮点误差在边缘反复进入/离开。
export function contains(points, x, y) {
  let inside = false;
  for (let i=0,j=points.length-1;i<points.length;j=i++) {
    const a=points[i],b=points[j],cross=(x-a.x)*(b.y-a.y)-(y-a.y)*(b.x-a.x);
    if(Math.abs(cross)<1e-8 && x>=Math.min(a.x,b.x)-1e-8 && x<=Math.max(a.x,b.x)+1e-8 && y>=Math.min(a.y,b.y)-1e-8 && y<=Math.max(a.y,b.y)+1e-8) return true;
    if((a.y>y)!==(b.y>y) && x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x) inside=!inside;
  }
  return inside;
}

export function iou(a,b) {
  const w=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x));
  const h=Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
  const inter=w*h;return inter/Math.max(1e-12,a.w*a.h+b.w*b.h-inter);
}

export function initialState() { return { revision:0, lastTime:null, lastSequence:-1, nextTrack:1, tracks:[], zones:{}, events:[], observedSeconds:0, unknownSeconds:0, originTime:null }; }

// 高分检测先关联、低分框只延续已有轨迹；匿名轨迹不被解释为员工身份。
function trackPeople(state, detections, time) {
  const tracks=state.tracks.filter(t=>time>=t.time && time-t.time<=3);
  const used=new Set(),people=[];
  for(const d of detections.filter(x=>x.label==='person' && x.score>=0.12).sort((a,b)=>b.score-a.score)) {
    if(!d.box || !['x','y','w','h'].every(k=>Number.isFinite(d.box[k]))) continue;
    let best=null,bestScore=0.18;
    for(const t of tracks) { if(used.has(t.id)) continue;const score=iou(d.box,t.box);if(score>bestScore){best=t;bestScore=score;} }
    if(!best && d.score<0.35) continue;
    const p={...d,id:best?.id||`T${state.nextTrack++}`,time};
    if(d.subjectId && d.identityQuality==='Qualified')p.identityTime=time;
    else if(d.identityQuality!=='QualifiedUnmatched' && best?.subjectId && time-best.identityTime<=5){p.subjectId=best.subjectId;p.subjectName=best.subjectName;p.identityQuality='Qualified';p.identityTime=best.identityTime;}
    used.add(p.id);people.push(p);
  }
  state.tracks=people.map(p=>({id:p.id,box:p.box,time,...(p.subjectId?{subjectId:p.subjectId,subjectName:p.subjectName||null,identityTime:p.identityTime}:{})}));
  return people;
}

export function accessDecision(person, grants, zoneId, timeMs) {
  if(person.identityQuality==='QualifiedUnmatched')return 'Unregistered';
  if(!person.subjectId || person.identityQuality !== 'Qualified') return 'Unknown';
  const valid=(grants||[]).some(g=>g.subjectId===person.subjectId && g.enabled===true && ['Employee','Invitation'].includes(g.kind) && (!g.zoneIds?.length || g.zoneIds.includes(zoneId)) && Number.isFinite(g.from) && Number.isFinite(g.until) && g.from<=timeMs && timeMs<g.until);
  return valid?'Authorized':'Unauthorized';
}

function finishAbsence(z, time, interrupted) {
  if(z.awayStart!==null) { z.completedAbsenceCount=(z.completedAbsenceCount??z.absences.length)+1;z.absences.push({start:z.awayStart,end:time,duration:Math.max(0,time-z.awayStart),interrupted});z.absences=z.absences.slice(-500);z.awayStart=null; }
}

export function stepMonitoring(previous, frame, rulesInput, grants=[]) {
  const rules=validateRules(rulesInput),state=JSON.parse(JSON.stringify(previous||initialState()));
  bounded(frame.time,0,1e9);bounded(frame.sequence,0,2147483647);
  if(frame.sequence<=state.lastSequence) return {state,result:state.lastResult||null,duplicate:true};
  const rawDelta=state.lastTime===null?0:frame.time-state.lastTime;
  const discontinuity=frame.discontinuity===true || rawDelta<0 || rawDelta>rules.maxGapSeconds || frame.valid===false || state.lastValid===false;
  const delta=discontinuity?0:rawDelta;
  if(typeof frame.videoDuration==='number'&&Number.isFinite(frame.videoDuration)&&frame.videoDuration>0)state.videoDuration=frame.videoDuration;
  if(delta>0){
    const spans=[...(state.observationIntervals||[]),[state.lastTime,frame.time]].sort((a,b)=>a[0]-b[0]),merged=[];
    for(const span of spans){const last=merged[merged.length-1];if(last&&span[0]<=last[1])last[1]=Math.max(last[1],span[1]);else merged.push(span);}
    state.observationIntervals=merged.slice(0,2000);
  }
  if(state.originTime===null)state.originTime=frame.time;
  if(rawDelta>0) { if(discontinuity) state.unknownSeconds+=rawDelta;else state.observedSeconds+=delta; }
  if(discontinuity) { state.tracks=[]; for(const z of Object.values(state.zones)) { finishAbsence(z,state.lastTime ?? frame.time,true);z.current=null;z.candidate=null;z.candidateSince=null;z.seenPresent=false; } }
  const people=frame.valid===false?[]:trackPeople(state,frame.detections||[],frame.time);
  const zones=[];
  for(const rule of rules.zones) {
    const z=state.zones[rule.id] || (state.zones[rule.id]={current:null,candidate:null,candidateSince:null,presentSeconds:0,awaySeconds:0,unknownSeconds:0,seenPresent:false,awayStart:null,absences:[]});
    // 单独的人脸只证明画面有人，不能把脸框下缘假作脚点来确定指定工位。
    const spatialUncertain=!rule.automatic&&people.some(p=>p.evidenceKind==='face');
    const members=people.filter(p=>(p.evidenceKind!=='face'||rule.automatic)&&contains(rule.points,p.box.x+p.box.w/2,p.box.y+p.box.h*0.95));
    const identityUncertain=rule.personId && members.some(p=>!p.subjectId || p.identityQuality!=='Qualified');
    const eligible=rule.personId?members.filter(p=>p.subjectId===rule.personId):members;
    const observed=frame.valid===false||identityUncertain||(!eligible.length&&spatialUncertain)?null:eligible.length>0;
    // 只对本次有连续观测证据的前一区间积分；过渡期在宽限结束后回溯到候选起点。
    if(delta>0 && z.current!==null && observed!==null) { if(z.current)z.presentSeconds+=delta;else z.awaySeconds+=delta; } else if(rawDelta>0)z.unknownSeconds+=rawDelta;
    // 身份不明不是员工离岗；关闭已知区间，恢复后重新确认，不能跨未知时间拼接一次离岗。
    if(observed===null){finishAbsence(z,state.lastTime ?? frame.time,true);z.current=null;z.candidate=null;z.candidateSince=null;z.seenPresent=false;}
    else if(z.current===observed){z.candidate=null;z.candidateSince=null;}
    else {
      if(z.candidate!==observed){z.candidate=observed;z.candidateSince=frame.time;}
      const wait=observed?rules.confirmSeconds:rules.graceSeconds;
      if(frame.time-z.candidateSince>=wait) {
        const started=z.candidateSince;
        if(z.current===true && !observed){z.presentSeconds=Math.max(0,z.presentSeconds-(frame.time-started));z.awaySeconds+=frame.time-started;}
        if(z.current===false && observed){z.awaySeconds=Math.max(0,z.awaySeconds-(frame.time-started));z.presentSeconds+=frame.time-started;}
        if(observed){finishAbsence(z,started,false);z.seenPresent=true;}
        else if(z.seenPresent && rule.kind==='Workstation') z.awayStart=started;
        z.current=observed;z.candidate=null;z.candidateSince=null;
      }
    }
    const events=[];
    for(const person of members) {
      // 历史录像按录像开始时间核验当时的邀请；签名新鲜度仍由独立wallTimeMs校验。
      // 历史录像缺少发生时间时仍可巡检，但访客时段授权只能待核验，不能套用观看时刻。
      const access=rules.historicalVideo&&!rules.recordedAt?'Unknown':accessDecision(person,grants,rule.id,rules.recordedAt?Date.parse(rules.recordedAt)+frame.time*1000:frame.wallTimeMs||0);
      if(rule.kind==='Restricted' && access!=='Authorized')events.push({kind:access==='Unauthorized'?'UnauthorizedEntry':access==='Unregistered'?'UnregisteredEntry':'IdentityUnknown',personId:person.id});
      if(person.phoneUse===true && person.behaviorScore>=0.8)events.push({kind:'PhoneUse',personId:person.id});
      const primaryStation=rules.zones.find(z=>z.kind==='Workstation')?.id===rule.id;
      if((rule.kind==='Helmet'||primaryStation&&rules.monitorHelmet&&!rules.zones.some(z=>z.kind==='Helmet')) && person.helmet===false && person.behaviorScore>=0.8)events.push({kind:'NoHelmet',personId:person.id});
      if((rule.kind==='NoPhotography'||primaryStation&&rules.monitorPhotography&&!rules.zones.some(z=>z.kind==='NoPhotography')) && person.photographing===true && person.behaviorScore>=0.8)events.push({kind:'PossiblePhotography',personId:person.id});
    }
    for(const e of events) {
      const key=`${rule.id}:${e.kind}:${e.personId}`;
      if(!state.events.some(p=>p.key===key && frame.time-p.time<10))state.events.push({...e,key,zoneId:rule.id,zoneName:rule.name,time:frame.time,reviewRequired:true});
    }
    const known=z.presentSeconds+z.awaySeconds;
    zones.push({id:rule.id,name:rule.name,kind:rule.kind,personId:rule.personId||null,metricKind:rule.personId?'EmployeeAttendance':'StationOccupancy',count:members.length,status:z.current===null?'Unknown':z.current?'Present':'Absent',presentSeconds:z.presentSeconds,awaySeconds:z.awaySeconds,unknownSeconds:z.unknownSeconds,attendance:known>0?z.presentSeconds/known:null,absenceCount:(z.completedAbsenceCount??z.absences.length)+(z.awayStart!==null?1:0),absences:z.absences,openAbsence:z.awayStart===null?null:{start:z.awayStart,end:null,duration:frame.time-z.awayStart},events});
  }
  state.events=state.events.slice(-1000);state.lastTime=frame.time;state.lastSequence=frame.sequence;state.lastValid=frame.valid!==false;state.revision++;
  const uniqueObservedSeconds=(state.observationIntervals||[]).reduce((sum,s)=>sum+s[1]-s[0],0);
  const result={time:frame.time,sequence:frame.sequence,people,zones,events:state.events,observedSeconds:state.observedSeconds,unknownSeconds:state.unknownSeconds,videoDuration:state.videoDuration||null,sourceCoverage:state.videoDuration?Math.min(1,uniqueObservedSeconds/state.videoDuration):null,coverage:state.observedSeconds+state.unknownSeconds>0?state.observedSeconds/(state.observedSeconds+state.unknownSeconds):null};
  state.lastResult=result;return {state,result,duplicate:false};
}
