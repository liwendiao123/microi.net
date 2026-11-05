// 安全帽只接收固定服务端候选；不在浏览器推理，也不把候选写入正式统计。
export const HELMET_PROTOCOL='VisionHelmetCandidates/1';
export const HELMET_PROFILE='damoyolo-safetyhelmet-person-head-roi-v1';
export const HELMET_MODEL_SHA='ff2a83c668d520ca0fbd4d7cb420cfdfaf42f8fc8e6e4a33efd0146754f5d4f6';
export const HELMET_SOURCE_MAX_MS=2000,HELMET_RESULT_MAX_MS=4000;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const finite=(v,min=0,max=Infinity)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const hex=(v,n=64)=>typeof v==='string'&&new RegExp(`^[a-f0-9]{${n}}$`).test(v);
const box=b=>exact(b,['x','y','w','h'])&&['x','y','w','h'].every(k=>finite(b[k],0,1))&&b.w>0&&b.h>0&&b.x+b.w<=1.000001&&b.y+b.h<=1.000001;
const text=v=>typeof v==='string'&&v.length<=160;
const sameBox=(a,b)=>box(a)&&box(b)&&['x','y','w','h'].every(k=>Math.abs(a[k]-b[k])<=1e-7);
const intersection=(a,b)=>Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
const fail=()=>{throw Error('安全帽候选原帧绑定无效');};
async function sha(text){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(v=>v.toString(16).padStart(2,'0')).join('');}
const same=(a,b)=>a===b||!!a&&!!b&&typeof a==='object'&&typeof b==='object'&&Array.isArray(a)===Array.isArray(b)&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(key=>Object.hasOwn(b,key)&&same(a[key],b[key]));

export function supportsHelmetCandidate(caps){
 return caps?.helmetCandidateReady===true&&caps.helmetCandidateProtocol===HELMET_PROTOCOL&&caps.helmetCandidateProfile===HELMET_PROFILE&&caps.helmetCandidateModelSha256===HELMET_MODEL_SHA&&caps.helmetCandidateAccuracyValidated===false&&caps.helmetCandidateMode==='candidate'&&caps.helmetCandidateMaxSourceAgeMs===HELMET_SOURCE_MAX_MS&&caps.helmetCandidateMaxResultAgeMs===HELMET_RESULT_MAX_MS;
}

function parentBinding(parent){
 const file=parent?.action==='DisplayFileFrame';
 return {pixelSha256:file?parent.sourcePixelSha256:parent?.pixelSha256,width:file?parent.nativeWidth:parent?.width,height:file?parent.nativeHeight:parent?.height,time:file?parent.actualTime:parent?.time,pts:file?parent.pts:null,timeBase:file?parent.timeBase:null};
}
function eligible(head,person){
 const h=head.box,b=person.box,cx=h.x+h.w/2,cy=h.y+h.h/2;
 const area=intersection(h,b);
 return cx>=b.x-1e-7&&cx<=b.x+b.w+1e-7&&cy>=b.y-1e-7&&cy<=b.y+b.h*.4+1e-7&&area/(h.w*h.h)>=.8-1e-7;
}

/** 严格重建同原图候选；缺头、冲突或非唯一人员关联只能是 Unknown。 */
export function validateHelmetCandidate(value,parent){
 if(!exact(value,['protocol','profile','modelSha256','status','reason','binding','headCandidates','people','phone','photo','displayOnly','accuracyValidated'])||value.protocol!==HELMET_PROTOCOL||value.profile!==HELMET_PROFILE||value.modelSha256!==HELMET_MODEL_SHA||!['Candidate','Unknown'].includes(value.status)||!text(value.reason)||value.phone!==null||value.photo!==null||value.displayOnly!==true||value.accuracyValidated!==false)fail();
 const binding=parentBinding(parent);
 if(!exact(value.binding,['pixelSha256','width','height','time','pts','timeBase'])||!hex(binding.pixelSha256)||!Number.isSafeInteger(binding.width)||!Number.isSafeInteger(binding.height)||Math.min(binding.width,binding.height)<16||!finite(binding.time)||!same(value.binding,binding))fail();
 if(!Array.isArray(parent?.people)||parent.people.length>30||parent.people.some(p=>!box(p?.box))||!Array.isArray(value.headCandidates)||value.headCandidates.length>100||!Array.isArray(value.people)||value.people.length!==parent.people.length)fail();
 const heads=value.headCandidates.map(h=>{
  if(!exact(h,['state','box','score'])||!['Helmet','NoHelmet'].includes(h.state)||!box(h.box)||!finite(h.score,0,1)||h.score<=.6)fail();
  return {state:h.state,box:{...h.box},score:h.score};
 });
 const used=new Set();
 const people=value.people.map((p,index)=>{
  const target=parent.people[index],trackId=parent.action==='DisplayFileFrame'?null:target.trackId;
  if(!exact(p,['personIndex','trackId','state','reason','headBox','score'])||p.personIndex!==index||p.trackId!==trackId||!['Helmet','NoHelmet','Unknown'].includes(p.state)||!text(p.reason))fail();
  if(p.state==='Unknown'){
   if(p.headBox!==null||p.score!==null)fail();
   return {personIndex:index,trackId,state:'Unknown',reason:p.reason,headBox:null,score:null};
  }
  if(value.status!=='Candidate'||!box(p.headBox)||!finite(p.score,0,1)||p.score<=.6)fail();
  const candidates=heads.map((h,i)=>({h,i})).filter(({h})=>h.state===p.state&&sameBox(h.box,p.headBox)&&Math.abs(h.score-p.score)<=1e-7);
  if(candidates.length!==1)fail();
  const {h,i}=candidates[0];
  if(used.has(i)||!eligible(h,target)||heads.filter(head=>eligible(head,target)).length!==1||parent.people.filter(person=>eligible(h,person)).length!==1)fail();
  if(heads.some((other,j)=>j!==i&&other.state!==h.state&&intersection(h.box,other.box)>.5*Math.min(h.box.w*h.box.h,other.box.w*other.box.h)))fail();
  used.add(i);return {personIndex:index,trackId,state:p.state,reason:p.reason,headBox:{...p.headBox},score:p.score};
 });
 if(parent.valid!==true&&(heads.length||people.some(p=>p.state!=='Unknown')))fail();
 return {protocol:HELMET_PROTOCOL,profile:HELMET_PROFILE,modelSha256:HELMET_MODEL_SHA,status:value.status,reason:value.reason,binding:{...binding,timeBase:binding.timeBase?{...binding.timeBase}:null},headCandidates:heads,people,phone:null,photo:null,displayOnly:true,accuracyValidated:false};
}

