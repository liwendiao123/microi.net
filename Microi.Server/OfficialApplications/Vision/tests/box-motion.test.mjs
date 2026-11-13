import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBoxMotion,BOX_CORRECTION_SECONDS} from '../src/box-motion.js';
import {createRealtimeProjection} from '../src/realtime-monitor.js';

const body={x:.2,y:.2,w:.1,h:.3},face={x:.22,y:.21,w:.04,h:.06};
function packet(time=1,sequence=1,change={}){
 return {session:'session',source:'video',generation:1,sequence,sourceTime:time,valid:true,reset:false,
  people:[{id:'body',box:{...body},score:.9,evidenceKind:'Detection'}],faces:[{id:'face',box:{...face},score:.9,evidenceKind:'Detection'}],...change};
}
const move=(p,x)=>({...p,people:p.people.map(row=>({...row,box:{...row.box,x}})),faces:p.faces.map(row=>({...row,box:{...row.box,x:x+.02}}))});
const close=(a,b)=>assert(Math.abs(a-b)<1e-9,`${a} != ${b}`);

test('both body and face corrections have intermediate display positions and settle in120ms without modifying evidence',()=>{
 let now=0;const projection=createRealtimeProjection({now:()=>now});
 const first=packet(),next=move(packet(1.2,2),.24),unchanged=structuredClone(next);
 projection.offer(first);projection.read(1.2);projection.offer(next);
 let value=projection.read(1.2);close(value.people[0].displayBox.x,.2);close(value.faces[0].displayBox.x,.22);
 close(value.people[0].box.x,.24);assert.equal(value.sourceTime,1.2);
 now=60;value=projection.read(1.26);
 assert(value.people[0].displayBox.x>.2&&value.people[0].displayBox.x<value.people[0].box.x);
 assert(value.faces[0].displayBox.x>.22&&value.faces[0].displayBox.x<value.faces[0].box.x);
 now=120;value=projection.read(1.2+BOX_CORRECTION_SECONDS);
 close(value.people[0].displayBox.x,value.people[0].box.x);close(value.faces[0].displayBox.x,value.faces[0].box.x);
 assert.deepEqual(next,unchanged);assert.equal(value.people.length,next.people.length);assert.equal(value.faces.length,next.faces.length);
});

test('an unchanged moving target is not repeatedly retweened or delayed',()=>{
 let now=0;const p=createRealtimeProjection({now:()=>now});p.offer(packet(1));p.offer(move(packet(1.2,2),.24));
 const a=p.read(1.2);now=50;const b=p.read(1.25);now=100;const c=p.read(1.3);
 close(a.people[0].displayBox.x,a.people[0].box.x);close(b.people[0].displayBox.x,b.people[0].box.x);close(c.people[0].displayBox.x,c.people[0].box.x);
 assert(a.people[0].displayBox.x<b.people[0].displayBox.x&&b.people[0].displayBox.x<c.people[0].displayBox.x);
});

test('empty detections clear immediately and an ID lost between two render frames cannot animate on reacquisition',()=>{
 let now=0;const p=createRealtimeProjection({now:()=>now});p.offer(packet());p.read(1);p.offer(packet(1.1,2,{people:[],faces:[]}));
 assert.deepEqual(p.read(1.1).people,[]);assert.deepEqual(p.read(1.1).faces,[]);
 p.offer(move(packet(1.2,3),.24));close(p.read(1.2).people[0].displayBox.x,.24);
 p.offer(packet(1.3,4,{people:[],faces:[]}));p.offer(move(packet(1.4,5),.28));close(p.read(1.4).people[0].displayBox.x,.28);
});

test('new session, source, generation, reset flag or track ID never shares correction state',()=>{
 for(const delta of [{session:'new'},{source:'another'},{generation:2},{reset:true},{people:[{...packet().people[0],id:'new-body',box:{...body,x:.24}}]}]){
  const p=createRealtimeProjection({now:()=>0});p.offer(packet());p.read(1.1);const next=move(packet(1.2,2,delta),.24);p.offer(next);
  close(p.read(1.2).people[0].displayBox.x,.24);
 }
});

test('large spatial or scale jumps snap rather than drawing a box flying between people',()=>{
 const p=createRealtimeProjection({now:()=>0});p.offer(packet());p.read(1.1);p.offer(move(packet(1.2,2),.7));close(p.read(1.2).people[0].displayBox.x,.7);
 const motion=createBoxMotion();motion.offer(packet());motion.sample({people:[{id:'body',displayBox:body}],faces:[]},{time:1,at:0});
 motion.offer(packet(1.2,2));const enlarged={x:.2,y:.2,w:.4,h:.7};
 close(motion.sample({people:[{id:'body',displayBox:enlarged}],faces:[]},{time:1.2,at:0}).people[0].displayBox.w,.4);
});

test('reverse media clock and a long render or wall-clock gap cancel old transitions',()=>{
 for(const gap of [{time:1.15,at:10},{time:1.5,at:10},{time:1.2,at:300}]){
  let now=0;const p=createRealtimeProjection({now:()=>now});p.offer(packet());p.read(1.1);p.offer(move(packet(1.2,2),.24));p.read(1.2);
  now=gap.at;const value=p.read(gap.time);
  if(value)close(value.people[0].displayBox.x,value.people[0].box.x);
 }
});

test('reduced motion applies immediately and does not leave a stale correction when enabled again',()=>{
 let reduced=false;const p=createRealtimeProjection({now:()=>0,reducedMotion:()=>reduced});p.offer(packet());p.read(1.1);p.offer(move(packet(1.2,2),.24));
 close(p.read(1.2).people[0].displayBox.x,.2);reduced=true;close(p.read(1.21).people[0].displayBox.x,p.read(1.21).people[0].box.x);
 reduced=false;close(p.read(1.22).people[0].displayBox.x,p.read(1.22).people[0].box.x);
});

test('smoothing cannot extend original source/wall freshness or retain an invalid picture',()=>{
 let now=0;const p=createRealtimeProjection({now:()=>now});p.offer(packet());p.read(1.1);p.offer(move(packet(1.2,2),.24));p.read(1.2);
 assert.equal(p.read(2.151),null);now=750;assert.equal(p.read(1.21),null);
 now=0;p.offer(packet(1.3,3,{valid:false,people:[],faces:[]}));assert.equal(p.read(1.3),null);
 p.offer(move(packet(1.4,4),.26));close(p.read(1.4).people[0].displayBox.x,.26);p.clear();assert.equal(p.read(1.4),null);
});

test('body and face namespaces are separate and output boxes remain within the image',()=>{
 const motion=createBoxMotion();let p=packet();p.faces[0].id=p.people[0].id;motion.offer(p);
 let value=motion.sample({people:[{id:'body',displayBox:body}],faces:[{id:'body',displayBox:face}]},{time:1,at:0});
 close(value.people[0].displayBox.w,.1);close(value.faces[0].displayBox.w,.04);
 p=packet(1.1,2);p.faces[0].id='body';motion.offer(p);
 value=motion.sample({people:[{id:'body',displayBox:{x:.95,y:.9,w:.05,h:.1}}],faces:[{id:'body',displayBox:{x:.95,y:.95,w:.05,h:.05}}]},{time:1.1,at:20});
 for(const row of [...value.people,...value.faces]){const b=row.displayBox;assert(b.x>=0&&b.y>=0&&b.w>0&&b.h>0&&b.x+b.w<=1&&b.y+b.h<=1);}
});
