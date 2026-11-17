const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/tenants/xjy/pc/contract-expiry-presentation.js'),'utf8');
const install=new Function('V8','self','document','window','MutationObserver',source);

function fixture(legacy=false){
  const hosts=[],styles=[],watchers=[],cleanups=[],events=new Map();
  function host(){return {children:[],querySelector(){return this.children[0]||null;},appendChild(n){this.children.push(n);n.parentNode=this;}};}
  function node(){return {className:'',textContent:'',title:'',remove(){if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(x=>x!==this);const i=styles.indexOf(this);if(i>=0)styles.splice(i,1);}};}
  function tr(){const h=host();hosts.push(h);const set=new Set(['el-table__row']);return {classList:{contains:n=>set.has(n),toggle(n,on){on?set.add(n):set.delete(n);}},querySelector:()=>h};}
  const first=tr(),normal=tr(),fixed=tr();
  const native={querySelectorAll(){return [{children:[first,normal],closest:()=>native},{children:[fixed],closest:()=>native}];}};
  const attrs=new Map();
  const root={contains:x=>x===native,setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k),querySelectorAll(){return hosts.flatMap(h=>h.children);}};
  const doc={visibilityState:'visible',createElement:node,head:{appendChild(n){styles.push(n);}},getElementById:()=>native,addEventListener:(k,v)=>events.set('d:'+k,v),removeEventListener:k=>events.delete('d:'+k)};
  const win={addEventListener:(k,v)=>events.set(k,v),removeEventListener:k=>events.delete(k)};
  let disconnected=false;
  class Observer{observe(){} disconnect(){disconnected=true;}}
  const original=()=> 'selection-row-disabled';
  const table={SysMenuId:'fc56123e-cfa1-4690-a6a4-929f202a817b',TableId:'orders',$el:root,$:{uid:17,scope:{cleanups}},DiyTableRowList:[{Id:'u',ContractExpiryAlert:{Days:0,EndDate:'2026-11-17'}},{Id:'n'}],$watch(get,cb){watchers.push(cb);return ()=>{};},$nextTick:fn=>fn(),$forceUpdate(){}};
  if(!legacy)table.SelectionRowClassName=original;
  const V8={Tips(){}};
  return {go:()=>install(V8,table,doc,win,Observer),table,original,first,normal,fixed,hosts,styles,attrs,watchers,cleanups,events,disconnected:()=>disconnected};
}
test('只装一次，保留勾选禁用类，普通与固定表体显示标签且不覆盖行边框',()=>{
  const f=fixture();assert.equal(f.go(),false);assert.equal(f.go(),false);
  assert.equal(f.styles.length,1);assert.equal(f.watchers.length,2);
  assert.ok(f.table.SelectionRowClassName({row:f.table.DiyTableRowList[0]}).includes('selection-row-disabled'));
  assert.ok(f.first.classList.contains('contract-expiry-alert'));assert.ok(f.fixed.classList.contains('contract-expiry-alert'));
  assert.equal(f.normal.classList.contains('contract-expiry-alert'),false);
  assert.equal(f.hosts[0].children[0].textContent,'今天到期');
  assert.equal(f.hosts[0].children[0].title,'合同结束日期：2026-11-17（北京时间）');
  assert.ok(f.styles[0].textContent.includes('[data-contract-expiry-scope="contract-expiry-17"]'));
  assert.doesNotMatch(f.styles[0].textContent, /border-top|border-bottom|border-right|box-shadow|td\.el-table__cell/);
});
test('旧客户端无行类回调仍能展示；刷新去除旧标签；销毁释放所有资源',()=>{
  const f=fixture(true);f.go();assert.ok(f.first.classList.contains('contract-expiry-alert'));
  f.table.DiyTableRowList=[{Id:'now-normal'},{Id:'normal'}];f.watchers[0]();
  assert.equal(f.first.classList.contains('contract-expiry-alert'),false);assert.equal(f.hosts[0].children.length,0);
  f.cleanups[0]();assert.equal(f.styles.length,0);assert.equal(f.events.size,0);assert.equal(f.attrs.size,0);assert.ok(f.disconnected());
  assert.equal(f.table.__contractExpiryPresentation,undefined);
});
test('错误菜单不安装，非法服务端标签不呈现，切换菜单恢复原方法',()=>{
  const f=fixture();f.table.SysMenuId='another';f.go();assert.equal(f.styles.length,0);
  f.table.SysMenuId='fc56123e-cfa1-4690-a6a4-929f202a817b';f.table.DiyTableRowList[0].ContractExpiryAlert.Days=4;f.go();
  assert.equal(f.first.classList.contains('contract-expiry-alert'),false);
  f.watchers[1]('another');assert.equal(f.table.SelectionRowClassName,f.original);
});
