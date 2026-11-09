import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createRealtimeProjection,REALTIME_PROTOCOL,REALTIME_ALGORITHM} from '../src/realtime-monitor.js';
const fixture=JSON.parse(await fs.readFile(new URL('./fixtures/realtime-display-expiry-actual-v1122.json',import.meta.url),'utf8'));
const frame=(time=0,sequence=1)=>({protocol:REALTIME_PROTOCOL,algorithm:REALTIME_ALGORITHM,session:'a'.repeat(32),source:'b'.repeat(32),generation:1,sequence,sourceTime:time,imageSha256:'c'.repeat(64),width:1280,height:720,valid:true,people:[{id:'d'.repeat(20),box:{x:.2,y:.2,w:.2,h:.6},score:.9,evidenceKind:'Detection'}],faces:[{id:'f'.repeat(20),box:{x:.25,y:.25,w:.05,h:.07},score:.95,evidenceKind:'Detection'}],modelSha256:'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063',assurance:'Candidate',accuracyValidated:false,formalBehaviorCount:0,reset:false});

test('source display retires at.95s while external hard1s remains an unchanged upper bound',()=>{
 let wall=0;const p=createRealtimeProjection({now:()=>wall});p.offer(frame());
 assert(p.read(.949999));assert.equal(p.read(.95),null);assert.equal(p.read(.999999),null);assert.equal(p.read(1),null);assert.equal(p.read(1.0001),null);
});
test('receive display retires at750ms before the unchanged800ms hard bound',()=>{
 let wall=0;const p=createRealtimeProjection({now:()=>wall});p.offer(frame());wall=749.999;assert(p.read(.2));wall=750;assert.equal(p.read(.2),null);wall=800;assert.equal(p.read(.2),null);
});
test('unknown request-style budget fields cannot expand either fixed internal display limit',()=>{
 let wall=0;const p=createRealtimeProjection({now:()=>wall,sourceMaxAgeSeconds:100,receiveMaxAgeMs:100000,sourceBudgetSeconds:100,receiveBudgetMs:100000});p.offer({...frame(),sourceBudgetSeconds:100,receiveBudgetMs:100000});
 assert.equal(p.read(.951),null);wall=751;assert.equal(p.read(.2),null);
});
test('all12 frozen low-latency current body and face projections retain exact original boxes scores and flags',()=>{
 for(const c of fixture.lowLatencyCases){const row=fixture.observedExpirySamples[c.packetIndex];let wall=0;const p=createRealtimeProjection({now:()=>wall});if(row.previousPacket)p.offer(row.previousPacket);p.offer(row.packet);wall=c.receiveAgeMs;const value=p.read(row.packet.sourceTime+c.sourceAgeSeconds);assert(value);assert.deepEqual(value.people,c.people);assert.deepEqual(value.faces,c.faces);assert.equal(value.sourceTime,c.sourceTime);assert.equal(value.formalBehaviorCount,0);}
});
test('650ms projection cap remains fixed below the stricter source display limit',()=>{
 let wall=0;const p=createRealtimeProjection({now:()=>wall});p.offer(frame(0));const next=frame(.2,2);next.people[0].box.x=.22;p.offer(next);
 assert.deepEqual(p.read(.85).people,p.read(1.0).people);assert.equal(p.read(1.15),null);
});
test('latest actual missing body and face IDs clear immediately instead of retaining older projected rows',()=>{
 const p=createRealtimeProjection({now:()=>0});p.offer(frame());const next=frame(.2,2);next.people=[];next.faces=[];p.offer(next);const value=p.read(.3);assert.deepEqual(value.people,[]);assert.deepEqual(value.faces,[]);
 const body=frame(.4,3);body.faces=[];p.offer(body);assert.equal(p.read(.5).people.length,1);assert.equal(p.read(.5).faces.length,0);
});
test('reset generation and session boundaries retain original no-cross-frame-velocity contract',()=>{
 for(const change of [{reset:true},{generation:2},{session:'e'.repeat(32)}]){const p=createRealtimeProjection({now:()=>0});p.offer(frame(0));const next={...frame(.2,2),...change};next.people[0].box.x=.22;next.faces[0].box.x=.27;p.offer(next);const value=p.read(.3);assert.deepEqual(value.people[0].box,next.people[0].box);assert.deepEqual(value.faces[0].box,next.faces[0].box);}
});
test('clear never restores stale body or face rows when the media clock is later rewound',()=>{
 const p=createRealtimeProjection({now:()=>0});p.offer(frame());assert(p.read(.2));p.clear();assert.equal(p.read(.2),null);assert.equal(p.read(0),null);
});
test('recorded fresh3 and face1 strict failures remain rawfalse and a16/33ms late observation finds an already empty candidate read',()=>{
 assert.equal(fixture.observedExpirySamples.length,4);assert(fixture.originProofs.every(x=>x.rawPassed===false));assert(fixture.observedExpirySamples.some(x=>x.observedFaceCount>0));
 for(const r of fixture.observedExpirySamples)for(const delay of fixture.readToObservedDelayMs){let wall=r.observedWallMs-r.receiveAgeObservedMs;const p=createRealtimeProjection({now:()=>wall});if(r.previousPacket)p.offer(r.previousPacket);p.offer(r.packet);wall=r.observedWallMs-delay;const lastReadMedia=r.sourceObservedTime-delay/1000;assert(lastReadMedia-r.packet.sourceTime<1);assert.equal(p.read(lastReadMedia),null);}
});

// Bounded queue model, not real Vue/browser evidence. The earliest null snapshot is
// committed after one rAF wait plus the explicitly bounded async commit interval.
function queueModel({rafIntervalMs,vueCommitMs,axis,phase}){
 let wall=0;const p=createRealtimeProjection({now:()=>wall});p.offer(frame());const hard=axis==='source'?400:800,commits=[];
 for(let t=phase;t<hard+100;t+=rafIntervalMs){wall=t;const media=axis==='source'?.6+t/1000:.2;commits.push({at:t+vueCommitMs,value:p.read(media)});}
 const before=commits.filter(x=>x.at<=hard+.001).at(-1),cleared=commits.find(x=>x.value===null);
 return {domAtHard:before?.value,firstClearCommitMs:cleared?.at,hard};
}
test('16–33ms frame scheduling plus bounded Vue commit totaling at most50ms clears both body and face before hard deadlines',()=>{
 for(const spec of fixture.scheduleModels)for(const axis of ['source','receive'])for(let phase=0;phase<spec.rafIntervalMs;phase++){
  assert(spec.rafIntervalMs+spec.vueCommitMs<=fixture.combinedSchedulingBoundMs);const v=queueModel({...spec,axis,phase});assert.equal(v.domAtHard,null);assert(v.firstClearCommitMs<=v.hard);
 }
});
test('a pair of33ms stalls exceeding the50ms budget remains an explicit unproven scheduling gap',()=>{
 const results=Array.from({length:33},(_,phase)=>queueModel({rafIntervalMs:33,vueCommitMs:33,axis:'receive',phase}));assert(results.some(x=>x.firstClearCommitMs>x.hard&&x.domAtHard?.people.length&&x.domAtHard?.faces.length));
});
test('backward or invalid current pixels and explicit unknown frames retain fail-closed display behavior',()=>{
 const p=createRealtimeProjection({now:()=>0});p.offer(frame(1));for(const t of [.9,NaN,Infinity,-1])assert.equal(p.read(t),null);p.offer({...frame(1.2,2),valid:false,people:[],faces:[]});assert.equal(p.read(1.3),null);
});
