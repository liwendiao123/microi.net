import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
const source=await readFile(new URL('./import-package.js',import.meta.url),'utf8');
const start=source.indexOf('    var migratedMenuIds = {};');
const end=source.indexOf('    // API_ENGINE_CHANGE_HISTORY_TABLECHILD_MIGRATION_V1',start);
assert.ok(start>=0&&end>start,'complete migration unit must be present');
const migrationSource=source.slice(start,end);
const preStart=source.indexOf('    // BOUND_MICROSERVICE_MENU_PREIMPORT_IDENTITY_V1');
const preEnd=source.indexOf('    // 按ParentId排序，确保父菜单先导入',preStart);
const selectStart=source.indexOf('        var packageMenuId = menu.Id;');
const selectEnd=source.indexOf('        var revivedDeletedMenu = false;',selectStart);
assert.ok(preStart>0&&preEnd>preStart&&selectStart>0&&selectEnd>selectStart);
const identitySource=source.slice(preStart,preEnd);
const selectSource=source.slice(selectStart,selectEnd);
const binding={ServiceId:'platform-service-id',ServiceKey:'microi-platform-service',PageId:'reminder-page-id',RoutePath:'/platform-reminders',RetireLegacyMenus:true,LegacyMenuUrls:['/xiaoxitongzhisz']};
const migrated={Id:'original-menu-id',Name:'消息通知',Url:'/xiaoxitongzhisz',ParentId:'original-parent',Sort:210,OpenType:'MicroService',ComponentPath:'/micro-app/host',MicroServiceId:binding.ServiceId,MicroServicePageId:binding.PageId,MicroServiceRoutePath:binding.RoutePath,IsMicroiService:1,IsDeleted:0};
function fixture(rows,declaredMenus=[],options={}){
  const writes=[],deletions=[],cache=[],permissions=[{Id:'original-role-link',FkId:'original-menu-id',Permission:'Read'}];
  const stats={MicroServiceMenusRetired:0,MicroServiceMenusPreserved:0,MicroServiceMenus:0};
  const matches=(row,conditions)=>conditions.every(c=>{const normalized=c[0]==='AND'?c.slice(1):c;const[field,op,value]=normalized;return op==='In'?value.includes(row[field]):row[field]===value});
  const context={sysMenus:declaredMenus,stats,debugLog:{},firstTextParam:values=>values.find(x=>String(x??'').trim())||'',runWriteWithRetry:fn=>fn(),V8:{OsClient:'nz',Cache:{Remove:key=>cache.push(key)},FormEngine:{
    GetTableData(table,q){assert.equal(table,'sys_menu');if(options.failAliasRead&&q._Where[0][0]==='Url')return {Code:0,Msg:'read failed'};const data=rows.filter(r=>r.IsDeleted!==1&&matches(r,q._Where));return {Code:1,Data:data,DataCount:options.incompleteAliasRead&&q._Where[0][0]==='Url'?1001:data.length}},
    UptFormData(table,patch){assert.equal(table,'sys_menu');const row=rows.find(r=>r.Id===patch.Id);assert.ok(row);if(rows.some(r=>r.IsDeleted!==1&&r.Id!==patch.Id&&r.Url===patch.Url))return {Code:0,Msg:'[Url]已存在唯一值：'+patch.Url};Object.assign(row,patch);writes.push(structuredClone(patch));return {Code:1}},
    DelFormData(table,query){assert.equal(table,'sys_menu');const row=rows.find(r=>r.Id===query.Id);assert.ok(row);row.IsDeleted=1;deletions.push(query.Id);return {Code:1}}
  }}};
  vm.runInNewContext(migrationSource+'\nthis.migrate=migrateLegacyMenus;',context);
  return {run:(b=binding,field='Url',values=binding.LegacyMenuUrls)=>context.migrate(b,field,values),rows,writes,deletions,permissions,stats,cache,context};
}
test('retire alias preserves an already bound original menu identity, URL, hierarchy and role links',()=>{
 const f=fixture([structuredClone(migrated)]);f.run();
 assert.equal(f.rows[0].Id,migrated.Id);assert.equal(f.rows[0].Url,migrated.Url);assert.equal(f.rows[0].ParentId,migrated.ParentId);assert.equal(f.rows[0].Sort,210);assert.equal(f.rows[0].IsDeleted,0);
 assert.deepEqual(f.deletions,[]);assert.deepEqual(f.permissions,[{Id:'original-role-link',FkId:'original-menu-id',Permission:'Read'}]);assert.equal(f.stats.MicroServiceMenusRetired,0);assert.equal(f.stats.MicroServiceMenus,1);
});
test('successive upgrade executions keep the same bound menu instead of delete and recreate',()=>{
 const rows=[structuredClone(migrated)];for(let i=0;i<3;i++){const f=fixture(rows);f.run();assert.equal(f.deletions.length,0);assert.equal(rows.filter(r=>r.IsDeleted!==1).length,1);assert.equal(rows[0].Id,'original-menu-id');}
});
test('explicit retirement still retires an unbound original native shell',()=>{
 const row={...migrated,OpenType:'Component',ComponentPath:'/message/legacy',IsMicroiService:0,MicroServiceId:null,MicroServicePageId:null,MicroServiceRoutePath:null};
 const f=fixture([row]);f.run();assert.deepEqual(f.deletions,['original-menu-id']);assert.equal(f.writes.length,0);assert.equal(f.stats.MicroServiceMenusRetired,1);
});
test('unrelated service/page bindings are not incorrectly classified as the same target page',()=>{
 for(const field of ['MicroServiceId','MicroServicePageId','MicroServiceRoutePath']){const f=fixture([{...migrated,[field]:'different-target'}]);f.run();assert.deepEqual(f.deletions,['original-menu-id']);}
});
test('unrelated menus and native preservation behavior retain their existing contracts',()=>{
 const other={Id:'unrelated',Url:'/business',IsDeleted:0};const f=fixture([{...migrated,OpenType:'Component',ComponentPath:'/legacy',IsMicroiService:0},other]);
 f.run({...binding,RetireLegacyMenus:false,PreserveExistingNativeMenus:true});assert.equal(f.deletions.length,0);assert.equal(f.writes.length,0);assert.equal(f.stats.MicroServiceMenusPreserved,1);assert.deepEqual(other,{Id:'unrelated',Url:'/business',IsDeleted:0});
});
test('implicit migration preserves both native components already bound to the same microservice page', () => {
  const boundNative = {
    ...migrated,
    Url: '/legacy/dispatch',
    ComponentPath: '/legacy/pages/dispatch',
    IsMicroiService: 0,
  };
  const owners = [
    { ...boundNative, Id: 'dispatch-a', ParentId: 'workshop-a', Sort: 75 },
    { ...boundNative, Id: 'dispatch-b', ParentId: 'workshop-b', Sort: 111 },
  ];
  const originalRows = structuredClone(owners);
  const implicitBinding = {
    ...binding,
    PreserveExistingNativeMenus: true,
    RetireLegacyMenus: false,
    LegacyMenuUrls: [],
    LegacyComponentPaths: [],
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    const f = fixture(owners);
    f.permissions.push(
      { Id: 'dispatch-a-read', FkId: 'dispatch-a', Permission: 'Read' },
      { Id: 'dispatch-b-edit', FkId: 'dispatch-b', Permission: 'Edit' },
    );
    const originalPermissions = structuredClone(f.permissions);
    f.run(implicitBinding, 'Url', []);
    f.run(implicitBinding, 'ComponentPath', []);

    assert.deepEqual(Object.keys(f.context.debugLog), []);
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.deletions, []);
    assert.deepEqual(f.cache, []);
    assert.equal(f.stats.MicroServiceMenusPreserved, 2);
    assert.equal(f.stats.MicroServiceMenus, 0);
    assert.deepEqual(owners, originalRows);
    assert.deepEqual(f.permissions, originalPermissions);
  }
});
test('a stale page binding and an explicit legacy alias continue to migrate', () => {
  const boundNative = { ...migrated, ComponentPath: '/legacy/pages/dispatch', IsMicroiService: 0 };
  const migrationBinding = { ...binding, PreserveExistingNativeMenus: true, RetireLegacyMenus: false };
  const stale = fixture([{ ...boundNative, MicroServicePageId: 'stale-page-id' }]);
  stale.run(migrationBinding, 'Url', []);
  assert.equal(stale.writes.length, 1);
  assert.equal(stale.rows[0].MicroServicePageId, binding.PageId);

  const explicit = fixture([boundNative]);
  explicit.run(migrationBinding, 'Url', binding.LegacyMenuUrls);
  assert.equal(explicit.writes.length, 1);
  assert.equal(explicit.rows[0].ComponentPath, '/micro-app/host');

  const componentPath = '/legacy/pages/dispatch';
  const explicitComponent = fixture([{ ...boundNative, ComponentPath: componentPath }]);
  const componentBinding = { ...migrationBinding, LegacyMenuUrls: [], LegacyComponentPaths: [componentPath] };
  explicitComponent.run(componentBinding, 'Url', []);
  explicitComponent.run(componentBinding, 'ComponentPath', [componentPath]);
  assert.equal(explicitComponent.writes.length, 1);
  assert.equal(explicitComponent.rows[0].ComponentPath, '/micro-app/host');
});
test('case compatible runtime IDs are preserved, but missing or wrong host bindings still retire',()=>{
 const compatible=fixture([{...migrated,MicroServiceId:binding.ServiceId.toUpperCase(),MicroServicePageId:binding.PageId.toUpperCase(),MicroServiceRoutePath:binding.RoutePath.toUpperCase()}]);compatible.run();assert.equal(compatible.deletions.length,0);
 for(const patch of [{ComponentPath:'/other'},{MicroServicePageId:''},{OpenType:'Iframe'}]){const f=fixture([{...migrated,...patch}]);f.run();assert.equal(f.deletions.length,1);}
});

