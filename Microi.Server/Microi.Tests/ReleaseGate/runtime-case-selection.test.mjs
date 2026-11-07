import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {captureNodeRuntimeScope,validateNodeRuntimeScope,nodeRuntimeScopeEnvironment,runtimeScopeVariable,regularPcScope,mysqlRuntimeKeys,mysqlRuntimeCase,mysqlRuntimeCaseSelected} from './runtime-case-selection.mjs';
import {discoverNodeScope,runNodeRegressionPlans,assertTestSummary,validateRuntimeCaseTap} from '../run-node-regressions.mjs';
import {validatePlatformReleaseSummary} from './release-test-matrix.mjs';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const physicalFile=path.join(root,mysqlRuntimeCase.file);
const cleanEnvironment=()=>{
 const env={...process.env};delete env.NODE_TEST_CONTEXT;delete env[runtimeScopeVariable];
 for(const key of mysqlRuntimeKeys)delete env[key];return env;
};
const pcEnvironment=()=>({...cleanEnvironment(),[runtimeScopeVariable]:regularPcScope});
function runPhysical(env){return spawnSync(process.execPath,['--max-old-space-size=256','--test','--test-reporter=tap',physicalFile],{cwd:root,env,windowsHide:true,encoding:'utf8',timeout:20000,maxBuffer:2*1024*1024});}
function temporary(t){const parent=path.join(root,'.tmp');fs.mkdirSync(parent,{recursive:true});const folder=fs.mkdtempSync(path.join(parent,'pc-runtime-scope-'));t.after(()=>{assert.equal(path.dirname(folder),parent);assert(!fs.lstatSync(folder).isSymbolicLink());fs.rmSync(folder,{recursive:true,force:false});});return folder;}
async function parentEnvironment(env,action){const keys=[runtimeScopeVariable,...mysqlRuntimeKeys,'NODE_TEST_CONTEXT'],saved=Object.fromEntries(keys.map(key=>[key,process.env[key]]));try{for(const key of keys){if(env[key]===undefined)delete process.env[key];else process.env[key]=env[key];}return await action();}finally{for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}}}

test('only regular PC without any explicit runtime leaves exactly the physical case unselected',()=>{
 assert.equal(mysqlRuntimeCaseSelected(pcEnvironment(),true),false);
 for(const regularPlatform of [false])assert.equal(mysqlRuntimeCaseSelected(pcEnvironment(),regularPlatform),true);
 assert.equal(mysqlRuntimeCaseSelected(cleanEnvironment(),true),true);
 assert.equal(mysqlRuntimeCaseSelected({...cleanEnvironment(),[runtimeScopeVariable]:'Platform'},true),true);
 for(const key of mysqlRuntimeKeys)for(const value of ['', '0', 'explicit'])assert.equal(mysqlRuntimeCaseSelected({...pcEnvironment(),[key]:value},true),true,key+' must remain selected, including empty invalid values');
});

test('actual PC file executes every pure contract and reports zero skips without starting MySQL',()=>{
 const result=runPhysical(pcEnvironment());assert.ifError(result.error);assert.equal(result.status,0,result.stdout+result.stderr);
 const counts=assertTestSummary(result.stdout);assert.equal(counts.tests,7);assert.equal(counts.pass,7);assert.equal(counts.skipped,0);
 assert(!result.stdout.includes('# Subtest: '+mysqlRuntimeCase.name));
});

test('actual explicit incomplete native configuration still selects the original case and fails before transport',()=>{
 const result=runPhysical({...pcEnvironment(),MICROI_GATE_TEST_MYSQL_NATIVE_CONFIG:''});assert.ifError(result.error);assert.notEqual(result.status,0);
 assert(result.stdout.includes('# Subtest: '+mysqlRuntimeCase.name));assert.match(result.stdout,/native MySQL configuration must be an absolute physical file/);
 assert.throws(()=>assertTestSummary(result.stdout));
});

test('case-level scope keeps the complete file and names exactly one unselected runtime with source SHA',()=>{
 const directory=path.join(root,'Microi.Server/OfficialApplications/Resource');
 const selection=discoverNodeScope(directory,{regularPlatform:true,environment:pcEnvironment()});
 assert(selection.files.includes(physicalFile));assert.equal(selection.unselectedRuntimeCases.length,1);
 assert.deepEqual(selection.unselectedRuntimeCases.map(({id,file,name,status})=>({id,file,name,status})),[{...mysqlRuntimeCase,status:'NotSelected'}]);
 assert.match(selection.unselectedRuntimeCases[0].sha256,/^[a-f0-9]{64}$/);
 for(const options of [{regularPlatform:false,environment:pcEnvironment()},{regularPlatform:true,environment:cleanEnvironment()},...mysqlRuntimeKeys.map(key=>({regularPlatform:true,environment:{...pcEnvironment(),[key]:''}}))]){
  const selected=discoverNodeScope(directory,options);assert(selected.files.includes(physicalFile));assert.equal(selected.unselectedRuntimeCases,undefined);
 }
});

