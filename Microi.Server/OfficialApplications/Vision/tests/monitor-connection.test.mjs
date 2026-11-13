import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
const require=createRequire(import.meta.url)
const {parse,compileScript,compileTemplate}=require('vue/compiler-sfc'),ts=require('typescript'),vue=require('vue'),{renderToString}=require('vue/server-renderer')
const filename=new URL('../src/pages/MonitorPage.vue',import.meta.url)
const {descriptor}=parse(fs.readFileSync(filename,'utf8'),{filename:filename.pathname})
const compiled=ts.transpileModule(compileScript(descriptor,{id:'connection-test'}).content,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
const template=compileTemplate({source:descriptor.template.content,filename:filename.pathname,id:'connection-test',compilerOptions:{bindingMetadata:compileScript(descriptor,{id:'connection-test'}).bindings}})
assert.deepEqual(template.errors,[])
const renderModule={exports:{},require:name=>{assert.equal(name,'vue');return vue}}
vm.runInNewContext(ts.transpileModule(template.code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,renderModule)
const actual={}
for(const name of ['monitoring-rules','media-playback','service-state','edge-connection','hls-playback','camera-source','browser-observations','capture-budget','visual-follow','behavior-jobs','edge-origin','session-close','timeline-client','timeline-behavior','timeline-playback','face-locations','person-locations','current-people','current-behavior','server-tracking','file-frame-display','helmet-candidate','public-monitor-controller','public-trial-client','public-bootstrap-recovery','realtime-monitor'])actual[name]=await import('../src/'+name+'.js')
const apiScope={exports:{},Error,require:name=>{if(name==='./edge-origin.js')return actual['edge-origin'];if(name==='./microi')return {};if(name==='./relay-client')return {};throw Error(name)}}
vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/monitor-api.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,apiScope)
const typedApi=apiScope.exports
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();await vue.nextTick()}

test('native File auto-runs formal timeline separately, presents exact JPEG clock, seeks without hidden video and preserves camera path',async()=>{
 const native=actual['file-frame-display'],assetId='1'.repeat(32),sourceSha256='2'.repeat(64),objectId='public-h264',jpeg=Buffer.from([255,216,255,224,0,1,255,217]),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
 const capability={detectorReady:true,timelineReady:true,timelineTransport:'direct',fileFrameDisplayReady:true,fileFrameDisplayTransport:'direct',fileFrameDisplayProtocol:native.FILE_FRAME_PROTOCOL,fileFrameDisplayPipeline:native.FILE_FRAME_PIPELINE,fileFrameDisplayPipelineHash:native.FILE_FRAME_PIPELINE_HASH,fileFrameDisplayModelSha256:native.FILE_FRAME_MODEL_SHA,fileFrameDisplayAccuracyValidated:false};
 let requestId=0,body,rendered=0,closed=0,played=0,postCount=0,p;
 const completed=()=>{
  const frame={protocol:native.FILE_FRAME_PROTOCOL,action:'DisplayFileFrame',owner:'ordinary-user',tenant:'itdos',...body,objectId,sourceSha256,sourceRole:'RegisteredPlaybackNativeFrame',pts:Math.round(body.requestedTime*25),timeBase:{num:1,den:25},actualTime:body.requestedTime,nativeWidth:1920,nativeHeight:1080,displayWidth:640,displayHeight:360,transform:{scaleX:1/3,scaleY:1/3,offsetX:0,offsetY:0},sourcePixelSha256:'3'.repeat(64),displayJpegSha256:hash(jpeg),pipeline:native.FILE_FRAME_PIPELINE,pipelineHash:native.FILE_FRAME_PIPELINE_HASH,model:'yolox-s-coco-0.1.1rc0+native1280-v1',modelSha256:native.FILE_FRAME_MODEL_SHA,nodeVersion:'1.9.9',coverage:'Full',valid:true,faceKnown:true,people:[{box:{x:.2,y:.1,w:.2,h:.8},score:.95}],faces:[{box:{x:.25,y:.15,w:.08,h:.1},score:.99}],faceModel:'opencv-yunet-2023mar+face-location-v1',displayOnly:true,accuracyValidated:false,wallTimeMs:1};
  frame.observation=JSON.stringify(frame);frame.signature='A'.repeat(43)+'=';frame.jpeg=jpeg.toString('base64');
  return {id:'4'.repeat(32),...body,status:'Completed',ephemeral:true,displayOnly:true,accuracyValidated:false,nativeDrained:true,frame};
 };
 p=page({edgeResponse:async(path,options={})=>{
  if(path==='/capabilities')return capability;
  if(path==='/file-frame-jobs'){postCount++;body=JSON.parse(options.body);return {...completed(),frame:null};}
  if(path.startsWith('/file-frame-jobs/'))return options.method==='DELETE'?{...completed(),status:'Cancelled',frame:null}:completed();
  if(path==='/timeline-jobs'){const b=JSON.parse(options.body);return {id:'5'.repeat(32),...b,objectId,sourceSha256,generation:b.generation,status:'Failed',error:'No sealed formal fixture yet'};}
  if(path.startsWith('/timeline-jobs/'))return {};
  throw Error('Unexpected node path '+path);
 },mediaResponse:async(action)=>action==='Describe'?{registered:true,assetId,objectId,sourceSha256,playbackUrl:'https://media.example.com/example.mp4',duration:100}:{frames:[]},actionResponse:async(action,b)=>action==='Create'?{SessionNo:b.SessionNo,Revision:0}:{},fileFrameAdapter:options=>native.createFileFrameDisplay({...options,hash:async bytes=>hash(bytes),id:()=>`native-${++requestId}`,decode:async()=>({surface:{},width:640,height:360,close:()=>closed++}),onState:state=>{options.onState(state);if(state.status==='Presented'&&++rendered===1)queueMicrotask(()=>p.state.togglePlayback());}})});
 try{
  p.mount();await flush();p.state.source.value='File';await flush();
  const v={currentTime:35,videoWidth:1920,videoHeight:1080,readyState:4,paused:false,pause(){this.paused=true},play(){played++;this.paused=false;return Promise.resolve()},removeAttribute(){},load(){}};
  p.state.video.value=v;p.state.stage.value={clientWidth:400,clientHeight:225};p.state.trackingCanvas.value={dataset:{},getContext:()=>({drawImage(){}})};
  await p.state.openExample({id:assetId,name:'native example'});
  for(let i=0;i<20&&!p.state.nativeFileFrame.value;i++)await flush();
  assert.equal(p.state.fileFrameMode.value,true);assert.equal(p.state.serverTrackingMode.value,false);assert.equal(p.state.nativeFileFrame.value?.actualTime,0);assert.equal(p.state.currentTime(),0);assert.equal(p.state.trackingCanvas.value.dataset.presentedPts,'0');assert.equal(played,0);assert.equal(v.paused,true);
  assert.equal(p.state.visiblePeople.value.length,1);assert.deepEqual(p.state.visiblePeople.value[0].displayBox,{x:.25,y:.15,w:.08,h:.1});assert.equal(p.state.personLabel(p.state.visiblePeople.value[0]),'人员');
  assert.equal(p.state.currentPeopleCount.value,1);assert.equal(p.state.result.value,null);assert.equal(p.state.behaviorMetric('helmet').value,'待判断');assert(p.requests.some(r=>r.path==='/timeline-jobs'),'existing authorized formal background remains enabled');assert(!p.requests.some(r=>['/detect','/tracking-batches','/face-locations','/person-locations'].includes(r.path)));
  const input={value:'40'};p.state.beginScrub({target:input});p.state.previewScrub({target:input});p.state.scrub({target:input});assert.equal(p.state.currentTime(),0,'requested seek cannot claim already presented');assert.equal(p.state.seekPosition.value,40);
  for(let i=0;i<20&&p.state.nativeFileFrame.value?.actualTime!==40;i++)await flush();
  assert.equal(p.state.nativeFileFrame.value?.actualTime,40);assert.equal(p.state.clock.value,40);assert.equal(v.currentTime,35);assert.equal(p.state.playing.value,false);assert.equal(postCount,2);assert(closed>=2);
  p.state.source.value='Camera';await flush();assert.equal(p.state.fileFrameMode.value,false);assert.equal(p.state.nativeFileFrame.value,null);assert.equal(p.state.trackingCanvas.value.dataset.presentedPts,undefined);
 }finally{p.close();await flush();}
});

function page({storage=new Map(),bootstrap=()=>({EdgePublicBase:'https://nas.example.com:1806',Sessions:[],ExampleVideos:[]}),edgeResponse,actionResponse,mediaResponse,mediaDevices={},hlsAdapter,nextTick=vue.nextTick,canvasFactory,trackingAdapter,trackingCaptureAdapter,fileFrameAdapter,timerApi,mobile=true,coarsePointer=false,locationHooks,frameCaptureAdapter,encodeFrame,accessMode,publicApi,publicControllerAdapter,publicCaptureAdapter}={}){
 const mounted=[],unmounted=[],requests=[],actions=[],registration=actual['edge-origin'].createEdgeRegistration(),scope=vue.effectScope(),timers=new Set()
 // 夹具会手动提前触发续票，保留的原定时器也必须在退出时回收，不能等 180 秒自然到期。
 const ownedTimeout=(fn,delay)=>{const id=(timerApi?.setTimeout||setTimeout)(()=>{timers.delete(id);fn()},delay);timers.add(id);return id}
 const ownedClearTimeout=id=>{timers.delete(id);(timerApi?.clearTimeout||clearTimeout)(id)}
 const monitor={...typedApi,closeMonitorSession:async session=>{actions.push({action:'Close',body:{SessionNo:session}});if(actionResponse)return actionResponse('Close',{SessionNo:session});return {};},mediaAction:async(action,body)=>{actions.push({action:'Media:'+action,body});return mediaResponse?mediaResponse(action,body):{registered:false};},defaultEdgeBase:()=> 'platform',edgeBase:()=> 'https://api.example.com',registerEdgeBase:value=>registration.set(value),monitorAction:async(action,body)=>{actions.push({action,body});if(action==='Bootstrap')return bootstrap();assert(actionResponse,'Unexpected action '+action);return actionResponse(action,body)},edgeRequest:async(base,path,options)=>{
  if(base!=='platform')registration.resolve(base,'https://api.example.com')
  requests.push({base,path});if(edgeResponse)return edgeResponse(path,options);return path==='/streams'?[]:{detectorReady:true,behaviorModelConfigured:true}
 }}
 const context={exports:{},Error,require:name=>{
  if(name==='vue')return {...vue,nextTick,onMounted:fn=>mounted.push(fn),onUnmounted:fn=>unmounted.push(fn)}
  if(name==='../monitor-api')return monitor
  if(name==='../vision-api')return {createRequestId:()=> 'test',fileToBase64:encodeFrame||(()=>{throw Error('No video sampling in connection test')})}
  if(name.endsWith('.vue'))return {default:{render:()=>vue.h('svg',{'aria-hidden':'true'})}}
  const module=actual[name.replace('../','').replace('.js','')];assert(module,'Unexpected import '+name)
  if(name==='../public-trial-client.js'&&publicApi)return {...module,createPublicTrialApi:()=>publicApi}
  if(name==='../public-monitor-controller.js')return {...module,...(publicControllerAdapter?{createPublicMonitorController:publicControllerAdapter}:{}),...(publicCaptureAdapter?{createPublicMonitorCapture:publicCaptureAdapter}:{})}
  if(name==='../hls-playback.js'&&hlsAdapter)return {createHlsPlayback:hlsAdapter}
  if(name==='../server-tracking.js'&&(trackingAdapter||trackingCaptureAdapter))return {...module,createServerTracking:trackingAdapter||module.createServerTracking,createTrackingCapture:trackingCaptureAdapter||module.createTrackingCapture}
  if(name==='../file-frame-display.js'&&fileFrameAdapter)return {...module,createFileFrameDisplay:fileFrameAdapter}
  if(name==='../capture-budget.js'&&frameCaptureAdapter)return {...module,createFrameCapture:frameCaptureAdapter}
  if(name==='../visual-follow.js'&&canvasFactory)return {...module,createVisualSampler:(_makeCanvas,longEdge)=>module.createVisualSampler(canvasFactory,longEdge)}
  if(name==='../face-locations.js'&&(canvasFactory||locationHooks))return {...module,...(canvasFactory?{createFaceFrameCapture:(_makeCanvas,longEdge)=>module.createFaceFrameCapture(canvasFactory,longEdge)}:{}),...(locationHooks?{createFaceLocator:options=>{locationHooks.face=options;return {start(){},stop(){}}}}:{})}
  if(name==='../person-locations.js'&&locationHooks)return {...module,createPersonLocator:options=>{locationHooks.person=options;return {start(){},stop(){}}}}
  return name==='../camera-source.js'?{...module,defaultVideoSource:()=>module.defaultVideoSource({userAgent:mobile?'iPhone':'Windows'})}:module
 },window:{matchMedia:query=>({matches:query==='(pointer: coarse)'&&coarsePointer}),sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},addEventListener(){},removeEventListener(){},setTimeout:ownedTimeout},navigator:{mediaDevices},document:{addEventListener(){},removeEventListener(){}},location:{origin:'https://api.example.com'},ResizeObserver:class{observe(){}disconnect(){}},URL,AbortController,setTimeout:ownedTimeout,clearTimeout:ownedClearTimeout,performance,console,requestAnimationFrame:fn=>ownedTimeout(fn,33),cancelAnimationFrame:ownedClearTimeout}
 vm.runInNewContext(compiled,context,{filename:'MonitorPage.connection-test.js'})
 const state=scope.run(()=>context.exports.default.setup({context:{apiBase:'https://api.example.com',osClient:'iTdos'},accessMode},{expose(){},emit:name=>actions.push({action:'Ui:'+name})}))
 return {state,requests,actions,storage,render(){return renderToString(vue.createSSRApp({setup:()=>state,render:renderModule.exports.render}))},mount(){for(const fn of mounted)fn()},close(){for(const fn of unmounted)fn();for(const id of timers)ownedClearTimeout(id);timers.clear();scope.stop()}}
}

