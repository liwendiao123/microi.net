import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('./platform-directory-batch-delete.js',import.meta.url),'utf8');
function run(param,{authorized=true,rows=[{Id:'u1',Account:'worker',Level:1}],failId}={}){
 const calls=[];const V8={Param:param,CurrentUser:{Id:'current'},DbTrans:{},Method:{ManageSystemDirectory:()=>({Code:authorized?1:0})},FormEngine:{GetTableData:(table,p)=>{calls.push(['query',table,p]);return {Code:1,Data:rows}},DelFormData:(table,p)=>{calls.push(['delete',table,p]);return {Code:1}}},ApiEngine:{Run:(key,p)=>{calls.push(['native',key,p]);return {Code:p.Id===failId?0:1,Msg:'fixture reject'}}}};
 return {result:new Function('V8',source)(V8),calls};
}
test('authoritative administrator denial occurs before reading or deleting',()=>{const r=run({Kind:'User',Ids:['u1']},{authorized:false});assert.equal(r.result.Code,0);assert.equal(r.calls.length,0)});
test('reject arbitrary table/domain, malformed duplicate and oversized selections',()=>{for(const p of [{Kind:'sys_config',Ids:['u1']},{Kind:'User',Ids:['u1','U1']},{Kind:'User',Ids:['u1 OR 1=1']},{Kind:'Role',Ids:Array(51).fill('r')}]){const r=run(p);assert.equal(r.result.Code,0);assert.equal(r.calls.length,0)}});
test('preflight prevents current/admin/superadmin deletion before any mutation',()=>{for(const row of [{Id:'current'},{Id:'u1',Account:'ADMIN'},{Id:'u1',Level:9999}]){const r=run({Kind:'User',Ids:[row.Id]},{rows:[row]});assert.equal(r.result.Code,0);assert.equal(r.calls.filter(c=>c[0]==='native').length,0)}});
test('missing selection and dry-run never mutate',()=>{assert.equal(run({Kind:'Role',Ids:['r']},{rows:[]}).result.Code,0);const r=run({Kind:'User',Ids:['u1'],DryRun:true});assert.equal(r.result.Data.DryRun,true);assert.equal(r.calls.length,1)});
test('native account semantics retain explicit per-item failure instead of false atomic success',()=>{const r=run({Kind:'User',Ids:['u1','u2']},{rows:[{Id:'u1'},{Id:'u2'}],failId:'u2'});assert.equal(r.result.Data.DeletedCount,1);assert.equal(r.result.Data.FailedCount,1);assert.equal(r.calls.filter(c=>c[0]==='native').length,2);assert.equal(r.calls[1][1],'platform-sys-user-admin')});
test('job bulk uses fixed module, native ACL and shared transaction',()=>{const r=run({Kind:'Job',Ids:['j1']},{rows:[{Id:'j1'}]});assert.equal(r.result.Data.DeletedCount,1);assert.equal(r.calls[1][1],'diy_job');assert.equal(r.calls[1][2]._SysMenuId,'01KRS6GSD5VSKHMPYNBN4D8A65')});
