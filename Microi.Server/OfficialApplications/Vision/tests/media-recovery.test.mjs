import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createMediaProgressGuard,isCurrentMediaEvent} from '../src/media-playback.js'

function fixture(){
 let callback,cleared=0,decoded=10,current;const callbacks=[];
 const stalled=[];
 const video={currentTime:100,currentSrc:'https://media.example/video.mp4',readyState:4,seeking:false,error:null,getVideoPlaybackQuality:()=>({totalVideoFrames:decoded})};current=video;
 const guard=createMediaProgressGuard({getVideo:()=>current,onStall:s=>stalled.push(s),setTimer:fn=>{callback=fn;callbacks.push(fn);return callbacks.length},clearTimer:()=>cleared++});
 return {video,guard,stalled,callbacks,fire:()=>callback(),decoded:n=>decoded=n,current:v=>current=v,cleared:()=>cleared};
}
test('retired DOM events are rejected while direct lifecycle calls remain compatible',()=>{
 const current={},old={};assert.equal(isCurrentMediaEvent({currentTarget:old},current),false);assert.equal(isCurrentMediaEvent({currentTarget:current},current),true);assert.equal(isCurrentMediaEvent(undefined,current),true);
});
test('decoded and advancing video never triggers seek recovery',()=>{
 const f=fixture();f.guard.watch({wanted:true});f.video.currentTime=103;f.decoded(55);f.fire();assert.equal(f.stalled.length,0);
});
test('media time alone cannot hide a stalled decoder',()=>{
 const f=fixture();f.guard.watch({wanted:true});f.video.currentTime=103;f.fire();assert.equal(f.stalled.length,1);assert.equal(f.stalled[0].wanted,true);assert.equal(f.stalled[0].time,103);
});
test('paused seek may recover one frame without changing paused intent',()=>{
 const f=fixture();f.guard.watch({wanted:false});f.fire();assert.equal(f.stalled.length,1);assert.equal(f.stalled[0].wanted,false);
 const g=fixture();g.guard.watch({wanted:false});g.decoded(11);g.fire();assert.equal(g.stalled.length,0);
});
test('user pause or an invalidated source revokes queued watchdog work',()=>{
 for(const change of [f=>f.guard.cancel(),f=>f.current({...f.video}),f=>f.video.currentSrc='https://media.example/other.mp4']){
  const f=fixture();f.guard.watch({wanted:true});change(f);f.fire();assert.equal(f.stalled.length,0);
 }
 const f=fixture();let current=true;f.guard.watch({wanted:true,isCurrent:()=>current});current=false;f.fire();assert.equal(f.stalled.length,0);
});
test('a newer seek invalidates the previous timer and still preserves its own source time',()=>{
 const f=fixture();f.guard.watch({wanted:true});const old=f.callbacks[0];f.video.currentTime=30;f.guard.watch({wanted:true});old();assert.equal(f.stalled.length,0,'late old callback must be fenced even if new seek has not decoded');f.video.currentTime=32;f.decoded(20);f.fire();assert.equal(f.stalled.length,0);assert.equal(f.cleared(),1);
});