function publicPage(){
 const calls=[],control=[];let hooks;
 const p=page({accessMode:'public-trial',mobile:false,publicApi:async action=>{calls.push(action);assert.equal(action,'Bootstrap');return {examples:[{id:'a'.repeat(32),name:'公开示例',url:'https://backup.example.invalid/video.mp4',duration:10}],capabilities:{personLocationsReady:true,helmetCandidateReady:true,behaviorModelConfigured:true}}},publicControllerAdapter:options=>{hooks=options;return {async start(s){control.push({action:'start',source:s});options.onState({status:'Ready',running:true,loading:false})},async stop(){control.push({action:'stop'});options.onState({status:'Paused',running:false,loading:false});options.clear()},async close(){control.push({action:'close'})}}}});
 return {p,calls,control,get hooks(){return hooks}};
}

test('retired video events cannot clear or pause the current public recording',async()=>{
 const {p}=publicPage();
 const current={paused:false,readyState:4,duration:120,currentTime:20,videoWidth:1920,videoHeight:1080,pause(){this.paused=true},removeAttribute(){},load(){}};
 const retired={paused:true,readyState:0,duration:5,currentTime:0};
 try{
  p.mount();await flush();p.state.source.value='File';await flush();p.state.video.value=current;p.state.ready.value=true;p.state.running.value=true;p.state.playing.value=true;p.state.mediaDuration.value=120;
  p.state.onVideoPause({currentTarget:retired});assert.equal(p.state.playing.value,true,'old pause must not change current playing state');
  p.state.onMetadata({currentTarget:retired});assert.equal(p.state.mediaDuration.value,120,'old metadata must not alter active duration');
  p.state.mediaError({currentTarget:retired});assert.equal(p.state.running.value,true,'old error must not pause current stream');assert.equal(current.paused,false);
 }finally{p.close();await flush()}
});

test('decode failure before first metadata remains visible and recoverable',async()=>{
 const {p}=publicPage(),v={paused:true,currentTime:0,readyState:0,error:{code:3},pause(){},removeAttribute(){},load(){}};
 try{
  p.mount();await flush();p.state.source.value='File';await flush();p.state.video.value=v;p.state.ready.value=false;p.state.mediaError({currentTarget:p.state.video.value});
  assert.match(p.state.error.value,/播放|解码|读取/);assert.notEqual(p.state.error.value,'','metadata absence must not hide decode errors');
 }finally{p.close();await flush()}
});

test('playback pause follows the decoded video when recognition is recovering',async()=>{
 const f=publicPage(),{p}=f,v={paused:false,currentTime:20,readyState:4,duration:120,pause(){this.paused=true},async play(){this.paused=false},removeAttribute(){},load(){}};
 try{
  p.mount();await flush();p.state.source.value='File';await flush();p.state.video.value=v;p.state.ready.value=true;p.state.playing.value=true;p.state.running.value=false;
  await p.state.togglePlayback();assert.equal(v.paused,true);assert.equal(f.control.filter(x=>x.action==='start').length,0,'pause button must not restart recognition because the node is recovering');
 }finally{p.close();await flush()}
});
test('actual shared Monitor public mount/settings/private buttons make zero protected calls and keep six original metrics',async()=>{
 const f=publicPage(),{p}=f;
 try{p.mount();await flush();assert.deepEqual(f.calls,['Bootstrap']);assert.equal(p.actions.length,0);assert.equal(p.requests.length,0);p.state.settings.value=true;await flush();assert.deepEqual(f.calls,['Bootstrap']);
  await p.state.loadLibrary();await p.state.beginDrawing();assert(p.actions.every(a=>a.action==='Ui:login'));assert.equal(p.requests.length,0);
  const html=await p.render();assert.equal((html.match(/<video\b/g)||[]).length,1);assert.equal((html.match(/<article[^>]*class="[^"]*\bmetric\b/g)||[]).length,6);assert(!html.includes('trial-workspace'));assert(html.includes('公开试用不记录考勤'));assert.equal(p.state.stationPresence.value,'待判断');assert.equal(p.state.currentPeopleCount.value,null);
 }finally{p.close();await flush()}
});
test('actual public accurate playback pauses video, presents one exact JPEG, then seeks real PTS by 0.2 without canceling its own step',async()=>{
 const f=publicPage(),{p}=f;const listeners=new Map();let time=0,drawn=0;
 const v={paused:false,readyState:4,videoWidth:1280,videoHeight:720,seeking:false,duration:10,pause(){this.paused=true},async play(){this.paused=false},removeAttribute(){},load(){},addEventListener(n,fn){listeners.set(n,fn)},removeEventListener(n,fn){if(listeners.get(n)===fn)listeners.delete(n)}};
 Object.defineProperty(v,'currentTime',{get:()=>time,set:value=>{time=value;p.state.onTrackingSeeking();queueMicrotask(()=>{listeners.get('seeked')?.();p.state.onSeek()})}});
 // 有界恢复增加了Promise排空阶段；等待真实Bootstrap完成，而非依赖固定次数的微任务刷新。
 try{p.mount();await p.state.bootstrapPublic();await flush();assert.deepEqual(f.calls,['Bootstrap']);p.state.publicAccurate.value=true;p.state.video.value=v;p.state.ready.value=true;p.state.mediaDuration.value=10;p.state.publicExampleId='a'.repeat(32);p.state.trackingCanvas.value={width:0,height:0,dataset:{},getContext:()=>({drawImage(){drawn++},clearRect(){}})};p.state.stage.value={clientWidth:960,clientHeight:540};
  await p.state.startPublic();assert.equal(v.paused,true);assert.equal(f.control.filter(x=>x.action==='start').length,1);
  const packet={sequence:1,sourceTime:0,imageSha256:'e'.repeat(64),result:{width:640,height:360,valid:true,people:[],tracking:{personCountKnown:true,continuity:'Unknown'}}};f.hooks.present({surface:{},width:640,height:360},packet);assert.equal(drawn,1);assert.equal(p.state.publicFrame.value.sequence,1);assert.equal(p.state.publicPicture.value,true);
  const before=f.control.filter(x=>x.action==='stop').length;assert.equal(await f.hooks.advance(0,new AbortController().signal),true);assert.equal(time,.2);assert.equal(f.control.filter(x=>x.action==='stop').length,before);assert.equal(p.state.publicFrame.value.sourceTime,0);
  await p.state.togglePublicAccuracy();assert.equal(p.state.publicAccurate.value,false);assert.equal(v.paused,false);assert.equal(p.state.publicFrame.value,null);
  time=5;f.hooks.present({surface:{},width:640,height:360},packet);assert.equal(p.state.publicFrame.value,null);assert.equal(drawn,1,'late original JPEG cannot replace fluent preview');assert.equal(p.state.currentPeopleCount.value,null);
 }finally{p.close();await flush()}
});
test('public face-only observations draw real face boxes but do not become body count or attendance',async()=>{
 const f=publicPage(),{p}=f;
 try{p.state.publicFrame.value={result:{valid:true,people:[],faces:[{trackId:'b'.repeat(20),box:{x:.2,y:.2,w:.1,h:.1}}],tracking:{personCountKnown:false}}};assert.equal(p.state.quickFaces.value.length,1);assert.equal(p.state.visiblePeople.value.length,0);assert.equal(p.state.currentPeopleCount.value,null);assert.equal(p.state.stationPresence.value,'待判断');
  p.state.publicFrame.value={result:{valid:true,people:[{id:'c'.repeat(20),box:{x:.1,y:.1,w:.4,h:.6}}],faces:[{trackId:'b'.repeat(20),box:{x:.2,y:.2,w:.1,h:.1}}],tracking:{personCountKnown:true}}};assert.equal(p.state.quickFaces.value.length,1);assert.equal(p.state.visiblePeople.value.length,1);assert.equal(p.state.visiblePeople.value[0].displayBox.h,.6);
 }finally{p.close();await flush()}
});

test('public Unknown or missing helmet evidence never becomes a positive or negative person label',()=>{
 const {p}=publicPage();
 try{
  for(const helmetCandidate of [{state:'Unknown',score:0},undefined]){
   p.state.publicFrame.value={result:{valid:true,people:[{id:'a'.repeat(20),trackId:'a'.repeat(20),box:{x:.1,y:.1,w:.2,h:.6},helmetCandidate}],tracking:{personCountKnown:true}}};
   const people=p.state.visiblePeople.value;assert.equal(people.length,1);assert.deepEqual({...people[0].helmetCandidate},{...helmetCandidate});
   const label=p.state.personLabel(people[0]);assert.equal(label,'目标 aaaaaa');assert(!/疑似(?:已|未)戴帽|%/.test(label));
   assert.equal(p.state.behaviorMetric('helmet').value,'待判断');
  }
 }finally{p.close()}
});

test('only explicit Helmet and NoHelmet with bounded numeric scores add a candidate label',()=>{
 const p=page();
 try{
  for(const [state,score,text] of [['Helmet',.747,'疑似已戴帽 75%'],['NoHelmet',.889,'疑似未戴帽 89%'],['Helmet',0,'疑似已戴帽 0%'],['NoHelmet',1,'疑似未戴帽 100%']]){
   assert.equal(p.state.personLabel({nativeDisplayOnly:true,helmetCandidate:{state,score}}),'人员 · '+text);
   assert.equal(p.state.personLabel({id:'b'.repeat(20),trackingOnly:true,helmetCandidate:{state,score}}),'目标 bbbbbb · '+text);
  }
 }finally{p.close()}
});

test('unknown states and absent malformed or nonfinite helmet scores cannot produce a signed conclusion',()=>{
 const p=page();
 try{
  const invalid=[{state:'Unknown',score:.9},{state:'Other',score:.9},{score:.9},...['Helmet','NoHelmet'].flatMap(state=>[undefined,null,NaN,Infinity,-Infinity,-.01,1.01,'0.9'].map(score=>({state,score})))];
  for(const helmetCandidate of invalid){
   assert.equal(p.state.personLabel({nativeDisplayOnly:true,helmetCandidate}),'人员');
   assert.equal(p.state.personLabel({id:'c'.repeat(20),trackingOnly:true,helmetCandidate}),'目标 cccccc');
  }
 }finally{p.close()}
});

