import vm from'node:vm';
import{withRequestTenant}from'../src/utils/request-tenant-context.js';
import { getPortalFrame } from '../src/utils/saas-portal-frame.js';
import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import{createStatusSocket,getFrameworkStatusRuntime}from'../src/utils/framework-status-runtime.mjs';
const config={
  "schemaVersion": 1,
  "enabled": true,
  "top": { "enabled": true, "metricIds": ["memory.usedPercent", "disk.availablePercent"], "collapseAtPx": 840 },
  "sidebar": { "enabled": true, "metricIds": ["memory.usedPercent", "disk.availablePercent"], "maxRows": 3 },
  "sections": [
    { "id": "resources", "label": "运行资源", "metricIds": ["cpu.usedPercent", "memory.usedPercent", "disk.availablePercent"] }
  ],
  "widgets": [
    { "id": "platform-resources", "providerId": "platform.node", "metricIds": ["cpu.usedPercent", "memory.usedPercent", "disk.availablePercent"] }
  ]
},hash='a'.repeat(64),flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
function signal(){const events=[],connection={async start(){events.push('start');},async stop(){events.push('stop');},invoke(...args){events.push(args);return{Code:1};}};class HubConnectionBuilder{withUrl(url,options){events.push({url,options});return this;}configureLogging(value){events.push({logging:value});return this;}build(){events.push('build');return connection;}}return{events,connection,lib:{HubConnectionBuilder,LogLevel:{None:6},HttpTransportType:{WebSockets:1}}};}
test('框架状态直连 WebSocket，代理拒绝升级时交给已有的 HTTP 快照回退', async () => {
    const wire = signal();
    wire.connection.start = async () => { throw new Error("Upgrade blocked"); };
    const socket = createStatusSocket({ apiBase: "https://tenant.test", tenant: "a", token: "example" },
        { loadSignalR: async () => wire.lib });
    await assert.rejects(socket.start(), /Upgrade blocked/);
    const attempts = wire.events.filter(x => x.url);
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0].options.transport, wire.lib.HttpTransportType.WebSockets);
    assert.equal(attempts[0].options.skipNegotiation, true);
    await socket.stop();
});
test('实际socket只连现有通用Hub/固定引擎，认证交SignalR原accessTokenFactory，Invoke不新增pump',async()=>{const f=signal(),s=createStatusSocket({apiBase:'https://tenant.test/base/',tenant:'tenant',token:'Bearer fixture-token'},{loadSignalR:async()=>f.lib});await s.start();const url=f.events.find(x=>x.url);assert.equal(url.url,'https://tenant.test/base/api-engine-socket?OsClient=tenant&ApiEngineKey=platform-framework-status-live');assert.equal(url.options.accessTokenFactory(),'fixture-token');assert(!url.url.includes('fixture-token'));await s.invoke('Invoke','stable-request',{Action:'Snapshot'});await s.stop();assert.equal(f.events.filter(x=>x==='start').length,1);assert.equal(f.events.filter(x=>x==='stop').length,1);});
test('异步加载库前已隐藏/换号不会再start旧连接；异常API坐标拒绝而不改调用URL',async()=>{let resolve;const pending=new Promise(r=>resolve=r),f=signal(),s=createStatusSocket({apiBase:'https://tenant.test',tenant:'t',token:'fixture'},{loadSignalR:()=>pending}),start=s.start();await s.stop();resolve(f.lib);await assert.rejects(start,/Cancelled/);assert(!f.events.includes('start'));for(const apiBase of['javascript:alert(1)','https://user:pass@tenant.test','https://tenant.test?different=true'])await assert.rejects(createStatusSocket({apiBase,tenant:'t',token:'fixture'},{loadSignalR:async()=>f.lib}).start());});
function platform(){const now=new Date().toISOString(),calls=[],listeners=new Map(),store={Token:'fixture-token',CurrentUser:{Id:'person'},ApiBase:'https://tenant.test',OsClient:'tenant'};let observed=null,unwatch=0;const doc={hidden:false,addEventListener(k,fn){listeners.set(k,fn);},removeEventListener(k){listeners.delete(k);}},snapshot={schemaVersion:1,resource:{id:'api',sourceScope:'container',label:'当前API容器'},observedAtUtc:now,staleAfterMs:30000,transport:'http',metrics:[],sections:[]};const deps={DiyCommon:{GetApiBase:()=>store.ApiBase,GetOsClient:()=>store.OsClient,async PostAsync(...args){calls.push(args);return args[1].Action==='Bootstrap'?{Code:1,Data:{Protocol:'FrameworkStatusBootstrap/1',Supported:true,Config:{Revision:0,Hash:hash,Config:config},Transport:{Preferred:'ws',HubPath:'/api-engine-socket',ApiEngineKey:'platform-framework-status-live',Method:'Invoke',SnapshotIntervalMs:15000,HttpFallbackIntervalMs:15000,Mode:'PeriodicSnapshot'}}}:{Code:1,Data:{Snapshot:snapshot,ConfigRevision:0,ConfigHash:hash}};}},watch(selector,fn,options){assert.equal(options.flush,'sync');assert.equal(selector()[3],store.Token);observed=fn;return()=>unwatch++;},document:doc,loadSignalR:async()=>{throw Error('offline fixture');}};return{store,deps,calls,listeners,doc,change(){observed();},get unwatch(){return unwatch;}};}
test('真正Pinia适配两个入口同实例，API请求只有固定Action无Owner/tenant/token override',async()=>{const f=platform(),a=getFrameworkStatusRuntime(f.store,f.deps),b=getFrameworkStatusRuntime(f.store,f.deps);assert.equal(a,b);const stop1=a.acquire(()=>{}),stop2=b.acquire(()=>{});await flush();assert.equal(f.listeners.size,1);assert.deepEqual(f.calls,['Bootstrap','Snapshot'].map(Action=>['/apiengine/platform-framework-status',{ApiEngineKey:'platform-framework-status',Action},null,null,'json',{suppressErrorNotification:true,timeout:10000}]));assert.equal(a.read().transport,'http');assert(!JSON.stringify(a.read()).includes('fixture-token'));stop1();assert.equal(f.unwatch,0);stop2();assert.equal(f.unwatch,1);assert.equal(f.listeners.size,0);});
test('真实适配的visibility与同步身份watch清旧快照，最后卸载撤掉监听',async()=>{const f=platform(),a=getFrameworkStatusRuntime(f.store,f.deps),stop=a.acquire(()=>{});await flush();assert(a.read().snapshot);f.doc.hidden=true;f.listeners.get('visibilitychange')();f.store.Token='';f.store.CurrentUser={};f.change();assert.equal(a.read().snapshot,null);f.doc.hidden=false;f.listeners.get('visibilitychange')();await flush();assert.equal(a.read().phase,'disabled');assert.equal(f.calls.length,2);stop();});

