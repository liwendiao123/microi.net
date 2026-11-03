import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHlsPlayback,createMediaTicketResolver} from '../src/hls-playback.js'
const a='a'.repeat(64),b='b'.repeat(64)
const url=t=>`https://api.example.com/apiengine/platform-vision-edge-media?OsClient=itdos&Ticket=${t}&Resource=index.m3u8`
function fixture(supported=true,native='maybe') {
 const players=[],errors=[],video={src:'',currentTime:12,canPlayType:()=>native},timers=new Map();let next=0
 class Loader{load(...args){this.args=args}}
 class Hls{
  static isSupported(){return supported} static DefaultConfig={loader:Loader}
  static Events={MANIFEST_PARSED:'parsed',ERROR:'error'};static ErrorTypes={NETWORK_ERROR:'network',MEDIA_ERROR:'media'}
  constructor(config){this.config=config;this.handlers={};this.destroyed=0;this.network=0;this.media=0;players.push(this)}
  on(name,fn){this.handlers[name]=fn} emit(name,data){this.handlers[name]?.(name,data)}
  loadSource(value){this.source=value} attachMedia(value){this.video=value}
  destroy(){this.destroyed++} startLoad(){this.network++} recoverMediaError(){this.media++} stopLoad(){this.stopped=true}
 }
 const controller=createHlsPlayback(()=>video,async()=>Hls,x=>errors.push(x),{setTimeout(fn){timers.set(++next,fn);return next},clearTimeout(id){timers.delete(id)}})
 return {video,Hls,players,errors,timers,controller}
}
const flush=async()=>{await Promise.resolve();await Promise.resolve()}
test('Edge native maybe does not bypass available HLS MediaSource',async()=>{const f=fixture(),pending=f.controller.attach(url(a));await flush();assert.equal(f.players.length,1);assert.equal(f.video.src,'');f.players[0].emit('parsed');assert.equal(await pending,'mse');assert.equal(f.timers.size,0)})
test('native-only iOS still attaches HLS while no support fails explicitly',async()=>{const f=fixture(false);assert.equal(await f.controller.attach(url(a)),'native');assert.equal(f.video.src,url(a));await assert.rejects(fixture(false,'').controller.attach(url(a)),/解码/)})
test('ticket refresh preserves player, time and buffers and rewrites next segment only',async()=>{const f=fixture(),p=f.controller.attach(url(a));await flush();const player=f.players[0];player.emit('parsed');await p;assert.equal(f.controller.renew(url(b)),true);const loader=new player.config.loader();loader.load({url:url(a).replace('index.m3u8','segment-82.ts')},{},{});assert.equal(new URL(loader.args[0].url).searchParams.get('Ticket'),b);assert.equal(new URL(loader.args[0].url).searchParams.get('Resource'),'segment-82.ts');assert.equal(player.destroyed,0);assert.equal(f.video.currentTime,12);assert.equal(f.players.length,1)})
test('ticket changes cannot redirect or cross tenants and do not touch external resources',()=>{const resolver=createMediaTicketResolver(url(a));for(const next of [url(b).replace('api.example.com','evil.example'),url(b).replace('OsClient=itdos','OsClient=other'),url(b).replace(b,'invalid')])assert.equal(resolver.update(next),false);const outside='https://cdn.example/live.ts?Ticket='+a;assert.equal(resolver.resolve(outside),outside)})
test('fatal errors after manifest resolution have bounded recovery and visible final state',async()=>{for(const type of ['network','media']){const f=fixture(),p=f.controller.attach(url(a));await flush();const player=f.players[0];player.emit('parsed');await p;player.emit('error',{fatal:true,type});assert.equal(player[type],1);player.emit('error',{fatal:true,type});player.emit('error',{fatal:true,type});assert.equal(player[type],1);assert.equal(player.stopped,true);assert.equal(f.errors.length,1);assert.match(f.errors[0],type==='network'?/连接/:/解码/)}})
test('switching while import or manifest is pending cancels without late attachment/error',async()=>{let resolve;const f=fixture();const controller=createHlsPlayback(()=>f.video,()=>new Promise(r=>resolve=r));const p=controller.attach(url(a));controller.destroy();resolve(f.Hls);await assert.rejects(p,{name:'AbortError'});assert.equal(f.players.length,0);const q=f.controller.attach(url(a));await flush();const player=f.players[0];f.controller.destroy();await assert.rejects(q,{name:'AbortError'});player.emit('error',{fatal:true,type:'other'});assert.equal(f.errors.length,0);assert.equal(f.timers.size,0)})
test('initial manifest timeout releases player and never reports successful playback',async()=>{const f=fixture(),p=f.controller.attach(url(a));await flush();for(const fn of f.timers.values())fn();await assert.rejects(p,/连接/);assert.equal(f.players[0].destroyed,1);assert.equal(f.controller.mode,null)})
test('default timers retain the browser Window receiver instead of the dependency object',async()=>{
 const originalSet=globalThis.setTimeout,originalClear=globalThis.clearTimeout,seen=[]
 globalThis.setTimeout=function(){assert.equal(this,globalThis);seen.push('set');return 42}
 globalThis.clearTimeout=function(handle){assert.equal(this,globalThis);assert.equal(handle,42);seen.push('clear')}
 try{const f=fixture(),controller=createHlsPlayback(()=>f.video,async()=>f.Hls),p=controller.attach(url(a));await flush();f.players[0].emit('parsed');assert.equal(await p,'mse');assert.deepEqual(seen,['set','clear']);controller.destroy()}
 finally{globalThis.setTimeout=originalSet;globalThis.clearTimeout=originalClear}
})