test('ordinary identity and legacy private phone or helmet labels retain their original meaning',()=>{
 const p=page();
 try{
  assert.equal(p.state.personLabel({gallerySubjectName:'授权人员'}),'授权人员');
  assert.equal(p.state.personLabel({subjectName:'授权人员',phoneUse:true,helmet:false}),'授权人员 · 疑似手机');
  assert.equal(p.state.personLabel({subjectName:'授权人员',helmet:false}),'授权人员 · 疑似未戴帽');
  assert.equal(p.state.personLabel({subjectName:'授权人员',helmetCandidate:{state:'Unknown',score:0}}),'授权人员');
 }finally{p.close()}
});

test('page reuses mobile device detection and coarse pointer for the two-per-second JPEG capture floor',()=>{
 for(const [mobile,coarsePointer,expected] of [[true,false,500],[false,true,500],[false,false,200]]){
  let interval;const p=page({mobile,coarsePointer,trackingAdapter:options=>{interval=options.minimumCaptureIntervalMs;return {start(){},stop(){},close(){}};}});
  try{assert.equal(interval,expected);assert.equal(p.state.minimumCaptureIntervalMs,expected);assert.equal(p.state.source.value,mobile?'Camera':'File');}
  finally{p.close();}
 }
});

test('desktop captures native 1280 JPEGs while mobile and coarse pointers retain the 640 low-heat budget',async()=>{
 for(const [mobile,coarsePointer,longEdge] of [[true,false,640],[false,true,640],[false,false,1280]]){
  const sizes=[],canvas={width:0,height:0,getContext:()=>({drawImage(){},getImageData(){assert.fail('No browser pixel inference');}}),toBlob(callback,type,quality){assert.equal(type,'image/jpeg');assert.equal(quality,.78);sizes.push([this.width,this.height]);callback(new Blob(['jpeg'],{type}));}};
  const p=page({mobile,coarsePointer,encodeFrame:async()=> 'jpeg-base64',trackingCaptureAdapter:options=>actual['server-tracking'].createTrackingCapture({...options,makeCanvas:()=>canvas,decode:async()=>({surface:{},close(){}})})});
  try{
   for(const [videoWidth,videoHeight] of [[1920,1080],[1080,1920],[320,180]]){
    const frame=await p.state.trackingCapture.read({videoWidth,videoHeight,paused:false,seeking:false,readyState:4},()=>1);
    assert(frame);assert.equal(frame.time,1);assert.equal(frame.image,'jpeg-base64');frame.close();
   }
   assert.deepEqual(sizes,[[longEdge,longEdge*9/16],[longEdge*9/16,longEdge],[320,180]]);
  }finally{p.close();}
 }
});

test('playing slider keeps the pointer draft while decoded frames update the playback clock',async()=>{
 const p=page();p.state.source.value='File';await flush()
 const v={currentTime:10,paused:false,readyState:4,pause(){this.paused=true},removeAttribute(){},load(){}}
 try{
  p.state.video.value=v;p.state.ready.value=true;p.state.mediaDuration.value=100;p.state.clock.value=10
  const input={value:'10'};p.state.beginScrub({target:input});input.value='80';p.state.previewScrub({target:input})
  v.currentTime=22;p.state.clock.value=22;await flush()
  assert.equal(p.state.seekPosition.value,80,'video callbacks must not overwrite the user draft')
  p.state.scrub({target:input});assert.equal(v.currentTime,80);assert.equal(p.state.clock.value,80);assert.equal(v.paused,false)
  // Native change may follow pointerup; it cannot repeat a commit using an old DOM value.
  input.value='22';p.state.scrub({target:input});assert.equal(v.currentTime,80)
 }finally{p.close()}
})

test('slider cancellation and an unmoved thumb never seek back to the pointer-down clock',async()=>{
 const p=page();p.state.source.value='File';await flush()
 const v={currentTime:10,paused:false,readyState:4,pause(){},removeAttribute(){},load(){}}
 try{
  p.state.video.value=v;p.state.mediaDuration.value=100;p.state.clock.value=10
  const input={value:'10'};p.state.beginScrub({target:input});v.currentTime=20;p.state.clock.value=20;p.state.scrub({target:input});assert.equal(v.currentTime,20)
  p.state.beginScrub({target:input});input.value='60';p.state.previewScrub({target:input});p.state.cancelScrub();p.state.scrub({target:input})
  assert.equal(v.currentTime,20);assert.equal(p.state.seekPosition.value,20)
 }finally{p.close()}
})

test('keyboard seek stays paused, rejects invalid values and clears the drag draft on source replacement',async()=>{
 const p=page();p.state.source.value='File';await flush()
 const v={currentTime:10,paused:true,readyState:4,pause(){},removeAttribute(){},load(){}}
 try{
  p.state.video.value=v;p.state.mediaDuration.value=100;p.state.clock.value=10
  const input={value:'120'};p.state.previewScrub({target:input});p.state.scrub({target:input});assert.equal(v.currentTime,100);assert.equal(v.paused,true)
  input.value='not-a-time';p.state.previewScrub({target:input});p.state.scrub({target:input});assert.equal(v.currentTime,100)
  input.value='40';p.state.beginScrub({target:input});p.state.previewScrub({target:input});p.state.stopMedia();assert.equal(p.state.seekPosition.value,0)
 }finally{p.close()}
})

test('actual MonitorPage mounts using Bootstrap direct address and keeps camera default; explicit relay survives refresh and remount',async()=>{
 const storage=new Map(),p=page({storage})
 try{
  p.mount();await flush()
  assert.equal(p.state.source.value,'Camera');assert.equal(p.state.edge.value,'https://nas.example.com:1806')
  assert.deepEqual(p.requests,[{base:'https://nas.example.com:1806',path:'/capabilities'}])
  assert.equal(p.state.behaviorService.value.value,'已配置')
  p.state.connection.value='platform';await flush();await p.state.refreshSessions();await flush()
  assert.equal(p.state.edge.value,'platform');assert.equal(p.requests.at(-1).base,'platform')
  for(const source of ['File','Gateway','Camera']){p.state.source.value=source;await flush();assert.equal(p.state.edge.value,'platform')}
 }finally{p.close()}
 const reopened=page({storage});try{reopened.mount();await flush();assert.equal(reopened.state.edge.value,'platform');assert.equal(reopened.requests[0].base,'platform')}finally{reopened.close()}
})
test('actual MonitorPage revokes removed/bad registration, clears stale capability, and rejects manual token redirection',async()=>{
 let url='https://nas.example.com:1806'
 const p=page({bootstrap:()=>({EdgePublicBase:url,Sessions:[]})})
 try{
  p.mount();await flush();assert.equal(p.state.capabilities.value.detectorReady,true)
  p.state.edge.value='https://evil.example.com';await p.state.checkService()
  assert.equal(p.state.capabilities.value,null);assert.match(p.state.serviceError.value,/登记/)
  assert.equal(p.requests.some(r=>r.base==='https://evil.example.com'),false)
  url='';await p.state.refreshSessions();assert.equal(p.state.edge.value,'platform');assert.equal(p.state.capabilities.value,null)
  url='https://next.example.com';await p.state.refreshSessions();await p.state.checkService();assert.equal(p.state.edge.value,url)
  url='http://insecure.example.com';await p.state.refreshSessions();assert.equal(p.state.edge.value,'platform');assert.match(p.state.registrationError.value,/无效/)
  p.state.edge.value='https://next.example.com';await p.state.checkService();assert.equal(p.state.capabilities.value,null);assert.match(p.state.serviceError.value,/登记/)
 }finally{p.close()}
})
test('out-of-order Bootstrap responses cannot restore an older endpoint after it has been cleared',async()=>{
 const pending=[];const p=page({bootstrap:()=>new Promise(resolve=>pending.push(resolve))})
 try{
  const old=p.state.refreshSessions(),fresh=p.state.refreshSessions()
  pending[1]({EdgePublicBase:'',Sessions:[]});await fresh
  pending[0]({EdgePublicBase:'https://old.example.com',Sessions:[]});await old
  assert.equal(p.state.edge.value,'platform');assert.equal(p.state.registeredEdge.value,'')
 }finally{p.close()}
})
test('rendered cockpit keeps six real metrics, unknown values and disconnected status honest',async()=>{
 const p=page()
 try{
  let html=await p.render()
  assert.equal((html.match(/<article class="metric(?:\s|")/g)||[]).length,6)
  assert.match(html,/待开始/);assert(!html.includes('attendance-ring'));assert(!html.includes('mci-present'))
  assert(html.includes('aria-label="切换前后摄像头"'));assert(html.includes('aria-label="开启识别"'))
  p.state.running.value=true;p.state.serverOnline.value=false
  html=await p.render();assert.match(html,/正在连接/);assert(!html.includes('class="feed-dot active"'))
  p.state.serverOnline.value=true
  html=await p.render();assert.match(html,/class="feed-dot active"/);assert.match(html,/识别中/)
 }finally{p.close()}
})

// 执行实际 SFC，而不是复制页面逻辑：普通用户的 imports 拒绝不能丢弃已授权 assets。
test('ordinary-user library loads own assets without an admin request; explicit imports denial stays local',async()=>{
 const assets=[{id:'mine',name:'我的私有录像.mp4',status:'Ready',duration:60}]
 const p=page({edgeResponse:async path=>{if(path==='/assets')return assets;if(path==='/imports')throw Error('只有当前租户管理员可读取本机登记录像');throw Error('Unexpected '+path)}})
 try{
  await p.state.loadLibrary()
  assert.deepEqual(p.requests.map(r=>r.path),['/assets']);assert.equal(p.state.mediaLibrary.value[0].id,'mine');assert.equal(p.state.error.value,'')
  await p.state.loadImports({currentTarget:{open:true}})
  assert.match(p.state.importError.value,/管理员/);assert.equal(p.state.error.value,'');assert.equal(p.state.mediaLibrary.value.length,1)
  const html=await p.render();assert.match(html,/我的私有录像/);assert.match(html,/本机登记录像（管理员）/);assert.match(html,/只有当前租户管理员/)
 }finally{p.close()}
})

