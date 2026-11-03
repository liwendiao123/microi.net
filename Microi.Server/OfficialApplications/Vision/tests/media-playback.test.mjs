import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createMediaPlayback,createAnalysisHold,isPlaybackFrameCurrent} from '../src/media-playback.js'
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
function fixture(){const pending=[];const video={paused:true,play(){const d=deferred();pending.push(d);return d.promise},pause(){this.paused=true}};let current=video;const blocked=[],errors=[];return {video,pending,blocked,errors,change(v){current=v},controller:createMediaPlayback(()=>current,()=>blocked.push(true),e=>errors.push(e))}}
test('successful play resolves only for the current playing media',async()=>{const f=fixture(),p=f.controller.play();f.video.paused=false;f.pending[0].resolve();assert.equal(await p,true)})
test('pause interrupt is normal cancellation, not a red media error',async()=>{const f=fixture(),p=f.controller.play();f.controller.pause();f.pending[0].reject(new DOMException('interrupted by pause','AbortError'));assert.equal(await p,false);assert.deepEqual(f.errors,[]);assert.deepEqual(f.blocked,[])})
test('source switch fences late success and late errors',async()=>{for(const reject of [false,true]){const f=fixture(),p=f.controller.play();f.controller.invalidate();f.change({...f.video});reject?f.pending[0].reject(new Error('old source')):f.pending[0].resolve();assert.equal(await p,false);assert.deepEqual(f.errors,[])}})
test('a new play wins over an earlier pending request',async()=>{const f=fixture(),first=f.controller.play(),second=f.controller.play();f.video.paused=false;f.pending[1].resolve();assert.equal(await second,true);f.pending[0].reject(new DOMException('old operation','AbortError'));assert.equal(await first,false);assert.deepEqual(f.errors,[])})
test('autoplay restriction requests a user gesture without claiming playback',async()=>{const f=fixture(),p=f.controller.play();f.pending[0].reject(new DOMException('gesture','NotAllowedError'));assert.equal(await p,false);assert.equal(f.blocked.length,1);assert.deepEqual(f.errors,[])})
test('unsupported and unexpected media errors remain visible in Chinese',async()=>{for(const error of [new DOMException('format','NotSupportedError'),new Error('private URL must not leak')]){const f=fixture(),p=f.controller.play();f.pending[0].reject(error);assert.equal(await p,false);assert.equal(f.errors.length,1);assert.ok(!f.errors[0].includes(error.message))}})
test('component or recognition cancellation invalidates a successful pending play',async()=>{const f=fixture();let active=true;const p=f.controller.play(()=>active);active=false;f.video.paused=false;f.pending[0].resolve();assert.equal(await p,false);assert.deepEqual(f.errors,[])})

test('analysis holds the exact recording frame until its result arrives',async()=>{
 const video={currentTime:12,paused:false,pause(){this.paused=true}},states=[]
 const hold=createAnalysisHold(()=>video,v=>states.push(v)),lease=hold.begin()
 assert.equal(hold.held,true);assert.equal(video.paused,true);assert.equal(hold.begin(),null)
 assert.equal(await hold.release(lease,async()=>{video.paused=false;return true}),true)
 assert.deepEqual(states,[true,false]);assert.equal(video.currentTime,12)
})
test('continuous playback never pauses for a slow recognition response',async()=>{
 const video={currentTime:12,paused:false,pause(){this.paused=true}},hold=createAnalysisHold(()=>video)
 const lease=hold.begin({enabled:false});assert.equal(lease,null);assert.equal(video.paused,false)
 video.currentTime=20;assert.equal(await hold.release(lease,async()=>{throw Error('must not resume user playback')}),false)
 assert.equal(video.currentTime,20);assert.equal(hold.held,false)
})
test('late recording results never draw on a later frame or unknown media time',()=>{
 assert.equal(isPlaybackFrameCurrent(10,10.04),true)
 for(const value of [10.5,12,9.5,NaN,Infinity,undefined])assert.equal(isPlaybackFrameCurrent(10,value),false)
})
test('user pause, seek, source switch or stale request cannot resume held recording',async()=>{
 for(const reason of ['pause','seek','source','generation']){
  let video={currentTime:12,paused:false,pause(){this.paused=true}},played=0
  const hold=createAnalysisHold(()=>video),lease=hold.begin()
  if(reason==='pause')hold.cancel()
  if(reason==='seek')video.currentTime=24
  if(reason==='source')video={...video}
  await hold.release(lease,async()=>{played++;return true},()=>reason!=='generation')
  assert.equal(played,0,reason);assert.equal(hold.held,false)
 }
})