/** HTTPS显示通道只核对独立签名原文结构；浏览器不持有HMAC密钥，不产生正式事实。 */
export async function validateHelmetResponse(result,tracking,{hash=sha,isActive=()=>false,ageMs=()=>Infinity,roundTripMs=()=>Infinity}={}){
 const source=JSON.parse(JSON.stringify(tracking));
 // 手机与节点墙钟不要求同步；真实期限来自同节点签名寿命、原帧本地单调时钟和单飞HTTP。
 const timely=()=>isActive()&&finite(ageMs(),0,6000)&&ageMs()<6000&&finite(roundTripMs(),0,HELMET_RESULT_MAX_MS)&&roundTripMs()<HELMET_RESULT_MAX_MS;
 const keys=['protocol','action','owner','tenant','session','source','generation','sequence','time','frameId','sourceObservationSha256','imageSha256','pixelSha256','width','height','pts','timeBase','wallTimeMs','expiresAtWallMs','nodeVersion','displayOnly','accuracyValidated','helmetCandidate','observation','signature'];
 if(!exact(result,keys)||result.protocol!==HELMET_PROTOCOL||result.action!=='LocateHelmetCandidates'||result.pts!==null||result.timeBase!==null||result.displayOnly!==true||result.accuracyValidated!==false||!hex(result.frameId,32)||!hex(result.sourceObservationSha256)||!finite(result.wallTimeMs)||!finite(result.expiresAtWallMs)||result.expiresAtWallMs<=result.wallTimeMs||result.expiresAtWallMs-result.wallTimeMs>HELMET_RESULT_MAX_MS||typeof result.nodeVersion!=='string'||!result.nodeVersion)fail();
 if(!timely())fail();
 for(const key of ['owner','tenant','session','source','generation','sequence','time','frameId','imageSha256','pixelSha256','width','height'])if(!same(result[key],source[key]))fail();
 if(typeof result.observation!=='string'||result.observation.length>65536||typeof result.signature!=='string'||!/^[A-Za-z0-9+/]{43}=$/.test(result.signature)||typeof source.observation!=='string')fail();
 let observed;try{observed=JSON.parse(result.observation);}catch{fail();}
 const signedKeys=keys.filter(k=>!['observation','signature'].includes(k));
 if(!exact(observed,signedKeys)||signedKeys.some(key=>!same(observed[key],result[key])))fail();
 if(await hash(source.observation)!==observed.sourceObservationSha256)fail();
 if(!timely())fail();
 observed.helmetCandidate=validateHelmetCandidate(observed.helmetCandidate,source);
 return observed;
}

export function helmetMatchesTracking(candidate,frame){
 return !!candidate&&!!frame&&['session','source','generation','sequence','time','frameId','imageSha256','pixelSha256','width','height'].every(key=>same(candidate[key],frame[key]));
}