function mediaPage({assetError,playError,assetResponse,uploadResponse,mediaDevices,nextTick}={}){
 const p=page({mediaDevices,nextTick,hlsAdapter:()=>({attach:async()=>{},renew:()=>true,destroy(){}}),bootstrap:()=>({EdgePublicBase:'',Sessions:[],ExampleVideos:[{id:'example',name:'已授权示例'}]}),edgeResponse:async(path,options)=>{
  if(path==='/assets')return options?.method==='POST'?(uploadResponse?uploadResponse():{id:'example'}):[]
  if(path==='/imports')throw Error('只有当前租户管理员可读取本机登记录像')
  if(path==='/imports/registered')return {id:'example'}
  if(path==='/assets/example'){if(assetError)throw Error(assetError);return assetResponse?assetResponse():{status:'Ready',duration:60}}
  if(path==='/assets/example/ticket')return {format:'mp4',path:'/media/example'}
  if(path==='/streams')return [{id:'registered',name:'已登记监控'}]
  if(path==='/streams/registered/ticket')return {format:'hls',path:'/media/registered.m3u8'}
  if(path==='/capabilities')return {detectorReady:true,behaviorModelConfigured:false}
  throw Error('Unexpected '+path)
 },actionResponse:(action,body)=>{if(action==='Close')return {Status:'Closed'};assert.equal(action,'Create');return {SessionNo:body.SessionNo,Revision:0}}})
 const video={paused:true,currentTime:0,duration:60,videoWidth:640,videoHeight:360,readyState:2,src:'',srcObject:null,
  pause(){this.paused=true},load(){},removeAttribute(){},addEventListener(){},
  async play(){const failure=typeof playError==='function'?playError():playError;if(failure)throw Object.assign(Error('decode failed'),{name:failure});this.paused=false;p.state.ready.value=true}}
 p.state.video.value=video
 return p
}
test('opening a new example clears a prior action error and starts its own authorized session',async()=>{
 const p=mediaPage()
 try{
  p.state.error.value='只有当前租户管理员可读取本机登记录像'
  await p.state.openExample({id:'example',name:'已授权示例'})
  assert.equal(p.state.error.value,'');assert.equal(p.state.running.value,true)
  assert.equal(p.actions.filter(a=>a.action==='Create').length,1);assert.equal(p.actions.find(a=>a.action==='Create').body.AssetId,'example')
  assert.equal(p.requests.some(r=>r.path==='/imports'||r.path==='/detect'),false)
 }finally{p.close()}
})
test('current example authorization and decode failures remain visible and never create a session',async()=>{
 for(const options of [{assetError:'当前用户没有该媒体'},{playError:'NotSupportedError'}]){
  const p=mediaPage(options)
  try{
   p.state.error.value='旧操作错误'
   await p.state.openExample({id:'example',name:'已授权示例'})
   assert.match(p.state.error.value,options.assetError?/当前用户没有该媒体/:/未能解码/)
   assert.equal(p.state.running.value,false);assert.equal(p.actions.some(a=>a.action==='Create'),false)
  }finally{p.close()}
 }
})
test('a library request completing after a new media action cannot overwrite the new action error',async()=>{
 let rejectLibrary
 const p=page({edgeResponse:path=>{assert.equal(path,'/assets');return new Promise((_,reject)=>{rejectLibrary=reject})}})
 try{
  const pending=p.state.loadLibrary();p.state.closeLibrary();p.state.error.value='当前播放票据失败'
  rejectLibrary(Error('旧录像列表失败'));await pending
  assert.equal(p.state.error.value,'当前播放票据失败');assert.equal(p.state.libraryError.value,'');assert.equal(p.state.mediaLibrary.value.length,0)
 }finally{p.close()}
})
test('administrator imports still load on demand and a closed details element makes no request',async()=>{
 const p=page({edgeResponse:async path=>{if(path==='/assets')return [];if(path==='/imports')return [{key:'registered',name:'已登记录像.mp4'}];throw Error('Unexpected '+path)}})
 try{
  await p.state.loadLibrary();await p.state.loadImports({currentTarget:{open:false}})
  assert.equal(p.requests.length,1)
  await p.state.loadImports({currentTarget:{open:true}})
  assert.equal(p.state.importedMedia.value[0].key,'registered');assert.equal(p.state.importsLoaded.value,true);assert.equal(p.state.importError.value,'')
  const html=await p.render();assert.match(html,/已登记录像.mp4/);assert.match(html,/载入/)
 }finally{p.close()}
})
test('own-assets failure is a visible library error, not an empty successful list or a playback error',async()=>{
 const p=page({edgeResponse:async()=>{throw Error('我的录像暂时不可用')}})
 try{
  await p.state.loadLibrary()
  assert.match(p.state.libraryError.value,/我的录像暂时不可用/);assert.equal(p.state.error.value,'');assert.equal(p.state.libraryLoading.value,false)
  const html=await p.render();assert.match(html,/我的录像暂时不可用/);assert(!html.includes('暂无我的录像；'))
 }finally{p.close()}
})

test('three source buttons expose one pressed choice and retain mobile camera default',async()=>{
 const p=page()
 try{
  assert.equal(p.state.source.value,'Camera')
  for(const source of ['File','Camera','Gateway']){
   p.state.source.value=source;await flush();const html=await p.render()
   const group=html.match(/<div class="source-switch"[\s\S]*?<\/div>/)?.[0];assert(group)
   assert.equal((group.match(/aria-pressed="true"/g)||[]).length,1)
   assert.equal((group.match(/<button/g)||[]).length,3)
   for(const label of ['录像文件','手机摄像头','监控视频流'])assert(group.includes(label))
   assert(!html.includes('<select aria-label="视频来源"'))
  }
 }finally{p.close()}
})
test('upload, own asset and registered import automatically create exactly one session after ready',async()=>{
 for(const action of ['upload','own','import']){
  const p=mediaPage()
  try{
   p.state.source.value='File';await flush()
   if(action==='upload')await p.state.chooseFile({target:{files:[{name:'owned.mp4'}],value:'owned'}})
   else if(action==='own')await p.state.openAsset('example')
   else await p.state.importAsset('registered')
   assert.equal(p.state.running.value,true,action)
   assert.equal(p.actions.filter(a=>a.action==='Create').length,1,action)
   p.state.onMetadata();p.state.onMetadata();await flush()
   assert.equal(p.actions.filter(a=>a.action==='Create').length,1,'metadata cannot duplicate a session')
   p.state.pause();p.state.onMetadata();await flush()
   assert.equal(p.state.running.value,false,'metadata cannot undo manual pause')
  }finally{p.close()}
 }
})
test('pause while a recording is preparing cancels automatic recognition even when ready arrives later',async()=>{
 let complete
 const p=mediaPage({assetResponse:()=>new Promise(resolve=>{complete=resolve})})
 try{
  p.state.source.value='File';await flush()
  const opening=p.state.openAsset('example');assert(complete)
  p.state.pause();complete({status:'Ready',duration:60});await opening;p.state.onMetadata();await flush()
  assert.equal(p.state.running.value,false);assert.equal(p.actions.some(a=>a.action==='Create'),false)
 }finally{p.close()}
})
test('camera ready starts once, but an explicit pause during permission wait remains paused',async()=>{
 for(const paused of [false,true]){
  let release,stopped=0
  const stream={getTracks:()=>[{stop(){stopped++}}],getVideoTracks:()=>[{getSettings:()=>({deviceId:'back',facingMode:'environment'})}]}
  const p=mediaPage({mediaDevices:{getUserMedia:()=>new Promise(resolve=>{release=()=>resolve(stream)})}})
  try{
   const opening=p.state.toggleCamera();assert(release)
   if(paused)p.state.pause()
   release();await opening;p.state.onMetadata();await flush()
   assert.equal(p.state.running.value,!paused);assert.equal(p.actions.filter(a=>a.action==='Create').length,paused?0:1)
  }finally{p.close();assert(stopped>0)}
 }
})
test('registered stream starts on initial readiness; renewal and later metadata never resume paused recognition',async()=>{
 const p=mediaPage()
 try{
  p.state.source.value='Gateway';await flush();await p.state.openGateway()
  assert.equal(p.state.running.value,true);assert.equal(p.actions.filter(a=>a.action==='Create').length,1)
  p.state.pause();await p.state.openRegistered(p.state.operation,true);p.state.onMetadata();await flush()
  assert.equal(p.requests.filter(r=>r.path==='/streams/registered/ticket').length,2,'the actual current-operation renewal ran')
  assert.equal(p.state.running.value,false);assert.equal(p.actions.filter(a=>a.action==='Create').length,1)
 }finally{p.close()}
})

// 直接延迟实际 SFC 的 nextTick：取消意图必须跨过所有异步边界，而不只是媒体准备阶段。
test('pause while start awaits the render tick prevents a late recognition restart',async()=>{
 let release
 const p=mediaPage({nextTick:()=>new Promise(resolve=>{release=resolve})})
 try{
  p.state.ready.value=true
  const starting=p.state.start();assert(release)
  p.state.pause();release();await starting
  assert.equal(p.state.running.value,false)
  assert.equal(p.actions.some(a=>a.action==='Create'),false)
  assert.equal(p.requests.length,0,'a canceled start does not probe or submit work')
 }finally{p.close()}
})

// 自动播放策略只阻止当前 play，不应吞掉用户随后点击播放时的一次就绪意图。
test('camera autoplay denial can resume once by user playback while explicit pause cancels the intent',async()=>{
 for(const paused of [false,true]){
  let plays=0,stopped=0
  const stream={getTracks:()=>[{stop(){stopped++}}],getVideoTracks:()=>[{getSettings:()=>({deviceId:'back',facingMode:'environment'})}]}
  const p=mediaPage({playError:()=>plays++===0?'NotAllowedError':undefined,mediaDevices:{getUserMedia:async()=>stream}})
  try{
   await p.state.toggleCamera();p.state.onMetadata();await flush()
   assert.equal(p.state.playbackBlocked.value,true);assert.equal(p.state.running.value,false)
   assert.equal(p.actions.some(a=>a.action==='Create'),false)
   if(paused)p.state.pause()
   await p.state.togglePlayback();p.state.onMetadata();await flush()
   assert.equal(p.state.running.value,!paused)
   assert.equal(p.actions.filter(a=>a.action==='Create').length,paused?0:1)
  }finally{p.close();assert(stopped>0)}
 }
})
test('late upload completion after source change cannot assign an asset or poll the abandoned recording',async()=>{
 let finishUpload
 const p=mediaPage({uploadResponse:()=>new Promise(resolve=>{finishUpload=resolve})})
 try{
  p.state.source.value='File';await flush()
  const uploading=p.state.chooseFile({target:{files:[{name:'late.mp4'}],value:'late'}});assert(finishUpload)
  p.state.source.value='Camera';await flush()
  finishUpload({id:'example'});await uploading
  assert.equal(p.state.asset,'');assert.equal(p.state.uploading.value,false)
  assert.equal(p.requests.some(r=>r.path==='/assets/example'),false)
  assert.equal(p.actions.some(a=>a.action==='Create'),false)
 }finally{p.close()}
})

test('actual source switch and unmount close only captured old sessions and do not leave Active silently',async()=>{
 const p=mediaPage();
 try{
  await p.state.openExample({id:'example',name:'example'});const old=p.state.session;assert.equal(old,'test');
  p.state.stopMedia();await flush();assert.equal(p.state.session,'');
  assert.equal(p.actions.filter(a=>a.action==='Close'&&a.body.SessionNo===old).length,1);
  p.state.session='second-owned';p.close();await flush();
  assert.equal(p.actions.filter(a=>a.action==='Close'&&a.body.SessionNo==='second-owned').length,1);
 }finally{p.close()}
});

test('actual remote recording uses authoritative MP4 and direct window, never local asset ticket or second decoder',async()=>{
 const assetId='a'.repeat(32),description={registered:true,assetId,objectId:'object-'+'a'.repeat(32),sourceSha256:'b'.repeat(64),playbackUrl:'https://media.example.test/public/D22.mp4',duration:60};
 let submitted,frameCallback;
 const p=page({mediaResponse:(action,body)=>{assert.equal(action,'Describe');assert.equal(body.AssetId,assetId);return description;},
  actionResponse:(action,body)=>action==='Create'?{SessionNo:body.SessionNo,Revision:0}:{Status:'Closed'},
  edgeResponse:(path,options)=>{
   if(path==='/capabilities')return {detectorReady:true,timelineReady:true,timelineTransport:'direct'};
   if(path==='/timeline-jobs'){submitted=JSON.parse(options.body);return new Promise(()=>{});}
   if(path.startsWith('/timeline-jobs/')&&options.method==='DELETE')return {};
   throw Error('Unexpected old media request '+path);
  }});
 const video={paused:true,currentTime:0,duration:60,videoWidth:640,videoHeight:360,readyState:2,src:'',
  pause(){this.paused=true},load(){},removeAttribute(){},addEventListener(){},
  async play(){this.paused=false;p.state.ready.value=true},requestVideoFrameCallback(fn){frameCallback=fn;return 1},cancelVideoFrameCallback(){frameCallback=null}};
 try{
  p.state.video.value=video;p.mount();await flush();p.state.source.value='File';await flush();await p.state.checkService();
  await p.state.openAsset(assetId);p.state.onMetadata();await flush();await new Promise(r=>setImmediate(r));await flush();
  assert.equal(video.src,description.playbackUrl);assert.equal(video.crossOrigin,'anonymous');assert.equal(p.state.running.value,true);
  // 默认操作必须在首个后台作业尚无回执时播放，不能用关闭行为或等待两帧掩盖停帧。
  assert.equal(video.paused,false);assert.equal(p.state.enableBehavior.value,true);
  assert.equal(submitted.assetId,assetId);assert.equal(submitted.times.length,1);assert(!('url'in submitted));assert(!('model'in submitted));
  assert.equal(p.requests.some(r=>r.path.startsWith('/assets/')),false);assert.equal(typeof frameCallback,'function');
  p.state.pause();assert.equal(frameCallback,null);
 }finally{p.close()}
});

