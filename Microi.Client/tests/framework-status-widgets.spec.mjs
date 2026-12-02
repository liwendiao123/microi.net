import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createI18n} from 'vue-i18n';
import {platformUiMessages} from '../src/lang/platform-ui.js';
const here=path.dirname(fileURLToPath(import.meta.url)),require=createRequire(new URL('../package.json',import.meta.url));
const vueUrl=pathToFileURL(path.join(path.dirname(require.resolve('vue/package.json')),'index.mjs')).href,Vue=await import(vueUrl);
const {parse,compileScript}=await import(pathToFileURL(require.resolve('@vue/compiler-sfc')).href);
const postcss=(await import(pathToFileURL(require.resolve('postcss')).href)).default;
const raw=fs.readFileSync(path.resolve(here,'../src/components/FrameworkStatusWidgets.vue'),'utf8'),descriptor=parse(raw).descriptor,css=descriptor.styles[0].content;
const data=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
let code=compileScript(descriptor,{id:'mci-status-orb',inlineTemplate:true}).content.replace(/from\s*['"]vue['"]/g,'from '+JSON.stringify(vueUrl));
code=code.replace(/from\s*['"]vue-i18n['"]/g,'from '+JSON.stringify(import.meta.resolve('vue-i18n')));
for(const[k,u]of Object.entries({
  '@/pinia':data('export const useDiyStore=()=>globalThis.__statusWidget.store;'),
  '@/utils/diy.common.js':data('export const DiyCommon={};'),
  '@/utils/framework-status-runtime.mjs':data('export const getFrameworkStatusRuntime=()=>globalThis.__statusWidget.runtime;'),
  '@/utils/framework-status-client.mjs':pathToFileURL(path.resolve(here,'../src/utils/framework-status-client.mjs')).href,
  '@/utils/framework-status-presentation.mjs':pathToFileURL(path.resolve(here,'../src/utils/framework-status-presentation.mjs')).href
  ,'@/utils/framework-functions.mjs':pathToFileURL(path.resolve(here,'../src/utils/framework-functions.mjs')).href
}))code=code.replaceAll("from'"+k+"'",'from '+JSON.stringify(u));
const Component=(await import(data(code))).default;
const all=(n,p)=>[...(p(n)?[n]:[]),...n.children.flatMap(c=>all(c,p))],has=(n,c)=>String(n.props.class||'').split(' ').includes(c),text=n=>n.text+n.children.map(text).join('');
class Node{constructor(tag,text=''){this.__v_skip=true;this.tag=tag;this.text=text;this.props={};this.children=[];this.parent=null;this.isConnected=true;}focus(){document.activeElement=this;}contains(n){return n===this||this.children.some(c=>c.contains(n));}}
const renderer=Vue.createRenderer({createElement:t=>new Node(t),createText:t=>new Node('#text',t),createComment:t=>new Node('#comment',t),insert(n,p,a){if(n.parent){const old=n.parent.children.indexOf(n);if(old>=0)n.parent.children.splice(old,1);}n.parent=p;const at=p.children.indexOf(a);if(at<0)p.children.push(n);else p.children.splice(at,0,n);},remove(n){if(n.parent)n.parent.children.splice(n.parent.children.indexOf(n),1);},setText(n,t){n.text=t;},setElementText(n,t){n.text=t;n.children=[];},parentNode:n=>n.parent,nextSibling:n=>n.parent?.children[n.parent.children.indexOf(n)+1]||null,patchProp(n,k,o,v){n.props[k]=v;},insertStaticContent(html,p){const n=new Node('#static',html);n.parent=p;p.children.push(n);return[n,n];}});
const Popover={props:['visible'],setup(p,{slots}){return()=>Vue.h('div',{'data-popover-visible':p.visible},[slots.reference?.(),...(p.visible?[slots.default?.()]:[])]);}};
const config={schemaVersion:1,enabled:true,top:{enabled:true,metricIds:['memory.usedPercent','cpu.usedPercent','disk.availablePercent'],collapseAtPx:840},sidebar:{enabled:true,metricIds:['memory.usedPercent','disk.availablePercent'],maxRows:3},sections:[{id:'resources',label:'运行资源',metricIds:['memory.usedPercent','cpu.usedPercent','disk.availablePercent']}],widgets:[{id:'platform-resources',providerId:'platform.node',metricIds:['memory.usedPercent','cpu.usedPercent','disk.availablePercent']}]};
const now=Date.parse('2026-11-13T00:00:00Z'),metric=(id,label,value)=>({id,label,value,total:null,unit:'percent',status:value===null?'unavailable':'ok',sourceScope:'container',resourceId:'api-1',mountPoint:id.startsWith('disk')?'/data':null,observedAtUtc:value===null?null:new Date(now).toISOString()});
function snapshot(){return{phase:'live',transport:'ws',config:structuredClone(config),observedNow:now,snapshot:{schemaVersion:1,resource:{id:'api-1',label:'当前API节点',sourceScope:'container'},observedAtUtc:new Date(now).toISOString(),staleAfterMs:30000,metrics:[metric('memory.usedPercent','内存已用',0),metric('cpu.usedPercent','CPU占用',58),metric('disk.availablePercent','磁盘可用',68)],sections:[{id:'resources',label:'运行资源',metricIds:['memory.usedPercent','cpu.usedPercent','disk.availablePercent']}]}};}
const flush=async()=>{for(let i=0;i<6;i++){await Vue.nextTick();await Promise.resolve();}};
async function mount(props,run){
  const before={doc:globalThis.document,window:globalThis.window,setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval};
  const docListeners=new Map(),intervals=new Map();let nextInterval=0;
  const doc=globalThis.document={hidden:false,activeElement:null,addEventListener(k,v){docListeners.set(k,v);},removeEventListener(k){docListeners.delete(k);}};
  globalThis.window={innerWidth:1440};globalThis.setInterval=(fn,ms)=>{const id=++nextInterval;intervals.set(id,{fn,ms});return id;};globalThis.clearInterval=id=>intervals.delete(id);
  const f=globalThis.__statusWidget={store:Vue.reactive({ApiBase:'https://fixture.test',OsClient:'tenant',Token:'fixture-token',CurrentUser:{Id:'owner'}}),state:snapshot(),subscribers:new Set(),retries:0,released:0};
  f.runtime={read:()=>f.state,retry(){f.retries++;},acquire(fn){f.subscribers.add(fn);fn(f.state);return()=>{f.released++;f.subscribers.delete(fn);}}};
  f.change=value=>{f.state=value;for(const fn of f.subscribers)fn(value);};
  const container=new Node('root'),app=renderer.createApp({render:()=>Vue.h(Component,props)});app.component('el-popover',Popover);app.config.errorHandler=e=>{throw e;};
  const i18n=createI18n({legacy:true,locale:'zh-CN',messages:platformUiMessages});
  app.use(i18n);
  const tick=async()=>{for(const timer of [...intervals.values()]){assert.equal(timer.ms,6000);timer.fn();}await flush();};
  try{app.mount(container);await flush();await run({container,f,doc,intervals,docListeners,tick,i18n});}
  finally{app.unmount();await flush();assert.equal(f.subscribers.size,0);assert.equal(intervals.size,0);assert.equal(docListeners.size,0);globalThis.document=before.doc;globalThis.window=before.window;globalThis.setInterval=before.setInterval;globalThis.clearInterval=before.clearInterval;delete globalThis.__statusWidget;}
}
const orb=container=>all(container,n=>has(n,'mci-framework-status__orb'))[0];
test('已连接的空采样与有值磁盘同屏展示，不能把空指标写成未连接',()=>mount({placement:'top'},async({container,f})=>{
 const state=snapshot();state.snapshot.metrics[0].value=null;state.snapshot.metrics[0].status='unavailable';state.snapshot.metrics[1].value=null;state.snapshot.metrics[1].status='unavailable';state.snapshot.metrics[2].value=1.88;f.change(state);await flush();assert.equal(orb(container).props['data-metric-id'],'disk.availablePercent');assert(text(orb(container)).includes('98%'));orb(container).props.onClick({currentTarget:orb(container)});await flush();const panel=all(container,n=>n.props.role==='dialog')[0];assert(text(panel).includes('暂无采样'));assert(text(panel).includes('WS 已连接'));assert(!text(panel).includes('未连接'));assert(text(panel).includes('98%'));
}));
test('资源弹层区分未安装、未登录、无权限、需要升级和连接失败',()=>mount({placement:'top'},async({container,f})=>{
 for(const[reasonCode,label]of[['not-installed','组件未安装'],['auth-required','需要登录'],['permission-denied','无权读取'],['upgrade-required','需要升级'],['sample-missing','暂无采样'],['data-unavailable','采样不可用'],['network-error','连接失败']]){
  f.change({...snapshot(),phase:'unavailable',snapshot:null,config:null,reasonCode,reason:'本次状态读取尚未完成'});await flush();const b=orb(container);b.props.onClick({currentTarget:b});await flush();const panel=all(container,n=>n.props.role==='dialog')[0];assert(text(panel).includes(label),reasonCode);assert(!text(panel).includes('未连接'));panel.props.onKeydown({key:'Escape',stopPropagation(){},preventDefault(){}});await flush();
 }
}));
function stylesAt(selector,width){
 const declarations={};postcss.parse(css).walkRules(rule=>{
  if(!rule.selectors.includes(selector))return;
  for(let parent=rule.parent;parent;parent=parent.parent){if(parent.type==='atrule'&&parent.name==='media'){const max=/max-width:\s*(\d+)px/.exec(parent.params);if(max&&width>Number(max[1]))return;if(!max)return;}}
  rule.walkDecls(declaration=>declarations[declaration.prop]=declaration.value);
 });return declarations;
}
test('真实Vue单圆入口保留0%，同一按钮每6秒按配置轮播内存/CPU/硬盘占用及五档颜色',()=>mount({placement:'top'},async({container,tick,intervals})=>{
  assert.equal(all(container,n=>n.tag==='button').length,1);assert.equal(intervals.size,1);
  const b=orb(container);assert.equal(b.props['data-metric-id'],'memory.usedPercent');assert(text(b).includes('0%'));assert(has(b,'is-level-1'));
  await tick();assert.equal(orb(container),b);assert.equal(b.props['data-metric-id'],'cpu.usedPercent');assert(text(b).includes('58%'));assert(has(b,'is-level-3'));assert.match(b.props['aria-label'],/CPU/);
  await tick();assert.equal(b.props['data-metric-id'],'disk.availablePercent');assert(text(b).includes('32%'));assert(has(b,'is-level-2'));assert.match(b.props['aria-label'],/系统盘已用/);
  await tick();assert.equal(b.props['data-metric-id'],'memory.usedPercent');
}));
test('隐藏停止轮播和CSS装饰，恢复仅一个时钟，不额外采样请求；卸载清理监听及时钟',()=>mount({placement:'top'},async({container,doc,intervals,docListeners,tick,f})=>{
  await tick();const id=orb(container).props['data-metric-id'];doc.hidden=true;docListeners.get('visibilitychange')();await flush();assert.equal(intervals.size,0);assert(has(all(container,n=>has(n,'mci-framework-status'))[0],'is-motion-paused'));
  await tick();assert.equal(orb(container).props['data-metric-id'],id);doc.hidden=false;docListeners.get('visibilitychange')();await flush();assert.equal(intervals.size,1);assert.equal(f.retries,0);await tick();assert.equal(orb(container).props['data-metric-id'],'disk.availablePercent');
}));
test('点击资源概览保留真实来源/逐项时间及meter，Escape恢复焦点，换号立即关闭旧详情',()=>mount({placement:'top'},async({container,doc,f})=>{
  const b=orb(container);b.props.onClick({currentTarget:b});await flush();const p=all(container,n=>n.props.role==='dialog')[0];assert(p);assert.equal(doc.activeElement,p);assert(text(p).includes('容器'));assert(!text(p).includes('宿主机'));assert.equal(all(p,n=>n.tag==='time').length,3);assert.equal(all(p,n=>n.props.role==='meter')[0].props['aria-valuenow'],0);
  p.props.onKeydown({key:'Escape',stopPropagation(){},preventDefault(){}});await flush();assert.equal(all(container,n=>n.props.role==='dialog').length,0);assert.equal(doc.activeElement,b);
  b.props.onClick({currentTarget:b});await flush();f.store.Token='new-fixture-token';await flush();assert.equal(all(container,n=>n.props.role==='dialog').length,0);
}));
test('hover入口与浮层共用关闭保护，纯装饰层不拦截点击',()=>mount({placement:'top'},async({container})=>{
  const reference=all(container,n=>has(n,'mci-framework-status__reference'))[0];reference.props.onMouseenter();await flush();const panel=all(container,n=>n.props.role==='dialog')[0];assert(panel);panel.props.onMouseenter();assert.equal(all(container,n=>n.props.role==='dialog').length,1);
  assert.match(css,/mci-framework-status__vortex\{[^}]*pointer-events:none/);assert.match(css,/mci-framework-status__orb-value\{[^}]*position:relative;z-index:1/);
}));
test('侧栏摘要不创建轮播时钟，磁盘显示占用且折叠仅保留可访问图标',()=>mount({placement:'sidebar'},({container,intervals})=>{
  const b=all(container,n=>has(n,'mci-framework-status__sidebar'))[0];assert(text(b).includes('32%'));assert.equal(intervals.size,0);
  assert.equal(all(b,n=>has(n,'mci-framework-status__sidebar-meta')).length,0);assert.doesNotMatch(text(b),/WS|HTTP|\d{2}:\d{2}/);assert.equal(all(b,n=>has(n,'mci-framework-status__sidebar-row')).length,2);assert.match(b.props['aria-label'],/内存已用.*0%.*系统盘已用.*32%/);
  const row=stylesAt('.mci-framework-status__sidebar-row',1440);assert.equal(row.display,'inline-flex');assert.equal(row['white-space'],'nowrap');assert.equal(row['font-size'],'12px');assert.equal(stylesAt('.mci-framework-status__sidebar-row strong',1440)['font-size'],'13px');assert.equal(stylesAt('.mci-framework-status__sidebar',1440)['flex-wrap'],'nowrap');assert.equal(stylesAt('.mci-framework-status__sidebar',1440)['justify-content'],'center');assert.equal(stylesAt('.mci-framework-status--sidebar button:hover',1440).background,'transparent');
}));
test('侧栏折叠入口保留44px命中与正常状态名称',()=>mount({placement:'sidebar',collapsed:true},({container})=>{
  const b=all(container,n=>has(n,'mci-framework-status__sidebar'))[0];assert.equal(all(b,n=>has(n,'mci-framework-status__sidebar-row')).length,0);assert.match(b.props['aria-label'],/运行状态，内存已用.*0%.*系统盘已用.*32%/);assert.doesNotMatch(b.props['aria-label'],/WS|HTTP/);assert.equal(all(b,n=>n.tag==='svg').length,1);assert.match(css,/is-collapsed[^}]*min-height:44px/s);
}));
test('侧栏摘要即时切换可见标签和读屏文案，原采样保持一致',()=>mount({placement:'sidebar'},async({container,f,i18n})=>{
  const button=all(container,n=>has(n,'mci-framework-status__sidebar'))[0];
  const vietnamese=['vi','Bộ nhớ','Ổ hệ thống'],chinese=['zh-CN','内存','系统盘'];
  for(const [locale,memory,disk] of [vietnamese,chinese,vietnamese,chinese,['en','Memory','System disk'],vietnamese,chinese]){
    i18n.global.locale=locale;
    await flush();
    const [memoryRow,diskRow]=all(button,n=>has(n,'mci-framework-status__sidebar-row'));
    assert.equal(text(memoryRow),memory+'0%');
    assert.equal(text(diskRow),disk+'32%');
    assert.ok(diskRow.props.title.includes(disk));
    assert.ok(button.props['aria-label'].includes(memory));
    assert.ok(button.props['aria-label'].includes(disk));
    assert.equal(f.state.snapshot.metrics[2].value,68);
  }
}));
test('标准磁盘占用指标随语言同步更新侧栏工具提示和详情仪表',()=>mount({placement:'sidebar'},async({container,f,i18n})=>{
  const state=snapshot();
  state.snapshot.metrics[2]=metric('disk.usedPercent','系统盘占用',32);
  state.config.sidebar.metricIds=['memory.usedPercent','disk.usedPercent'];
  state.snapshot.sections[0].metricIds=['memory.usedPercent','disk.usedPercent'];
  f.change(state);
  await flush();
  const button=all(container,n=>has(n,'mci-framework-status__sidebar'))[0];
  button.props.onClick({currentTarget:button});
  for(const [locale,label] of [['vi','Ổ hệ thống đã dùng'],['zh-CN','系统盘已用'],['vi','Ổ hệ thống đã dùng']]){
    i18n.global.locale=locale;
    await flush();
    const diskRow=all(button,n=>has(n,'mci-framework-status__sidebar-row'))[1];
    assert.equal(diskRow.props.title,`${label} 32%`);
    assert.ok(button.props['aria-label'].includes(label));
    const disk=all(container,n=>n.props.role==='meter').find(n=>n.props['aria-label']===label);
    assert.equal(disk.props['aria-valuenow'],32);
  }
}));
test('未知和过期不涂健康色，旧值真实保留且可显式重新读取',()=>mount({placement:'top'},async({container,f,tick})=>{
  const s=snapshot();s.phase='stale';s.observedNow=now+40000;s.snapshot.metrics[1]=metric('cpu.usedPercent','CPU占用',null);f.change(s);await flush();assert(has(orb(container),'is-level-0'));await tick();assert.equal(orb(container).props['data-metric-id'],'disk.availablePercent');assert(has(orb(container),'is-level-0'));
  const b=orb(container);b.props.onClick({currentTarget:b});await flush();const p=all(container,n=>n.props.role==='dialog')[0];assert(text(p).includes('数据已过期'));assert(text(p).includes('暂无采样'));assert.equal(all(p,n=>n.props.role==='meter').length,2);all(p,n=>n.tag==='button').find(n=>text(n)==='重新读取').props.onClick();assert.equal(f.retries,1);
}));
test('轮播跳过不可用GPU，所有指标不可用时只显示未知而不造0%',()=>mount({placement:'top'},async({container,f,intervals})=>{
 const s=snapshot();s.snapshot.metrics[1]=metric('cpu.usedPercent','CPU占用',null);s.snapshot.metrics[2]=metric('disk.availablePercent','磁盘可用',null);f.change(s);await flush();assert(text(orb(container)).includes('0%'));assert.equal(intervals.size,0);
 s.snapshot.metrics[0]=metric('memory.usedPercent','内存已用',null);f.change({...s});await flush();assert(text(orb(container)).includes('—'));assert(!text(orb(container)).includes('0%'));assert.equal(intervals.size,0);
}));
test('显式空widgets和关闭配置仍隐藏，布局改变清掉旧指标且尊重空top数组',()=>mount({placement:'top'},async({container,f,intervals})=>{
  let s=snapshot();s.config.top.metricIds=['cpu.usedPercent'];f.change(s);await flush();assert.equal(orb(container).props['data-metric-id'],'cpu.usedPercent');assert.equal(intervals.size,0);
  s=snapshot();s.config.top.metricIds=[];f.change(s);await flush();assert.equal(orb(container).props['data-metric-id'],'');assert(text(orb(container)).includes('—'));assert.equal(intervals.size,0);
  s=snapshot();s.config.widgets=[];s.phase='unavailable';s.snapshot=null;f.change(s);await flush();assert.equal(all(container,n=>has(n,'mci-framework-status')).length,0);assert.equal(intervals.size,0);
}));
test('加载、未安装和HTTP失败各自有明确状态，不用假百分比填充',()=>mount({placement:'top'},async({container,f})=>{
  f.change({...snapshot(),phase:'checking',snapshot:null,config:null});await flush();orb(container).props.onClick({currentTarget:orb(container)});await flush();assert(text(container).includes('正在读取运行状态'));
  f.change({...snapshot(),phase:'unavailable',reasonCode:'not-installed',reason:'状态组件尚未安装',snapshot:null,config:null});await flush();assert(text(container).includes('状态组件尚未安装'));assert(!text(orb(container)).includes('0%'));
  f.change({...snapshot(),phase:'stale',reason:'连接异常（HTTP 503）'});await flush();assert(text(container).includes('HTTP 503'));
}));
test('详情圆仪表显示已用而非剩余，磁盘保留真实挂载点，温度不伪造百分比',()=>mount({placement:'top'},async({container,f})=>{
 const s=snapshot(),temp={...metric('gpu.0.temperature','GPU温度',86),unit:'celsius'};s.snapshot.metrics.push(temp);s.snapshot.sections[0].metricIds.push(temp.id);f.change(s);await flush();
 orb(container).props.onClick({currentTarget:orb(container)});await flush();const p=all(container,n=>n.props.role==='dialog')[0],gauges=all(p,n=>n.props.role==='meter');
 assert.equal(gauges.length,3);assert(gauges.every(n=>has(n,'mci-framework-status-panel__gauge')));const disk=gauges.find(n=>String(n.props['aria-label']).includes('系统盘已用'));assert.equal(disk.props['aria-valuenow'],32);assert(text(p).includes('/data'));assert(text(p).includes('86 °C'));assert(!text(p).includes('磁盘可用'));
}));
test('系统两个隐藏Key只隐藏对应入口；动态隐藏清轮播且保留租户布局',()=>mount({placement:'top'},async({container,f,intervals})=>{
 const original=JSON.stringify(f.state.config);f.store.SysConfig={HideFrameworkFunctions:['FrameworkStatusSidebar']};await flush();assert(orb(container));
 f.store.SysConfig.HideFrameworkFunctions=['FrameworkStatusTop'];await flush();assert.equal(orb(container),undefined);assert.equal(intervals.size,0);
 f.store.SysConfig.HideFrameworkFunctions=[];await flush();assert(orb(container));assert.equal(intervals.size,1);assert.equal(JSON.stringify(f.state.config),original);
}));
test('真实13指标合并容量后主资源四圆，七卷与温度八圆，不丢真实挂载与长标签',()=>mount({placement:'top'},async({container,f})=>{
 const s=snapshot(),percent=(id,label,value,extra={})=>({...metric(id,label,value),...extra});
 const main=[percent('cpu.usedPercent','CPU占用',58),percent('memory.usedPercent','内存已用',25),percent('memory.usedBytes','内存已用容量',4*1024**3,{unit:'bytes',total:16*1024**3}),percent('gpu.0.usedPercent','GPU占用',85),percent('gpu.0.memory.usedPercent','GPU显存占用',75)];
 const disks=Array.from({length:7},(_,i)=>percent('disk.'+i+'.usedPercent','第'+(i+1)+'卷：数据资料归档与项目工作目录',20+i,{mountPoint:String.fromCharCode(67+i)+':\\'})),temperature=percent('gpu.0.temperature','GPU温度',66,{unit:'celsius'});
 s.snapshot.metrics=[...main,...disks,temperature];assert.equal(s.snapshot.metrics.length,13);s.snapshot.sections=[{id:'main',label:'核心资源',metricIds:main.map(m=>m.id)},{id:'storage',label:'存储与温度',metricIds:[...disks,temperature].map(m=>m.id)}];f.change(s);await flush();orb(container).props.onClick({currentTarget:orb(container)});await flush();
 const sections=all(container,n=>has(n,'mci-framework-status-panel__section'));assert.equal(sections.length,2);assert.equal(all(sections[0],n=>has(n,'mci-framework-status-panel__gauge')).length,4);assert.equal(all(sections[1],n=>has(n,'mci-framework-status-panel__gauge')).length,8);
 assert(text(sections[0]).includes('已用 4 GiB / 16 GiB'));assert(text(sections[1]).includes('66 °C'));for(const disk of disks){assert(text(sections[1]).includes(disk.mountPoint));assert(text(sections[1]).includes(disk.label));}
 assert.equal(stylesAt('.mci-framework-status-panel__grid',1440)['grid-template-columns'],'repeat(4,minmax(0,1fr))');assert.equal(stylesAt('.mci-framework-status-panel',1440).width,'700px');assert.equal(all(container,n=>n.props['data-popover-visible']===true)[0].props.width,700);
}));
test('实际CSS断点将桌面四列降为600px两列/320px一列，圆仪表100px仍可容纳且标签自然换行',()=>{
 for(const [width,count]of [[1440,4],[700,4],[601,4],[600,2],[390,2],[350,2],[340,1],[320,1]]){
  const panel=stylesAt('.mci-framework-status-panel',width),grid=stylesAt('.mci-framework-status-panel__grid',width),metricStyle=stylesAt('.mci-framework-status-panel__metric',width);
  assert.equal(grid['grid-template-columns'],`repeat(${count},minmax(0,1fr))`);const innerWidth=Math.min(parseFloat(panel.width),width-24)-2*parseFloat(panel.padding),cell=(innerWidth-(count-1)*parseFloat(grid.gap))/count;
  const padding=metricStyle.padding.split(/\s+/),horizontalPadding=parseFloat(padding[1]||padding[0]);assert(cell>=100+2*horizontalPadding,`viewport ${width}px must fit a 100px circle and metric padding`);assert.equal(metricStyle['overflow-wrap'],'anywhere');assert.equal(stylesAt('.mci-framework-status-panel__gauge',width).width,'100px');
 }
 assert.doesNotMatch(stylesAt('.mci-framework-status-panel__metric-label',1440)['white-space']||'',/nowrap/);
});
test('320窄屏24px视觉与44px触控独立，主题前景/弹层边界和forced/reduced可用',()=>mount({placement:'top'},({container})=>{
  window.innerWidth=320;assert.equal(all(container,n=>has(n,'mci-framework-status__orb')).length,1);assert.match(css,/width:44px;height:44px/);assert.match(css,/max-width:calc\(100vw - 24px\)/);
  assert.match(css,/mci-framework-status__vortex\{[^}]*inset:10px/);assert.doesNotMatch(css,/#071322|text-shadow/);assert.match(css,/--mci-status-orb-text:var\(--sidebar-text-color/);
  for(const name of ['--mci-status-orb-text','--mci-status-orb-surface',':focus-visible','forced-colors','safe-area-inset-bottom'])assert(css.includes(name));
  assert.doesNotMatch(css, /prefers-reduced-motion/);
  assert.doesNotMatch(css,/backdrop-filter|requestAnimationFrame/);assert.match(css,/@keyframes mci-status-orbit/);assert.match(css,/animation-play-state:paused/);
}));
