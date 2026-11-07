<template>
 <section class="public-trial" data-testid="public-trial">
  <header><div><h1>视觉引擎</h1><p>公开试用 · 实际服务器候选识别</p></div><button @click="emit('login')">登录进入工作台</button></header>
  <div class="trial-toolbar">
   <button :disabled="loading||!examples.length" @click="experienceExample">体验示例监控</button>
   <select v-model="selected" aria-label="公开示例" @change="changeSource"><option value="camera">手机 / 电脑摄像头</option><option v-for="item in examples" :key="item.id" :value="item.id">{{item.name}}</option></select>
   <button :disabled="loading||running" @click="start">{{loading?'正在连接…':'开始试用'}}</button><button :disabled="!running" @click="pause">暂停</button><button @click="stop">关闭</button><button @click="bootstrap" :disabled="loading||running">重新连接</button>
  </div>
  <p class="trial-message" role="status">{{error||message}}</p>
  <div class="trial-workspace">
   <div class="trial-video"><video ref="video" crossorigin="anonymous" playsinline muted controls preload="metadata" @error="mediaError"/><span>{{selected==='camera'?'摄像头画面':'公开示例播放'}} · {{running?'采样中':'已暂停'}}</span></div>
   <div class="trial-result"><div class="result-title"><strong>原帧识别结果</strong><span>{{resultTime===null?'尚无有效观测':`原时刻 ${resultTime.toFixed(2)} 秒`}}</span></div><canvas ref="snapshot"/><div class="trial-metrics"><span>人员 <b>{{result?.valid?result.people.length:'未知'}}</b></span><span>安全帽 <b>{{helmetText}}</b></span><span>手机使用 <b>{{phoneText}}</b></span></div><p>{{result?'候选仅对应左侧采样的这张原帧，不作为当前画面或正式违规结论。':'未识别、未配置和未看清均保持未知。'}}</p></div>
  </div>
  <footer>无需登录可体验公开示例和摄像头。最多 640 像素、串行且至少间隔 2 秒；每次短试用最多 30 帧、1 次有独立手机证据的模型复核。上传、私有录像、人员与图库请登录。尚未完成现场准确率验收。</footer>
 </section>
