import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync}from'node:fs';
const source=readFileSync(new URL('../src/views/micro-app/host.vue',import.meta.url),'utf8');const body=source.match(/async openMarketplaceFormWhenReady\(input\) \{([\s\S]*?)^        \},/m)[1];
const create=loader=>new Function('loadDiyFormFullModule','window',`return async function(input){${body}}`)(loader||(()=>Promise.resolve()),{setTimeout});
const context=()=>{const calls=[];return{calls,ownedRouteMeta:{Id:'marketplace-menu'},cacheState:'visible',$nextTick:async()=>{},$refs:{refMicroAppFormDialog:{Init:v=>calls.push(v)}}};};
test('微服务openForm缺省继承自身冻结菜单，显式跨表菜单继续透传且不授予权限',async()=>{
 const ctx=context();await create().call(ctx,{tableName:'sys_microistore',formMode:'Add',id:''});assert.equal(ctx.calls[0].SysMenuId,'marketplace-menu');assert.equal(ctx.calls[0].TableName,'sys_microistore');assert.equal(ctx.calls[0].FormMode,'Add');assert.equal(ctx.calls[0]._IsAdmin,undefined);
 await create().call(ctx,{tableName:'OtherTable',sysMenuId:'explicit-other-menu',formMode:'View',id:'row'});assert.equal(ctx.calls[1].SysMenuId,'explicit-other-menu');assert.equal(ctx.calls[1].TableName,'OtherTable');
 const waiting=context();let release;const opening=create(()=>new Promise(r=>release=r)).call(waiting,{tableName:'sys_microistore',formMode:'Add'});waiting.$route={meta:{Id:'other-current-route'}};release();await opening;assert.equal(waiting.calls[0].SysMenuId,'marketplace-menu');
});
test('标准表单边界保持：非法表名、缺少记录、销毁和加载失败均不打开或提权',async()=>{
 const ctx=context();await assert.rejects(create().call(ctx,{tableName:'sys_user;DROP',formMode:'Add'}),e=>e.code==='HOST_FORM_NOT_ALLOWED');await assert.rejects(create().call(ctx,{tableName:'sys_user',formMode:'Edit'}),e=>e.code==='HOST_FORM_ID_REQUIRED');assert.equal(ctx.calls.length,0);
 const destroyed=context();destroyed.cacheState='destroyed';await assert.rejects(create().call(destroyed,{tableName:'sys_microistore',formMode:'Add'}),e=>e.code==='HOST_FORM_DIALOG_CANCELLED');assert.equal(destroyed.formDialogVisible,false);
 const failed=context();await assert.rejects(create(()=>Promise.reject(Error('load failed'))).call(failed,{tableName:'sys_microistore',formMode:'Add'}),/load failed/);assert.equal(failed.formDialogVisible,false);assert.equal(failed.calls.length,0);
});
