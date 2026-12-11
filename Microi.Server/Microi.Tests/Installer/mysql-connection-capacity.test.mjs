import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync, readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const installer = resolve(root, '数据库、案例、文档、资料/install-microi.sh');
const bash = process.platform === 'win32'
  ? ['D:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/bin/bash.exe'].find(existsSync)
  : 'bash';
assert(bash, 'Bash is required for the actual MySQL configuration generator.');
// Windows 的 Git Bash 在全量回归中会受进程启动和 I/O 调度影响。该时限只管测试子进程。
const bashTimeoutMs = process.platform === 'win32' ? 60_000 : 10_000;
function generate(memory, cpus, sharedBudget) {
  // 走安装器既有只读入口，真实执行配置生成器；不触碰 Docker、网络或客户配置。
  const run = spawnSync(bash, [installer.replaceAll('\\', '/')], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: bashTimeoutMs,
    env: {...process.env, MICROI_INSTALL_MYSQL_CONFIG_ONLY: '1', MICROI_DATABASE_CHOICE: '2',
      MICROI_HOST_MEMORY_MB_OVERRIDE: String(memory), MICROI_HOST_LOGICAL_CPUS_OVERRIDE: String(cpus),
      MICROI_HOST_PHYSICAL_CORES_OVERRIDE: String(Math.max(1, Math.floor(cpus / 2))),
      MICROI_HOST_DISK_TYPE_OVERRIDE: 'ssd', MICROI_DOCKER_MEMORY_BUDGET_MB: sharedBudget ? String(sharedBudget) : ''}
  });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  const number = key => Number(run.stdout.match(new RegExp(`^${key}\\s*=\\s*(\\d+)`, 'm'))?.[1]);
  return {run, connections: number('max_connections'), buffer: number('innodb_buffer_pool_size')};
}
test('16 GiB / 8 cores lowers connection capacity to fit the database leaf budget', () => {
  const result = generate(16384, 8);
  assert(result.connections >= 10 && result.connections < 500);
  const budget = Number(result.run.stdout.match(/TotalMemoryBudgetMiB=(\d+)/)?.[1]);
  const reserved = Number(result.run.stdout.match(/QueryReserveMiB=(\d+)/)?.[1]);
  const fixed = Number(result.run.stdout.match(/FixedReserveMiB=(\d+)/)?.[1]);
  const number = key => Number(result.run.stdout.match(new RegExp(`^${key} = (\\d+)`, 'm'))?.[1]);
  assert(result.buffer + reserved + fixed + number('innodb_log_buffer_size') + number('key_buffer_size') + result.connections * 8 <= budget);
  assert(budget < 16384 / 2, 'MySQL must not budget against all host or parent RAM');
});
test('connection capacity does not become a low-core CPU concurrency limit', () => {
  assert.equal(generate(16384, 2).connections, generate(16384, 8).connections);
});
test('high-memory hosts retain the bounded 800 connection ceiling', () => {
  assert.equal(generate(65536, 64).connections, 800);
});
test('4/8/16 GiB hosts explicitly lower capacity within their memory plan', () => {
  const limits = [4096, 8192, 16384].map(memory => {
    const result = generate(memory, 64);
    assert(result.connections >= 10 && result.connections < 500);
    assert.match(result.run.stderr, /内存预算.*低于推荐.*500/);
    return result.connections;
  });
  assert(limits[0] < limits[1] && limits[1] < limits[2]);
});
test('a tighter shared resource pool takes priority over physical host RAM', () => {
  const result = generate(65536, 64, 4096);
  assert(result.buffer < 4096);
  assert(result.connections < 500);
});

