import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {runtimeScopeVariable,regularPcScope,mysqlRuntimeCase,mysqlRuntimeCaseSelected} from './ReleaseGate/runtime-case-selection.mjs';

const workspace=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const {parse}=createRequire(path.join(workspace,'Microi.Client/package.json'))('@babel/parser');
// 仅发现平台测试、平台内置资源和平台 PC 测试；独立应用不得以转调文件接入。
export const roots=['Microi.Server/Microi.Tests','Microi.Server/OfficialApplications/Resource','Microi.Client/tests'];
// 内置微服务迁入契约指定的正式源码根后，全部行为测试继续归平台门禁。
// 普通独立应用仍不参与自动发现，也不通过同步镜像目录选择另一份源码。
const platformContract=JSON.parse(fs.readFileSync(path.join(workspace,'Microi.Server/OfficialApplications/Resource/platform-service-release.json'),'utf8'));
const platformRoot=path.resolve(workspace,platformContract.SourceRoot||'');
if(platformContract.SchemaVersion!==1||platformContract.AppKey!=='microi-platform-service'
 ||path.isAbsolute(platformContract.SourceRoot||'')||!platformRoot.startsWith(workspace+path.sep))
 throw Error('Invalid built-in platform-service source contract.');
roots.push(path.relative(workspace,path.join(platformRoot,'test')).replaceAll('\\','/'));
// Microi Code 桌面仓的当前测试使用 Vitest + TypeScript，由 run-tests.ps1 通过
// 该应用自己的 npm test 入口执行。不要把它误交给 node --test，也不要因为旧的
// 空 tests/ 目录存在就把零用例当作一个有效回归根。
export const regularNodeSpecialists={
 'Microi.Server/Microi.Tests/V8/ai-employee-worker.test.mjs':'Independent microi.openclaw worker release tests (README: test ownership)',
 'Microi.Server/Microi.Tests/V8/ai-employee-center.test.mjs':'Independent AI employee application release tests (README: test ownership)',
 'Microi.Server/Microi.Tests/V8/ai-cad.test.mjs':'Independent AI CAD application release tests (README: test ownership)',
 'Microi.Server/Microi.Tests/V8/email-sync-package.test.mjs':'Independent email application release tests (README: test ownership)',
 'Microi.Server/Microi.Tests/V8/event-lottery-regressions.test.mjs':'Independent lottery application and delivery tests (README: test ownership)',
 'Microi.Server/Microi.Tests/V8/standard-products.test.mjs':'Six independent business-product application suites (README: test ownership)',
 'Microi.Server/Microi.Tests/V8/standard-cms-package-integration.test.mjs':'Independent CMS package and requirements integration (README: test ownership)',
 'Microi.Server/Microi.Tests/V8/oa-standard-source-integration.test.mjs':'Independent OA manifest integration; generic workflow assertions remain in sql-transaction-guide.test.mjs (README: test ownership)',
 'Microi.Client/tests/three-engine-transform-controls.spec.mjs':'Independent 3D application source acceptance (README: test ownership)',
 'Microi.Server/Microi.Tests/V8/directory-card.test.mjs':'XJY customer directory API source and customer-specific UniApp acceptance',
 'Microi.Server/Microi.Tests/V8/xjy-service-assignment.test.mjs':'XJY customer service-assignment API source and customer-specific business rules'
};
export function unselectedRuntimeCasesForFiles(files,{regularPlatform=false,workspaceRoot=workspace,environment={}}={}){
 return !mysqlRuntimeCaseSelected(environment,regularPlatform)&&files.some(file=>path.relative(workspaceRoot,file).replaceAll('\\','/')===mysqlRuntimeCase.file)
  ?[{...mysqlRuntimeCase,status:'NotSelected',reason:'Regular PC-only release did not select an external MySQL runtime; all pure contract cases in this file remain selected',sha256:createHash('sha256').update(fs.readFileSync(path.join(workspaceRoot,mysqlRuntimeCase.file))).digest('hex')}]:[];
}
// 精确路径声明专项责任，不按名称通配、不转换成 test.skip。默认/显式 Full 仍保留原发现范围。
export function discoverNodeScope(directory,{regularPlatform=false,workspaceRoot=workspace,environment={}}={}){
 const notApplicable=regularPlatform?Object.entries(regularNodeSpecialists).filter(([file])=>{
  const target=path.resolve(workspaceRoot,file),relative=path.relative(path.resolve(directory),target);
  return relative!==''&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative)&&fs.existsSync(target);
 }).map(([file,reason])=>({file,reason,status:'NotApplicable',sha256:createHash('sha256').update(fs.readFileSync(path.join(workspaceRoot,file))).digest('hex')})):[];
 const files=discoverTests(directory,{regularPlatform,workspaceRoot});
 const unselectedRuntimeCases=unselectedRuntimeCasesForFiles(files,{regularPlatform,workspaceRoot,environment});
 return {scope:regularPlatform?'RegularPlatform':'AllPlatformNode',notApplicable,files,...(unselectedRuntimeCases.length?{unselectedRuntimeCases}:{})};
}
export function discoverTests(directory,{regularPlatform=false,workspaceRoot=workspace}={}){
 return fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
  const file=path.join(directory,entry.name);
  if(entry.isDirectory())return /^(node_modules|bin|obj|TestResults|\.git)$/.test(entry.name)?[]:discoverTests(file,{regularPlatform,workspaceRoot});
  if(!/\.(?:test|spec)\.[cm]?js$/.test(entry.name))return [];
  if(regularPlatform&&Object.hasOwn(regularNodeSpecialists,path.relative(workspaceRoot,file).replaceAll('\\','/')))return [];
  const source=fs.readFileSync(file,'utf8');
  const references=moduleReferences(source);
  if(references.some(name=>/^(?:@playwright\/test|playwright\/test)$/.test(name)))return [];
  // Playwright test-server specs have their own real-environment runner; never
  // invoke them as node:test, or silently omit newly added deterministic tests.
  const nodeRegression=references=>references.some(name=>/^node:(?:test|assert(?:\/strict)?)$/.test(name));
  if(!nodeRegression(references)){
   // Pure import barrels are real responsibility entries when each declared
   // child is a Node regression. Missing children and browser/unknown modules
   // still fail classification instead of turning an entry into zero cases.
   const imports=parse(source,{sourceType:'unambiguous'}).program.body
    .filter(node=>node.type==='ImportDeclaration'&&node.specifiers.length===0&&node.source.value.startsWith('.'))
    .map(node=>node.source.value);
   if(!imports.length)throw Error(`Unclassified regression test: ${file}`);
   for(const specifier of imports){
    const dependency=path.resolve(path.dirname(file),specifier);
    if(!fs.existsSync(dependency)||!fs.statSync(dependency).isFile())throw Error(`Missing regression import: ${file} -> ${dependency}`);
    const childSource=fs.readFileSync(dependency,'utf8');
    const childReferences=moduleReferences(childSource);
    if(!nodeRegression(childReferences)||childReferences.some(name=>/^(?:@playwright\/test|playwright\/test)$/.test(name)))throw Error(`Unclassified regression import: ${file} -> ${dependency}`);
   }
  }
  return [file];
 }).sort();
}

