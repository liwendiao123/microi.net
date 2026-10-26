import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveStableApplicationEntry, resolveApplicationExperienceUrl } from './app-preview-url.js'

const runtime = { apiBase: 'https://api.microi.net', fileServer: 'https://file.microi.net', osClient: 'iTdos' }
const app = { AppKey: 'warehouse-strategy-twin', ApplicationType: 'MicroService', IsPublic: 1,
  PreviewUrl: 'https://file.microi.net/itdos/micro-app/warehouse-strategy-twin/index.html' }
const expected = 'https://api.microi.net/micro-app/itdos/warehouse-strategy-twin/index.html'
const resolve = (value = app, env = runtime) => resolveStableApplicationEntry(value, 'https://microi.net', env)

for (const ApplicationType of ['MicroService', 'Web', 'UniApp']) {
  test(`公开${ApplicationType}旧物理入口交由API决定可信NAS副本`, () => {
    assert.equal(resolve({ ...app, ApplicationType }), expected)
    assert.equal(resolve({ ...app, ApplicationType, IsPublic: undefined }), expected)
  })
}
test('显式稳定V3入口优先于旧物理预览，避免旧预览遮蔽权威指针', () => {
  assert.equal(resolve({ ...app, StablePreviewUrl: '/micro-app/v3/tenants/itdos/kinds/runtime/apps/warehouse-strategy-twin/assets/index.html' }),
    'https://api.microi.net/micro-app/v3/tenants/itdos/kinds/runtime/apps/warehouse-strategy-twin/assets/index.html')
})
test('旧static公开别名也进入同一API，不直接猜NAS前缀', () => {
  assert.equal(resolve({ ...app, PreviewUrl: app.PreviewUrl.replace('file.microi.net','static.itdos.com') }), expected)
})
for(const IsPublic of [0,false,'0','false']) test(`显式私有${IsPublic}不输出公开入口`,()=>assert.equal(resolve({...app,IsPublic}),''))
test('资源租户不得被当前页面租户覆盖',()=>{
  assert.equal(resolve({...app,PreviewUrl:app.PreviewUrl.replace('/itdos/','/microi_demo/')}),'')
  assert.equal(resolve({...app,SourceTenant:'microi_demo'}),'')
  assert.equal(resolve({...app,PreviewUrl:'/micro-app/v3/tenants/microi_demo/kinds/runtime/apps/warehouse-strategy-twin/assets/index.html'}),'')
})
test('资源应用身份不得被另一个AppKey替换',()=>{
  assert.equal(resolve({...app,PreviewUrl:app.PreviewUrl.replace('/warehouse-strategy-twin/','/other/')}),'')
})
test('已显式指定的历史版本保留原对象与参数，不换成current',()=>{
  const old='https://file.microi.net/itdos/ai-app-publish/warehouse-strategy-twin/versions/v1.0.0/index.html?version=v1.0.0&mode=share'
  assert.equal(resolve({...app,PreviewUrl:old}),old)
  const legacy='https://file.microi.net/itdos/micro-app/warehouse-strategy-twin/v1.0.0/index.html'
  assert.equal(resolve({...app,PreviewUrl:legacy}),legacy)
})
test('不能仅凭桃源AppKey构造跨租户公开地址',()=>{
  assert.equal(resolve({AppKey:'microi-unity-taoyuan',ApplicationType:'Web'}, {...runtime,osClient:'microi_demo'}),'')
})
test('桃源已声明同租户物理永久入口走标准API',()=>{
  assert.equal(resolve({...app,AppKey:'microi-unity-taoyuan',ApplicationType:'Web',PreviewUrl:'https://file.microi.net/itdos/micro-app/microi-unity-taoyuan/index.html'}),
    'https://api.microi.net/micro-app/itdos/microi-unity-taoyuan/index.html')
})
test('第三方外链、签名URL、缺API配置保持原地址且不添加NAS凭据',()=>{
  const external=app.PreviewUrl.replace('file.microi.net','external.example')
  assert.equal(resolve({...app,PreviewUrl:external}),external)
  const signed=app.PreviewUrl+'?OSSAccessKeyId=fixture&Signature=fixture&Expires=123'
  assert.equal(resolve({...app,PreviewUrl:signed}),signed)
  assert.equal(resolve(app,{...runtime,apiBase:''}),app.PreviewUrl)
})
test('API配置不得包含用户信息或查询串，不能被拼进用户公开链接',()=>{
  for(const apiBase of ['https://user:pass@api.microi.net','https://api.microi.net?token=fixture','javascript:alert(1)'])
    assert.equal(resolve(app,{...runtime,apiBase}),app.PreviewUrl)
})
test('手机/桌面UniApp继续沿用已有壳契约',()=>{
  const uni={...app,AppKey:'mobile-office',ApplicationType:'UniApp',PreviewUrl:'https://file.microi.net/itdos/micro-app/mobile-office/index.html'}
  const target='https://api.microi.net/micro-app/itdos/mobile-office/index.html'
  assert.equal(resolveApplicationExperienceUrl(uni,{matchMedia:()=>({matches:true})},runtime),target)
  assert.equal(new URL(resolveApplicationExperienceUrl(uni,{matchMedia:()=>({matches:false})},runtime),'https://microi.net').searchParams.get('src'),target)
})
