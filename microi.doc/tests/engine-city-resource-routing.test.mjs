import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const helperRoot = process.env.MICROI_REVIEW_HELPER_ROOT || root
const { resolveStableApplicationEntry } = await import(pathToFileURL(path.join(helperRoot, 'docs/.vitepress/theme/utils/app-preview-url.js')))
const componentPath = process.env.MICROI_REVIEW_COMPONENT || path.join(root, 'docs/.vitepress/theme/components/EngineCityStage.vue')
const component = fs.readFileSync(componentPath, 'utf8')
const script = component.match(/<script setup>([\s\S]*?)<\/script>/)[1].replace(/^import .*$/gm, '')
const api = 'https://api.microi.net'
const currentPath = '/micro-app/v3/tenants/itdos/kinds/runtime/apps/microi-engine-city/assets/index.html'
const projectedPath = '/micro-app/itdos/microi-engine-city/index.html'
const replica = 'https://hub.microi.net:1120/itdos/_microi-hotspot/public/v2/itdos/microi-engine-city/' + 'a'.repeat(64) + '/' + 'b'.repeat(32) + '/index.html?ApiBase=https%3A%2F%2Fapi.microi.net&OsClient=itdos'
const publicApp = { AppKey: 'microi-engine-city', ApplicationType: 'MicroService', IsPublic: 1, SourceTenant: 'iTdos', PreviewUrl: 'https://file.microi.net/itdos/micro-app/microi-engine-city/index.html' }
const response = app => ({ Code: 1, Data: [app], DataAppend: { FileServer: 'https://file.microi.net' } })
const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
function harness(options = {}) {
  const calls = [], messages = [], hooks = {}, timers = [], listeners = new Map()
  const dark = { value: true }
  const contentWindow = { postMessage: (...args) => messages.push(args) }
  let intersections
  class IO { constructor(callback, settings) { intersections = callback; hooks.settings = settings } observe(value) { hooks.observed = value } disconnect() { hooks.disconnected = true } }
  const fetch = async (url, init) => {
    calls.push({ url, init })
    if (options.fetch) return options.fetch(url, init, calls.length)
    if (init.method === 'POST') return { ok: true, json: async () => options.result || response(options.app || publicApp) }
    if (options.headError) throw Error('NetworkError')
    return { ok: options.headOk !== false, url: options.target || replica }
  }
  const window = { location: { origin: 'https://microi.net' }, addEventListener: (k,v) => listeners.set(k,v), removeEventListener: k => listeners.delete(k) }
  const create = new Function('ref','watch','onMounted','onBeforeUnmount','useData','resolveStableApplicationEntry','OFFICIAL_MICROI_API_BASE','window','IntersectionObserver','fetch','AbortController','setTimeout','clearTimeout', script + '\nreturn {entry,activate,host,frame,sendTheme,receiveTheme,activateEntry:typeof activateEntry === "function" ? activateEntry : null,entryLoading:typeof entryLoading === "undefined" ? null : entryLoading,entryError:typeof entryError === "undefined" ? null : entryError};')
  const instance = create(value => ({value}), (source,cb,settings) => { hooks.watch = cb; hooks.watchSettings = settings }, cb => { hooks.mount = cb }, cb => { hooks.unmount = cb }, () => ({ isDark: dark }), resolveStableApplicationEntry, api, window, IO, fetch, AbortController, cb => { timers.push(cb); return timers.length }, () => {})
  instance.host.value = {}; instance.frame.value = { contentWindow }; hooks.mount()
  return { ...instance, calls, messages, hooks, dark, contentWindow, timers, listeners, visible: () => intersections([{isIntersecting:true}]), invisible: () => intersections([{isIntersecting:false}]) }
}

