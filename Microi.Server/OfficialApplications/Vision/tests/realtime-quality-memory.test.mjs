import test from 'node:test';
import assert from 'node:assert/strict';
import {createRealtimeCapture} from '../src/realtime-monitor.js';

function fixture({sizes=(q,w)=>w>1280?(q===.9?600000:480000):100000,holdFirst=false,nullAt=0,hash}={}){
 let desired=1920,clock=0,draws=0,surfaces=0,held;
 const qualities=[],encoded=[],canvases=[],video={readyState:2,videoWidth:1920,videoHeight:1080,currentSrc:'sample-a',srcObject:null,seeking:false};
 let scope={session:'a',source:'source-a',generation:1,grant:{id:1}},signal=null;
 const makeCanvas=()=>{const ordinal=++surfaces,c={width:0,height:0,getContext:()=>({drawImage(input){assert.equal(input,videoRef());draws++}}),toBlob(done,mime,q){
  assert.equal(mime,'image/jpeg');qualities.push(q);const blob=new Blob([new Uint8Array(sizes(q,c.width,draws)).fill(draws%255)],{type:mime});encoded.push({blob,q,draw:draws,width:c.width});
  if(holdFirst&&ordinal===1&&encoded.length===1)held=()=>done(blob);else done(encoded.length===nullAt?null:blob);
 }};canvases.push(c);return c};
 let activeVideo=video;const videoRef=()=>activeVideo;
 const capture=createRealtimeCapture({longEdge:()=>desired,makeCanvas,hash:hash||(async blob=>{assert.equal(blob,encoded.at(-1).blob);return 'a'.repeat(64)})});
 return{capture,video,qualities,encoded,canvases,get draws(){return draws},get time(){return clock},get scope(){return scope},set scope(v){scope=v},
  get signal(){return signal},set signal(v){signal=v},set desired(v){desired=v},set videoObject(v){activeVideo=v},
  read:(grant=1920)=>capture.read(activeVideo,()=>++clock,signal,grant,scope),resolveOld:()=>held()};
}

test('first proof uses .9 then .82; subsequent scoped sample uses one fresh .82 draw/PTS/Blob',async()=>{
 const f=fixture(),first=await f.read(),second=await f.read();assert.deepEqual(f.qualities,[.9,.82,.82]);assert.equal(f.draws,2);
 assert.equal(first.time,1);assert.equal(second.time,2);assert.notEqual(first.blob,second.blob);assert.equal(first.blob.size,480000);assert.equal(second.width,1920);
 assert.equal((await first.blob.arrayBuffer()).byteLength,480000);assert.notDeepEqual(await first.blob.arrayBuffer(),await second.blob.arrayBuffer());
});

test('after at most29 direct samples the thirtieth interval probes .9 and refreshes only actual over-budget proof',async()=>{
 const f=fixture();await f.read();for(let i=0;i<29;i++)await f.read();assert.equal(f.qualities.filter(q=>q===.9).length,1);
 await f.read();assert.equal(f.qualities.filter(q=>q===.9).length,2);assert.equal(f.draws,31);assert.deepEqual(f.qualities.slice(-2),[.9,.82]);
 await f.read();assert.equal(f.qualities.at(-1),.82);
});

test('probe that fits .9 removes the reduced-quality memory',async()=>{
 let highCalls=0;const f=fixture({sizes:(q)=>q===.9?(++highCalls===1?600000:400000):480000});
 await f.read();for(let i=0;i<29;i++)await f.read();await f.read();await f.read();assert.deepEqual(f.qualities.slice(-2),[.9,.9]);
});

test('video identity/source/stream/dimensions/session/source epoch/grant/signal changes clear scoped proof',async()=>{
 const changes=[f=>{f.videoObject={...f.video}},f=>{f.video.currentSrc='sample-b'},f=>{f.video.srcObject={stream:2}},
  f=>{f.video.videoWidth=1600;f.video.videoHeight=900},f=>{f.scope={...f.scope,session:'new-session'}},f=>{f.scope={...f.scope,source:'new-source'}},
  f=>{f.scope={...f.scope,generation:2}},f=>{f.scope={...f.scope,grant:{id:2}}},f=>{f.signal=new AbortController().signal}];
 for(const change of changes){const f=fixture();await f.read();change(f);const start=f.qualities.length;await f.read();assert.equal(f.qualities[start],.9)}
});

test('desired/granted size downgrade and later upgrade start with original high quality',async()=>{
 for(const mode of ['desired','grant']){const f=fixture();await f.read();let start=f.qualities.length;
  if(mode==='desired')f.desired=1280;await f.read(mode==='grant'?1280:1920);assert.equal(f.qualities[start],.9);
  f.desired=1920;start=f.qualities.length;await f.read(1920);assert.equal(f.qualities[start],.9);
 }
});

test('seek and explicit close invalidate quality memory without encoding an old image',async()=>{
 const f=fixture();await f.read();f.video.seeking=true;assert.equal(await f.read(),null);const count=f.qualities.length;f.video.seeking=false;await f.read();assert.equal(f.qualities[count],.9);
 f.capture.close();const after=f.qualities.length;await f.read();assert.equal(f.qualities[after],.9);assert.equal(f.canvases[0].width,1);
});

test('aborted old encode cannot learn or overwrite a newer source epoch cache',async()=>{
 const f=fixture({holdFirst:true}),oldAbort=new AbortController();f.signal=oldAbort.signal;const old=f.read();oldAbort.abort();f.capture.close();
 f.signal=new AbortController().signal;f.scope={...f.scope,generation:2,grant:{id:2}};await f.read();f.resolveOld();assert.equal(await old,null);
 const count=f.qualities.length;await f.read();assert.deepEqual(f.qualities.slice(count),[.82]);
});

test('cached .82 still exceeding512KiB uses the unchanged1280 fallback with its new actual PTS',async()=>{
 let reads=0;const f=fixture({sizes:(q,w)=>w<=1280?100000:(q===.9?600000:(++reads===1?480000:600000))});
 await f.read();const start=f.qualities.length,value=await f.read();assert.deepEqual(f.qualities.slice(start),[.82,.9]);assert.equal(value.width,1280);assert.equal(value.height,720);assert.equal(value.time,3);assert.equal(f.draws,3);
});

test('first .82 oversize still falls back exactly as before; invalid/null capture clears remembered preference',async()=>{
 const f=fixture({sizes:(q,w)=>w<=1280?100000:600000});const value=await f.read();assert.deepEqual(f.qualities,[.9,.82,.9]);assert.equal(value.width,1280);assert.equal(value.time,2);
 const nullBlob=fixture({nullAt:3});await nullBlob.read();await assert.rejects(nullBlob.read(),/RealtimeCaptureInvalid/);const start=nullBlob.qualities.length;await nullBlob.read();assert.equal(nullBlob.qualities[start],.9);
});

test('legacy unscoped callers never activate quality memory or lower original minimum',async()=>{
 const f=fixture();f.scope=null;await f.read();await f.read();assert.deepEqual(f.qualities,[.9,.82,.9,.82]);assert(f.qualities.every(q=>q===.9||q===.82));
});
