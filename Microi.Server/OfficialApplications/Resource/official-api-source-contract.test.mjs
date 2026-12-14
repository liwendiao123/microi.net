import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readOfficialApiSource,officialApiSourceEntries} from './official-api-source.mjs';
import {configurePlatform905ManagedPackage,platform905ManagedDefinitions} from './configure-platform905-managed-resource.mjs';
const directory=import.meta.dirname;
const digest=s=>createHash('sha256').update(s).digest('hex');
const json=async p=>JSON.parse(await fs.readFile(p,'utf8'));
async function fixture(run){const root=await fs.mkdtemp(path.join(os.tmpdir(),'microi-official-source-'));try{for(const item of await fs.readdir(directory,{withFileTypes:true}))if(item.isFile()&&item.name.endsWith('.mjs')&&!item.name.endsWith('.test.mjs'))await fs.copyFile(path.join(directory,item.name),path.join(root,item.name));for(const name of ['official-index-table-contract.cjs','official-api-source-contract.json','app.microi.saas-engine.json','app.microi.sso.json'])await fs.copyFile(path.join(directory,name),path.join(root,name));await fs.cp(path.join(directory,'OfficialApiSources'),path.join(root,'OfficialApiSources'),{recursive:true});for(const e of officialApiSourceEntries)if(!e.File.includes('/'))await fs.copyFile(path.join(directory,e.File),path.join(root,e.File));await run(root);}finally{await fs.rm(root,{recursive:true,force:true});}}
function execute(root,script){return spawnSync(process.execPath,['--max-old-space-size=256',path.join(root,script)],{cwd:root,encoding:'utf8',timeout:15000});}
function readChild(root,key){return spawnSync(process.execPath,['--input-type=module','-e',`import {readOfficialApiSource} from './official-api-source.mjs';readOfficialApiSource(${JSON.stringify(key)});`],{cwd:root,encoding:'utf8',timeout:5000});}
// 新905资源先走已登记的确定性生产器；旧44项仍逐字节锁定原正式包，不能为新增资源放宽旧合同。
const new905Keys=new Set(['platform-first-password-change','platform-left-tree-scope']);
const independentlyPublishedTrial=new Set(['platform-ai-trial-apply']);
const physicalTableImportKey='platform-physical-tables';
test('精确53项声明中原资源、企业目录及媒体入口保持正式包完整正文一致，Hook仅带安全默认模板',async()=>{
  const original=officialApiSourceEntries.filter(e=>!independentlyPublishedTrial.has(e.Key)&&e.Key!==physicalTableImportKey);
  assert.equal(original.length,53);
  assert.equal(officialApiSourceEntries.length,55);
  const existing=original.filter(e=>!new905Keys.has(e.Key));assert.equal(existing.length,51);
  const media=officialApiSourceEntries.filter(e=>e.Key==='platform-local-media-limits');
  assert.equal(media.length,1);assert.equal(media[0].Package,'app.microi.ai-engine.json');
  assert.equal(media[0].Version,'v1.2.0');assert.equal(media[0].File,'platform-local-media-limits.js');
  for(const e of existing){const pkg=await json(path.join(directory,e.Package)),source=readOfficialApiSource(e.Key),expected=e.Kind==='ApiEngine'?pkg.SysApiEngines.find(x=>x.ApiEngineKey===e.Key)?.ApiV8Code:pkg.DiyTables.find(x=>x.Name==='sys_microistore')?.SubmitBeforeServerV8;assert.equal(source,expected,e.Key);assert.equal(digest(source),e.Sha256);}
});
test('加载物理表的官方源码、摘要和 Managed 权限同时匹配表单引擎包',async()=>{
  const entries=officialApiSourceEntries.filter(entry=>entry.Key===physicalTableImportKey);
  assert.equal(entries.length,1);
  const [entry]=entries;
  assert.equal(entry.Package,'app.microi.form-engine.json');
  assert.equal(entry.File,'platform-physical-tables.js');
  const model=await json(path.join(directory,entry.Package));
  const engines=model.SysApiEngines.filter(row=>row.ApiEngineKey===entry.Key);
  assert.equal(engines.length,1);
  const [engine]=engines;
  assert.equal(engine.Version,entry.Version);
  assert.equal(engine.AllowAnonymous,0);
  assert.deepEqual(model.ResourcePolicies.ApiEngines[entry.Key],{Ownership:'Platform',UpgradePolicy:'Managed'});
  assert.equal(engine.ApiV8Code,readOfficialApiSource(entry.Key));
  assert.equal(digest(engine.ApiV8Code),entry.Sha256);
});
test('独立正式试用声明绑定完整当前包及固定源码，不替代原52项身份合同',async()=>{
  const entries=officialApiSourceEntries.filter(e=>independentlyPublishedTrial.has(e.Key));
  assert.equal(entries.length,1);const entry=entries[0];
  assert.equal(entry.Package,'app.microi.ai-engine.json');assert.equal(entry.Version,'v1.0.2');
  const model=await json(path.join(directory,entry.Package));
  const engine=model.SysApiEngines.filter(row=>row.ApiEngineKey===entry.Key);
  assert.equal(engine.length,1);assert.equal(engine[0].ApiV8Code,readOfficialApiSource(entry.Key));
  assert.equal(digest(engine[0].ApiV8Code),entry.Sha256);
  assert.equal(model.DiyTables.filter(row=>row.Name==='mci_ai_trial_application').length,1);
});
test('两个905声明绑定固定责任包和受审生产器正文，不冒充已写静态母版',async()=>{
  const added=officialApiSourceEntries.filter(e=>new905Keys.has(e.Key));assert.equal(added.length,2);
  for(const e of added){
    const def=platform905ManagedDefinitions[e.Package];assert.equal(def?.key,e.Key);assert.equal(e.Kind,'ApiEngine');
    const model=await json(path.join(directory,e.Package)),parts=model.PackageInfo.Version.slice(1).split('.').map(Number);parts[2]++;
    const output=configurePlatform905ManagedPackage(model,{file:e.Package,previous:model.PackageInfo.Version,version:'v'+parts.join('.'),releaseTime:'2026-11-12 12:00:00',title:'905合同夹具',content:'仅内存校验，不代表发布或选择真实官方版本。'});
    const engine=output.SysApiEngines.find(x=>x.ApiEngineKey===e.Key),source=readOfficialApiSource(e.Key);
    assert.equal(source,engine.ApiV8Code,e.Key);assert.equal(digest(source),e.Sha256);assert.equal(engine.Version,e.Version);
  }
});
for(const [script,pkg]of [['configure-platform-auth-resource.mjs','app.microi.saas-engine.json'],['configure-sso-resource.mjs','app.microi.sso.json']])test('生成器'+script+'保持全部接口稳定Id、版本、权限及源码，不改写发行源',async()=>fixture(async root=>{const before=await json(path.join(root,pkg)),sourceHashes=Object.fromEntries(await Promise.all(officialApiSourceEntries.map(async e=>[e.File,digest(await fs.readFile(path.join(root,e.File)))])));const result=execute(root,script);assert.equal(result.status,0,result.stderr);const after=await json(path.join(root,pkg));assert.deepEqual(after.SysApiEngines,before.SysApiEngines);assert.deepEqual(after.ResourcePolicies,before.ResourcePolicies);for(const e of officialApiSourceEntries)assert.equal(digest(await fs.readFile(path.join(root,e.File))),sourceHashes[e.File]);const again=execute(root,script);assert.equal(again.status,0,again.stderr);assert.deepEqual((await json(path.join(root,pkg))).SysApiEngines,after.SysApiEngines);}));
test('不存在的镜像和未声明Key不能成为备用源码',async()=>fixture(async root=>{assert.notEqual(readChild(root,'tenant_mirror_unknown').status,0);await fs.unlink(path.join(root,'OfficialApiSources/send-sms-reg.js'));assert.notEqual(readChild(root,'send-sms-reg').status,0);const before=await fs.readFile(path.join(root,'app.microi.saas-engine.json'));const r=execute(root,'configure-platform-auth-resource.mjs');assert.notEqual(r.status,0);assert.deepEqual(await fs.readFile(path.join(root,'app.microi.saas-engine.json')),before);}));
test('原正文摘要漂移在生成包之前拒绝',async()=>fixture(async root=>{await fs.appendFile(path.join(root,'OfficialApiSources/send-sms-reg.js'),'\nV8.Sms.Send({});');const r=readChild(root,'send-sms-reg');assert.notEqual(r.status,0);assert.match(r.stderr,/正文或版本/);}));
for(const [label,mutate]of [['跨目录',c=>c.Entries[0].File='../outside.js'],['重复Key',c=>c.Entries.push(c.Entries[0])],['错官方租户',c=>c.OfficialOsClient='other']])test(label+'发行契约拒绝',async()=>fixture(async root=>{const p=path.join(root,'official-api-source-contract.json'),c=await json(p);mutate(c);await fs.writeFile(p,JSON.stringify(c));assert.notEqual(readChild(root,'platform_auth_sms_login').status,0);}));
test('合法摘要也不能将租户自定义逻辑放入CreateIfMissing默认Hook',async()=>fixture(async root=>{const p=path.join(root,'official-api-source-contract.json'),c=await json(p),entry=c.Entries.find(e=>e.Key==='platform_auth_login_hook'),file=path.join(root,entry.File);const source=(await fs.readFile(file,'utf8')).replace('return { Code : 1 };','V8.FormEngine.DelFormData("business", {});\nreturn { Code : 1 };');entry.Sha256=digest(source);await fs.writeFile(file,source);await fs.writeFile(p,JSON.stringify(c));const r=readChild(root,entry.Key);assert.notEqual(r.status,0);assert.match(r.stderr,/不能携带/);}));
