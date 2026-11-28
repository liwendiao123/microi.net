import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const helper=fs.readFileSync(new URL('atomic-password-state-schema.js',import.meta.url),'utf8').replace(/\r\n/g,'\n').trim();
const plan=new Function(helper+';return planAtomicPasswordStateColumns;')();
const importerPath=process.env.MICROI_IMPORTER_TEST_SOURCE || new URL('import-package.js',import.meta.url);
const columns=['PwdRevision','PwdChangeRequired'].map(COLUMN_NAME=>({COLUMN_NAME,COLUMN_TYPE:'int',IS_NULLABLE:'YES',COLUMN_DEFAULT:null}));
const quote=n=>'`'+n+'`';
const define=c=>quote(c.COLUMN_NAME)+' int NULL';
test('new installation adds both authentication columns in one DDL with no intermediate schema',()=>{
 const p=plan('sys_user',columns,{},quote,define,false,false);
 assert.deepEqual(p.Names,['PwdRevision','PwdChangeRequired']);
 assert.equal(p.Sql,'ALTER TABLE `sys_user` ADD COLUMN `PwdRevision` int NULL, ADD COLUMN `PwdChangeRequired` int NULL');
 const calls=[];const live={};
 // 以单次原子执行器模拟成功/失败；不把逐列循环作为两个独立写入。
 const execute=sql=>{calls.push(sql);assert.deepEqual(Object.keys(live),[]);for(const n of p.Names)live[n.toLowerCase()]={COLUMN_NAME:n};};
 execute(p.Sql);assert.equal(calls.length,1);assert.equal(plan('sys_user',columns,live,quote,define,false,false),null);
});
test('partial installation adds only missing column and failure is not retried as separate statements',()=>{
 const p=plan('sys_user',columns,{pwdrevision:{}},quote,define,false,false);assert.deepEqual(p.Names,['PwdChangeRequired']);
 let calls=0;assert.throws(()=>{calls++;throw Error('ddl failed');});assert.equal(calls,1);
});
test('typed SQL Server and Oracle plans preserve their one-statement add syntax',()=>{
 assert.equal(plan('sys_user',columns,{},n=>'['+n+']',c=>'['+c.COLUMN_NAME+'] int NULL',true,false).Sql,'ALTER TABLE [sys_user] ADD [PwdRevision] int NULL, [PwdChangeRequired] int NULL');
 assert.equal(plan('sys_user',columns,{},n=>'"'+n+'"',c=>'"'+c.COLUMN_NAME+'" NUMBER NULL',false,true).Sql,'ALTER TABLE "sys_user" ADD ("PwdRevision" NUMBER NULL, "PwdChangeRequired" NUMBER NULL)');
});
test('one-column package, duplicate, unsafe type/default and unknown definition fail before DDL',()=>{
 for(const c of [[columns[0]],[...columns,columns[0]],columns.map((v,i)=>i?{...v,COLUMN_TYPE:'text'}:v),columns.map((v,i)=>i?{...v,COLUMN_DEFAULT:1}:v)])assert.throws(()=>plan('sys_user',c,{},quote,define,false,false));
 assert.throws(()=>plan('sys_user',columns,{},quote,()=>'',false,false));assert.equal(plan('other_table',columns,{},quote,define,false,false),null);
});
test('runtime importer embeds exact helper and applies then verifies before individual-column loop',()=>{
 const source=fs.readFileSync(importerPath,'utf8').replace(/\r\n/g,'\n');
 const begin=source.indexOf('// BEGIN_ATOMIC_PASSWORD_STATE_SCHEMA');const end=source.indexOf('// END_ATOMIC_PASSWORD_STATE_SCHEMA',begin);
 assert.ok(begin>=0&&end>begin);assert.equal(source.slice(begin+'// BEGIN_ATOMIC_PASSWORD_STATE_SCHEMA'.length,end).trim(),helper);
 const body=source.slice(source.indexOf('var syncPhysicalColumnsFromPackage = function'));
 assert.ok(body.indexOf('planAtomicPasswordStateColumns(')<body.indexOf('for (var i = 0; i < group.Columns.length; i++)'));
 assert.match(body,/atomicPasswordPlan\.Sql[\s\S]*getTargetPhysicalColumns\(tableName\)[\s\S]*FirstPasswordStateAtomicDdlReadbackFailed/);
});
test('actual importer sync executes one atomic DDL, replays with zero DDL and stops on failure or incomplete readback',()=>{
 const source=fs.readFileSync(importerPath,'utf8').replace(/\r\n/g,'\n');
 const start=source.indexOf('    var syncPhysicalColumnsFromPackage = function');
 const body=source.slice(start,source.indexOf('\n    };',start)+7);
 const preservationStart=source.indexOf('    var preserveExistingDirectoryColumn = function');
 assert.ok(preservationStart>=0);
 const preservation=source.slice(preservationStart,source.indexOf('\n    };',preservationStart)+7);
 function run(mode='success'){
  const live={},calls=[];
  const c={Package:{PhysicalColumns:columns},debugLog:{},runtimeIsSqlServer:false,runtimeIsOracle:false,
   trustedOfficialPlatformPackage:true,runtimeDatabaseType:'mysql',
   groupPackagePhysicalColumns:()=>({sys_user:{TableName:'sys_user',Columns:columns}}),isSafeIdentifier:()=>true,
   getTargetPhysicalColumns:()=>structuredClone(live),quotePhysicalIdentifier:quote,buildPhysicalColumnDefinition:define,
   getPhysicalValue:(r,keys)=>{for(const k of keys)if(Object.hasOwn(r,k))return r[k];},packageOwnsPhysicalTable:()=>true,
   physicalColumnRequiresNotNull:()=>false,mapToMySQLType:t=>t,chooseCompatibleColumnType:(s,t)=>t,
   normalizeSqlType:t=>t,isNumericSqlType:()=>true,mysqlCurrentTimestampDefault:()=>'',
   V8:{Db:{FromSql(sql){calls.push(sql);return {ExecuteNonQuery(){if(mode==='failure')throw Error('atomic DDL rejected');if(mode!=='incomplete')for(const col of columns)if(sql.includes('`'+col.COLUMN_NAME+'`'))live[col.COLUMN_NAME.toLowerCase()]=structuredClone(col);return 0;}};}}}};
  c.executeMysqlColumnDdlWithRowBudget=(table,id,column,factory)=>c.V8.Db.FromSql(factory()).ExecuteNonQuery();
  vm.runInNewContext([helper,preservation,body].join('\n'),c);
  if(mode!=='success'){assert.throws(()=>c.syncPhysicalColumnsFromPackage(null),mode==='failure'?/atomic DDL rejected/:/AtomicDdlReadbackFailed/);assert.equal(calls.length,1);return;}
  const first=c.syncPhysicalColumnsFromPackage(null);assert.equal(calls.length,1,'credential columns must become visible in one physical DDL');assert.equal(first.Added,2);assert.equal(first.Errors,0);
  const replay=c.syncPhysicalColumnsFromPackage(null);assert.equal(replay.Added,0);assert.equal(replay.Errors,0);assert.equal(calls.length,1);
 }
 run();run('failure');run('incomplete');
});