test('the first accepted original can be inspected while continuous playback was ahead, without inventing a second frame',async()=>{
 const assetId='a'.repeat(32),description={registered:true,assetId,objectId:'object-a',sourceSha256:'b'.repeat(64),playbackUrl:'https://media.example.test/clip.mp4',duration:60};
 let submit,frameCallback,point;
 const p=page({mediaResponse:action=>action==='Describe'?description:{frames:point?[point]:[]},actionResponse:(action,body)=>action==='Create'?{SessionNo:body.SessionNo,Revision:0}:{Status:'Closed'},edgeResponse:(path,options)=>{
  if(path==='/capabilities')return {detectorReady:true,timelineReady:true,timelineTransport:'direct',behaviorModelConfigured:true};
  if(path==='/timeline-jobs')return new Promise(resolve=>{submit={body:JSON.parse(options.body),resolve}});
  return {};
 }});
 const video={paused:true,currentTime:0,duration:60,videoWidth:640,videoHeight:360,readyState:2,src:'',load(){},removeAttribute(){},addEventListener(){},pause(){this.paused=true;p.state.onVideoPause()},async play(){this.paused=false;p.state.onVideoPlay()},requestVideoFrameCallback(fn){frameCallback=fn;return 1},cancelVideoFrameCallback(){frameCallback=null}};
 try{
  p.state.video.value=video;p.mount();await flush();p.state.source.value='File';await flush();await p.state.checkService();await p.state.openAsset(assetId);p.state.onMetadata();await flush();await new Promise(resolve=>setImmediate(resolve));await flush();
  video.currentTime=15;frameCallback(0,{mediaTime:15});
  const body=submit.body,binding={...description,session:body.session,generation:body.generation,model:'m',rulesSha256:'c'.repeat(64)};
  point={...binding,accepted:true,sequence:1,time:0,valid:true,result:{time:0,sequence:1,people:[{id:'T1',box:{x:.2,y:.2,w:.2,h:.4}}],zones:[]}};
  submit.resolve({...binding,id:'1'.repeat(32),status:'Completed',frames:[point]});await new Promise(resolve=>setImmediate(resolve));await flush();
  assert.equal(p.state.timelineProgress.value.acceptedCount,1);assert.equal(p.state.visiblePeople.value.length,0);
  p.state.showAnalyzedFrame();p.state.onSeek();await new Promise(resolve=>setImmediate(resolve));await flush();
  assert.equal(video.currentTime,0);assert.equal(video.paused,true);assert.equal(p.state.visiblePeople.value.length,1);assert.equal(p.state.timeline.hasWindow(0),false);assert.equal(p.state.timelineProgress.value.acceptedCount,1);
  assert.equal(p.state.enableBehavior.value,true);
 }finally{p.close()}
});

test('remote history opens read-only playback and closes its own Active session before future fresh recognition',async()=>{
 const assetId='a'.repeat(32),description={registered:true,assetId,objectId:'object-'+'a'.repeat(32),sourceSha256:'b'.repeat(64),playbackUrl:'https://media.example.test/public/D22.mp4',duration:60};
 const summary={hasResult:true,lastAnalyzedTime:10,throughTime:60,observedSeconds:3,coverage:.05,reportScope:'AcceptedTimelineThroughTime',range:{from:2,to:10},result:{time:10,sequence:5,people:[]}};
 const p=page({mediaResponse:action=>{if(action==='ReadSummary')return summary;assert.equal(action,'Describe');return description;},actionResponse:action=>{
  if(action==='Read')return {SessionNo:'old-active',SourceKind:'File',AssetId:assetId,Status:'Active',Revision:8,Rules:actual['monitoring-rules'].withDefaultMonitoringRules({}),Result:{time:10,sequence:5}};
  if(action==='Close')return {Closed:true};throw Error('History must not auto-create');
 },edgeResponse:path=>{if(path==='/capabilities')return {detectorReady:true,timelineReady:true,timelineTransport:'direct'};throw Error('Remote history must not request node asset '+path);}});
 const video={paused:true,currentTime:0,duration:60,videoWidth:640,videoHeight:360,readyState:2,src:'',pause(){this.paused=true},load(){},removeAttribute(){},addEventListener(){},async play(){this.paused=false;p.state.ready.value=true}};
 try{
  p.state.video.value=video;p.mount();await flush();p.state.savedSession.value='old-active';await p.state.restoreSession();await flush();
  assert.equal(video.src,description.playbackUrl);assert.equal(p.state.session,'');assert.equal(p.state.running.value,false);
  assert.equal(p.actions.filter(a=>a.action==='Close'&&a.body.SessionNo==='old-active').length,1);
  assert.equal(p.actions.some(a=>a.action==='Create'),false);assert.match(p.state.message.value,/新.*会话/);
  assert.equal(p.state.historySummary.value.reportScope,'AcceptedTimelineThroughTime');assert.equal(p.state.result.value.time,10);assert.equal(p.state.serverFrameValid.value,false);
  const report=await p.state.buildReport();assert.equal(report.protocol,'VisionTimelineSummary/1');assert.equal(report.coverage,.05);assert.match(report.note,/完整事件清单/);
  assert.equal(p.actions.filter(a=>a.action==='Media:ReadSummary').length,2);
 }finally{p.close()}
});

test('actual remote seek clears future candidate UI even when no replacement is available',async()=>{
 const p=page();
 try{
  p.state.remoteMedia.value={assetId:'a'.repeat(32)};p.state.latestBehavior.value={time:80,detections:[{helmet:false}]};
  p.state.reviewError.value='old-error';p.state.reviewBusy.value=true;
  p.state.onSeek();assert.equal(p.state.latestBehavior.value,null);assert.equal(p.state.reviewError.value,'');assert.equal(p.state.reviewBusy.value,false);
  p.state.latestBehavior.value={time:80};p.state.applyTimelineReview(10);assert.equal(p.state.latestBehavior.value,null);
 }finally{p.close()}
});

test('Create seals current identity and capture choices and changing them closes the old session',async()=>{
 const p=mediaPage();
 try{
  p.state.canCaptureFaces.value=true;p.state.captureFaces.value=true;p.state.enableIdentity.value=true;await flush();
  await p.state.openExample({id:'example',name:'example'});
  const created=p.actions.find(a=>a.action==='Create');assert.equal(created.body.Rules.enableIdentity,true);assert.equal(created.body.Rules.identityConsent,true);assert.equal(created.body.Rules.captureFaces,true);
  p.state.pause();p.state.enableIdentity.value=false;await flush();
  assert.equal(p.state.session,'');assert.equal(p.actions.filter(a=>a.action==='Close'&&a.body.SessionNo==='test').length,1);
 }finally{p.close()}
});

test('actual remote playback waits without stopping analysis; user pause wins late results and seek preserves the analysis job',async()=>{
 const assetId='a'.repeat(32),description={registered:true,assetId,objectId:'object-a',sourceSha256:'b'.repeat(64),playbackUrl:'https://media.example.test/D22.mp4',duration:60};
 const pending=[];const p=page({mediaResponse:action=>{if(action==='Describe')return description;return {frames:[]};},actionResponse:(action,body)=>action==='Create'?{SessionNo:body.SessionNo,Revision:0}:{Status:'Closed'},edgeResponse:(path,options)=>{
  if(path==='/capabilities')return {detectorReady:true,timelineReady:true,timelineTransport:'direct'};
  if(path==='/timeline-jobs')return new Promise(resolve=>pending.push({body:JSON.parse(options.body),resolve}));
  return {};
 }});
 let plays=0;
 const video={paused:true,currentTime:0,duration:60,videoWidth:640,videoHeight:360,readyState:2,src:'',load(){},removeAttribute(){},addEventListener(){},
  pause(){if(!this.paused){this.paused=true;p.state.onVideoPause();}},async play(){plays++;this.paused=false;p.state.onVideoPlay();},requestVideoFrameCallback(){return 1},cancelVideoFrameCallback(){}};
 try{
  p.state.accuracyPlayback.value=true;
  p.state.video.value=video;p.mount();await flush();p.state.source.value='File';await flush();await p.state.checkService();
  await p.state.openAsset(assetId);p.state.onMetadata();await flush();await new Promise(r=>setImmediate(r));await flush();
  assert.equal(p.state.running.value,true);assert.equal(video.paused,true);assert.equal(plays,0);assert.equal(p.state.timelineWaiting.value,true);
  assert.match(await p.render(),/aria-label="暂停播放"/);
  const finish=job=>{const b=job.body,binding={...description,session:b.session,generation:b.generation,model:'m',rulesSha256:'c'.repeat(64)},time=b.times[0];job.resolve({...binding,id:String(b.sequenceStart).padStart(32,'0'),status:'Completed',frames:[{...binding,accepted:true,sequence:b.sequenceStart,time,valid:true,result:{time,sequence:b.sequenceStart,people:[]}}]});};
  finish(pending[0]);await new Promise(r=>setTimeout(r,130));await flush();finish(pending[1]);await flush();
  await p.state.syncTimelinePlayback();assert.equal(video.paused,false);
  video.currentTime=.95;await p.state.syncTimelinePlayback();assert.equal(video.paused,true);assert.equal(p.state.timelineGate.wanted,true);assert.equal(p.state.running.value,true);
  await p.state.togglePlayback();assert.equal(p.state.timelineGate.wanted,false);
  assert.match(await p.render(),/aria-label="播放视频"/);
  p.state.timelineGate.progress({through:5,acceptedCount:6});await p.state.syncTimelinePlayback();assert.equal(video.paused,true);
  p.state.accuracyPlayback.value=false;await flush();assert.equal(video.paused,true);
  video.currentTime=20;p.state.onSeek();await flush();assert.equal(p.requests.filter(r=>r.path==='/timeline-jobs').length,2);assert.equal(p.state.currentPeopleCount.value,null);
  await p.state.togglePlayback();assert.equal(video.paused,false);assert.equal(p.state.running.value,true);
  p.state.source.value='Camera';await flush();assert.equal(p.state.timelineGate.diagnostics().active,false);
 }finally{p.close();}
});

test('actual fast face overlay works without body result and cannot create person count, no-person or attendance',async()=>{
 const p=page({mobile:false});
 try{
  p.state.running.value=true;p.state.ready.value=true;p.state.clock.value=1;
  p.state.fastFaceFollowing.value={time:1,people:[{id:'face-0',displayBox:{x:.1,y:.1,w:.2,h:.3}}]};
  assert.equal(p.state.quickFaces.value.length,1);assert.equal(p.state.currentPeopleCount.value,null);assert.equal(p.state.livePresence.value,'待判断');
  p.state.serverOnline.value=true;p.state.serverFrameValid.value=true;p.state.result.value={time:1,sequence:1,people:[],zones:[{id:'whole',status:'Absent',attendance:0}]};
  assert.equal(p.state.trustedPeople.value.length,0);assert.equal(p.state.currentPeopleCount.value,null);assert.equal(p.state.livePresence.value,'待判断');
  assert.equal(p.state.result.value.zones[0].attendance,0,'face conflict does not rewrite the authoritative attendance');
  const html=await p.render();assert.match(html,/仅人脸定位，不代表员工身份/);assert.match(html,/>人脸<\/text>/);
  p.state.fastFaceFollowing.value={time:1,people:[]};assert.equal(p.state.quickFaces.value.length,0);assert.equal(p.state.currentPeopleCount.value,0);
  p.state.fastFaceFollowing.value={time:0,people:[{id:'face-0',displayBox:{x:.1,y:.1,w:.2,h:.3}}]};assert.equal(p.state.quickFaces.value.length,0);
  p.state.pause();assert.equal(p.state.fastFaceFollowing.value,null);
 }finally{p.close();}
});

