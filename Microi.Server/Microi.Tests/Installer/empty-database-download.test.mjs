import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..'),source=fs.readFileSync(path.join(root,'数据库、案例、文档、资料/install-microi.sh'),'utf8');
const bash=process.platform==='win32'?['D:/Program Files/Git/bin/bash.exe','C:/Program Files/Git/bin/bash.exe'].find(fs.existsSync):'bash';assert(bash);
function fn(name){const a=source.indexOf(name+'() {');assert(a>=0,name);return source.slice(a,source.indexOf('\n}',a)+2);}
const payload='verified current empty database',sha=createHash('sha256').update(payload).digest('hex');
function execute(mode){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'microi-empty-download-'));try{const script=[`set -e\ncd "$TEST_DIR"\nSQL_ZIP_FILE_NAME=microi_empty_mysql80.sql.zip\nSQL_ZIP_URL=https://file.microi.net/install/$SQL_ZIP_FILE_NAME\nSQL_ZIP_NAS_RESOLVER_URL=https://api.microi.net/apiengine/empty\n`,
`curl() {
 local output='' url='' head=0
 while [ "$#" -gt 0 ]; do case "$1" in --include) head=1 ;; --output) shift; output="$1" ;; https://*) url="$1" ;; esac; shift; done
 printf '%s\\n' "$url" >> calls
 if [ "$head" = 1 ]; then
   [ "$TEST_MODE" != metadata_down ] || return 7
   local target="https://hub.microi.net:1120/itdos/_microi-hotspot/public/v3/itdos/${'a'.repeat(64)}/${'b'.repeat(64)}/${'c'.repeat(32)}/install/$SQL_ZIP_FILE_NAME"
   [ "$TEST_MODE" != malicious_url ] || target=https://example.com/secret
   [ "$TEST_MODE" != wrong_file ] || target="https://hub.microi.net:1120/itdos/_microi-hotspot/public/v3/itdos/${'a'.repeat(64)}/${'b'.repeat(64)}/${'c'.repeat(32)}/install/microi_empty_mysql57.sql.zip"
   printf 'HTTP/2 302\\r\\nLocation: %s\\r\\n\\r\\n{"Sha256":"${sha}","Size":${Buffer.byteLength(payload)}}\\n' "$target"
 elif [[ "$url" == https://hub.* ]]; then
   if [ "$TEST_MODE" = nas_down ]; then printf partial > "$output"; return 28; fi
   if [ "$TEST_MODE" = nas_corrupt ]; then printf corrupt > "$output"; else printf '${payload}' > "$output"; fi
 else
   [ "$TEST_MODE" != both_down ] || return 7
   if [ "$TEST_MODE" = cdn_stale ]; then printf stale > "$output"; else printf '${payload}' > "$output"; fi
 fi
}`,fn('download_official_database_package'),'download_official_database_package output.zip','printf "SOURCE:%s\\n" "$SQL_DOWNLOAD_SOURCE"'].join('\n');
 // A failed NAS transfer is explicit for the two CDN failure probes.
 const executable=script.replace('if [ "$TEST_MODE" = nas_down ];','if [[ "$TEST_MODE" == nas_down || "$TEST_MODE" == both_down || "$TEST_MODE" == cdn_stale ]];');
 const r=spawnSync(bash,['-s'],{input:executable,encoding:'utf8',windowsHide:true,timeout:15000,env:{...process.env,TEST_DIR:dir.replaceAll('\\','/'),TEST_MODE:mode}});
 return{...r,calls:fs.readFileSync(path.join(dir,'calls'),'utf8').trim().split('\n'),bytes:fs.existsSync(path.join(dir,'output.zip'))?fs.readFileSync(path.join(dir,'output.zip'),'utf8'):''};
 }finally{fs.rmSync(dir,{recursive:true});}}
test('healthy NAS returns verified bytes without a CDN body request',()=>{const r=execute('healthy');assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/SOURCE:NAS/);assert.equal(r.calls.length,2);assert(!r.calls.some(x=>x.startsWith('https://file.')));assert.equal(r.bytes,payload);});
for(const mode of ['nas_down','nas_corrupt','metadata_down','malicious_url','wrong_file'])test(mode+' falls back to the fixed CDN object',()=>{const r=execute(mode);assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/SOURCE:CDN/);assert.equal(r.calls.at(-1),'https://file.microi.net/install/microi_empty_mysql80.sql.zip');assert.equal(r.bytes,payload);assert(!r.calls.some(x=>x.startsWith('https://example.')));});
for(const mode of ['both_down','cdn_stale'])test(mode+' stops before import',()=>{const r=execute(mode);assert.notEqual(r.status,0,r.stdout+r.stderr);assert.doesNotMatch(r.stdout,/SOURCE:/);});
test('script version is consistent and only the official package path downloads a file', () => {
    const version = source.match(/^SCRIPT_VERSION="([^"]+)"/m)[1];
    assert.equal(source.match(/^# 版本：(.*)$/m)[1], version);
    assert.match(version, /^v\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    const customStage = source.slice(source.indexOf('# 在开始拉取镜像'), source.indexOf('[步骤2/11] Docker 环境就绪'));
    assert.ok(customStage.includes('stage_database_sql "$SQL_CUSTOM_ZIP_PATH"'));
    assert.ok(!customStage.includes('download_official_database_package'));
    assert.match(source, /if \[ "\$\{SQL_SOURCE_MODE\}" = official \]; then\n[^]*?download_official_database_package "\$\{SQL_ZIP_FILE\}"/u);
});
for(const choice of [1,2,3,4,5,6,7])test('database option '+choice+' binds the right fixed NAS selector',()=>{const r=spawnSync(bash,['-s'],{input:[fn('configure_database_profile'),`configure_database_profile ${choice}`,'printf "%s|%s" "$SQL_ZIP_FILE_NAME" "$SQL_ZIP_NAS_RESOLVER_URL"'].join('\n'),encoding:'utf8',windowsHide:true,env:{...process.env}});assert.equal(r.status,0);const names=['mysql57','mysql80','sqlserver2022','oracle19c','dm8','postgresql17','kingbasees'],n=names[choice-1];assert.equal(r.stdout,'microi_empty_'+n+'.sql.zip|https://api.microi.net/apiengine/mci-file-resource-empty-database-download--OsClient--iTdos--?Database='+n);});
