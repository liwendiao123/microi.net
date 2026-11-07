// 纯控制器夹具：不开浏览器、不执行模型，不使用真实JPEG、HTTP或登录票据。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createPublicMonitorController,createPublicMonitorCapture} from '../src/public-monitor-controller.js';
const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};
async function until(predicate){for(let i=0;i<200;i++){if(predicate())return;await new Promise(resolve=>setImmediate(resolve));}throw Error('FixtureDidNotSettle');}
function fixture(options={}){
 let time=1000000,serial=0,captured=0,released=0,active=null,drained=true;
 const calls=[],shown=[],states=[];
 const api=async(action,payload,signal)=>{
  calls.push({action,payload,at:time});
  if(options.api){const value=await options.api(action,payload,signal);if(value!==undefined)return value;}
  if(action==='Open'){const n=String(++serial);active={ticket:n.padStart(64,'0'),session:n.padStart(32,'0'),source:payload.SourceKind==='Camera'?'camera':payload.ExampleId,expiresAtMs:time+300000};return {...active};}
  if(action==='Close')return {closed:true,nativeDrained:typeof options.close==='function'?options.close():drained};
  if(action==='Frame')return {id:String(captured).padStart(32,'0'),status:'Completed',session:active.session,source:active.source,generation:1,sequence:payload.Sequence,sourceTime:payload.Time,imageSha256:'e'.repeat(64),assurance:'Candidate',accuracyValidated:false,formalBehaviorCount:0,nativeDrained:true,result:{width:640,height:360,valid:true,people:[]},...options.reply};
  throw Error('UnexpectedFixtureAction:'+action);
 };
 const controller=createPublicMonitorController({api,now:()=>time,digest:async()=>'e'.repeat(64),id:()=>String(captured).padStart(32,'0'),sleep:async(ms,signal)=>{if(signal?.aborted)throw new DOMException('cancelled','AbortError');time+=ms;},capture:async()=>({image:'fixture-jpeg',time:captured++*.2,width:640,height:360,surface:{},close:()=>released++}),present:(frame,value)=>shown.push({frame,value}),clear:()=>{},onState:s=>states.push(s),advance:async()=>{if(options.expireAfterFrame&&captured===1)time+=300001;return captured<(options.frames||1);}});
 return {controller,calls,shown,states,get released(){return released;},setDrained:value=>drained=value,tick:ms=>time+=ms,now:()=>time};
}
const source={SourceKind:'Example',ExampleId:'a'.repeat(32)};