test('recording face overlay can follow while body analysis lags without fabricating count or attendance',async()=>{
 const p=page({mobile:false});p.state.source.value='File';await flush()
 try{
  p.state.running.value=true;p.state.ready.value=true;p.state.clock.value=1
  p.state.fastFaceFollowing.value={time:1,people:[{id:'face-0',displayBox:{x:.1,y:.1,w:.2,h:.3}}]}
  assert.equal(p.state.quickFaces.value.length,1);assert.equal(p.state.currentPeopleCount.value,null)
  assert.equal(p.state.result.value,null);assert.equal(p.state.stationPresence.value,'待判断')
  p.state.serverOnline.value=true;p.state.serverFrameValid.value=true;p.state.result.value={time:1,sequence:1,people:[],zones:[{id:'whole',status:'Absent',attendance:0}]}
  assert.equal(p.state.currentPeopleCount.value,null,'contradictory face only revokes the no-person display')
  assert.equal(p.state.result.value.zones[0].attendance,0)
  const html=await p.render();assert.match(html,/仅人脸定位，不代表员工身份/)
  p.state.pause();assert.equal(p.state.quickFaces.value.length,0)
 }finally{p.close()}
})

test('recording pixels feed the face follower before any slow body timeline frame has arrived',async()=>{
 const p=page({mobile:false,canvasFactory:textureCanvas});p.state.source.value='File';await flush()
 const video={paused:false,readyState:2,currentTime:1,videoWidth:160,videoHeight:120,...faceTexture(),pause(){},removeAttribute(){},load(){}}
 try{
  p.state.video.value=video;p.state.ready.value=true;p.state.running.value=true;p.state.remoteMedia.value={assetId:'a'.repeat(32)}
  p.state.applyTimelineFrame(1);assert.equal(p.state.fastFaceFollower.diagnostics().frames,1)
  const box={x:40/160,y:20/120,w:70/160,h:80/120};p.state.fastFaceFollower.anchor({time:1,sequence:1,people:[{id:'face',box,faceBox:box,faceScore:.98,evidenceKind:'face'}]})
  video.currentTime=1.125;video.gray=faceTexture(2).gray;p.state.applyTimelineFrame(1.125)
  assert.equal(p.state.quickFaces.value.length,1);assert(p.state.quickFaces.value[0].displayBox.x>box.x)
  assert.equal(p.state.currentPeopleCount.value,null);assert.equal(p.state.result.value,null)
  p.state.clearVisual();assert.equal(p.state.quickFaces.value.length,0)
 }finally{p.close()}
})

test('actual cockpit follows current people at minute15 while historical timeline is still empty, without inventing attendance',async()=>{
 const p=page({mobile:false,canvasFactory:textureCanvas,actionResponse:action=>action==='Create'?{SessionNo:'test-session',Revision:0}:{}});p.mount();await flush();p.state.source.value='File';await flush()
 const video={paused:true,readyState:2,currentTime:900,videoWidth:160,videoHeight:120,...faceTexture(),pause(){this.paused=true},removeAttribute(){},load(){}}
 try{
  p.state.video.value=video;p.state.ready.value=true;p.state.running.value=true;p.state.remoteMedia.value={assetId:'a'.repeat(32)}
  p.state.edge.value='https://nas.example.com:1806';p.state.capabilities.value={personLocationsReady:true,personLocationsTransport:'direct',personLocationsModel:'test-person-model',personLocationsModelSha256:'a'.repeat(64)}
  assert.equal(p.state.currentLocation.value,null,'initial render precedes asynchronous session and location response')
  await p.state.ensureSession();p.state.startFastFaces();video.paused=false
  p.state.applyTimelineFrame(900)
  const box={x:40/160,y:20/120,w:70/160,h:80/120},frame={time:900,sequence:1,valid:true,people:[{id:'current-0',box,score:.95,locationOnly:true}]}
  p.state.currentPersonFrame.value=frame;p.state.visualFollower.anchor(frame,true)
  video.currentTime=900.125;video.gray=faceTexture(2).gray;p.state.applyTimelineFrame(900.125)
  assert.equal(p.state.result.value,null);assert.equal(p.state.currentPeopleCount.value,1);assert.equal(p.state.visiblePeople.value.length,1)
  assert.equal(p.state.stationPresence.value,'有人在位');assert.equal(p.state.activeZone.value.attendance,null)
  video.currentTime=900.375;video.gray=faceTexture(4).gray;p.state.applyTimelineFrame(900.375)
  assert.equal(p.state.visiblePeople.value.length,1);assert(p.state.visiblePeople.value[0].displayBox.x>box.x)
  video.currentTime=900.5;video.gray=faceTexture(0,true).gray;p.state.applyTimelineFrame(900.5)
  assert.equal(p.state.visiblePeople.value.length,0);assert.equal(p.state.currentPeopleCount.value,null)
  p.state.pause();assert.equal(p.state.currentPersonFrame.value,null)
 }finally{p.close()}
})

function faceTexture(dx=0,blank=false){const width=160,height=120,gray=new Uint8Array(width*height).fill(28);for(let y=20;y<100;y++)for(let x=40;x<110;x++)if(!blank&&x+dx<width)gray[y*width+x+dx]=(Math.imul(x+1,73856093)^Math.imul(y+1,19349663))&255;return {width,height,gray};}
// 真实采样器接收没有readyState的canvas，避免用read()的替身掩盖错误入口。
function textureCanvas(){const surface={width:0,height:0,gray:null,getContext(){return {drawImage(input){surface.gray=input.gray.slice();},getImageData(){const rgba=new Uint8ClampedArray(surface.width*surface.height*4);for(let i=0;i<surface.width*surface.height;i++)rgba.set([surface.gray[i],surface.gray[i],surface.gray[i],255],i*4);return {data:rgba};}};},toBlob(callback){callback(new Blob(['fixture']));}};return surface;}

test('mobile and coarse-pointer old nodes perform zero local texture/NCC work across every legacy entry while server capture remains enabled',async()=>{
 for(const device of [{mobile:true,coarsePointer:false},{mobile:false,coarsePointer:true}])for(const source of ['File','Camera']){
  const locationHooks={},counts={read:0,readCaptured:0,push:0,anchor:0,followRead:0},box={x:.25,y:.15,w:.3,h:.6};let captured=0;
  const p=page({...device,locationHooks,canvasFactory:textureCanvas,encodeFrame:async()=> 'original-capture-jpeg',frameCaptureAdapter:()=>({reset(){},close(){},read:async(_video,options)=>{captured++;options.onSnapshot({},options.clock());return {blob:new Blob(['fixture']),time:options.clock(),moving:false}}}),edgeResponse:path=>{assert.equal(path,'/detect');throw Error('test stops after actual server request');}});
  try{
   p.state.source.value=source;await flush();p.state.video.value={paused:false,readyState:4,currentTime:1,videoWidth:160,videoHeight:120,...faceTexture(),pause(){this.paused=true},load(){},removeAttribute(){}};
   p.state.ready.value=true;p.state.running.value=true;p.state.playing.value=true;p.state.serverOnline.value=true;p.state.serverFrameValid.value=true;p.state.session='legacy-owned';
   for(const sampler of [p.state.visualSampler,p.state.currentVisualSampler])for(const method of ['read','readCaptured'])sampler[method]=()=>{counts[method]++;throw Error('mobile local texture forbidden')};
   for(const follower of [p.state.visualFollower,p.state.fastFaceFollower])for(const method of ['push','anchor','read'])follower[method]=()=>{counts[method==='read'?'followRead':method]++;throw Error('mobile local NCC forbidden')};
   const time=p.state.currentTime(),body={time,sequence:1,valid:true,people:[{id:'body',box,score:.95}]};
   p.state.sampleVisual(time);p.state.tickVisual();p.state.captureFastFaceSnapshot({},time);
   locationHooks.face.onResult({time,sequence:1,valid:true,faces:[{box,score:.99}]});locationHooks.person.onResult(body);
   await locationHooks.person.capture();await locationHooks.face.capture();
   p.state.timeline.at=()=>({point:{time,valid:true,result:{time,sequence:1,people:body.people,zones:[]}},displayFresh:true,anchorEligible:true,fresh:true});p.state.timeline.progress=()=>({through:time+1});
   p.state.applyTimelineFrame(time);p.state.applyTimelineFrame(time+.125);p.state.asset='';await p.state.capture(true);
   assert.equal(captured,1);assert(p.requests.some(r=>r.path==='/detect'),'legacy server inference is still called');assert.equal(p.state.followTimer,0);assert.equal(p.state.localVisualFollowEnabled,false);assert.equal(p.state.minimumCaptureIntervalMs,500);
   assert.deepEqual(counts,{read:0,readCaptured:0,push:0,anchor:0,followRead:0});assert.equal(p.state.liveFollow.value,null);assert.equal(p.state.quickFaces.value.length,0);assert.equal(p.state.visiblePeople.value.length,0);
   const html=await p.render();assert.match(html,/低热|等待识别服务/);
  }finally{p.close();}
 }
});

test('legacy mobile never paints old body or face on advancing video; an exact paused original can still show server body coordinates',async()=>{
 const p=page();p.state.source.value='File';await flush();const box={x:.25,y:.15,w:.3,h:.6};
 try{
  p.state.video.value={paused:false,readyState:4,currentTime:10,load(){},removeAttribute(){},pause(){this.paused=true}};p.state.ready.value=true;p.state.running.value=true;p.state.playing.value=true;p.state.clock.value=10;p.state.serverOnline.value=true;p.state.serverFrameValid.value=true;
  p.state.currentPersonFrame.value={time:10,sequence:1,valid:true,people:[{id:'body',box,score:.95}]};p.state.fastFaceFollowing.value={time:10,people:[{id:'face',displayBox:box}]};p.state.followed.value={time:10,sequence:1,people:[{id:'fake-local',displayBox:box}],complete:true};
  assert.equal(p.state.visiblePeople.value.length,0);assert.equal(p.state.quickFaces.value.length,0);assert.equal(p.state.liveFollow.value,null);
  p.state.video.value.paused=true;p.state.playing.value=false;assert.equal(p.state.visiblePeople.value.length,1);assert.equal(p.state.visiblePeople.value[0].id,'body');
  p.state.video.value.currentTime=10.04;p.state.clock.value=10.04;assert.equal(p.state.visiblePeople.value.length,0);assert.equal(p.state.quickFaces.value.length,0);
 }finally{p.close();}
});

test('actual fast face capture stores its exact canvas and replays a delayed face through subsequent real texture frames',async()=>{
 const p=page({mobile:false,canvasFactory:textureCanvas}),box={x:40/160,y:20/120,w:70/160,h:80/120};
 const video={paused:false,readyState:2,videoWidth:160,videoHeight:120,...faceTexture()};
 try{
  const original=await p.state.fastFaceCapture.read(video,()=>1,p.state.captureFastFaceSnapshot);
  assert.equal(original.time,1);assert.equal(p.state.fastFaceFollower.diagnostics().frames,1);
  video.gray=faceTexture(1).gray;await p.state.fastFaceCapture.read(video,()=>1.125,p.state.captureFastFaceSnapshot);
  video.gray=faceTexture(2).gray;await p.state.fastFaceCapture.read(video,()=>1.25,p.state.captureFastFaceSnapshot);
  p.state.fastFaceFollower.anchor({time:1,sequence:1,people:[{id:'face',box,faceBox:box,faceScore:.98,evidenceKind:'face'}]});
  const replay=p.state.fastFaceFollower.read(1.25);assert.equal(replay.people.length,1);assert(Math.abs(replay.people[0].displayBox.x-box.x-2/160)<.001);
 }finally{p.close();}
});

