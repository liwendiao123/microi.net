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

function page({storage=new Map(),bootstrap=()=>({EdgePublicBase:'https://nas.example.com:1806',Sessions:[],ExampleVideos:[]})}={}){
 const mounted=[],unmounted=[],requests=[],registration=actual['edge-origin'].createEdgeRegistration(),scope=vue.effectScope()
 const monitor={defaultEdgeBase:()=> 'platform',registerEdgeBase:value=>registration.set(value),monitorAction:async action=>{assert.equal(action,'Bootstrap');return bootstrap()},edgeRequest:async(base,path)=>{
  if(base!=='platform')registration.resolve(base,'https://api.example.com')
  requests.push({base,path});return path==='/streams'?[]:{detectorReady:true,behaviorModelConfigured:true}
 }}
 const context={exports:{},require:name=>{
  if(name==='vue')return {...vue,onMounted:fn=>mounted.push(fn),onUnmounted:fn=>unmounted.push(fn)}
  if(name==='../monitor-api')return monitor
  if(name==='../vision-api')return {createRequestId:()=> 'test',fileToBase64:()=>{throw Error('No video sampling in connection test')}}
  if(name.endsWith('.vue'))return {default:{render:()=>vue.h('svg',{'aria-hidden':'true'})}}
  const module=actual[name.replace('../','').replace('.js','')];assert(module,'Unexpected import '+name)
  return name==='../camera-source.js'?{...module,defaultVideoSource:()=>module.defaultVideoSource({userAgent:'iPhone'})}:module
 },window:{sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},addEventListener(){},removeEventListener(){},setTimeout},navigator:{mediaDevices:{}},document:{addEventListener(){},removeEventListener(){}},location:{origin:'https://api.example.com'},ResizeObserver:class{observe(){}disconnect(){}},URL,AbortController,setTimeout,clearTimeout,performance,console}
 vm.runInNewContext(compiled,context,{filename:'MonitorPage.connection-test.js'})
 const state=scope.run(()=>context.exports.default.setup({context:{apiBase:'https://api.example.com',osClient:'iTdos'}},{expose(){}}))
 return {state,requests,storage,render(){return renderToString(vue.createSSRApp({setup:()=>state,render:renderModule.exports.render}))},mount(){for(const fn of mounted)fn()},close(){for(const fn of unmounted)fn();scope.stop()}}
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