test('visible homepage uses authoritative current resolver and NAS index, never the old static entry', async () => {
  const h = harness(); h.visible(); await tick()
  assert.equal(new URL(h.entry.value).origin, 'https://hub.microi.net:1120')
  assert.equal(h.activate.value, true)
  assert.equal(h.calls.length, 2)
  assert.equal(h.calls[1].url, api + projectedPath)
  assert.equal(h.calls[1].init.method, 'HEAD')
  assert.equal(h.calls[1].init.redirect, 'follow')
  assert.equal(h.calls[1].init.credentials, 'omit')
  assert.equal(new URL(h.entry.value).searchParams.get('ApiBase'), api)
  assert.equal(new URL(h.entry.value).searchParams.get('OsClient'), 'itdos')
  assert.equal(new URL('./models/engine-city-r27-desktop-9ed2430746af.glb', h.entry.value).origin, 'https://hub.microi.net:1120')
})
test('intersection keeps initial and offscreen work idle', () => {
  const h=harness(); assert.equal(h.calls.length,0); h.invisible(); assert.equal(h.calls.length,0)
  assert.equal(h.hooks.settings.rootMargin,'240px'); assert.equal(h.activate.value,false)
})
test('catalog uses existing exact public application lookup without credentials', async () => {
  const h=harness(); h.visible(); await tick()
  assert.equal(h.calls[0].url,api+'/apiengine/official_ai_apps?OsClient=iTdos')
  assert.deepEqual(JSON.parse(h.calls[0].init.body),{ExactAppKey:'microi-engine-city',PageIndex:1,PageSize:1})
  assert.equal(h.calls[0].init.credentials,'omit');assert.equal(h.calls[0].init.redirect,'error')
})
test('real existing resolver also accepts an exact V3 current entry', async () => {
  const h=harness({app:{...publicApp,PreviewUrl:api+currentPath}});h.visible();await tick();assert.equal(h.activate.value,true);assert.equal(h.calls[1].url,api+projectedPath)
})

test('HEAD 200 canonical固定入口可直接作为iframe地址，hash与主题仍绑定原API', async () => {
  const h=harness({target:api+projectedPath});h.visible();await tick()
  assert.equal(h.activate.value,true)
  assert.equal(new URL(h.entry.value).pathname,projectedPath)
  assert.equal(new URL(h.entry.value).origin,api)
  assert.equal(new URL('#/explore',h.entry.value).pathname,projectedPath)
  h.sendTheme();assert.equal(h.messages[0][1],api)
})

