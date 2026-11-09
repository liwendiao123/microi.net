import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {createMediaProgressGuard} from '../src/media-playback.js'

const source=fs.readFileSync(new URL('../src/pages/MonitorPage.vue',import.meta.url),'utf8').match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1]
const parsed=ts.createSourceFile('MonitorPage.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS)
const names=['visibilityChanged','armPublicMediaRecovery']
const functions=parsed.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text))
assert.equal(functions.length,names.length)
const script=ts.transpileModule(functions.map(n=>n.getText(parsed)).join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText

function fixture(paused=false){
 let decoded=10,plays=0
 const callbacks=[],stalls=[],visible=[]
 const video={paused,currentTime:20,currentSrc:'https://media.example/video.mp4',readyState:4,seeking:false,error:null,getVideoPlaybackQuality:()=>({totalVideoFrames:decoded})}
 const guard=createMediaProgressGuard({getVideo:()=>video,onStall:s=>stalls.push(s),setTimer:fn=>{callbacks.push(fn);return callbacks.length},clearTimer(){}})
 const ctx={document:{hidden:false},hostHidden:false,expanded:{value:false},backgroundPlayback:null,operation:1,runGeneration:1,video:{value:video},publicMode:true,source:{value:'File'},publicAccurate:{value:false},mediaRecovering:{value:false},publicExampleId:'a'.repeat(32),disposed:false,mediaResumeWanted:!paused,running:{value:true},mediaProgressGuard:guard,realtimeController:{setVisible:v=>visible.push(v)},clearPublicPicture(){},stopFastFaces(){},fit(){},startFastFaces(){},startRealtimeRender(){},tickVisual(){},startTimelineFrames(){},playSafely:async()=>{plays++;video.paused=false;return true}}
 const changed=vm.runInNewContext('(function(){'+script+';return visibilityChanged})()',ctx)
 return {ctx,video,guard,callbacks,stalls,visible,changed,decoded:n=>decoded=n,plays:()=>plays}
}

test('foreground return rearms decoder recovery even when video never fires another play event',()=>{
 const f=fixture();f.guard.watch({wanted:true});const retired=f.callbacks[0]
 f.ctx.document.hidden=true;f.changed();retired();assert.equal(f.stalls.length,0)
 f.ctx.document.hidden=false;f.changed();assert.equal(f.video.paused,false);assert.equal(f.plays(),0)
 assert.equal(f.callbacks.length,2,'still-playing foreground video must receive a fresh decoder watchdog')
 f.video.currentTime+=3;f.callbacks[1]();assert.equal(f.stalls.length,1,'media clock advancing without decoded frames must recover')
 assert.equal(f.stalls[0].wanted,true);assert.deepEqual(f.visible,[false,true])
})

test('foreground recovery preserves a user-paused video and rejects a later source generation',()=>{
 const f=fixture(true);f.ctx.document.hidden=true;f.changed();f.ctx.document.hidden=false;f.changed()
 assert.equal(f.video.paused,true);assert.equal(f.plays(),0);assert.equal(f.callbacks.length,0,'an intentionally paused decoder is allowed to keep the same frame')
 const g=fixture();g.ctx.document.hidden=true;g.changed();g.ctx.document.hidden=false;g.changed()
 assert.equal(g.callbacks.length,1);g.ctx.runGeneration++;g.callbacks[0]();assert.equal(g.stalls.length,0)
})
