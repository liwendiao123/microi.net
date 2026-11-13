import {test} from 'node:test'
import assert from 'node:assert/strict'
import {shouldUsePublicTrial,createPublicTrialApi,safeTrialExample,trialFrameMatches,publicTrialImageSha256} from '../src/public-trial-client.js'
test('anonymous standalone opens trial while explicit login and host keep original flow',()=>{
 assert.equal(shouldUsePublicTrial({embedded:false,authenticated:false,loginRequested:false}),true)
 assert.equal(shouldUsePublicTrial({authenticated:true}),true,'cached authentication never opts standalone into private APIs')
 for(const value of [{embedded:true},{loginRequested:true}])assert.equal(shouldUsePublicTrial(value),false)
})
test('public requests never send login cookies or auth tokens and use stable Managed route',async()=>{
 let sent;const api=createPublicTrialApi({apiBase:'https://api.example.invalid/root',tenant:'iTdos',fetcher:async(...args)=>{sent=args;return {ok:true,json:async()=>({Code:1,Data:{enabled:true}})}}})
 assert.equal((await api('Bootstrap')).enabled,true)
 assert.equal(sent[0],'https://api.example.invalid/root/apiengine/platform-vision-public-trial')
 assert.equal(sent[1].credentials,'omit');assert.equal(sent[1].redirect,'error');assert.equal(sent[1].headers.osclient,'iTdos');assert.equal(sent[1].headers.apiengine,'1')
 assert(!Object.keys(sent[1].headers).some(key=>/authorization|token|cookie/i.test(key)))
})
test('trial failures keep typed budget code without altering any ordinary session',async()=>{
 const api=createPublicTrialApi({apiBase:'https://api.example.invalid',tenant:'iTdos',fetcher:async()=>({ok:true,json:async()=>({Code:429,Msg:'等待',DataAppend:{TrialError:'TrialRateLimited',RetryAfterSeconds:60}})})})
 await assert.rejects(api('Open'),error=>error.code==='TrialRateLimited'&&error.retryAfterSeconds===60)
})
test('gateway HTML failures retain only status and do not expose response text',async()=>{
 const api=createPublicTrialApi({apiBase:'https://api.example.invalid',tenant:'iTdos',fetcher:async()=>({ok:false,status:502,json:async()=>{throw SyntaxError('upstream private content')}})})
 await assert.rejects(api('Bootstrap'),error=>error.status===502&&error.code==='TrialResponseInvalid'&&!error.message.includes('private'))
})
test('rate-limited non-JSON gateway response preserves the retry budget',async()=>{
 const api=createPublicTrialApi({apiBase:'https://api.example.invalid',tenant:'iTdos',fetcher:async()=>({ok:false,status:429,headers:{get:name=>name==='Retry-After'?'45':null},json:async()=>{throw SyntaxError('rate limit')}})})
 await assert.rejects(api('Bootstrap'),error=>error.status===429&&error.code==='TrialRateLimited'&&error.retryAfterSeconds===45)
})
test('aborted request cannot carry on with an unbound signal',async()=>{
 const abort=new AbortController();abort.abort();let signal;
 const api=createPublicTrialApi({apiBase:'https://api.example.invalid',tenant:'iTdos',fetcher:async(_url,options)=>{signal=options.signal;return {ok:true,json:async()=>({Code:1,Data:{}})}}})
 await api('Read',{},abort.signal);assert.equal(signal.aborted,true)
})
test('public example validation rejects credentials query fragments and non-https URLs',()=>{
 const value={id:'a'.repeat(32),name:'许可示例',url:'https://cdn.example.invalid/public/video.mp4'}
 assert(safeTrialExample(value))
 for(const url of ['http://example.invalid/video.mp4','https://u:p@example.invalid/a','https://example.invalid/a?token=x','https://example.invalid/a#fragment'])assert.equal(safeTrialExample({...value,url}),null)
})
test('result must match exact anonymous session source generation sequence and original media time',()=>{
 const binding={session:'a',source:'camera',sequence:8,time:1.5},frame={session:'a',source:'camera',generation:1,sequence:8,sourceTime:1.5}
 assert(trialFrameMatches(frame,binding))
 for(const change of [{session:'b'},{source:'other'},{generation:2},{sequence:7},{sourceTime:1.6}])assert(!trialFrameMatches({...frame,...change},binding))
 assert(!trialFrameMatches({...frame,imageSha256:'wrong'},{...binding,imageSha256:'expected'}))
})
test('request image binding hashes the actual base64 UTF8 bytes',async()=>{assert.equal(await publicTrialImageSha256('abc'),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')})