function moduleReferences(source){
 const references=[],ast=parse(source,{sourceType:'unambiguous'});
 function visit(node){
  if(!node||typeof node!=='object')return;
  if(node.type==='ImportDeclaration'||node.type==='ExportNamedDeclaration'||node.type==='ExportAllDeclaration'){
   if(node.source?.value)references.push(node.source.value);
  }
  if(node.type==='CallExpression'&&node.callee.type==='Identifier'&&node.callee.name==='require'
   &&node.arguments.length===1&&node.arguments[0].type==='StringLiteral')references.push(node.arguments[0].value);
  for(const [key,value]of Object.entries(node)){
   if(['loc','start','end','extra','comments','leadingComments','trailingComments','innerComments'].includes(key))continue;
   if(Array.isArray(value))for(const child of value)visit(child);else if(value&&typeof value==='object')visit(value);
  }
 }
 visit(ast.program);return references;
}

export function regressionLogFile(directory,root){
 return path.join(directory,root.replace(/[\\/]/g,'-')+'.tap');
}

export function assertTestSummary(output){
 const count=key=>Number([...output.matchAll(new RegExp(`^# ${key} (\\d+)\\r?$`,'gm'))].at(-1)?.[1]??NaN);
 const result=Object.fromEntries(['tests','pass','fail','cancelled','skipped','todo'].map(k=>[k,count(k)]));
 if(!result.tests||result.tests!==result.pass||['fail','cancelled','skipped','todo'].some(k=>result[k]!==0))throw Error(`Regression tests were missing, failed or skipped: ${JSON.stringify(result)}`);
 return result;
}
export function validateRuntimeCaseTap(output,files,unselectedRuntimeCases=[],workspaceRoot=workspace){
 if(!files.some(file=>path.relative(workspaceRoot,file).replaceAll('\\','/')===mysqlRuntimeCase.file))return;
 const lines=output.split(/\r?\n/),selected=!unselectedRuntimeCases.some(row=>row.id===mysqlRuntimeCase.id);
 const headers=lines.filter(line=>line==='# Subtest: '+mysqlRuntimeCase.name).length;
 const results=lines.filter(line=>/^(?:not )?ok \d+ - /.test(line)&&line.replace(/^(?:not )?ok \d+ - /,'').split(/ # (?:SKIP|TODO)\b/)[0]===mysqlRuntimeCase.name).length;
 if(headers!==(selected?1:0)||results!==(selected?1:0))throw Error('Node physical runtime case inventory does not match selected scope');
 return {id:mysqlRuntimeCase.id,name:mysqlRuntimeCase.name,selected,headers,results};
}

export async function runNodeRegressionPlans(plans,{results,workspaceRoot=workspace,spawnProcess=spawn}={}){
 results=path.resolve(results);
 fs.mkdirSync(results,{recursive:true});
 const summary=[],failures=[];
 // 每次尝试使用独立结果目录，保留既有成功证据，不能让旧摘要冒充本轮结果。
 if(fs.existsSync(path.join(results,'node-regressions.json')))throw Error('Node success summary already exists; use a fresh attempt result directory');
 for(const {root,files,scope,notApplicable,unselectedRuntimeCases=[]} of plans){
  const log=regressionLogFile(results,root);
  try{
   const expectedRuntimeCases=unselectedRuntimeCasesForFiles(files,{regularPlatform:scope==='RegularPlatform',workspaceRoot,environment:process.env});
   if(JSON.stringify(unselectedRuntimeCases)!==JSON.stringify(expectedRuntimeCases))throw Error('Node optional runtime case selection differs from the current product scope or source');
   if(!files.length)throw Error(`No regression tests discovered: ${root}`);
   console.log(`Node regression discovery: ${root}: ${files.length} files`);
   for(const row of notApplicable)console.log(`Node NotApplicable: ${row.file}: ${row.reason}`);
   for(const row of unselectedRuntimeCases)console.log(`Node runtime NotSelected: ${row.id}: ${row.reason}`);
   const childEnvironment={...process.env};delete childEnvironment[runtimeScopeVariable];
   // Never let an inherited PC marker exempt Full or another product's tests.
   if(unselectedRuntimeCases.length&&scope==='RegularPlatform'&&process.env[runtimeScopeVariable]===regularPcScope)childEnvironment[runtimeScopeVariable]=regularPcScope;
   const output=await new Promise((resolve,reject)=>{
    let text='',settled=false;
    const finish=error=>{
     if(settled)return;settled=true;
     try{fs.writeFileSync(log,text);}catch(writeError){reject(writeError);return;}
     if(error)reject(error);else resolve(text);
    };
    try{
     const child=spawnProcess(process.execPath,['--test','--test-concurrency=1','--test-reporter=tap',...files.map(f=>path.relative(workspaceRoot,f))],{cwd:workspaceRoot,windowsHide:true,env:childEnvironment});
     child.stdout.on('data',b=>text+=b);child.stderr.on('data',b=>text+=b);
     child.on('error',error=>finish(Error(`Node regression launch failed: ${root}: ${error.message}`,{cause:error})));
     child.on('close',(code,signal)=>finish(code!==0||signal?Error(`Node regression failed (${code}${signal?`, ${signal}`:''}); inspect ${log}\n${text.split('\n').filter(l=>/^not ok|^# (?:fail|tests)|error:/.test(l)).slice(0,40).join('\n')}`):null));
    }catch(error){finish(error);}
   });
   validateRuntimeCaseTap(output,files,unselectedRuntimeCases,workspaceRoot);
   const counts=assertTestSummary(output);summary.push({root,scope,notApplicable,...(unselectedRuntimeCases.length?{unselectedRuntimeCases}:{}),files:files.map(f=>path.relative(workspaceRoot,f)),...counts});
   console.log(`${root}: ${counts.pass} passed, 0 failed/skipped`);
  }catch(error){
   failures.push({root,log,error:String(error.message)});
   console.error(`Node regression group failed; continuing remaining selected groups: ${root}\n${error.message}`);
  }
 }
 // 失败仅保存诊断汇总；不生成部分通过的成功摘要，也不放宽原 TAP 门禁。
 if(failures.length){
  fs.writeFileSync(path.join(results,'node-regression-failures.json'),JSON.stringify({failed:true,groupCount:plans.length,passedGroups:summary.map(row=>row.root),failures},null,2));
  throw Error(`Node regression failed in ${failures.length}/${plans.length} selected groups: ${failures.map(row=>row.root).join(', ')}; inspect node-regression-failures.json`);
 }
 if(!plans.length)throw Error('No Node regression groups selected');
 fs.writeFileSync(path.join(results,'node-regressions.json'),JSON.stringify(summary,null,2));
 return summary;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const results=path.resolve(process.argv[2]||path.join(workspace,'.tmp/node-regressions'));
 fs.mkdirSync(results,{recursive:true});
 const regularPlatform=process.argv.slice(3).includes('--regular-platform');
 const plans=roots.map(root=>({root,...discoverNodeScope(path.join(workspace,root),{regularPlatform,environment:process.env})}));
 fs.writeFileSync(path.join(results,'node-regression-scope.json'),JSON.stringify(plans.map(({files,...plan})=>({...plan,files:files.map(file=>path.relative(workspace,file))})),null,2));
 await runNodeRegressionPlans(plans,{results});
}
