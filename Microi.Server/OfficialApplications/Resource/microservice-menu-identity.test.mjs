import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
const source=await readFile(new URL('./import-package.js',import.meta.url),'utf8');
const start=source.indexOf('    var migratedMenuIds = {};');
const end=source.indexOf('    // API_ENGINE_CHANGE_HISTORY_TABLECHILD_MIGRATION_V1',start);
assert.ok(start>=0&&end>start,'complete migration unit must be present');
const migrationSource=source.slice(start,end);
const binding={ServiceId:'platform-service-id',ServiceKey:'microi-platform-service',PageId:'reminder-page-id',RoutePath:'/platform-reminders',RetireLegacyMenus:true,LegacyMenuUrls:['/xiaoxitongzhisz']};
const migrated={Id:'original-menu-id',Name:'消息通知',Url:'/xiaoxitongzhisz',ParentId:'original-parent',Sort:210,OpenType:'MicroService',ComponentPath:'/micro-app/host',MicroServiceId:binding.ServiceId,MicroServicePageId:binding.PageId,MicroServiceRoutePath:binding.RoutePath,IsMicroiService:1,IsDeleted:0};
function fixture(rows,declaredMenus=[]){
  const writes=[],deletions=[],cache=[],permissions=[{Id:'original-role-link',FkId:'original-menu-id',Permission:'Read'}];
  const stats={MicroServiceMenusRetired:0,MicroServiceMenusPreserved:0,MicroServiceMenus:0};
  const matches=(row,conditions)=>conditions.every(c=>{const normalized=c[0]==='AND'?c.slice(1):c;const[field,op,value]=normalized;return op==='In'?value.includes(row[field]):row[field]===value});
  const context={sysMenus:declaredMenus,stats,debugLog:{},firstTextParam:values=>values.find(x=>String(x??'').trim())||'',runWriteWithRetry:fn=>fn(),V8:{OsClient:'nz',Cache:{Remove:key=>cache.push(key)},FormEngine:{
    GetTableData(table,q){assert.equal(table,'sys_menu');return {Code:1,Data:rows.filter(r=>r.IsDeleted!==1&&matches(r,q._Where))}},
    UptFormData(table,patch){assert.equal(table,'sys_menu');const row=rows.find(r=>r.Id===patch.Id);assert.ok(row);Object.assign(row,patch);writes.push(structuredClone(patch));return {Code:1}},
    DelFormData(table,query){assert.equal(table,'sys_menu');const row=rows.find(r=>r.Id===query.Id);assert.ok(row);row.IsDeleted=1;deletions.push(query.Id);return {Code:1}}
  }}};
  vm.runInNewContext(migrationSource+'\nthis.migrate=migrateLegacyMenus;',context);
  return {run:(b=binding,field='Url',values=binding.LegacyMenuUrls)=>context.migrate(b,field,values),rows,writes,deletions,permissions,stats,cache};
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
test('case compatible runtime IDs are preserved, but missing or wrong host bindings still retire',()=>{
 const compatible=fixture([{...migrated,MicroServiceId:binding.ServiceId.toUpperCase(),MicroServicePageId:binding.PageId.toUpperCase(),MicroServiceRoutePath:binding.RoutePath.toUpperCase()}]);compatible.run();assert.equal(compatible.deletions.length,0);
 for(const patch of [{ComponentPath:'/other'},{MicroServicePageId:''},{OpenType:'Iframe'}]){const f=fixture([{...migrated,...patch}]);f.run();assert.equal(f.deletions.length,1);}
});