const incoming=()=>({Id:'official-source-id',Url:'/micro-app/microi-platform-service/platform-reminders',MicroServiceKey:binding.ServiceKey,MicroServiceRoutePath:binding.RoutePath});
test('existing stable and restored legacy identities keep both URLs and permissions during post-schema migration',()=>{
 const f=fixture([structuredClone(migrated),{...migrated,...incoming(),Id:'newly-inserted'}],[{...incoming(),Id:'newly-inserted'}]);
 f.permissions.push({Id:'stable-role-link',FkId:'newly-inserted',Permission:'Read'});
 const before=structuredClone(f.permissions);f.run();
 assert.equal(f.rows.find(r=>r.Id==='original-menu-id').Url,migrated.Url);
 assert.equal(f.rows.find(r=>r.Id==='newly-inserted').Url,incoming().Url);
 assert.equal(Object.keys(f.context.debugLog).filter(k=>k.includes('_error_')).length,0);
 assert.deepEqual(f.deletions,[]);assert.deepEqual(f.permissions,before);
});
test('unclaimed old URL is restored while soft-deleted owners do not reserve the URL',()=>{
 for(const deletedOwner of [[],[{...migrated,IsDeleted:1}]]){
  const f=fixture([...deletedOwner,{...migrated,Id:'stable',Url:incoming().Url}]);f.run();
  assert.equal(f.rows.find(r=>r.Id==='stable').Url,migrated.Url);assert.deepEqual(f.deletions,[]);
 }
});
test('same owner is legal but ambiguous active URL ownership refuses before any mutation',()=>{
 const same=fixture([{...migrated,Url:incoming().Url}]);same.run(binding,'Url',[incoming().Url]);
 assert.equal(same.rows[0].Url,incoming().Url);assert.deepEqual(same.deletions,[]);
 const ambiguous=fixture([structuredClone(migrated),{...migrated,Id:'second-owner'},{...migrated,Id:'stable',Url:incoming().Url}]);
 assert.throws(()=>ambiguous.run(),/旧菜单路由.*多个活动/);
 assert.equal(ambiguous.writes.length,0);assert.equal(ambiguous.deletions.length,0);
});
test('failed or incomplete alias ownership reads cannot be treated as an unclaimed URL',()=>{
 for(const options of [{failAliasRead:true},{incompleteAliasRead:true}]){
  const f=fixture([{...migrated,Id:'stable',Url:incoming().Url}],[],options);
  assert.throws(()=>f.run(),/旧菜单路由所有权读取不完整/);
  assert.equal(f.writes.length,0);assert.equal(f.deletions.length,0);
 }
});
function selectFixture(rows,patch={}){
 const f=fixture(rows);let restores=0;const maps=[];
 Object.assign(f.context,{applicationMenuBindings:[binding],restoreApplicationMenuBindingsFromPackage:()=>restores++,menu:{...incoming(),...patch},addIdMap:(...args)=>maps.push(args),checkExists:(_,id)=>rows.some(r=>r.Id===id&&r.IsDeleted!==1)});
 vm.runInNewContext(identitySource+selectSource+'\nthis.selected={...menu};this.selectedExists=exists;',f.context);
 return {...f,maps,restores,selected:f.context.selected,exists:f.context.selectedExists};
}
test('actual preimport selector reuses original identity before any new menu is inserted',()=>{
 const rows=[structuredClone(migrated)];for(let i=0;i<3;i++){
  const f=selectFixture(rows);assert.equal(f.restores,1);assert.equal(f.exists,true);assert.equal(f.selected.Id,migrated.Id);assert.equal(f.selected.Url,migrated.Url);assert.equal(f.selected.ParentId,migrated.ParentId);assert.equal(f.selected.Sort,migrated.Sort);
  assert.deepEqual(f.maps,[['Menu','official-source-id',migrated.Id,incoming().Url]]);f.run();assert.equal(rows.length,1);assert.deepEqual(f.deletions,[]);assert.equal(Object.keys(f.context.debugLog).length,0);
 }
});
test('unrelated page or URL does not merge identity, ambiguous active identity refuses before writes',()=>{
 for(const patch of [{MicroServicePageId:'other'},{Url:'/deliberately-separate'}]){const f=selectFixture([{...migrated,...patch}]);assert.equal(f.exists,false);assert.equal(f.selected.Id,'official-source-id');assert.deepEqual(f.maps,[]);}
 const f=selectFixture([structuredClone(migrated),{...migrated,Id:'stable',Url:incoming().Url}]);
 assert.equal(f.selected.Id,migrated.Id);assert.equal(f.selected.Url,migrated.Url);assert.equal(f.deletions.length,0);
 assert.throws(()=>selectFixture([structuredClone(migrated),{...migrated,Id:'duplicate'}]),/多个活动菜单身份/);
});
test('a unique legacy owner wins over stable aliases across repeated full selector and migration execution',()=>{
 const rows=[structuredClone(migrated),{...migrated,Id:'stable',Url:incoming().Url}];
 for(let i=0;i<3;i++){
  const f=selectFixture(rows);assert.equal(f.selected.Id,migrated.Id);f.run();
  assert.equal(rows.length,2);assert.equal(rows[0].Url,migrated.Url);assert.equal(rows[1].Url,incoming().Url);
  assert.equal(f.deletions.length,0);assert.equal(Object.keys(f.context.debugLog).filter(k=>k.includes('_error_')).length,0);
 }
});

