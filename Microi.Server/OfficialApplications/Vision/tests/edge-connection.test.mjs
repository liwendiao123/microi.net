import {test} from 'node:test'
import assert from 'node:assert/strict'
import {connectionPreferenceKey,readConnectionPreference,saveConnectionPreference,selectBootstrapEdge,createServiceProbe} from '../src/edge-connection.js'
import {defaultVideoSource} from '../src/camera-source.js'

const settings={current:'platform',registered:'https://nas.example.com:1806',previousRegistered:'',fallback:'platform',preference:'',hostOrigin:'https://api.example.com'}
const choose=values=>selectBootstrapEdge({...settings,...values})
test('fresh public Bootstrap and reload use its verified public address, including a legacy fallback returned by the server',()=>{
 assert.equal(choose({}),settings.registered)
 assert.equal(choose({registered:'https://legacy.example.com'}),'https://legacy.example.com')
 assert.equal(choose({current:settings.registered,previousRegistered:settings.registered}),settings.registered)
 assert.equal(choose({fallback:'http://127.0.0.1:61502'}),settings.registered)
})
test('explicit relay selection survives Bootstrap refresh and browser reload without storing URLs or credentials',()=>{
 const data=new Map(),storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}
 const key=connectionPreferenceKey('https://api.example.com/','iTdos')
 saveConnectionPreference(storage,key,'platform')
 const preference=readConnectionPreference(storage,key)
 assert.equal(preference,'platform');assert.equal(choose({preference}),'platform')
 assert.deepEqual(JSON.parse(data.get(key)),{version:1,mode:'platform'})
 assert.equal(readConnectionPreference(storage,connectionPreferenceKey('https://other.example.com','iTdos')),'')
 assert.equal(readConnectionPreference(storage,connectionPreferenceKey('https://api.example.com','other')),'')
 saveConnectionPreference(storage,key,'direct');assert.equal(choose({preference:readConnectionPreference(storage,key)}),settings.registered)
})
test('missing, old, malformed or unavailable browser preferences use current Bootstrap, never saved addresses',()=>{
 for(const value of [null,'platform','"platform"','{"mode":"platform"}','{"version":0,"mode":"platform"}','{"version":1,"mode":"https://evil.example.com"}','not json']){
  const preference=readConnectionPreference({getItem:()=>value},'key');assert.equal(preference,'');assert.equal(choose({preference}),settings.registered)
 }
 const denied={getItem(){throw Error('disabled')},setItem(){throw Error('disabled')}}
 assert.equal(readConnectionPreference(denied,'key'),'');assert.doesNotThrow(()=>saveConnectionPreference(denied,'key','direct'))
})
test('replacement, removal and invalid registration fallback revoke the old direct endpoint',()=>{
 const previousRegistered='https://old.example.com'
 for(const preference of ['','direct']){
  assert.equal(choose({current:previousRegistered,previousRegistered,preference}),settings.registered)
  assert.equal(choose({current:previousRegistered,previousRegistered,registered:'',preference}),'platform')
  assert.equal(choose({current:previousRegistered,previousRegistered,registered:'',preference,fallback:'http://127.0.0.1:61502'}),'http://127.0.0.1:61502')
 }
 assert.equal(choose({current:'https://evil.example.com',preference:'direct'}),settings.registered)
 assert.equal(choose({current:'https://api.example.com/vision',preference:'direct'}),'https://api.example.com/vision')
 assert.equal(choose({current:'http://127.0.0.1:61502',registered:'',preference:'direct'}),'http://127.0.0.1:61502')
})
test('camera/file/gateway selection has no effect on connection; mobile default remains Camera',()=>{
 assert.equal(defaultVideoSource({userAgent:'Android Mobile'}),'Camera')
 assert.equal(defaultVideoSource({userAgent:'iPhone'}),'Camera')
 assert.equal(defaultVideoSource({userAgent:'Windows NT',maxTouchPoints:0}),'File')
 for(const source of ['Camera','File','Gateway'])assert.equal(choose({source}),settings.registered)
})
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
test('changing address cancels old probe; late old success cannot overwrite current capabilities',async()=>{
 const requests=[],states=[],a=deferred(),b=deferred()
 const probe=createServiceProbe((target,signal)=>{requests.push({target,signal});return target==='platform'?a.promise:b.promise},v=>states.push(v))
 const old=probe.run('platform');await Promise.resolve()
 const fresh=probe.run(settings.registered);await Promise.resolve()
 assert.equal(requests.length,2);assert.equal(requests[0].signal.aborted,true)
 a.resolve({detectorReady:true,behaviorModelConfigured:false});await old
 assert.equal(states.at(-1).checking,true);assert.equal(states.at(-1).capabilities,null)
 b.resolve({detectorReady:true,behaviorModelConfigured:true});await fresh
 assert.equal(states.at(-1).checking,false);assert.equal(states.at(-1).capabilities.behaviorModelConfigured,true)
})
test('duplicate probes share one request; cleared state and late failure cannot reopen a previous connection',async()=>{
 let count=0;const pending=deferred(),states=[]
 const probe=createServiceProbe(()=>{count++;return pending.promise},v=>states.push(v))
 const first=probe.run(settings.registered);assert.equal(probe.run(settings.registered),first);await Promise.resolve();assert.equal(count,1)
 probe.invalidate();pending.reject(Error('old endpoint'));await first
 assert.deepEqual(states.at(-1),{checking:false,capabilities:null,error:''})
})
test('rapid switching suppresses unstarted old requests; failed current probe is retryable',async()=>{
 const requests=[],states=[];let fail=true
 const probe=createServiceProbe(async target=>{requests.push(target);if(fail)throw Error('offline');return {detectorReady:true}},v=>states.push(v))
 const old=probe.run('platform'),fresh=probe.run(settings.registered);await Promise.all([old,fresh])
 assert.deepEqual(requests,[settings.registered]);assert.equal(states.at(-1).error,'offline')
 fail=false;await probe.run(settings.registered);assert.equal(states.at(-1).error,'');assert.equal(states.at(-1).capabilities.detectorReady,true)
})
