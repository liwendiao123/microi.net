import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {configureTimelineCandidates,receiptTable} from './configure-ai-timeline-export-candidate.mjs';
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
// The historical candidate constructor intentionally accepts only this reviewed input.
// Official prepare advances current application metadata independently; never downgrade it for a test.
const pinned=(name,expected)=>{
 const bytes=readFileSync(new URL('fixtures/'+name,import.meta.url));
 assert.equal(createHash('sha256').update(bytes).digest('hex'),expected,'historical candidate fixture changed: '+name);
 return bytes.toString('utf8');
};
const ai=JSON.parse(pinned('ai-timeline-input-7.8.2.json','fa572ea247b2d973c605633d20bf74f90da24625e628e880fc9d872d1e15380c'));
const saas=JSON.parse(pinned('ai-timeline-saas-input-8.8.23.json','fe912261e7dff6bb83dd6680ebc5b8fe9b0e1674b0db9a3d7824de8341cf0db3'));
const source=pinned('ai-timeline-runtime-1.1.6.js','fffc1ce3474692b8009829fb2c45d7bad8fc86b46338abba85f5987554e9f444');
assert.equal(ai.PackageInfo.Version,'v7.8.2');
assert.equal(saas.PackageInfo.Version,'v8.8.23');
assert.match(source,/Version: v1\.1\.6/);
test('CPU candidate has exact structure, authoritative closure, unique task and no runtime data',()=>{
 const c=configureTimelineCandidates(ai,saas,source,'2026-11-12 00:00:00');const t=c.ai.DiyTables.filter(x=>x.Name===receiptTable);assert.equal(t.length,1);
 assert.equal(c.ai.PackageInfo.ServerMinVersion,'9.0.3');assert.equal(c.saas.PackageInfo.ServerMinVersion,'9.0.3');assert.equal(c.ai.PackageInfo.Version,'v7.8.3');assert.equal(c.saas.PackageInfo.Version,'v8.8.24');
 const fields=c.ai.DiyFields.filter(x=>x.TableId===t[0].Id),columns=c.ai.PhysicalColumns.filter(x=>x.TABLE_NAME===receiptTable);
 assert.equal(fields.length,11);assert.deepEqual(fields.map(x=>x.Name),columns.map(x=>x.COLUMN_NAME));assert.ok(fields.every(x=>x.Readonly===1&&x.Visible===0));
 const ddl=c.ai.DDLStatements.filter(x=>x.TableName===receiptTable);assert.equal(ddl.length,2);assert.match(ddl[1].DDL,/CREATE UNIQUE INDEX .*NativeTaskId/);
 for(const field of fields)assert.ok(ddl[0].DDL.includes('`'+field.Name+'` '+field.Type));
 assert.equal(c.ai.SysApiEngines.find(x=>x.ApiEngineKey==='platform-ai-runtime').ApiV8Code,source);
 assert.equal(c.ai.ResourcePolicies.ApiEngines['platform-ai-custom-hook'].UpgradePolicy,'CreateIfMissing');
 assert.deepEqual(c.ai.SysMenus,ai.SysMenus);assert.deepEqual(c.ai.DataSets,ai.DataSets);assert.deepEqual(c.saas.DataSets,saas.DataSets);
 assert.equal(c.saas.DiyFields.filter(x=>x.Name==='AiTimelineExportRuntime').length,1);
 assert.equal(c.saas.PhysicalColumns.filter(x=>x.COLUMN_NAME==='AiTimelineExportRuntime').length,1);
 assert.match(c.saas.DDLStatements.find(x=>x.TableName==='sys_osclients').DDL,/`AiTimelineExportRuntime` mediumtext NULL/);
 // Every pre-existing resource is preserved exactly except the one managed runtime and additive SaaS CREATE line.
 for(const key of ['DiyTables','DiyFields','PhysicalColumns'])for(const old of ai[key])assert.deepEqual(c.ai[key].find(x=>JSON.stringify(x)===JSON.stringify(old)),old);
 for(const engine of ai.SysApiEngines.filter(x=>x.ApiEngineKey!=='platform-ai-runtime'))assert.deepEqual(c.ai.SysApiEngines.find(x=>x.Id===engine.Id),engine);
 assert.deepEqual(c,configureTimelineCandidates(ai,saas,source,'2026-11-12 00:00:00'));
});
test('unknown baseline or existing resources refuse unreviewed overwrite',()=>{
 const changed=structuredClone(ai);changed.PackageInfo.Version='v7.8.99';assert.throws(()=>configureTimelineCandidates(changed,saas,source,'x'),/baseline/);
 const existing=structuredClone(ai);existing.DiyTables.push({Name:receiptTable});assert.throws(()=>configureTimelineCandidates(existing,saas,source,'x'),/already present/);
 for(const version of ['v1.1.5','v1.1.7']){const mismatched=structuredClone(ai);mismatched.SysApiEngines.find(x=>x.ApiEngineKey==='platform-ai-runtime').Version=version;assert.throws(()=>configureTimelineCandidates(mismatched,saas,source,'x'),/Managed owner baseline mismatch/);}
});

test('historical constructor refuses the actual post-prepare official AI mother without downgrading it',()=>{
 const current=JSON.parse(read('app.microi.ai-engine.json'));
 const version=String(current.PackageInfo.Version).match(/^v(\d+)\.(\d+)\.(\d+)$/);
 assert.ok(version,'current application version must be explicit');
 const [major,minor,patch]=version.slice(1).map(Number);
 assert.ok(major>9||(major===9&&(minor>0||patch>=3)),'read the actual 9.0.3-or-newer official mother');
 const before=JSON.stringify(current);
 assert.throws(()=>configureTimelineCandidates(current,saas,source,'2026-11-12 00:00:00'),/Requires reviewed 902 package baseline/);
 assert.equal(JSON.stringify(current),before,'rejection cannot rewrite current version or resources');
});
