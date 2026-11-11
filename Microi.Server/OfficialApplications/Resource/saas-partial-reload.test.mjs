import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const event=await readFile(new URL('./sys-osclients-submit-after.js',import.meta.url),'utf8');
function run(form,options={}){
 const calls=[],scheduled=[],applied=[];let reads=0;
 const transaction={FromSql(sql){reads++;assert.equal(sql,'SELECT Id, OsClient FROM sys_osclients WHERE Id=@rowId');return {AddInParameter(name,value){assert.equal(name,'@rowId');assert.equal(value,'row');return {First:()=>options.missing?null:{Id:'row',OsClient:'tenant-owned'}}}}}};
 const V8={Form:form,OldForm:options.old||{},OsClient:'must-not-use-call-context',DbTrans:options.noTransaction?null:transaction,Method:{ReloadOsClient(target,trans){calls.push(target);assert.equal(trans,transaction);scheduled.push(()=>applied.push(target));return {Code:1,ScheduledAfterCommit:true}}}};
 vm.runInNewContext(event,{V8});
 assert.deepEqual(applied,[],'SubmitAfterServer must not reload before commit');
 return {V8,calls,reads,commit:()=>scheduled.forEach(fn=>fn()),applied};
}
test('old hook reproduces empty target on Id-only legal partial',()=>{
 const source="V8.Method.ReloadOsClient(V8.Form.OsClient,V8.DbTrans);";let target='unchanged';
 vm.runInNewContext(source,{V8:{Form:{Id:'row',AiLocalMediaRuntime:'six-disabled'},DbTrans:{},Method:{ReloadOsClient:value=>{target=value}}}});assert.equal(target,undefined);
});
test('Id-only runtime partial and normal full row resolve actual stored tenant then reload after commit',()=>{
 for(const form of [{Id:'row',AiLocalMediaRuntime:'six-disabled'},{Id:'row',OsClient:'tenant-owned'},{},]){
  const f=run(form,Object.keys(form).length?{}:{old:{Id:'row',OsClient:'tenant-owned'}});
  assert.equal(f.reads,1);assert.deepEqual(f.calls,['tenant-owned']);f.commit();assert.deepEqual(f.applied,['tenant-owned']);
 }
});
test('cross-row, missing row, missing transaction and conflicting tenant never schedule a reload',()=>{
 for(const [form,options]of [[{Id:'row',OsClient:'another-tenant'},{}],[{Id:'row'},{missing:true}],[{Id:'row'},{old:{Id:'other'}}],[{Id:'row'},{noTransaction:true}],[{},{}]]){
  const f=run(form,options);assert.deepEqual(f.calls,[]);assert.equal(f.V8.Result.Code,0);f.commit();assert.deepEqual(f.applied,[]);
 }
});