test('两处全局隐藏首次零请求；分别恢复只保留共享订阅，全隐藏立即释放并可恢复',async t=>{
 const f=platform();f.store.SysConfig={HideFrameworkFunctions:'["FrameworkStatusTop","FrameworkStatusSidebar"]'};
 const a=getFrameworkStatusRuntime(f.store,f.deps),stopTop=a.acquire(()=>{},{placement:'top'}),stopSide=a.acquire(()=>{},{placement:'sidebar'});
 t.after(()=>{stopTop();stopSide();});
 await flush();assert.equal(f.calls.length,0);
 f.store.SysConfig.HideFrameworkFunctions=['FrameworkStatusTop'];f.change();await flush();assert.equal(f.calls.length,2);assert(a.read().snapshot);
 f.store.SysConfig.HideFrameworkFunctions=[];f.change();await flush();assert.equal(f.calls.length,2);
 f.store.SysConfig.HideFrameworkFunctions=['FrameworkStatusTop','FrameworkStatusSidebar'];f.change();await flush();assert.equal(a.read().snapshot,null);assert.equal(f.calls.length,2);
 f.store.SysConfig.HideFrameworkFunctions=['FrameworkStatusSidebar'];f.change();await flush();assert.equal(f.calls.length,4);
 stopTop();stopSide();assert.equal(f.listeners.size,0);assert.equal(f.unwatch,1);
});