test('actual RF failure clears body anchors but preserves the fast face sampling clock and clears an occluded face',async()=>{
 const p=page({mobile:false,canvasFactory:textureCanvas,edgeResponse:path=>{assert.equal(path,'/detect');throw Error('RF unavailable');}}),box={x:40/160,y:20/120,w:70/160,h:80/120};
 const video={paused:false,readyState:2,currentTime:1,videoWidth:160,videoHeight:120,...faceTexture(),pause(){this.paused=true},removeAttribute(){},load(){}};
 try{
  p.state.video.value=video;p.state.ready.value=true;p.state.running.value=true;p.state.session='own';p.state.asset='existing-asset';
  const now=p.state.currentTime();p.state.captureFastFaceSnapshot(video,now);p.state.fastFaceFollower.anchor({time:now,sequence:1,people:[{id:'face',box,faceBox:box,faceScore:.98,evidenceKind:'face'}]});
  p.state.tickVisual();assert.equal(p.state.quickFaces.value.length,1);
  await p.state.capture(true);assert.equal(p.state.serverOnline.value,false);assert.equal(p.state.followed.value,null);
  const before=p.state.clock.value;video.currentTime=1.125;video.gray=faceTexture(0,true).gray;
  await new Promise(resolve=>setTimeout(resolve,160));
  assert(p.state.clock.value>before,'independent sampling ticker continues after RF failure');assert.equal(p.state.quickFaces.value.length,0,'new occlusion clears the face rather than preserving a stale box');
 }finally{p.close();}
});

// 执行真实 SFC 的新通道接线；网络泵的迟到/取消由 server-tracking 单测独立覆盖。
test('actual new-capability page shows the submitted portrait canvas and disables all browser texture sampling',async()=>{
 let callbacks,starts=[],stops=0,draws=[];
 const cap={detectorReady:true,serverTrackingReady:true,serverTrackingProtocol:'VisionTrackingFrame/1',serverTrackingAlgorithm:'OpenCV-KCF-work640-230400+initial-appearance/2',serverTrackingTransport:'direct',serverTrackingBatchProtocol:'VisionTrackingBatch/1',serverTrackingBatchMaxFrames:5,personLocationsReady:true,personLocationsTransport:'direct',personLocationsModel:'registered',personLocationsModelSha256:'a'.repeat(64)};
 const p=page({edgeResponse:async()=>cap,canvasFactory:()=>{throw Error('Browser texture work forbidden');},trackingAdapter:options=>{callbacks=options;return {start:s=>starts.push(s),stop(){stops++;options.clear();},close(){options.clear();}};}});
 try{
  p.mount();await flush();p.state.session='formal-session';p.state.video.value={paused:false,readyState:4,videoWidth:1080,videoHeight:1920,currentTime:1,pause(){this.paused=true},removeAttribute(){},load(){}};
  p.state.stage.value={clientWidth:360,clientHeight:500};p.state.trackingCanvas.value={width:0,height:0,dataset:{},getContext:()=>({drawImage:(...args)=>draws.push(args)})};
  p.state.ready.value=true;p.state.running.value=true;p.state.playing.value=true;p.state.startFastFaces();
  assert.equal(starts.length,1);assert.equal(starts[0].generation,1);assert.equal(starts[0].batch,true);assert.equal(starts[0].algorithm,cap.serverTrackingAlgorithm);assert.equal(p.state.serverTrackingMode.value,true);
  let localFollowCalls=0;for(const follower of [p.state.visualFollower,p.state.fastFaceFollower])for(const key of ['read','push','anchor'])follower[key]=()=>{localFollowCalls++;throw Error('server mode must never use local NCC')};
  p.state.sampleVisual();p.state.tickVisual();assert.equal(p.state.followTimer,0);assert.equal(p.state.currentPersonSession,'');assert.equal(p.state.fastFaceSession,'');
  p.state.applyTimelineFrame(1);p.state.captureFastFaceSnapshot({},1);assert.equal(localFollowCalls,0);
  const surface={jpeg:'same-submitted-frame'},packet={time:1.123456,sequence:1,imageSha256:'c'.repeat(64),width:720,height:1280,valid:true,people:[],faces:[],personCountKnown:false,faceCountKnown:false};
  assert.deepEqual(p.state.trackingCanvas.value.dataset,{});
  callbacks.present({surface,time:1.123456,width:720,height:1280},packet);
  assert.equal(p.state.trackingCanvas.value.dataset.presentedPts,'1.123456');assert.equal(p.state.trackingCanvas.value.dataset.presentedSequence,'1');assert.equal(p.state.trackingCanvas.value.dataset.presentedFramehash,packet.imageSha256);
  assert.equal(draws[0][0],surface);assert.equal(p.state.currentPeopleCount.value,null);assert.equal(p.state.stationPresence.value,'待判断');
  assert.equal(p.state.overlayStyle.value.width,'281.25px');assert.equal(p.state.overlayStyle.value.height,'500px');assert.equal(p.state.svgSize.value.w,720);
  const html=await p.render();assert.match(html,/server-tracking-stage/);assert.match(html,/500ms\/帧/);assert.doesNotMatch(html,/采样上限 5 帧\/秒/);assert.match(html,/服务端当前原帧同步分析画面/);assert.equal(callbacks.minimumCaptureIntervalMs,500);
  callbacks.onState({status:'Ready',captureIntervalMs:500,httpPerFrameMs:711,captureWorkMs:42,capturePtsGapMs:650,bufferedFrames:3,queuedFrames:1,readyFrames:0,continuity:'Unknown'});
  const slowHtml=await p.render();assert.match(slowHtml,/连续覆盖待判断/);assert.match(slowHtml,/data-capture-interval-ms="500"/);assert.match(slowHtml,/data-http-per-frame-ms="711"/);assert.equal(p.state.currentPeopleCount.value,null);assert.equal(p.state.stationPresence.value,'待判断');
  p.state.onTrackingSeeking();assert.equal(p.state.trackingFrame.value,null);assert.equal(p.state.trackingCanvas.value.width,0);assert.deepEqual(p.state.trackingCanvas.value.dataset,{});
  p.state.onSeek();assert.equal(starts.length,2);assert.equal(starts[1].generation,2);
  p.state.pause();assert.equal(p.state.running.value,false);assert.equal(p.state.trackingFrame.value,null);assert(stops>=2);
 }finally{p.close();}
});

test('actual new-mode pause clears display boxes; old nodes keep the existing video path',async()=>{
 let callbacks;
 const p=page({trackingAdapter:options=>{callbacks=options;return {start(){},stop(){options.clear();},close(){options.clear();}};}});
 try{
  p.mount();await flush();assert.equal(p.state.serverTrackingMode.value,false);
  p.state.capabilities.value={serverTrackingReady:true,serverTrackingProtocol:'VisionTrackingFrame/1',serverTrackingTransport:'direct'};await flush();
  p.state.ready.value=true;p.state.running.value=true;p.state.playing.value=true;p.state.trackingFrame.value={valid:true,people:[],faces:[],personCountKnown:true,faceCountKnown:true};
  assert.equal(p.state.currentPeopleCount.value,0);p.state.onVideoPause();assert.equal(p.state.trackingFrame.value,null);assert.equal(p.state.currentPeopleCount.value,null);assert.equal(p.state.trackingDisplay.value,false);
 }finally{p.close();}
});

function helmetPageFixture(){
 const h=actual['helmet-candidate'],cap={detectorReady:true,behaviorModelConfigured:false,serverTrackingReady:true,serverTrackingProtocol:'VisionTrackingFrame/1',serverTrackingTransport:'direct',helmetCandidateReady:true,helmetCandidateProtocol:h.HELMET_PROTOCOL,helmetCandidateProfile:h.HELMET_PROFILE,helmetCandidateModelSha256:h.HELMET_MODEL_SHA,helmetCandidateAccuracyValidated:false,helmetCandidateMode:'candidate',helmetCandidateMaxSourceAgeMs:2000,helmetCandidateMaxResultAgeMs:4000};
 let callbacks,reply;const p=page({edgeResponse:async(path)=>path==='/capabilities'?cap:path==='/helmet-candidates'?new Promise(resolve=>{reply=resolve}):{},trackingAdapter:options=>{callbacks=options;return {start(){},stop(){options.clear()},close(){options.clear()}}}});
 const tracking={protocol:'VisionTrackingFrame/1',action:'TrackCurrentFrame',owner:'ordinary-user',tenant:'iTdos',session:'tracking-session',source:'tracking-source',generation:1,sequence:1,time:1,imageSha256:'1'.repeat(64),pixelSha256:'2'.repeat(64),frameId:'3'.repeat(32),width:640,height:360,valid:true,personCountKnown:true,faceCountKnown:true,people:[{trackId:'4'.repeat(20),box:{x:.2,y:.1,w:.3,h:.8}}],faces:[]};
 tracking.observation=JSON.stringify(tracking);tracking.signature='A'.repeat(43)+'=';
 const headBox={x:.25,y:.12,w:.08,h:.1},candidate={protocol:h.HELMET_PROTOCOL,profile:h.HELMET_PROFILE,modelSha256:h.HELMET_MODEL_SHA,status:'Candidate',reason:'CandidateInference',binding:{pixelSha256:tracking.pixelSha256,width:640,height:360,time:1,pts:null,timeBase:null},headCandidates:[{state:'Helmet',box:headBox,score:.747}],people:[{personIndex:0,trackId:tracking.people[0].trackId,state:'Helmet',reason:'UniqueHeadAssociation',headBox,score:.747}],phone:null,photo:null,displayOnly:true,accuracyValidated:false};
 const response={protocol:h.HELMET_PROTOCOL,action:'LocateHelmetCandidates',...Object.fromEntries(['owner','tenant','session','source','generation','sequence','time','frameId','imageSha256','pixelSha256','width','height'].map(key=>[key,tracking[key]])),sourceObservationSha256:createHash('sha256').update(tracking.observation).digest('hex'),pts:null,timeBase:null,wallTimeMs:1,expiresAtWallMs:4001,nodeVersion:'1.9.18',displayOnly:true,accuracyValidated:false,helmetCandidate:candidate};response.observation=JSON.stringify(response);response.signature='A'.repeat(43)+'=';
 const listeners=[];let live=true;const receivedAt=performance.now(),pixels={image:'original-jpeg',surface:{},time:1,width:640,height:360},lease={capturedAt:receivedAt-100,receivedAt,expiresAt:receivedAt+5900,get frame(){return live?pixels:null},get tracking(){return live?tracking:null},isActive:()=>live,onRelease:fn=>listeners.push(fn),release(){if(live){live=false;listeners.forEach(fn=>fn())}}};
 return {p,cap,tracking,candidate,response,lease,get callbacks(){return callbacks},respond(){assert(reply);reply(response)}};
}

test('actual cockpit shows .747 helmet only on the same presented frame, then moves it to explicit history with no phone/photo claims',async()=>{
 const f=helmetPageFixture(),{p}=f;
 try{
  p.mount();await flush();p.state.trackingCanvas.value={dataset:{},getContext:()=>({drawImage(){}})};p.state.stage.value={clientWidth:400,clientHeight:225};p.state.ready.value=true;p.state.running.value=true;p.state.playing.value=true;
  f.callbacks.present(f.lease.frame,f.tracking);assert(f.callbacks.offerCandidate(f.lease));await flush();assert.equal(p.state.visiblePeople.value.length,1);assert.equal(p.state.currentHelmetCandidate.value,null,'PPE does not delay the body frame');
  f.respond();for(let i=0;i<20&&!p.state.helmetHistory.value;i++){await new Promise(r=>setImmediate(r));await flush();}
  assert.equal(p.state.currentHelmetCandidate.value?.people[0].score,.747);assert.equal(p.state.visiblePeople.value[0].helmetCandidate.score,.747);assert.equal(p.state.behaviorMetric('helmet').value,'疑似已戴');assert.match(p.state.personLabel(p.state.visiblePeople.value[0]),/疑似已戴帽 75%/);
  assert.equal(p.state.behaviorMetric('phoneUse').value,'未配置');assert.equal(p.state.behaviorMetric('photographing').value,'未配置');assert.equal(p.state.result.value,null);
  let html=await p.render();assert.match(html,/本原帧安全帽候选位置/);assert.match(html,/历史安全帽 · 00:00:01/);assert.match(html,/疑似已戴帽 75%/);assert.match(html,/已判断1人 \/ 待判断0人/);
  const next={...f.tracking,sequence:2,time:1.5,imageSha256:'5'.repeat(64),frameId:'6'.repeat(32)};f.callbacks.present({...f.lease.frame,time:1.5},next);
  assert.equal(p.state.currentHelmetCandidate.value,null);assert.equal(p.state.visiblePeople.value[0].helmetCandidate,undefined);assert.equal(p.state.behaviorMetric('helmet').value,'待判断');assert.equal(p.state.helmetHistory.value.packet.time,1);
  p.state.helmetHistoryOpen.value=true;html=await p.render();assert.match(html,/不代表当前画面或正式违规/);assert.match(html,/data:image\/jpeg;base64,original-jpeg/);
  p.state.helmetHistoryOpen.value=false;await p.render();f.lease.release();await flush();assert.equal(p.state.helmetHistoryImage(),'');p.state.helmetHistoryOpen.value=true;html=await p.render();assert.doesNotMatch(html,/data:image\/jpeg;base64,original-jpeg/);assert.match(html,/原帧已按六秒上限释放/);
  p.state.pause();assert.equal(p.state.helmetHistory.value,null);assert.equal(p.state.helmetHistoryOpen.value,false);
 }finally{f.lease.release();p.close();}
});

