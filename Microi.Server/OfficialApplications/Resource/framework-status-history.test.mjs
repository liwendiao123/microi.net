import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const source=fs.readFileSync(new URL('./platform-framework-status.js',import.meta.url),'utf8');
function run(param,{admin=true,nativeResult={Code:1,Data:{Rows:[],Truncated:false}}}={}){
 const calls=[];
 const V8={Param:param,Method:{ManageFrameworkStatus(args){
  calls.push(args);
  if(args.Action==='Actor')return {Code:1,Data:{Administrator:admin,Tenant:'fixture',OwnerId:'admin'}};
  if(args.Action==='TelemetryHistory'||args.Action==='TelemetryLatest')return nativeResult;
  throw new Error('History must not read layout, live collector or providers: '+args.Action);
 }}};
 const result=new vm.Script('(function(){'+source+'\n})()').runInNewContext({V8});
 return {result:JSON.parse(JSON.stringify(result)),calls:JSON.parse(JSON.stringify(calls))};
}
const request={Action:'History',FromUtc:'2026-11-13T00:00:00Z',ToUtc:'2026-11-13T01:00:00Z',Take:120};
test('latest reads persisted raw data without forwarding collector options or accepting ordinary users',()=>{
 const {result,calls}=run({Action:'Latest',Interval:1,Path:'ignored'});assert.equal(result.Code,1);assert.deepEqual(calls,[{Action:'Actor'},{Action:'TelemetryLatest'}]);
 const denied=run({Action:'Latest'},{admin:false});assert.equal(denied.result.Code,0);assert.equal(denied.calls.length,1);
});
test('history forwards only bounded query fields to the trusted Mongo reader and never samples live',()=>{
 const {result,calls}=run({...request,IgnoredClientField:'never-forward'});
 assert.equal(result.Code,1);assert.deepEqual(calls,[{Action:'Actor'},{Action:'TelemetryHistory',FromUtc:request.FromUtc,ToUtc:request.ToUtc,Take:120}]);
});
test('history ordinary user cannot become host admin with input flags',()=>{
 const {result,calls}=run({...request,Administrator:true,Level:999},{admin:false});assert.equal(result.Code,0);assert.equal(calls.length,1);
});
test('history never accepts tenant/node/owner/SQL/URL selectors',()=>{
 for(const key of ['Tenant','NodeId','nodeId','OwnerId','ProviderApiEngine','Sql','Url']){const {result,calls}=run({...request,[key]:'untrusted'});assert.equal(result.Code,0,key);assert.equal(calls.length,1,key);}
});
test('Mongo history failure is retained and never retried as live host collection',()=>{
 const {result,calls}=run(request,{nativeResult:{Code:0,Msg:'ResourceTelemetryStorageUnavailable'}});assert.equal(result.Code,0);assert.equal(result.Msg,'ResourceTelemetryStorageUnavailable');assert.equal(calls.length,2);
});