export function helmetCandidateMetric(candidate){
 const rows=candidate?.people||[],known=rows.filter(p=>['Helmet','NoHelmet'].includes(p.state)&&finite(p.score,0,1)&&p.score>.6),missing=known.filter(p=>p.state==='NoHelmet').length;
 if(!known.length){
  const heads=(candidate?.headCandidates||[]).filter(h=>['Helmet','NoHelmet'].includes(h.state)&&finite(h.score,0,1)&&h.score>.6);
  if(heads.length){const bare=heads.filter(h=>h.state==='NoHelmet').length,hat=heads.length-bare;return {value:'头部候选',detail:`${hat?'疑似戴帽 '+hat+'处':''}${hat&&bare?' / ':''}${bare?'疑似裸头 '+bare+'处':''} · 人员关联待确认`,count:0};}
  const detail={CandidateDeadlineExceeded:'安全帽候选超时 · 本原帧未知',ProviderBusy:'节点忙 · 本原帧安全帽未知',ProviderUnavailable:'安全帽候选服务未就绪',TooManyPeople:'人员过多 · 本原帧安全帽未知',HeadRoiTooLarge:'头部区域超出本次分析范围',PersonTooSmall:'目标过小 · 安全帽细节不足'}[candidate?.reason];
  return {value:'待判断',detail:detail||'本原帧未看清头部或关联不唯一',count:0};
 }
 // 汇总不能借另一类别的最高分替当前结论背书；具体框继续保留它自己的分数。
 return {value:missing?`${missing}人疑似未戴`:'疑似已戴',detail:`已判断${known.length}人 / 待判断${rows.length-known.length}人 · 候选需复核`,count:missing};
}

export function decorateHelmetRows(rows,candidate){
 return rows.map((row,index)=>{
  const p=candidate?.people?.[index];
  return p&&p.state!=='Unknown'?{...row,helmetCandidate:{state:p.state,score:p.score,headBox:{...p.headBox}}}:row;
 });
}

/** 借用跟踪原帧的单槽PPE旁路；完成后最多留小型metadata，JPEG只由六秒lease持有。 */
export function createHelmetReviewer({createRequest,capabilities,enabled=()=>true,onResult=(_value)=>{},onState=(_state)=>{},now=()=>performance.now(),hash=sha}){
 let generation=0,current=null,inflight=null,closed=false;
 function offer(lease){
  if(closed||current||inflight||!enabled()||!supportsHelmetCandidate(capabilities())||!lease?.isActive()||!finite(now()-lease.receivedAt,0,HELMET_SOURCE_MAX_MS)||!finite(now()-lease.capturedAt,0,6000)||now()-lease.capturedAt>=6000)return false;
  const source=lease.tracking;
  if(!source?.observation||!source.signature||!lease.frame?.image)return false;
  const item={lease,source:JSON.parse(JSON.stringify(source)),generation,abort:new AbortController(),result:null};current=item;
  lease.onRelease(()=>{
   item.abort.abort();if(current===item)current=null;
   if(item.generation===generation&&item.result)onResult({...item.result,viewable:false,getImage:()=>null});
  });
  void review(item);return true;
 }
 async function review(item){
  let timer,transport,complete=false;const started=now(),live=()=>!closed&&item.generation===generation&&current===item&&item.lease.isActive();
  try{
   onState({status:'Running',sourceTime:item.source.time});
   const request=createRequest(),image=item.lease.frame?.image;
   if(!image||!live())return;
   transport=Promise.resolve().then(()=>request('/helmet-candidates',{method:'POST',signal:item.abort.signal,body:JSON.stringify({image,trackingObservation:item.source.observation,trackingSignature:item.source.signature})}));
   inflight=transport;
   const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{item.abort.abort();reject(Error('HelmetDeadline'));},Math.max(1,Math.min(HELMET_RESULT_MAX_MS,item.lease.expiresAt-now())));});
   const value=await Promise.race([transport,deadline]);if(!live())return;
   const packet=await validateHelmetResponse(value,item.source,{hash,isActive:live,ageMs:()=>now()-item.lease.capturedAt,roundTripMs:()=>now()-started});
   if(!live())return;
   // 不复制JPEG或另建bitmap；查看原帧通过仍占跟踪槽的lease即时取值。
   item.result={packet,sourceTime:packet.time,viewable:true,getImage:()=>live()?item.lease.frame?.image||null:null};
   onResult(item.result);onState({status:packet.helmetCandidate.status,sourceTime:packet.time});complete=true;
  }catch(error){
   if(live())onState({status:error?.status===429?'Busy':'Unknown',sourceTime:item.source.time});
  }finally{
   clearTimeout(timer);
   if(!complete)item.lease.release('ReviewFinished');
   // AbortSignal可能先于底层settle：不启动第二个PPE HTTP，避免旧请求仍持有原编码图片。
   if(transport)void transport.catch(()=>{}).finally(()=>{if(inflight===transport)inflight=null;});
   if(!complete&&current===item)current=null;
  }
 }
 function cancel(){generation++;const item=current;current=null;item?.lease.release('Cancelled');onResult(null);onState({status:'Idle'});}
 return {offer,cancel,close(){closed=true;cancel();}};
}
