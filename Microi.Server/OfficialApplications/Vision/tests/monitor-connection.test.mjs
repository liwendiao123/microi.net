import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import {createRequire} from 'node:module'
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
for(const name of ['monitoring-rules','media-playback','service-state','edge-connection','hls-playback','camera-source','browser-observations','capture-budget','visual-follow','behavior-jobs','edge-origin'])actual[name]=await import('../src/'+name+'.js')
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();await vue.nextTick()}

function page({storage=new Map(),bootstrap=()=>({EdgePublicBase:'https://nas.example.com:1806',Sessions:[],ExampleVideos:[]}),edgeResponse,actionResponse,mediaDevices={},hlsAdapter,nextTick=vue.nextTick}={}){
 const mounted=[],unmounted=[],requests=[],actions=[],registration=actual['edge-origin'].createEdgeRegistration(),scope=vue.effectScope(),timers=new Set()
 // 夹具会手动提前触发续票，保留的原定时器也必须在退出时回收，不能等 180 秒自然到期。
 const ownedTimeout=(fn,delay)=>{const id=setTimeout(()=>{timers.delete(id);fn()},delay);timers.add(id);return id}
 const monitor={defaultEdgeBase:()=> 'platform',edgeBase:()=> 'https://api.example.com',registerEdgeBase:value=>registration.set(value),monitorAction:async(action,body)=>{actions.push({action,body});if(action==='Bootstrap')return bootstrap();assert(actionResponse,'Unexpected action '+action);return actionResponse(action,body)},edgeRequest:async(base,path,options)=>{
  if(base!=='platform')registration.resolve(base,'https://api.example.com')
  requests.push({base,path});if(edgeResponse)return edgeResponse(path,options);return path==='/streams'?[]:{detectorReady:true,behaviorModelConfigured:true}
 }}
 const context={exports:{},require:name=>{
  if(name==='vue')return {...vue,nextTick,onMounted:fn=>mounted.push(fn),onUnmounted:fn=>unmounted.push(fn)}
  if(name==='../monitor-api')return monitor
  if(name==='../vision-api')return {createRequestId:()=> 'test',fileToBase64:()=>{throw Error('No video sampling in connection test')}}
  if(name.endsWith('.vue'))return {default:{render:()=>vue.h('svg',{'aria-hidden':'true'})}}
  const module=actual[name.replace('../','').replace('.js','')];assert(module,'Unexpected import '+name)
  if(name==='../hls-playback.js'&&hlsAdapter)return {createHlsPlayback:hlsAdapter}
  return name==='../camera-source.js'?{...module,defaultVideoSource:()=>module.defaultVideoSource({userAgent:'iPhone'})}:module
 },window:{sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},addEventListener(){},removeEventListener(){},setTimeout:ownedTimeout},navigator:{mediaDevices},document:{addEventListener(){},removeEventListener(){}},location:{origin:'https://api.example.com'},ResizeObserver:class{observe(){}disconnect(){}},URL,AbortController,setTimeout:ownedTimeout,clearTimeout,performance,console}
 vm.runInNewContext(compiled,context,{filename:'MonitorPage.connection-test.js'})
 const state=scope.run(()=>context.exports.default.setup({context:{apiBase:'https://api.example.com',osClient:'iTdos'}},{expose(){}}))
 return {state,requests,actions,storage,render(){return renderToString(vue.createSSRApp({setup:()=>state,render:renderModule.exports.render}))},mount(){for(const fn of mounted)fn()},close(){for(const fn of unmounted)fn();for(const id of timers)clearTimeout(id);timers.clear();scope.stop()}}
}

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
 },actionResponse:(action,body)=>{assert.equal(action,'Create');return {SessionNo:body.SessionNo,Revision:0}}})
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
