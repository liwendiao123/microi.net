import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const runner=pathToFileURL(path.join(root,'Microi.Server/Microi.Tests/run-node-regressions.mjs')).href;
function fixture(outcomes,{startupFailure=null}={}){
 const parent=path.join(root,'.tmp');fs.mkdirSync(parent,{recursive:true});
 const dir=fs.mkdtempSync(path.join(parent,'node-group-outcomes-')),results=path.join(dir,'results'),marker=path.join(dir,'order.txt');
 const plans=outcomes.map((outcome,index)=>{
  const group='group-'+(index+1),file=path.join(dir,group,'fixture.test.mjs');fs.mkdirSync(path.dirname(file));
  const body=`import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';\n`+
   (outcome==='skipped'?`test.skip('fixture skip',()=>{});`:
    `test('fixture ${group}',()=>{fs.appendFileSync(${JSON.stringify(marker)},${JSON.stringify(group+'\n')});${outcome==='failed'?"assert.fail('expected fixture failure');":outcome==='cancelled'?"test('fixture cancelled',{signal:AbortSignal.abort()},()=>{});":''}});`);
  fs.writeFileSync(file,body);return {root:group,scope:'RegularPlatform',notApplicable:[],files:outcome==='missing'?[]:[file]};
 });
 const driver=path.join(dir,'driver.mjs');
 fs.writeFileSync(driver,`import {runNodeRegressionPlans} from ${JSON.stringify(runner)};import {spawn} from 'node:child_process';\n`+
  `const plans=${JSON.stringify(plans)};const options={results:${JSON.stringify(results)},workspaceRoot:${JSON.stringify(dir)}};\n`+
  (startupFailure?`options.spawnProcess=(command,args,options)=>{if(args.at(-1).includes('group-1')){${startupFailure==='throw'?"throw Error('fixture synchronous startup failure');":`return spawn(${JSON.stringify(path.join(dir,'missing-node-executable'))},[],options);`}}return spawn(command,args,options);};\n`:'')+
  'await runNodeRegressionPlans(plans,options);\n');
 return {dir,results,plans,marker,run(){const env={...process.env};delete env.NODE_TEST_CONTEXT;return spawnSync(process.execPath,[driver],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:15000});},
  order(){return fs.existsSync(marker)?fs.readFileSync(marker,'utf8').trim().split('\n'):[];},
  dispose(){assert.equal(path.dirname(dir),parent);assert.ok(!fs.lstatSync(dir).isSymbolicLink());fs.rmSync(dir,{recursive:true,force:false});}};
}
function failed(f,result,roots){
 assert.ifError(result.error);assert.notEqual(result.status,0,result.stdout+result.stderr);
 assert.equal(fs.existsSync(path.join(f.results,'node-regressions.json')),false,'Any failure must prevent a successful matrix summary');
 const report=JSON.parse(fs.readFileSync(path.join(f.results,'node-regression-failures.json')));
 assert.equal(report.failed,true);assert.deepEqual(report.failures.map(x=>x.root),roots);return report;
}
test('first failed group does not hide later groups; all failures are collected once in original order',()=>{
 const f=fixture(['failed','passed','failed']);try{
  const report=failed(f,f.run(),['group-1','group-3']);assert.deepEqual(f.order(),['group-1','group-2','group-3']);assert.deepEqual(report.passedGroups,['group-2']);
  for(const group of ['group-1','group-2','group-3'])assert.ok(fs.readFileSync(path.join(f.results,group+'.tap'),'utf8').includes('# tests 1'));
 }finally{f.dispose();}
});
test('all passing groups keep the original successful summary array shape and file list',()=>{
 const f=fixture(['passed','passed']);try{
  const result=f.run();assert.ifError(result.error);assert.equal(result.status,0,result.stdout+result.stderr);assert.deepEqual(f.order(),['group-1','group-2']);
  const summary=JSON.parse(fs.readFileSync(path.join(f.results,'node-regressions.json')));
  assert.deepEqual(summary,f.plans.map(plan=>({root:plan.root,scope:plan.scope,notApplicable:[],files:plan.files.map(file=>path.relative(f.dir,file)),tests:1,pass:1,fail:0,cancelled:0,skipped:0,todo:0})));
  assert.equal(fs.existsSync(path.join(f.results,'node-regression-failures.json')),false);
 }finally{f.dispose();}
});
for(const startupFailure of ['error-event','throw'])test(`startup ${startupFailure} fails the matrix but still runs the next selected group`,()=>{
 const f=fixture(['passed','passed'],{startupFailure});try{
  const report=failed(f,f.run(),['group-1']);assert.deepEqual(f.order(),['group-2']);assert.deepEqual(report.passedGroups,['group-2']);
  assert.match(report.failures[0].error,/launch failed|startup failure/);
 }finally{f.dispose();}
});
for(const outcome of ['missing','skipped','cancelled'])test(`${outcome} tests remain a failed group without suppressing the next group`,()=>{
 const f=fixture([outcome,'passed']);try{
  failed(f,f.run(),['group-1']);assert.ok(f.order().includes('group-2'));
 }finally{f.dispose();}
});