test('PPE arriving after the displayed frame advanced is history only, and an old source response after pause is discarded',async()=>{
 for(const cancel of [false,true]){
  const f=helmetPageFixture(),{p}=f;
  try{
   p.mount();await flush();p.state.trackingCanvas.value={dataset:{},getContext:()=>({drawImage(){}})};p.state.ready.value=true;p.state.running.value=true;p.state.playing.value=true;
   f.callbacks.present(f.lease.frame,f.tracking);assert(f.callbacks.offerCandidate(f.lease));await flush();
   if(cancel)p.state.pause();else f.callbacks.present({...f.lease.frame,time:2},{...f.tracking,time:2,sequence:2,imageSha256:'7'.repeat(64)});
   f.respond();for(let i=0;i<10;i++){await new Promise(r=>setImmediate(r));await flush();}
   assert.equal(p.state.currentHelmetCandidate.value,null);assert(p.state.visiblePeople.value.every(person=>!person.helmetCandidate));
   assert.equal(!!p.state.helmetHistory.value,!cancel);assert.equal(p.state.result.value,null);
  }finally{f.lease.release();p.close();}
 }
});

test('native cockpit presents helmet candidates at .6 without bypassing missing head evidence or the behavior switch',async()=>{
 const f=helmetPageFixture(),{p}=f,n=actual['file-frame-display'];
 try{
  p.mount();await flush();p.state.source.value='File';await flush();p.state.capabilities.value={...f.cap,fileFrameDisplayReady:true,fileFrameDisplayTransport:'direct',fileFrameDisplayProtocol:n.FILE_FRAME_PROTOCOL,fileFrameDisplayPipeline:n.FILE_FRAME_PIPELINE,fileFrameDisplayPipelineHash:n.FILE_FRAME_PIPELINE_HASH,fileFrameDisplayModelSha256:n.FILE_FRAME_MODEL_SHA,fileFrameDisplayAccuracyValidated:false};p.state.remoteMedia.value={assetId:'a'.repeat(32)};await flush();
  const candidate=JSON.parse(JSON.stringify(f.candidate));candidate.binding={...candidate.binding,width:1920,height:1080,pts:25,timeBase:{num:1,den:25}};candidate.people[0].trackId=null;
  p.state.nativeFileFrame.value={valid:true,coverage:'Full',actualTime:1,people:f.tracking.people,faces:[],faceKnown:true,helmetCandidate:candidate};p.state.clock.value=1;
  assert.equal(p.state.fileFrameMode.value,true);assert.equal(p.state.behaviorMetric('helmet').value,'疑似已戴');assert.equal(p.state.visiblePeople.value[0].helmetCandidate.score,.747);assert.match(p.state.personLabel(p.state.visiblePeople.value[0]),/人员 · 疑似已戴帽/);
  p.state.nativeFileFrame.value={...p.state.nativeFileFrame.value,helmetCandidate:null};assert.equal(p.state.behaviorMetric('helmet').value,'待判断');assert.equal(p.state.visiblePeople.value[0].helmetCandidate,undefined);
  const headOnly={...candidate,status:'Unknown',reason:'PersonAssociationUnknown',people:[],headCandidates:[{state:'NoHelmet',box:candidate.headCandidates[0].box,score:.889}]};
  p.state.nativeFileFrame.value={...p.state.nativeFileFrame.value,people:[],faces:[{box:candidate.headCandidates[0].box,score:.99}],helmetCandidate:headOnly};
  assert.equal(p.state.visiblePeople.value.length,0);assert.equal(p.state.unassociatedHelmetHeads.value.length,1);assert.equal(p.state.behaviorMetric('helmet').value,'头部候选');assert.equal(p.state.behaviorMetric('helmet').count,0);assert.match(p.state.behaviorMetric('helmet').detail,/人员关联待确认/);assert.equal(p.state.result.value,null);
  p.state.ready.value=true;const headHtml=await p.render();assert.match(headHtml,/头部候选，人员关联待确认/);assert.match(headHtml,/疑似裸头/);
  p.state.nativeFileFrame.value={...p.state.nativeFileFrame.value,people:f.tracking.people,faces:[]};
  p.state.nativeFileFrame.value={...p.state.nativeFileFrame.value,helmetCandidate:candidate};p.state.enableBehavior.value=false;assert.equal(p.state.behaviorMetric('helmet').value,'未开启');assert.equal(p.state.visiblePeople.value[0].helmetCandidate,undefined);
 }finally{p.close();}
});

test('platform relay and old node cannot submit the direct-only PPE route even when an unrelated capability looks ready',async()=>{
 for(const mode of ['platform','old-node','missing-display','file-missing-native-display']){
  const f=helmetPageFixture(),{p}=f;
  try{
   p.mount();await flush();if(mode==='platform'){p.state.connection.value='platform';await flush();p.state.capabilities.value=f.cap;}else if(mode==='old-node')p.state.capabilities.value={...f.cap,helmetCandidateReady:false};else if(mode==='missing-display')p.state.capabilities.value={...f.cap,serverTrackingReady:false};else{p.state.source.value='File';await flush();p.state.capabilities.value={...f.cap,fileFrameDisplayReady:false};}
   await flush();p.state.ready.value=true;p.state.running.value=true;p.state.playing.value=true;
   assert.equal(f.callbacks.offerCandidate(f.lease),false);await flush();assert(!p.requests.some(request=>request.path==='/helmet-candidates'));
   if(mode==='platform'){assert.equal(p.state.behaviorCapability('helmet').value,'需直连');assert.equal(p.state.behaviorService.value.ready,false);}
   if(mode.includes('missing')){assert.equal(p.state.behaviorCapability('helmet').value,'需同步节点');assert.equal(p.state.helmetCandidateAvailable.value,false);assert.equal(p.state.behaviorService.value.ready,false);}
  }finally{f.lease.release();p.close();}
 }
});

// 真实 SFC capture 及现有退避计时器；只替换媒体/HTTP边界，不复制调度实现。
function manualCaptureTimers(){let next=0;const pending=new Map();return {pending,setTimeout(fn,delay){const id=++next;pending.set(id,{fn,delay});return id},clearTimeout(id){pending.delete(id)},runDelay(delay){const item=[...pending].find(([,v])=>v.delay===delay);assert(item,'scheduled '+delay);pending.delete(item[0]);item[1].fn()}}}
function busyError(status=429,path='/detect'){return typedApi.EdgeHttpError?new typedApi.EdgeHttpError(status,path,'节点暂忙'):Object.assign(Error('节点暂忙'),{status,path})}
async function samplingPage(edgeResponse,actionResponse){
 const timerApi=manualCaptureTimers(),p=page({timerApi,edgeResponse,actionResponse:actionResponse||((action,body)=>({Revision:1,Result:{time:JSON.parse(body.Observation).time,sequence:1,people:[]}}))});
 p.state.source.value='File';await flush();p.state.video.value={paused:false,seeking:false,readyState:4,currentTime:1,videoWidth:640,videoHeight:360,pause(){this.paused=true},removeAttribute(){},load(){}};
 p.state.session='own';p.state.asset='existing';p.state.ready.value=true;p.state.running.value=true;p.state.serverOnline.value=true;return {...p,timerApi};
}
function acceptedPacket(options){const b=JSON.parse(options.body);return {observation:JSON.stringify({session:b.session,time:b.time,sequence:b.sequence,valid:true}),signature:'test-signature',elapsedMs:10,behaviorModelReady:false}}

test('actual detect Busy waits with prior connectivity but no valid frame; scheduled retry needs Process acceptance before Ready',async()=>{
 let calls=0,finishProcess;const p=await samplingPage((url,options)=>{assert.equal(url,'/detect');if(++calls===1)throw busyError();return acceptedPacket(options)},()=>new Promise(resolve=>{finishProcess=resolve}));
 try{
  p.state.serverFrameValid.value=true;await p.state.capture();assert.equal(p.state.serverOnline.value,true);assert.equal(p.state.serverFrameValid.value,false);
  assert.equal(p.state.samplingState.value,'WaitingForNode');assert.equal(p.state.error.value,'');assert.equal(p.actions.filter(x=>x.action==='Process').length,0);
  assert.match(await p.render(),/历史统计等待上一任务，当前无新增有效观测/);assert.equal(p.state.captureBudget.delay(),1000);
  p.timerApi.runDelay(1000);await flush();assert.equal(calls,2);assert.equal(p.state.samplingState.value,'WaitingForNode');assert.equal(p.state.serverFrameValid.value,false);
  finishProcess({Revision:1,Result:{time:1,sequence:2,people:[]}});await flush();
  assert.equal(p.state.samplingState.value,'Ready');assert.equal(p.state.serverFrameValid.value,true);assert.equal(p.state.captureBudget.delay(),500);assert.equal(p.state.error.value,'');
 }finally{p.close()}
})
test('repeated Busy stays unknown, preserves unrelated red errors and never claims a previously offline node is online',async()=>{
 const p=await samplingPage(()=>{throw busyError()});try{
  p.state.serverOnline.value=false;p.state.error.value='other actual failure';await p.state.capture();assert.equal(p.state.serverOnline.value,false);assert.equal(p.state.error.value,'other actual failure');
  p.timerApi.runDelay(1000);await flush();assert.equal(p.state.samplingState.value,'WaitingForNode');assert.equal(p.state.captureBudget.delay(),2000);assert.equal(p.state.serverFrameValid.value,false);assert.equal(p.actions.length,0);
 }finally{p.close()}
})
test('pause and source replacement invalidate both delayed Busy replies and their automatic retry',async()=>{
 for(const change of ['pause','source']){let reject;const p=await samplingPage(()=>new Promise((_,r)=>{reject=r}));try{
  const first=p.state.capture();await flush();if(change==='pause')p.state.pause();else {p.state.source.value='Camera';await flush()};reject(busyError());await first;await flush();
  assert.equal(p.state.running.value,false);assert.equal(p.state.samplingState.value,'Idle');assert.equal(p.state.error.value,'');assert.equal(p.timerApi.pending.size,0);assert.equal(p.requests.length,1);
 }finally{p.close()}}
 const p=await samplingPage(()=>{throw busyError()});try{await p.state.capture();p.state.pause();assert.equal(p.timerApi.pending.size,0);assert.equal(p.state.samplingState.value,'Idle')}finally{p.close()}
})
test('HTTP403/500, wrong-route429, plain Busy and rejected Process remain real errors',async()=>{
 for(const error of [busyError(403),busyError(500),busyError(429,'/assets'),Error('视觉节点正在处理上一帧')]){const p=await samplingPage(()=>{throw error});try{
  await p.state.capture();assert.equal(p.state.serverOnline.value,false);assert.equal(p.state.serverFrameValid.value,false);assert.equal(p.state.samplingState.value,'Error');assert.equal(p.state.error.value,error.message);
 }finally{p.close()}}
 const p=await samplingPage((url,options)=>acceptedPacket(options),()=>{throw Error('检测帧签名无效')});try{await p.state.capture();assert.equal(p.state.samplingState.value,'Error');assert.equal(p.state.serverFrameValid.value,false);assert.match(p.state.error.value,/签名无效/)}finally{p.close()}
})