</template>
<script setup lang="ts">
import {computed,nextTick,onMounted,onUnmounted,ref} from 'vue'
import type {MicroiContext} from '../microi'
import {createPublicTrialApi,safeTrialExample,trialFrameMatches,publicTrialImageSha256} from '../public-trial-client.js'
const props=defineProps<{context:MicroiContext}>(),emit=defineEmits<{login:[]}>()
const api=createPublicTrialApi({apiBase:props.context.apiBase,tenant:props.context.osClient})
const examples=ref<any[]>([]),selected=ref('camera'),video=ref<HTMLVideoElement|null>(null),snapshot=ref<HTMLCanvasElement|null>(null)
const loading=ref(false),running=ref(false),error=ref(''),message=ref('正在读取公开试用能力…'),result=ref<any>(null),resultTime=ref<number|null>(null)
let generation=0,disposed=false,stream:MediaStream|null=null,ticket='',session='',source='',sequence=0,job='',controller:AbortController|null=null,timer=0
const helmetText=computed(()=>{const people=result.value?.people||[],known=people.filter((p:any)=>['Helmet','NoHelmet'].includes(p.helmetCandidate?.state));return known.length?known.some((p:any)=>p.helmetCandidate.state==='NoHelmet')?'疑似未戴':'疑似已戴':'未知'})
const phoneText=computed(()=>{const people=result.value?.people||[];return people.some((p:any)=>p.phoneUse===true)?'疑似使用':people.some((p:any)=>p.phoneUse===false)?'本原帧未发现':'未知'})
const requestId=()=>crypto.randomUUID().replace(/-/g,'')
function clearResult(){result.value=null;resultTime.value=null;const canvas=snapshot.value;if(canvas)canvas.getContext('2d')?.clearRect(0,0,canvas.width,canvas.height)}
async function bootstrap(){loading.value=true;error.value='';try{const data=await api('Bootstrap');if(disposed)return;examples.value=(data.examples||[]).map(safeTrialExample).filter(Boolean);message.value=data.capabilities?.personLocationsReady?'公开试用已连接；选择示例或显式开启摄像头。':'人员模型尚未就绪，本次结果保持未知。'}catch(e){if(!disposed)error.value=e instanceof Error?e.message:'公开试用暂不可用'}finally{loading.value=false}}
function releaseCamera(){const owned=stream;stream=null;owned?.getTracks().forEach(track=>track.stop());if(video.value?.srcObject)video.value.srcObject=null}
function cancelOwned(close=false){const oldTicket=ticket,oldJob=job;job='';if(close){ticket='';session='';source='';sequence=0}if(oldTicket)void api(close?'Close':'Cancel',close?{Ticket:oldTicket}:{Ticket:oldTicket,JobId:oldJob}).catch(()=>{});}
function halt(close:boolean){const pending=!!controller;generation++;loading.value=false;running.value=false;controller?.abort();controller=null;clearTimeout(timer);video.value?.pause();if(close||pending&&!job)cancelOwned(true);else if(job)cancelOwned();clearResult()}
function pause(){halt(false);message.value='已暂停采样，原生作业取消后仍需排空；恢复时继续采集新原帧。'}
function stop(){halt(true);releaseCamera();message.value='已关闭采样和摄像头。'}
function changeSource(){stop();const element=video.value;if(!element)return;element.removeAttribute('src');const example=examples.value.find(item=>item.id===selected.value);if(example)element.src=example.url;element.load()}
async function experienceExample(){const example=examples.value[0];if(!example||loading.value)return;selected.value=example.id;changeSource();await nextTick();await start()}
function mediaError(){if(!disposed){error.value='视频播放未完成，请重试或选择其它公开示例。';pause()}}
async function start(){
 if(loading.value||running.value||disposed)return
 const op=++generation;loading.value=true;error.value='';clearResult()
 try{
  const element=video.value;if(!element)throw Error('视频组件尚未就绪')
  if(selected.value==='camera'&&!stream){const opened=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:640},height:{ideal:360},frameRate:{ideal:15,max:15}},audio:false});if(op!==generation||disposed){opened.getTracks().forEach(track=>track.stop());return}stream=opened;element.removeAttribute('src');element.srcObject=opened}
  if(selected.value!=='camera'&&!element.src){const example=examples.value.find(item=>item.id===selected.value);if(!example)throw Error('请先选择公开示例');element.src=example.url}
  await element.play();if(op!==generation||disposed)return
  if(!ticket){const opened=await api('Open',{SourceKind:selected.value==='camera'?'Camera':'Example',...(selected.value==='camera'?{}:{ExampleId:selected.value})});if(op!==generation||disposed){void api('Close',{Ticket:opened.ticket}).catch(()=>{});return}ticket=opened.ticket;session=opened.session;source=opened.source;sequence=0}
  running.value=true;message.value='已连接实际识别服务，正在采集原帧。';void sample(op)
 }catch(e){if(op===generation&&!disposed){error.value=e instanceof Error?e.message:'摄像头或试用服务连接失败';releaseCamera()}}finally{if(op===generation)loading.value=false}
}
async function delay(ms:number,signal:AbortSignal){await new Promise<void>((resolve,reject)=>{const cancel=()=>{clearTimeout(id);reject(new DOMException('已取消','AbortError'))};const id=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve()},ms);signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel()})}
async function sample(op:number){
 if(op!==generation||!running.value||disposed)return
 const element=video.value;if(!element||element.readyState<2||!element.videoWidth){timer=window.setTimeout(()=>void sample(op),500);return}
 const abort=new AbortController();controller=abort;const captured=element.currentTime,number=++sequence,binding={session,source,sequence:number,time:captured,imageSha256:''}
 try{
  const scale=Math.min(1,640/Math.max(element.videoWidth,element.videoHeight)),canvas=document.createElement('canvas');canvas.width=Math.max(16,Math.round(element.videoWidth*scale));canvas.height=Math.max(16,Math.round(element.videoHeight*scale));canvas.getContext('2d')!.drawImage(element,0,0,canvas.width,canvas.height)
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('原帧编码失败')),'image/jpeg',.78));if(blob.size>524288)throw Error('当前原帧超出试用大小限制')
  const image=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]||'');reader.onerror=()=>reject(Error('原帧读取失败'));reader.readAsDataURL(blob)})
  binding.imageSha256=await publicTrialImageSha256(image)
  if(op!==generation||disposed)return
  const queued=await api('Frame',{Ticket:ticket,Image:image,Time:captured,Sequence:number,RequestId:requestId()},abort.signal);if(op!==generation||disposed)return;job=queued.id;message.value=`正在识别原时刻 ${captured.toFixed(2)} 秒，未知不是正常。`
  let value=queued;const deadline=performance.now()+125000
  while(['Queued','Running'].includes(value.status)&&performance.now()<deadline){await delay(1100,abort.signal);value=await api('Read',{Ticket:ticket,JobId:job},abort.signal)}
  if(op!==generation||disposed)return
  if(value.status!=='Completed')throw Error(value.status==='Running'?'原帧识别等待超时':`本原帧未完成识别 (${value.status})`)
  if(!trialFrameMatches(value,binding))throw Error('原帧结果来源不匹配')
  const bitmap=await createImageBitmap(blob);try{if(op!==generation||disposed)return;const output=snapshot.value;if(!output)return;output.width=canvas.width;output.height=canvas.height;const ctx=output.getContext('2d')!;ctx.drawImage(bitmap,0,0);ctx.strokeStyle='#44d8ad';ctx.lineWidth=2;for(const person of value.result?.people||[]){const box=person.box;ctx.strokeRect(box.x*output.width,box.y*output.height,box.w*output.width,box.h*output.height)}}finally{bitmap.close()}
  result.value=value.result;resultTime.value=captured;job='';message.value='已显示真实原帧候选；直播或视频的其它时刻仍为未知。'
 }catch(e){if(op===generation&&!disposed&&(e as Error)?.name!=='AbortError'){clearResult();error.value=e instanceof Error?e.message:'原帧识别未完成';pause();return}}
 finally{if(controller===abort)controller=null}
 if(op===generation&&running.value&&!disposed)timer=window.setTimeout(()=>void sample(op),2000)
}
function hidden(){if(document.hidden)stop()}
onMounted(()=>{void bootstrap();document.addEventListener('visibilitychange',hidden)})
onUnmounted(()=>{disposed=true;stop();document.removeEventListener('visibilitychange',hidden)})
</script>
<style scoped>
.public-trial{display:flex;flex-direction:column;gap:10px;flex:1;min-height:0;color:var(--mci-vision-ink,#e8f3f3);padding:12px}.public-trial header,.trial-toolbar,.result-title,.trial-metrics{display:flex;align-items:center;justify-content:space-between;gap:10px}.public-trial h1{margin:0;font-size:22px}.public-trial p{margin:4px 0;font-size:12px}.public-trial button,.public-trial select{min-height:44px;border:1px solid var(--mci-vision-line,#29424a);border-radius:8px;color:inherit;background:var(--mci-vision-panel,#102831);padding:8px 12px}.public-trial button{cursor:pointer}.public-trial button:disabled{opacity:.5;cursor:default}.trial-toolbar{flex-wrap:wrap;justify-content:flex-start}.trial-toolbar select{flex:1;min-width:160px}.trial-message{min-height:20px;color:var(--mci-vision-accent,#44d8ad)}.trial-workspace{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:12px;flex:1;min-height:0}.trial-video,.trial-result{display:flex;position:relative;flex-direction:column;gap:8px;min-height:0;min-width:0;border:1px solid var(--mci-vision-line,#29424a);border-radius:10px;padding:10px;overflow:hidden}.trial-video video{width:100%;height:100%;min-height:120px;object-fit:contain;background:#071217}.trial-result canvas{width:100%;height:100%;min-height:100px;object-fit:contain;background:#071217}.trial-video>span,.result-title>span{font-size:11px}.trial-metrics{flex-wrap:wrap;font-size:12px}.trial-metrics b{margin-left:8px}.public-trial footer{font-size:11px;line-height:1.5;color:var(--mci-vision-muted,#a5c0c5)}@media(max-width:700px){.public-trial{gap:6px;padding:8px}.public-trial header{gap:4px}.public-trial h1{font-size:18px}.trial-workspace{grid-template-columns:1fr;grid-template-rows:minmax(120px,1fr) minmax(140px,1fr);gap:6px}.trial-result{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.result-title{grid-column:1/-1}.trial-result canvas{grid-row:2/4}.trial-metrics{align-content:center;gap:6px}.trial-result>p{font-size:10px}.public-trial footer{font-size:10px}.public-trial button,.public-trial select{padding:5px 8px;font-size:12px}}@media(max-height:520px) and (orientation:landscape){.public-trial{gap:4px}.trial-workspace{grid-template-columns:1.2fr 1fr;grid-template-rows:1fr}.public-trial footer{font-size:9px}}
</style>
