// 执行实际auth模块和本应用SDK；请求适配器只返回受控会话回执，不连接网络。
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {createMicroiV8} from '../src/utils/microi.v8.js'
const source=fs.readFileSync(new URL('../src/auth.ts',import.meta.url),'utf8')
const script=ts.transpileModule(source.replace(/^import .*$/gm,'').replace(/^export /gm,''),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText
const ctx=(token='')=>({apiBase:'https://session.example.invalid',osClient:'iTdos',token})
const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve}}
const authorization=request=>Object.entries(request.headers).find(([key])=>key.toLowerCase()==='authorization')?.[1]
function setup({cache={},embedded=false,fetcher=()=>{throw Error('Unexpected network')},respond=async()=>({data:{Code:1,Data:{Id:'ordinary-user'}}})}={}){
 const values=new Map(Object.entries(cache)),requests=[],toasts=[];let flow,appliedHost=''
 const client=createMicroiV8({apiBase:ctx().apiBase,osClient:'iTdos',storage:{get:key=>values.get(key),set:(key,value)=>values.set(key,value),remove:key=>values.delete(key)},toast:message=>toasts.push(message),requestAdapter:async request=>{requests.push(request);return respond(request,client)},onAuthExpired:body=>flow.expire(ctx(appliedHost),body)})
 const configure=context=>{if(context.token&&context.token!==appliedHost){appliedHost=context.token;client.setToken(context.token)};return client}
 flow=vm.runInNewContext('(function(){'+script+';return useMicroiAuthentication();})()',{reactive:value=>value,microiV8:client,configureMicroiV8:configure,window:{microApp:embedded?{}:undefined},URL,fetch:fetcher,JSEncrypt:class{setPublicKey(){} encrypt(){return 'encrypted-fixture'}}})
 return {flow,client,requests,values,toasts}
}
test('stored token is only a candidate until authoritative current-user resolves',async()=>{
 const pending=deferred(),f=setup({cache:{microi_token:'cached-session'},respond:()=>pending.promise})
 const loading=f.flow.initialize(ctx());assert.equal(f.flow.state.authenticated,false)
 assert.equal(f.requests.length,1);assert(f.requests[0].url.endsWith('/apiengine/platform-current-user'))
 pending.resolve({data:{Code:1,Data:{Id:'ordinary-user'}}});await loading
 assert.equal(f.flow.state.authenticated,true);assert.equal(f.flow.state.loading,false)
})
test('invalid legacy aliases are sent only to authority then cleared without resurrection or toast',async()=>{
 const f=setup({cache:{Token:'legacy-expired',authorization:'legacy-expired'},respond:async()=>({data:{Code:1001,Msg:'当前Token格式无效，请重新登录。'}})})
 await f.flow.initialize(ctx())
 assert.equal(f.requests.length,1);assert.equal(authorization(f.requests[0]),'Bearer legacy-expired')
 assert.equal(f.flow.state.authenticated,false);assert.equal(f.client.GetToken(),'')
 assert.equal(f.values.get('Token')||'','');assert.equal(f.values.get('authorization')||'','')
 assert.equal(f.flow.state.error,'当前Token格式无效，请重新登录。');assert.equal(f.toasts.length,0)
 await f.flow.expire(ctx(),{Code:1001,Msg:'会话已撤销'})
 assert.equal(f.requests.length,1);assert.equal(f.flow.state.error,'会话已撤销')
})
test('same rejected host snapshot never revives, while a genuinely new host token is verified',async()=>{
 const f=setup({embedded:true,respond:async request=>authorization(request)==='Bearer host-old'?{data:{Code:1001,Msg:'宿主会话已撤销'}}:{data:{Code:1,Data:{Id:'ordinary-user'}}}})
 await f.flow.initialize(ctx('host-old'));f.flow.acceptHostContext(ctx('host-old'))
 await f.flow.initialize(ctx('host-old'))
 assert.equal(f.flow.state.authenticated,false);assert.equal(f.requests.length,1);assert.equal(f.client.GetToken(),'')
 await f.flow.initialize(ctx('host-new'))
 assert.equal(f.requests.length,2);assert.equal(f.flow.state.authenticated,true)
})
test('duplicate initialization shares authority request; stale old result cannot publish into new host session',async()=>{
 const old=deferred(),fresh=deferred(),f=setup({embedded:true,respond:request=>authorization(request)==='Bearer host-old'?old.promise:fresh.promise})
 const first=f.flow.initialize(ctx('host-old')),duplicate=f.flow.initialize(ctx('host-old'))
 assert.equal(f.requests.length,1)
 const newer=f.flow.initialize(ctx('host-new'));assert.equal(f.requests.length,2)
 fresh.resolve({data:{Code:1,Data:{Id:'ordinary-user'}}});await newer
 old.resolve({data:{Code:1001,Msg:'旧请求失效'}});await Promise.all([first,duplicate])
 assert.equal(f.client.getToken(),'host-new');assert.equal(f.flow.state.authenticated,true);assert.equal(f.flow.state.error,'')
})
test('network and permission/config failures preserve cached session and readable cause for explicit retry',async()=>{
 for(const failure of [new Error('Network unavailable'),{Code:403,Msg:'当前角色没有工作台权限'},{Code:0,Msg:'租户配置暂不可用'}]){
  const f=setup({cache:{microi_token:'cached-session'},respond:async()=>{throw failure}})
  await f.flow.initialize(ctx());assert.equal(f.flow.state.authenticated,false);assert.equal(f.flow.state.retryable,true)
  assert.equal(f.client.getToken(),'cached-session');assert.equal(f.flow.state.error,failure.Msg||failure.message)
 }
})
test('current-user success requires a real user Id and embedded without host token waits without private/config reads',async()=>{
 const f=setup({cache:{microi_token:'cached-session'},respond:async()=>({data:{Code:1,Data:{}}})})
 await f.flow.initialize(ctx());assert.equal(f.flow.state.authenticated,false);assert.equal(f.flow.state.retryable,true)
 const host=setup({embedded:true,cache:{Token:'unrelated-browser-cache'}});await host.flow.initialize(ctx())
 assert.equal(host.flow.state.authenticated,false);assert.equal(host.requests.length,0)
})
test('login response cannot mount workspace until the returned token passes current-user authority',async()=>{
 const authority=deferred(),f=setup({respond:async request=>request.url.endsWith('/apiengine/platform-sys-config')?{data:{Code:1,Data:{}}}:request.url.endsWith('/api/SysUser/login')?{data:{Code:1,Data:{}},headers:{authorization:'Bearer fresh-login'}}:authority.promise})
 f.flow.state.account='ordinary';f.flow.state.password='memory-only-fixture'
 const login=f.flow.login(ctx());await new Promise(resolve=>setImmediate(resolve))
 assert.equal(f.flow.state.authenticated,false);assert(f.requests.some(row=>row.url.endsWith('/apiengine/platform-current-user')))
 authority.resolve({data:{Code:1,Data:{Id:'ordinary-user'}}});assert.equal(await login,true)
 assert.equal(f.flow.state.authenticated,true);assert.equal(f.flow.state.password,'')
})
test('public login config omits cached authorization and an already entered captcha survives submit',async()=>{
 let captchas=0
 const f=setup({fetcher:async()=>{captchas++;return {ok:true,headers:{get:key=>key==='captchaid'?'challenge-id':null},blob:async()=>new Blob(['captcha-fixture'])}},respond:async request=>request.url.endsWith('/apiengine/platform-sys-config')?{data:{Code:1,Data:{EnableCaptcha:1}}}:request.url.endsWith('/api/SysUser/login')?{data:{Code:1,Data:{}},headers:{authorization:'Bearer fresh-login'}}:{data:{Code:1,Data:{Id:'ordinary-user'}}}})
 await f.flow.initialize(ctx());assert.equal(f.flow.state.captchaEnabled,true);assert.equal(captchas,1)
 assert.equal(authorization(f.requests[0]),undefined)
 f.flow.state.account='ordinary';f.flow.state.password='memory-only-fixture';f.flow.state.captchaValue='1234'
 assert.equal(await f.flow.login(ctx()),true);assert.equal(captchas,1)
 const login=f.requests.find(row=>row.url.endsWith('/api/SysUser/login'))
 assert.equal(login.data._CaptchaId,'challenge-id');assert.equal(login.data._CaptchaValue,'1234')
})
test('a first login attempt loads captcha policy before any password submission',async()=>{
 const f=setup({fetcher:async()=>({ok:true,headers:{get:()=> 'challenge-id'},blob:async()=>new Blob(['captcha-fixture'])}),respond:async()=>({data:{Code:1,Data:{EnableCaptcha:'1'}}})})
 f.flow.state.account='ordinary';f.flow.state.password='memory-only-fixture'
 assert.equal(await f.flow.login(ctx()),false);assert.equal(f.flow.state.error,'请输入验证码')
 assert(!f.requests.some(row=>row.url.endsWith('/api/SysUser/login')))
 f.flow.revokeCaptcha()
})