test('Full runner removes inherited PC scope and the original missing-runtime skip still fails the unchanged gate',async t=>{
 const folder=temporary(t),results=path.join(folder,'full');
 await parentEnvironment(pcEnvironment(),async()=>{
  const plan={root:'physical-contract',scope:'AllPlatformNode',notApplicable:[],files:[physicalFile]};
  await assert.rejects(runNodeRegressionPlans([plan],{results,workspaceRoot:root}),/Node regression failed/);
 });
 assert.equal(fs.existsSync(path.join(results,'node-regressions.json')),false);
 const raw=fs.readFileSync(path.join(results,'physical-contract.tap'),'utf8');assert(raw.includes('# Subtest: '+mysqlRuntimeCase.name));assert.match(raw,/# skipped 1/);
});

test('runner records actual PC case selection and rejects a forged omission in Full',async t=>{
 const folder=temporary(t),results=path.join(folder,'pc');
 await parentEnvironment(pcEnvironment(),async()=>{
  const selection=discoverNodeScope(path.dirname(physicalFile),{regularPlatform:true,environment:pcEnvironment()});
  const plan={root:'physical-contract',scope:selection.scope,notApplicable:[],unselectedRuntimeCases:selection.unselectedRuntimeCases,files:[physicalFile]};
  const summary=await runNodeRegressionPlans([plan],{results,workspaceRoot:root});assert.equal(summary[0].tests,7);assert.equal(summary[0].skipped,0);assert.deepEqual(summary[0].unselectedRuntimeCases,selection.unselectedRuntimeCases);
  await assert.rejects(runNodeRegressionPlans([{...plan,scope:'AllPlatformNode'}],{results:path.join(folder,'forged'),workspaceRoot:root}),/Node regression failed/);
  await assert.rejects(runNodeRegressionPlans([{...plan,unselectedRuntimeCases:plan.unselectedRuntimeCases.map(row=>({...row,sha256:'0'.repeat(64)}))}],{results:path.join(folder,'forged-sha'),workspaceRoot:root}),/Node regression failed/);
 });
 assert.equal(fs.existsSync(path.join(folder,'forged/node-regressions.json')),false);
});

test('frozen PC scope cannot be relabeled as explicit full or frontend-browser acceptance',()=>{
 const nodeRuntimeScope=captureNodeRuntimeScope(pcEnvironment(),true);
 for(const scope of [{allPlatformTests:true},{platformFrontendTests:true}])assert.throws(()=>validatePlatformReleaseSummary({nodeRuntimeScope,...scope},{},[]),/PC-only runtime scope cannot replace/);
});

test('raw TAP requires the selected physical case exactly once and forbids an unselected case despite passing counters',()=>{
 const counters='# tests 1\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';
 const witness='# Subtest: '+mysqlRuntimeCase.name+'\nok 1 - '+mysqlRuntimeCase.name+'\n';
 const omitted=[{...mysqlRuntimeCase,status:'NotSelected'}],files=[physicalFile];
 assert.doesNotThrow(()=>validateRuntimeCaseTap(witness+counters,files,[]));
 assert.throws(()=>validateRuntimeCaseTap(counters,files,[]),/runtime case inventory/);
 assert.throws(()=>validateRuntimeCaseTap(witness+witness+counters,files,[]),/runtime case inventory/);
 assert.doesNotThrow(()=>validateRuntimeCaseTap(counters,files,omitted));
 assert.throws(()=>validateRuntimeCaseTap(witness+counters,files,omitted),/runtime case inventory/);
 assert.throws(()=>validateRuntimeCaseTap('# Subtest: '+mysqlRuntimeCase.name+'\n'+counters,files,[]),/runtime case inventory/);
});

test('frozen scope contains only key presence, round-trips without secrets, and rejects unknown, duplicate or reordered keys',()=>{
 const scope=captureNodeRuntimeScope({...pcEnvironment(),MICROI_GATE_TEST_MYSQL_NATIVE_PYTHON:'not-a-credential-to-persist'},true);
 assert.deepEqual(scope,{product:regularPcScope,mysqlConfiguredKeys:['MICROI_GATE_TEST_MYSQL_NATIVE_PYTHON']});
 assert(!JSON.stringify(scope).includes('not-a-credential-to-persist'));
 assert.equal(mysqlRuntimeCaseSelected(nodeRuntimeScopeEnvironment(scope),true),true);
 assert.equal(mysqlRuntimeCaseSelected(nodeRuntimeScopeEnvironment(captureNodeRuntimeScope(pcEnvironment(),true)),true),false);
 assert.equal(captureNodeRuntimeScope(pcEnvironment(),false),undefined);
 for(const invalid of [{...scope,product:'Full'},{...scope,extra:true},{...scope,mysqlConfiguredKeys:['unknown']},{...scope,mysqlConfiguredKeys:[mysqlRuntimeKeys[0],mysqlRuntimeKeys[0]]},{...scope,mysqlConfiguredKeys:[mysqlRuntimeKeys[1],mysqlRuntimeKeys[0]]}])assert.throws(()=>validateNodeRuntimeScope(invalid),/Invalid frozen/);
});