test('canonical固定路径不能借外部origin或其它tenant/app通过HEAD验证', async () => {
  for(const target of ['https://evil.example'+projectedPath,api+projectedPath.replace('/itdos/','/other/'),api+projectedPath.replace('/microi-engine-city/','/other-app/')]) {
    const h=harness({target});h.visible();await tick();assert.equal(h.activate.value,false);assert.equal(h.entry.value,'')
  }
})
test('server selected primary fallback is allowed without constructing a NAS path', async () => {
  const h=harness({target:'https://file.microi.net/itdos/micro-app/microi-engine-city/index.html'});h.visible();await tick();assert.equal(h.activate.value,true);assert.equal(new URL(h.entry.value).origin,'https://file.microi.net')
})
test('HEAD-authoritative V3 committed source fallback preserves exact version, request and parameters',async()=>{
  const target='https://file.microi.net/microi/application-assets/v3/tenants/itdos/kinds/runtime/apps/microi-engine-city/releases/v1.13.0/requests/'+'c'.repeat(64)+'/assets/index.html?ApiBase=https%3A%2F%2Fapi.microi.net&OsClient=itdos'
  const h=harness({target});h.visible();await tick();assert.equal(h.activate.value,true);assert.equal(new URL(h.entry.value).pathname,new URL(target).pathname);assert.equal(new URL(h.entry.value).searchParams.get('ApiBase'),api)
})
test('V3 final source fallback cannot cross tenant or application',async()=>{
  for(const target of ['https://file.microi.net/microi/application-assets/v3/tenants/other/kinds/runtime/apps/microi-engine-city/releases/v1.13.0/requests/'+'c'.repeat(64)+'/assets/index.html','https://file.microi.net/microi/application-assets/v3/tenants/itdos/kinds/runtime/apps/other/releases/v1.13.0/requests/'+'c'.repeat(64)+'/assets/index.html']){const h=harness({target});h.visible();await tick();assert.equal(h.activate.value,false)}
})
for (const [name, app] of [
  ['private',{...publicApp,IsPublic:0}],['other tenant',{...publicApp,SourceTenant:'other'}],
  ['other app',{...publicApp,AppKey:'other'}],['invalid type',{...publicApp,ApplicationType:'Regular'}],
  ['historical version',{...publicApp,PreviewUrl:'https://file.microi.net/itdos/micro-app/microi-engine-city/versions/v1.0.0/index.html'}],
  ['signed resource',{...publicApp,PreviewUrl:publicApp.PreviewUrl+'?Signature=keep'}],
  ['foreign current link',{...publicApp,PreviewUrl:'https://evil.example/index.html'}]
]) test(name+' cannot be replaced with public current NAS',async()=>{const h=harness({app});h.visible();await tick();assert.equal(h.activate.value,false);assert.equal(h.calls.length,1);assert.ok(h.entryError.value)})
test('ambiguous public catalog result is rejected',async()=>{const h=harness({result:{...response(publicApp),Data:[publicApp,publicApp]}});h.visible();await tick();assert.equal(h.activate.value,false);assert.equal(h.calls.length,1)})
for (const [name,target] of [['insecure','http://hub.microi.net/itdos/micro-app/microi-engine-city/index.html'],['credentials','https://user:pass@hub.microi.net/itdos/micro-app/microi-engine-city/index.html'],['wrong app',replica.replace('/microi-engine-city/','/other/')],['unbound target','https://evil.example/index.html']]) test('HEAD final '+name+' is rejected',async()=>{const h=harness({target});h.visible();await tick();assert.equal(h.activate.value,false);assert.equal(h.entry.value,'')})
test('theme is sent only to HEAD-authoritative final origin and correct iframe messages are accepted',async()=>{
  const h=harness();h.sendTheme();assert.equal(h.messages.length,0);h.visible();await tick();h.sendTheme();assert.equal(h.messages[0][1],'https://hub.microi.net:1120')
  h.receiveTheme({origin:'https://hub.microi.net:1120',source:h.contentWindow,data:{type:'microi-engine-city:theme-change',theme:'light'}});assert.equal(h.dark.value,false)
  h.receiveTheme({origin:'https://hub.microi.net:1120',source:h.contentWindow,data:{type:'microi-engine-city:theme-ready'}});assert.equal(h.messages.at(-1)[0].theme,'light')
})
test('spoofed origin, window and theme cannot change page theme',async()=>{const h=harness();h.visible();await tick();for(const event of [{origin:'https://evil.example',source:h.contentWindow,data:{type:'microi-engine-city:theme-change',theme:'light'}},{origin:'https://hub.microi.net:1120',source:{},data:{type:'microi-engine-city:theme-change',theme:'light'}},{origin:'https://hub.microi.net:1120',source:h.contentWindow,data:{type:'microi-engine-city:theme-change',theme:'other'}}])h.receiveTheme(event);assert.equal(h.dark.value,true)})
test('failed HEAD keeps placeholder and a retry can use the current binding',async()=>{let heads=0;const h=harness({fetch:async(url,init)=>init.method==='POST'?{ok:true,json:async()=>response(publicApp)}:{ok:++heads>1,url:replica}});h.visible();await tick();assert.equal(h.activate.value,false);assert.ok(h.entryError.value);await h.activateEntry();assert.equal(h.activate.value,true);assert.equal(h.entryError.value,'')})
test('pending request is single flight and unmount suppresses late response',async()=>{let release;const h=harness({fetch:async(url,init)=>init.method==='POST'?{ok:true,json:async()=>response(publicApp)}:new Promise(resolve=>{release=resolve})});h.visible();await tick();await h.activateEntry();assert.equal(h.calls.length,2);h.hooks.unmount();assert.equal(h.calls[1].init.signal.aborted,true);release({ok:true,url:replica});await tick();assert.equal(h.activate.value,false);assert.equal(h.listeners.has('message'),false)})
test('timed out request cannot activate even if the transport returns late',async()=>{let release;const h=harness({fetch:async(url,init)=>init.method==='POST'?{ok:true,json:async()=>response(publicApp)}:new Promise(resolve=>{release=resolve})});h.visible();await tick();h.timers[0]();release({ok:true,url:replica});await tick();assert.equal(h.activate.value,false);assert.equal(h.calls[1].init.signal.aborted,true)})