test('new managed MySQL assigns two client pools and management headroom within the server maximum', () => {
  const source = readFileSync(installer, 'utf8').replaceAll('\r\n', '\n');
  const functions = ['repair_encode_connection_value', 'calculate_mysql_client_pool_plan', 'configure_mysql_admin_connection']
    .map(name => source.match(new RegExp(`^${name}\\(\\) \\{[\\s\\S]*?^\\}`, 'm'))?.[0]);
  assert(functions.every(Boolean));
  for (const memory of [3622, 4096, 8192, 15322, 16384, 65536]) {
    const generated = generate(memory, 8);
    const max = Number(generated.run.stdout.match(/ClientPoolMax=(\d+)/)?.[1]);
    const pools = Number(generated.run.stdout.match(/ClientPoolCount=(\d+)/)?.[1]);
    const reserve = Number(generated.run.stdout.match(/ServerConnectionReserve=(\d+)/)?.[1]);
    assert.equal(pools, 2); assert(max >= 1 && max <= 100);
    assert(reserve >= 4 && reserve >= Math.ceil(generated.connections / 5));
    assert(max * pools + reserve <= generated.connections);
    const run = spawnSync(bash, ['-s'], {cwd: root, encoding: 'utf8', windowsHide: true, timeout: bashTimeoutMs,
      input: [...functions, `DATABASE_TYPE=MySql DATABASE_SERVICE_MODE=managed DATABASE_USER=root`,
        `DATABASE_PASSWORD=fixture DATABASE_NAME=fixture DATABASE_CONTAINER_NAME=mysql DATABASE_INTERNAL_PORT=3306`,
        `MICROI_MYSQL_SERVER_MAX_CONNECTIONS=${generated.connections}`, 'configure_mysql_admin_connection',
        'printf "%s\\n" "$OS_CLIENT_DB_CONN"'].join('\n')});
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, new RegExp(`Max Pool Size=${max};Min Pool Size=0;`));
  }
});

test('managed connection generation rejects missing capacity, while external and repair policies stay unchanged', () => {
  const source = readFileSync(installer, 'utf8').replaceAll('\r\n', '\n');
  const functions = ['repair_encode_connection_value', 'calculate_mysql_client_pool_plan', 'configure_mysql_admin_connection']
    .map(name => source.match(new RegExp(`^${name}\\(\\) \\{[\\s\\S]*?^\\}`, 'm'))?.[0]);
  for (const mode of ['managed', 'external']) {
    const run = spawnSync(bash, ['-s'], {cwd: root, encoding: 'utf8', windowsHide: true, timeout: bashTimeoutMs,
      input: ['set -e', ...functions, `DATABASE_TYPE=MySql DATABASE_SERVICE_MODE=${mode} DATABASE_USER=root`,
        `DATABASE_PASSWORD=fixture DATABASE_NAME=fixture DATABASE_CONTAINER_NAME=mysql DATABASE_INTERNAL_PORT=3306`,
        'MICROI_MYSQL_SERVER_MAX_CONNECTIONS=', 'MYSQL_EXTERNAL_CONNECTION_HOST=external DATABASE_PORT=3306',
        'configure_mysql_admin_connection', 'printf "%s\\n" "$OS_CLIENT_DB_CONN"'].join('\n')});
    if (mode === 'managed') { assert.notEqual(run.status, 0); assert.match(run.stderr, /缺少已规划/); }
    else { assert.equal(run.status, 0, run.stderr); assert.match(run.stdout, /Max Pool Size=500;/); }
  }
  const repair = source.match(/^repair_build_installer_db_connection\(\) \{[\s\S]*?^\}/m)?.[0];
  assert.match(repair, /Max Pool Size=500/);
  assert.doesNotMatch(repair, /calculate_mysql_client_pool_plan/);
});
test('safe durability and installer version contract remain intact', () => {
  const result = generate(16384, 8);
  assert.match(result.run.stdout, /^innodb_flush_log_at_trx_commit = 1$/m);
  assert.match(result.run.stdout, /^sync_binlog = 1$/m);
  const source = readFileSync(installer, 'utf8');
  const header = source.match(/^# 版本：(v\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})$/m)?.[1];
  assert(header); assert.equal(source.match(/^SCRIPT_VERSION="([^"]+)"$/m)?.[1], header);
});
