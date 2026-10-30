import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..'),source=fs.readFileSync(path.join(root,'数据库、案例、文档、资料/install-microi.sh'),'utf8');
const start=source.indexOf('ensure_runtime_main_tenant() {'),block=source.slice(start,source.indexOf('\n# 仅官方数据库包',start));
const bash=process.platform==='win32'?['D:/Program Files/Git/bin/bash.exe','C:/Program Files/Git/bin/bash.exe'].find(fs.existsSync):'bash';assert(bash);
function run(choice,mode,sourceMode='custom') {const dir=fs.mkdtempSync(path.join(os.tmpdir(),'microi-main-tenant-'));try{fs.writeFileSync(path.join(dir,'state'),mode==='existing'?'unique':mode==='duplicate'?'duplicate':'missing');
 const pre=`set -e
cd "$TEST_DIR"
ensure_runtime_auth_secret_schema() { :; }
generate_uuid() { printf f0000000-0000-4000-8000-000000000001; }
database_exec_sql() {
 printf '%s\\n' "$1" >> calls
 case "$1" in
 *MICROI_MAIN_TENANT_MISSING*)
   [ "$TEST_MODE" != sql_error ] || { printf 'ERROR: MICROI_MAIN_TENANT_MISSING\\n'; return 9; }
   [ "$TEST_MODE" != false_marker ] || { printf 'ERROR: MICROI_MAIN_TENANT_UNIQUE\\n'; return 0; }
   case "$(cat state)" in missing) printf MICROI_MAIN_TENANT_MISSING ;; unique) printf MICROI_MAIN_TENANT_UNIQUE ;; duplicate) printf MICROI_MAIN_TENANT_DUPLICATE:2 ;; esac ;;
 *MICROI_OFFICIAL_TEMPLATE_MISSING*)
   [ "$TEST_MODE" != missing_template ] || { printf MICROI_OFFICIAL_TEMPLATE_MISSING; return; }
   printf MICROI_OFFICIAL_TEMPLATE_UNIQUE ;;
 *MICROI_OFFICIAL_TEMPLATE_RESIDUE_ZERO*) printf MICROI_OFFICIAL_TEMPLATE_RESIDUE_ZERO ;;
 *MICROI_MAIN_TENANT_READY*) [ "$(cat state)" = unique ] && printf MICROI_MAIN_TENANT_READY ;;
 UPDATE*|INSERT*|IF*) printf unique > state ;;
 *) return 7 ;;
 esac
}
`;
 const r=spawnSync(bash,['-s'],{input:pre+block+'\nensure_runtime_main_tenant\nprintf API_ALLOWED\n',encoding:'utf8',windowsHide:true,timeout:10000,env:{...process.env,TEST_DIR:dir.replaceAll('\\','/'),TEST_MODE:mode,DATABASE_CHOICE:String(choice),OS_CLIENT:'customer_demo',RUNTIME_OS_CLIENT_TYPE:'Product',RUNTIME_OS_CLIENT_NETWORK:'Internal',AUTH_SECRET:'a'.repeat(48),SQL_SOURCE_MODE:sourceMode}});
 const calls=fs.existsSync(path.join(dir,'calls'))?fs.readFileSync(path.join(dir,'calls'),'utf8'):'';return{...r,calls,writes:calls.split('\n').filter(x=>/^(UPDATE|INSERT|IF)\b/.test(x))};
 }finally{fs.rmSync(dir,{recursive:true});}}
for(const choice of [1,2,3,5,6]) {
 test('database '+choice+' claims the official template for a custom OsClient before API startup',()=>{const r=run(choice,'missing','official');assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/API_ALLOWED/);assert(r.writes.some(x=>x.includes('customer_demo')));assert(!r.writes.some(x=>/^(INSERT|IF)\b/.test(x)),'preserve the official template row');});
 test('database '+choice+' creates a missing restored main tenant with the exact runtime tuple',()=>{const r=run(choice,'missing');assert.equal(r.status,0,r.stdout+r.stderr);const insert=r.writes.find(x=>/^(INSERT|IF)\b/.test(x));assert(insert);assert(insert.includes('customer_demo')&&insert.includes('Product')&&insert.includes('Internal'));assert(!/RedisPwd|DbConn|DbMongo/.test(insert));});
 test('database '+choice+' reuses an existing tenant without inserting another row',()=>{const r=run(choice,'existing');assert.equal(r.status,0,r.stdout+r.stderr);assert(!r.writes.some(x=>/^(INSERT|IF)\b/.test(x)));assert(r.writes.every(x=>/WHERE.*OsClient/.test(x)));});
 for(const mode of ['duplicate','sql_error','false_marker'])test('database '+choice+' '+mode+' stops without changing tenant data',()=>{const r=run(choice,mode);assert.notEqual(r.status,0,r.stdout+r.stderr);assert.doesNotMatch(r.stdout,/API_ALLOWED/);assert.equal(r.writes.length,0);});
}
test('ambiguous official target stops before any template cleanup',()=>{const r=run(1,'duplicate','official');assert.notEqual(r.status,0);assert.equal(r.writes.length,0);});
test('missing official template cannot become an empty replacement tenant',()=>{const r=run(1,'missing_template','official');assert.notEqual(r.status,0);assert.equal(r.writes.length,0);});