test('真实WS共享连接隐藏一个仍保留，最后可见入口隐藏立即stop，重新显示恢复一次连接',async t=>{
 const f=platform(),wire=signal(),reply=await f.deps.DiyCommon.PostAsync('',{Action:'Snapshot'});f.calls.length=0;
 wire.connection.invoke=async()=>reply;f.deps.loadSignalR=async()=>wire.lib;f.store.SysConfig={HideFrameworkFunctions:[]};
 const a=getFrameworkStatusRuntime(f.store,f.deps),stopTop=a.acquire(()=>{},{placement:'top'}),stopSide=a.acquire(()=>{},{placement:'sidebar'});t.after(()=>{stopTop();stopSide();});
 await flush();assert.equal(a.read().transport,'http');a.retry();await flush();assert.equal(a.read().transport,'ws');assert.deepEqual(f.calls.map(c=>c[1].Action),['Bootstrap','Snapshot']);assert.equal(wire.events.filter(e=>e==='start').length,1);
 f.store.SysConfig.HideFrameworkFunctions=['FrameworkStatusTop'];f.change();await flush();assert.equal(wire.events.filter(e=>e==='stop').length,0);
 f.store.SysConfig.HideFrameworkFunctions=['FrameworkStatusTop','FrameworkStatusSidebar'];f.change();await flush();assert.equal(wire.events.filter(e=>e==='stop').length,1);assert.equal(a.read().snapshot,null);
 f.store.SysConfig.HideFrameworkFunctions=['FrameworkStatusSidebar'];f.change();await flush();assert.equal(wire.events.filter(e=>e==='start').length,2);assert.equal(a.read().transport,'http');a.retry();await flush();assert.equal(a.read().transport,'ws');
 stopTop();await flush();assert.equal(wire.events.filter(e=>e==='stop').length,2);stopSide();
});

test('status HTTP read uses standard authenticated PostAsync with no toast, bounded timeout and exact fixed action',async t=>{const f=platform(),runtime=getFrameworkStatusRuntime(f.store,f.deps),stop=runtime.acquire(()=>{});t.after(stop);await flush();assert.equal(f.calls[0][0],'/apiengine/platform-framework-status');assert.deepEqual(f.calls[0][1],{ApiEngineKey:'platform-framework-status',Action:'Bootstrap'});assert.deepEqual(f.calls[0][5],{suppressErrorNotification:true,timeout:10000});stop();});

for (const status of [404, 503]) {
    test(`real PostAsync→UseAxios chain keeps auth/tenant, no toast, and observable HTTP ${status}`, async t => {
        const fixture = platform();
        const requests = [], notices = [], failures = [];
        const common = fs.readFileSync(new URL('../src/utils/diy.common.js', import.meta.url), 'utf8');
        const fragment = (start, end) => common.slice(common.indexOf(start), common.indexOf(end, common.indexOf(start)));
        const sdk = {
            GetApiBase: () => fixture.store.ApiBase,
            GetOsClient: () => fixture.store.OsClient,
            getToken: () => fixture.store.Token,
            GetDid: () => 'fixture-device',
            GetCurrentLang: () => 'cn',
            AttachLangParam: () => {},
            IsNull: value => value == null || value === '',
            Tips: (...args) => notices.push(args),
            IsRedisManagerRoute: () => false
        };
        const axios = options => {
            requests.push(options);
            return Promise.reject(Object.assign(Error('Request failed'), { response: { status }, config: options }));
        };
        const source = fragment('    PostAsync: async function', '    Get: function')
            + fragment('    UseAxios: function', '    UseAxiosAll:');
        // 保留生产挂载上下文的默认分支，只替换传输与展示副作用。
        Object.assign(sdk, vm.runInNewContext(`({${source}})`, {
            DiyCommon: sdk, axios, withRequestTenant, getPortalFrame,
            LocalStorageManager: { get: () => '' },
            reportApiServiceFailure: (...args) => failures.push(args),
            reportApiServiceRecovered: () => {},
            console: { log() {}, warn() {} }, URL, URLSearchParams
        }));
        fixture.deps.DiyCommon = sdk;
        const runtime = getFrameworkStatusRuntime(fixture.store, fixture.deps);
        const stop = runtime.acquire(() => {});
        t.after(stop);
        await flush();

        assert.equal(requests.length, 1);
        assert.equal(requests[0].url, 'https://tenant.test/apiengine/platform-framework-status');
        assert.equal(requests[0].headers.authorization, 'Bearer fixture-token');
        assert.equal(requests[0].headers.osclient, 'tenant');
        assert.equal(requests[0].timeout, 10000);
        assert.equal(notices.length, 0);
        assert.equal(failures.length, 1);
        assert.equal(runtime.read().httpStatus, status);
        assert.equal(runtime.read().reasonCode, status === 404 ? 'not-installed' : 'http-error');
    });
}
