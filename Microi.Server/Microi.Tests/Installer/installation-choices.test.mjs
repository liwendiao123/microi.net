import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const installer = readFileSync(new URL('../../../数据库、案例、文档、资料/install-microi.sh', import.meta.url), 'utf8').replaceAll('\r', '');
const bash = process.platform === 'win32'
    ? ['D:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/bin/bash.exe'].find(existsSync)
    : 'bash';

function section(start, end) {
    const first = installer.indexOf(start);
    const last = installer.indexOf(end, first + start.length);
    assert.ok(first >= 0 && last > first, start);
    return installer.slice(first, last);
}

function definition(name) {
    const open = name + '() ';
    const closer = installer.includes(open + '(') ? ')' : '}';
    return section('\n' + open, '\n' + closer + '\n') + '\n' + closer + '\n';
}

function run(script, success = true) {
    const result = spawnSync(bash, ['-s'], { input: 'set -eo pipefail\n' + script + '\n', encoding: 'utf8', timeout: 12000 });
    assert.equal(result.status === 0, success, result.stderr || result.stdout);
    return result.stdout;
}

for (const [choice, mode] of [['3', 'deferred'], ['4', 'skip'], ['deferred', 'deferred'], ['skip', 'skip']]) {
    test('storage choice ' + choice + ' does not request credentials or create resources', () => {
        const settings = section('sql_escape_runtime_literal() {', "echo '[步骤9/11] 文件存储选项处理完成");
        const result = run(definition('configure_minio_service_mode') + definition('development_runtime_config_sql') + `
MICROI_MINIO_SERVICE_MODE=${choice}
configure_minio_service_mode </dev/null
test "$MINIO_SERVICE_MODE" = ${mode}
test -z "$MINIO_EXTERNAL_ACCESS_KEY$MINIO_EXTERNAL_SECRET_KEY"
ACCESS_IP=192.0.2.2
API_PORT=61601
DEV_API_PORT=61611
database_exec_sql() { printf '%s\n' "$1"; }
docker() { exit 30; }
for DATABASE_CHOICE in 1 2 3 6; do
${settings}
development_runtime_config_sql
done
`);
        const updates = result.split('\n').filter(line => line.startsWith('UPDATE '));
        assert.equal(updates.length, 8);
        for (const sql of updates) {
            assert.match(sql, /ApiBase.+192\.0\.2\.2:616[01]1/);
            assert.doesNotMatch(sql, /FileServer|HDFS|MinIO|sys_osclients/);
        }
    });
}

test('existing MinIO can be deferred at the host prompt', () => {
    const output = run(definition('configure_minio_service_mode') + `
MICROI_MINIO_SERVICE_MODE=2
configure_minio_service_mode <<< later
echo "mode=$MINIO_SERVICE_MODE"`);
    assert.match(output, /mode=deferred/);
    assert.match(installer, /minio_mode_label.*deferred.*skip/);
    assert.match(installer, /MINIO_SERVICE_MODE:-managed.*!= 'managed'.*MICROI_MINIO_MEMORY_LIMIT_MB=0/);
});

test('cloud and local installation choices describe the intended networks', () => {
    assert.match(installer, /【g】推荐云服务器.*阿里云.*腾讯云/);
    assert.match(installer, /【n】推荐本地局域网服务器/);
});

test('custom dual environment validates the database before cloning and does not replay the source USE statement', () => {
    const definitions = ['validate_dual_environment_preflight', 'microi_database_name_is_safe',
        'clone_custom_database', 'initialize_development_database'].map(definition).join('\n');
    const input = definitions + `
INSTALL_DUAL_ENVIRONMENT=1
SQL_SOURCE_MODE=custom
DATABASE_CHOICE=2
DATABASE_NAME=source
OS_CLIENT=customer
DEV_OS_CLIENT=customer_dev
generate_random_auth_secret() { echo fixture; }
run_mysql_client() { case "$*" in *MICROI_DEV_DATABASE_ABSENT*) echo "$marker";; *'CREATE DATABASE'*) echo "create:$DATABASE_NAME";; esac; }
copy_mysql_development_data() { echo "copy:$1:$DATABASE_NAME"; }
bind_development_tenant() { echo "bind:$1:$OS_CLIENT"; }
restore_database_sql() { exit 55; }
database_exec_sql() { echo MICROI_SCHEDULES_PAUSED; }
ensure_runtime_main_tenant() { echo "check:$OS_CLIENT"; }
enable_mqtt_for_official_install() { :; }
validate_dual_environment_preflight
`;
    const ok = run(input + 'marker=MICROI_DEV_DATABASE_ABSENT\ninitialize_development_database\necho "after:$DATABASE_NAME:$OS_CLIENT"');
    assert.match(ok, /create:source_dev\ncopy:source:source_dev\nbind:customer:customer_dev/);
    assert.match(ok, /check:customer_dev/);
    assert.match(ok, /after:source:customer/);
    assert.doesNotMatch(run(input + 'marker=occupied\ninitialize_development_database', false), /create:|copy:/);
    run(input + 'DATABASE_CHOICE=5\nvalidate_dual_environment_preflight', false);
    run(input + 'MICROI_OFFLINE_ROOT=/fixture\nvalidate_dual_environment_preflight', false);
});

test('preflight verifies core images once and excludes unselected storage', () => {
    const output = run(definition('prepare_install_images') + `
DATABASE_SERVICE_MODE=managed DATABASE_TYPE=MySql DATABASE_CHOICE=2
DATABASE_IMAGE=db MYSQL_CLIENT_IMAGE=db MINIO_SERVICE_MODE=skip
INSTALL_DUAL_ENVIRONMENT=1 API_IMAGE=api CLIENT_IMAGE=web DEV_API_IMAGE=api-dev DEV_CLIENT_IMAGE=web-dev
pull_installer_image(){ echo "checked:$1"; }
prepare_install_images`);
    assert.equal(output.match(/checked:db/g).length, 1);
    assert.doesNotMatch(output, /minio/i);
    assert.match(output, /checked:web-dev/);
    assert.ok(installer.indexOf('\nprepare_install_images || exit 1') < installer.indexOf('\nrestore_database_sql() {'));
});
