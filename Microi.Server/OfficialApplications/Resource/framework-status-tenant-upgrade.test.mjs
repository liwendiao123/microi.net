import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('./import-package.js',import.meta.url),'utf8');
const settings=JSON.parse(fs.readFileSync(new URL('./app.microi.sys-config.json',import.meta.url),'utf8'));
const hookKey='platform-framework-status-custom-hook';
const incoming=settings.SysApiEngines.find(engine=>engine.ApiEngineKey===hookKey);
assert(incoming);
const begin=source.indexOf('    // ==================== 步骤7：处理sys_apiengine数据（可选）');
const end=source.indexOf('    // ==================== 步骤8：导入应用随包数据',begin);
const policyBegin=source.indexOf('    function getApiEngineResourcePolicy(apiEngineKey)');
const policyEnd=source.indexOf('    function findPreviousApiEngineState(',policyBegin);
assert(begin>=0&&end>begin&&policyBegin>=0&&policyEnd>policyBegin);
const block=source.slice(begin,end),policySource=source.slice(policyBegin,policyEnd);

// 执行当前真实安装器的完整 Step7 和实际策略解析函数。DB/FormEngine 仅为受控存储夹具；
// 不安装客户大包、不声称这是在线升级或全部导入阶段的端到端验收。
function install(existing,override={}){
  let row=existing?structuredClone(existing):null;
  const writes=[],states=[],reads=[];
  const context={Package:{SysApiEngines:[{...incoming,...override}]},apiEnginePolicies:settings.ResourcePolicies.ApiEngines,
    trustedOfficialPlatformPackage:true,normalizeApiEngineBaseHashes:value=>value||[],
    debugLog:{},stats:{ApiEngineUpdated:0,ApiEngineInserted:0,ApiEngineSkipped:0,ApiEngineDuplicatesRetired:0},reportProgress(){},
    recordApiEngineResourceState(engine,policy){states.push({Engine:structuredClone(engine),Policy:structuredClone(policy)});},
    normalizeApiEngineModel(){},reclaimApiEngineRoutes(){},applyLiteralSwitchDefaults(){},getNewResourceSwitchDefaults(){return{};},
    refreshApiEngineCache(key,id){assert.equal(key,hookKey);assert.equal(row.Id,id);return structuredClone(row);},
    reconcilePersistedApiEngineFlags(_model,actual){return actual;},assertPersistedApiEngine(model,actual){assert.deepEqual(JSON.parse(JSON.stringify(model)),actual);},
    V8:{OsClient:'nz',Method:{NewGuid:()=>assert.fail('No identifier remap for this hook')},Db:{FromSql(sql){const args={};return{
      AddInParameter(key,value){args[key]=value;return this;},
      ToArray(){reads.push({Sql:sql,Args:structuredClone(args)});if(sql==='SELECT * FROM sys_apiengine WHERE Id=@p0')return row&&row.Id===args['@p0']?[structuredClone(row)]:[];assert.equal(sql,'SELECT * FROM sys_apiengine WHERE LOWER(ApiEngineKey)=LOWER(@p0)');assert.equal(args['@p0'],hookKey);return row?[structuredClone(row)]:[];},
      ExecuteNonQuery(){assert.fail('Tenant hook must never be revived or updated');}
    };}},FormEngine:{AddFormData(table,model){assert.equal(table,'sys_apiengine');assert.equal(row,null);writes.push(structuredClone(model));row=structuredClone(model);return{Code:1};},UptFormData(){assert.fail('Tenant hook must never be overwritten');}}}
  };
  vm.runInNewContext(policySource+'\n'+block,context,{timeout:1000});
  return{Row:row,Writes:writes,States:states,Reads:reads,Stats:context.stats};
}

test('real settings package declares the framework hook Tenant/CreateIfMissing',()=>{
  assert.deepEqual(settings.ResourcePolicies.ApiEngines[hookKey],{Ownership:'Tenant',UpgradePolicy:'CreateIfMissing'});
});
for(const [name,flags]of[['active',{IsEnable:1,IsDeleted:0}],['disabled',{IsEnable:0,IsDeleted:0}],['soft deleted',{IsEnable:0,IsDeleted:1}],['explicit blank source',{IsEnable:1,IsDeleted:0,ApiV8Code:''}]]){
  test('real installer preserves '+name+' customer hook bytes and flags through repeated platform upgrades',()=>{
    const old={...incoming,Id:'tenant-stable-hook',Version:'v99.4.2',ApiV8Code:'/* tenant-owned Ningzhan providers */\nreturn {Code:1,Data:{Providers:[{Id:"nz.hardware"},{Id:"nz.ai"}]}};',StopHttp:1,ApiRole:'["$authenticated"]',...flags};
    const first=install(old,{Version:'v100.0.0',ApiV8Code:'different official default'});
    const second=install(first.Row,{Version:'v101.0.0',ApiV8Code:'another official default',Id:'different-package-stable-id'});
    for(const result of[first,second]){assert.deepEqual(result.Row,old);assert.equal(result.Writes.length,0);assert.equal(result.Stats.ApiEngineSkipped,1);assert.equal(result.States.length,1);assert.deepEqual(result.States[0].Engine,old);assert.equal(result.States[0].Policy.Ownership,'Tenant');assert.equal(result.Reads.length,1);}
  });
}
test('missing hook is created once; subsequent upgrade preserves tenant customization instead of resetting default',()=>{
  const first=install(null);assert.equal(first.Writes.length,1);assert.equal(first.Stats.ApiEngineInserted,1);assert.equal(first.Row.ApiV8Code,incoming.ApiV8Code);
  const custom={...first.Row,ApiV8Code:'return {Code:1,Data:{Providers:[{Id:"nz.hardware"}]}};',Version:'v1.0.1'};
  const next=install(custom,{ApiV8Code:'official reset would lose custom providers'});assert.deepEqual(next.Row,custom);assert.equal(next.Writes.length,0);assert.equal(next.Stats.ApiEngineSkipped,1);
});