test('anonymous route reuses the original workbench/monitor instead of a second presentation',()=>{
 const wrapper=fs.readFileSync(new URL('../src/pages/PublicTrialPage.vue',import.meta.url),'utf8');
 assert.match(wrapper,/<WorkbenchRouter/);assert(!wrapper.includes('trial-workspace'));assert(!wrapper.includes('<video'));
 const router=fs.readFileSync(new URL('../src/pages/WorkbenchRouter.vue',import.meta.url),'utf8');assert.match(router,/:access-mode="accessMode"/);
});
test('original Monitor has explicit public lifecycle dispatch and guards private Bootstrap',()=>{
 const monitor=fs.readFileSync(new URL('../src/pages/MonitorPage.vue',import.meta.url),'utf8');
 assert(monitor.includes("accessMode?:'authenticated'|'public-trial'"));assert.match(monitor,/if\(publicMode\).*bootstrapPublic/s);assert(monitor.includes('publicController.start'));
});
test('one completed frame is independently bound, presented and released, then native drain closes its ticket',async()=>{
 const f=fixture();await f.controller.start(source);await until(()=>f.controller.state().status==='Paused');
 assert.equal(f.shown.length,1);assert.equal(f.released,1);assert.deepEqual(f.calls.map(c=>c.action),['Open','Frame','Close']);assert.equal(f.controller.state().nativeDrained,true);
 const safe=JSON.stringify(f.states);assert(!safe.includes('Ticket'));assert(!safe.includes('ticket'));assert(!safe.includes('fixture-jpeg'));
});
test('wrong frame session/source/sequence/PTS/image or Candidate metadata never gets displayed',async()=>{
 for(const reply of [{session:'wrong'},{source:'wrong'},{sequence:999},{sourceTime:99},{imageSha256:'f'.repeat(64)},{assurance:'Validated'},{accuracyValidated:true}]){
  const f=fixture({reply});await f.controller.start(source);await until(()=>f.controller.state().status==='Error');assert.equal(f.shown.length,0);assert.equal(f.released,1);assert.equal(f.calls.at(-1).action,'Close');
 }
});
test('thirty-frame quota renews only after the old ticket really drains',async()=>{
 const f=fixture({frames:31});await f.controller.start(source);await until(()=>f.controller.state().status==='Paused');
 assert.equal(f.shown.length,31);const opens=f.calls.filter(c=>c.action==='Open');assert.equal(opens.length,2);
 const second=f.calls.indexOf(opens[1]);assert.equal(f.calls[second-1].action,'Close');assert.equal(f.calls.slice(0,second).filter(c=>c.action==='Frame').length,30);
 assert.equal(f.calls[second+1].payload.Sequence,1);assert.equal(f.controller.state().totalFrames,31);
 const frames=f.calls.filter(c=>c.action==='Frame');for(let i=1;i<frames.length;i++)assert(frames[i].at-frames[i-1].at>=2000);
});
test('variable forward latency cannot send the next frame inside the server two-second admission gap',async()=>{
 let forwards=0,previous=-Infinity;const admitted=[];
 const f=fixture({frames:2,api:async action=>{
  if(action!=='Frame')return;
  const forward=forwards++===0?350:10;f.tick(forward);const gap=f.now()-previous;admitted.push({arrival:f.now(),gap});
  if(gap<2000){const e=Error('fixture-cadence');e.code='TrialRateLimited';throw e;}
  previous=f.now();f.tick(50); // 回包已越过反向链路到达客户端，不能用此前发送时刻代替。
 }});
 await f.controller.start(source);await until(()=>['Paused','Error'].includes(f.controller.state().status));
 assert.equal(f.shown.length,2,'the older send-time clock admits only one frame when forward latency falls');
 assert(admitted[1].gap>=2000);assert.equal(f.calls.filter(c=>c.action==='Frame')[1].at-f.calls.filter(c=>c.action==='Frame')[0].at,2400);
});
test('slow Read completion consumes the ACK cooldown instead of adding another two seconds afterwards',async()=>{
 let pending=null,active=0,maxActive=0;const completedAt=[];
 const f=fixture({frames:2,api:async(action,payload)=>{
  if(action==='Frame'){assert.equal(active,0);active++;maxActive=Math.max(maxActive,active);pending=payload;f.tick(200);return {id:'d'.repeat(32),status:'Queued'};}
  if(action==='Read'){f.tick(4000);active--;completedAt.push(f.now());return {id:'d'.repeat(32),status:'Completed',session:'1'.padStart(32,'0'),source:source.ExampleId,generation:1,sequence:pending.Sequence,sourceTime:pending.Time,imageSha256:'e'.repeat(64),assurance:'Candidate',accuracyValidated:false,formalBehaviorCount:0,nativeDrained:true,result:{width:640,height:360,valid:true,people:[]}};}
 }});
 await f.controller.start(source);await until(()=>f.controller.state().status==='Paused');
 assert.equal(f.shown.length,2);assert.equal(f.calls.filter(c=>c.action==='Frame')[1].at,completedAt[0]);assert.equal(maxActive,1);assert.equal(active,0);
});
test('unknown Frame outcome retains the original send-time reserve across Close and a manual new ticket',async()=>{
 let first=true;const f=fixture({frames:2,api:async action=>{if(action==='Frame'&&first){first=false;throw Error('fixture-unknown-network-outcome');}}});
 await f.controller.start(source);await until(()=>f.controller.state().status==='Error');assert.equal(f.controller.state().nativeDrained,true);
 await f.controller.start(source);await until(()=>f.controller.state().status==='Paused');const sent=f.calls.filter(c=>c.action==='Frame');
 assert.equal(sent.length,2);assert(sent[1].at-sent[0].at>=2000);assert.equal(f.calls.filter(c=>c.action==='Open').length,2);
});
test('stop during an unresolved Open clears loading and closes its late owned ticket without sampling',async()=>{
 const entered=deferred(),late=deferred();const f=fixture({api:async action=>{if(action==='Open'){entered.resolve();return late.promise;}}});
 const started=f.controller.start(source);await entered.promise;const stopped=f.controller.stop();assert.equal(f.controller.state().loading,false);
 late.resolve({ticket:'b'.repeat(64),session:'c'.repeat(32),source:source.ExampleId,expiresAtMs:2000000});await started;await stopped;
 assert.equal(f.calls.filter(c=>c.action==='Frame').length,0);assert.equal(f.calls.filter(c=>c.action==='Close').length,1);
});
test('unknown Frame POST and repeated stop share one bounded Close/drain chain',async()=>{
 const entered=deferred();let closeCount=0;const f=fixture({close:()=>++closeCount>=3,api:async(action,payload,signal)=>{if(action==='Frame'){entered.resolve();return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('cancelled','AbortError')),{once:true}));}}});
 await f.controller.start(source);await entered.promise;const a=f.controller.stop(),b=f.controller.stop();assert.equal(a,b);await a;
 assert.equal(f.shown.length,0);assert.equal(f.released,1);assert.equal(closeCount,3);assert.equal(f.controller.state().nativeDrained,true);
});
test('a second stop invalidates a new start queued behind an already draining stop',async()=>{
 const entered=deferred(),drain=deferred(),f=fixture({api:async action=>{if(action==='Close'){entered.resolve();return drain.promise;}}});
 await f.controller.start(source);await entered.promise;const first=f.controller.stop(),next=f.controller.start({SourceKind:'Camera'}),last=f.controller.stop();
 drain.resolve({closed:true,nativeDrained:true});await first;await next;await last;
 assert.equal(f.calls.filter(c=>c.action==='Open').length,1,'latest stop must revoke a queued start even when drain promises are shared');
});
test('unconfirmed native drain stops at two minutes and never opens a replacement automatically',async()=>{
 const f=fixture({frames:31,close:()=>false});await f.controller.start(source);await until(()=>f.controller.state().status==='DrainPending');
 assert.equal(f.calls.filter(c=>c.action==='Open').length,1);assert.equal(f.controller.state().nativeDrained,false);assert.equal(f.shown.length,30);
 const close=f.calls.filter(c=>c.action==='Close');assert(close.at(-1).at-close[0].at<=120000);
});
test('five-minute expiry renews the owned ticket only after native drain without any login API',async()=>{
 const f=fixture({frames:2,expireAfterFrame:true});await f.controller.start(source);await until(()=>f.controller.state().status==='Paused');
 assert.equal(f.shown.length,2);assert.deepEqual(f.calls.map(c=>c.action),['Open','Frame','Close','Open','Frame','Close']);assert.equal(f.calls[4].payload.Sequence,1);assert.notEqual(f.calls[1].payload.Ticket,f.calls[4].payload.Ticket);
});
test('real rate-limit classification and retry-after survive the controller instead of becoming a login error',async()=>{
 const f=fixture({api:async action=>{if(action==='Frame'){const e=Error('fixture-rate-limit');e.code='TrialRateLimited';e.retryAfterSeconds=60;throw e;}}});
 await f.controller.start(source);await until(()=>f.controller.state().status==='Error');assert.equal(f.controller.state().errorCode,'TrialRateLimited');assert.equal(f.controller.state().retryAfterSeconds,60);assert.match(f.controller.state().error,/限额/);assert(!f.controller.state().error.includes('登录'));assert.equal(f.shown.length,0);assert.equal(f.calls.at(-1).action,'Close');
});
test('paused recording capture decodes the exact JPEG blob and releases late decoded pixels on cancellation',async()=>{
 let encoded,decoded,released=0;const blob=new Blob(['fixture-jpeg'],{type:'image/jpeg'}),late=deferred();
 const canvas={width:0,height:0,getContext:()=>({drawImage(){}}),toBlob(fn,type,quality){assert.equal(type,'image/jpeg');assert.equal(quality,.78);fn(blob)}};
 const capture=createPublicMonitorCapture({makeCanvas:()=>canvas,encode:async value=>{encoded=value;return 'fixture-base64'},decode:async value=>{decoded=value;return late.promise}});
 const frame=capture.read({paused:true,seeking:false,readyState:4,videoWidth:2560,videoHeight:1440},1.2,new AbortController().signal);await until(()=>decoded);
 assert.equal(encoded,blob);assert.equal(decoded,blob);assert.equal(canvas.width,640);assert.equal(canvas.height,360);capture.close();late.resolve({close(){released++}});assert.equal(await frame,null);assert.equal(released,1);
});
