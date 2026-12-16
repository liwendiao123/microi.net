import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync, readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const installer = resolve(root, '数据库、案例、文档、资料/install-microi.sh');
const bash = process.platform === 'win32'
  ? ['D:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/bin/bash.exe'].find(existsSync) : 'bash';
assert(bash);
const bashTimeoutMs = process.platform === 'win32' ? 60_000 : 10_000;
function plan(memory, extra = {}) {
  const run = spawnSync(bash, [installer.replaceAll('\\', '/')], {cwd: root, encoding: 'utf8',
    windowsHide: true, timeout: bashTimeoutMs, env: {...process.env,
      MICROI_INSTALL_RESOURCE_PLAN_ONLY: '1', MICROI_HOST_MEMORY_MB_OVERRIDE: String(memory),
      MICROI_HOST_LOGICAL_CPUS_OVERRIDE: '4', ...extra}});
  // 子进程超时不是安装器按预期拒绝。先保留进程错误，再核对资源计划与退出码。
  assert.ifError(run.error);
  const values = Object.fromEntries(run.stdout.trim().split(/\r?\n/).map(line => line.split('=')));
  return {run, values, number: key => Number(values[key])};
}

test('all managed service caps fit the parent and reserve host memory at every supported size', () => {
  for (const memory of [3622, 4096, 7680, 8192, 15322, 16384, 32768, 131072]) {
    const p = plan(memory);
    assert.equal(p.run.status, 0, p.run.stderr);
    const budget = p.number('MICROI_DOCKER_MEMORY_BUDGET_MB');
    const reserve = p.number('HOST_MEMORY_RESERVE_MB');
    assert(reserve >= Math.floor(memory / 8) && reserve >= 1024);
    assert.equal(budget + reserve, memory);
    assert(p.number('MICROI_CORE_MEMORY_TOTAL_MB') <= budget);
    if (p.values.OPTIONAL_MODELS_BUDGET_ALLOWED === '1') {
      assert(p.number('MICROI_CORE_MEMORY_TOTAL_MB') + p.number('MICROI_MODEL_MEMORY_TOTAL_MB') <= budget);
    }
    assert(p.number('MICROI_API_MEMORY_LIMIT_MB') >= 1024);
    assert(p.number('MICROI_DATABASE_MEMORY_LIMIT_MB') >= 512);
    assert(p.number('MICROI_REDIS_MAXMEMORY_MB') * 2 <= p.number('MICROI_REDIS_MEMORY_LIMIT_MB'));
    assert.equal(p.values.OTHER_RESOURCE_POLICY, 'bounded');
  }
});

test('OCR takes three quarters of detected CPUs and only the remaining memory up to 8 GiB', () => {
  for (const [cores, quota, threads] of [[1, 0.75, 1], [2, 1.5, 1], [4, 3, 3], [8, 6, 6], [32, 24, 8]]) {
    const p = plan(131072, {MICROI_HOST_LOGICAL_CPUS_OVERRIDE: String(cores)});
    assert.equal(p.run.status, 0, p.run.stderr);
    assert.equal(p.number('MICROI_OCR_CPUS'), quota);
    assert.equal(p.number('MICROI_OCR_THREADS'), threads);
    assert.equal(p.number('MICROI_OCR_MEMORY_LIMIT_MB'), 8192);
    assert.equal(p.number('MICROI_MODEL_MEMORY_TOTAL_MB'), 9216);
  }
  const shared = plan(32768);
  const capacity = shared.number('MICROI_DOCKER_MEMORY_BUDGET_MB') - shared.number('MICROI_CORE_MEMORY_TOTAL_MB') - 1024;
  assert.equal(shared.number('MICROI_OCR_MEMORY_LIMIT_MB'), Math.floor(capacity / 128) * 128);
});

test('standalone OCR Compose uses the target engine capacity and rejects invalid budgets', () => {
  const folder = resolve(root, 'Microi.Server/Microi.OCR/deploy/paddlex');
  const source = readFileSync(resolve(folder, 'ocr-compose.sh'), 'utf8').replaceAll('\r\n', '\n');
  const probe = (cores, gib, overrides = {}) => spawnSync(bash, ['-s'], {
    cwd: folder, encoding: 'utf8', windowsHide: true, timeout: bashTimeoutMs,
    env: {...process.env, OCR_CPU_PERCENT:'', MICROI_OCR_CPUS:'', MICROI_OCR_MEMORY:'', MICROI_OCR_THREADS:'', ...overrides},
    // Bash 函数模拟 docker info。exec 在最后一步替换为函数调用，以回读传入 Compose 的预算。
    input: [
      'docker() {',
      '  if [ "$1" = info ]; then echo "' + cores + ' ' + gib * 1073741824 + '"; return; fi',
      '  echo "$MICROI_OCR_CPUS $MICROI_OCR_THREADS $MICROI_OCR_MEMORY $MICROI_OCR_DET_EDGE"',
      '}',
      source.replace('exec docker compose', 'docker compose')
    ].join('\n')
  });
  for (const [cores, gib, expected] of [[1, 4, '0.75 1 2048m 1440'], [4, 8, '3.00 3 4096m 1792'],
    [8, 16, '6.00 6 8192m 2432'], [32, 128, '24.00 8 8192m 2432']]) {
    const result = probe(cores, gib);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), expected);
  }
  assert.equal(probe(8, 32, {OCR_CPU_PERCENT:'60', MICROI_OCR_MEMORY:'4g'}).stdout.trim(), '4.80 4 4096m 1792');
  assert.equal(probe(4, 16, {MICROI_OCR_CPUS:'24', MICROI_OCR_MEMORY:'32g'}).stdout.trim(), '3.00 3 8192m 2432');
  for (const result of [probe(4, 2), probe(8, 8, {OCR_CPU_PERCENT:'100'}), probe(0, 8)]) {
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
  }
});

test('insufficient hosts fail before creating resources; optional models cannot overbook core budgets', () => {
  assert.notEqual(plan(2048).run.status, 0);
  assert.equal(plan(4096).values.OPTIONAL_MODELS_BUDGET_ALLOWED, '0');
  assert.equal(plan(8192).values.OPTIONAL_MODELS_BUDGET_ALLOWED, '0');
  assert.equal(plan(16384).values.OPTIONAL_MODELS_BUDGET_ALLOWED, '0');
  assert.equal(plan(32768).values.OPTIONAL_MODELS_BUDGET_ALLOWED, '1');
});

test('external database and MinIO do not consume local managed allocations', () => {
  const full = plan(16384);
  const external = plan(16384, {DATABASE_SERVICE_MODE: 'external', MINIO_SERVICE_MODE: 'external'});
  assert.equal(external.run.status, 0, external.run.stderr);
  assert.equal(external.number('MICROI_DATABASE_MEMORY_LIMIT_MB'), 0);
  assert.equal(external.number('MICROI_MINIO_MEMORY_LIMIT_MB'), 0);
  assert(external.number('MICROI_CORE_MEMORY_TOTAL_MB') < full.number('MICROI_CORE_MEMORY_TOTAL_MB'));
});

test('resource audit only reads names and whitelisted limits, never secrets or mutations', () => {
  const source = readFileSync(installer, 'utf8');
  const audit = source.match(/audit_existing_resource_limits\(\) \{([\s\S]*?)\n\}/)?.[1];
  assert(audit, 'readonly upgrade audit must exist');
  assert.match(audit, /HostConfig.Memory/);
  assert.match(audit, /Memory=0/);
  assert.doesNotMatch(audit, /docker (?:stop|update|restart|rm|compose)|\.Config\.Env|systemctl (?:set-property|restart)/);
  assert.match(source, /\[ "\$\{1:-\}" = '--resource-audit' \]/);
});

test('resource audit exposes legacy and co-located containers and missing host swap', () => {
  const source = readFileSync(installer, 'utf8').replaceAll('\r\n', '\n');
  const audit = source.match(/^audit_existing_resource_limits\(\) \{[\s\S]*?^\}/m)?.[0];
  assert(audit);
  const run = spawnSync(bash, ['-s'], {cwd: root, encoding: 'utf8', windowsHide: true, timeout: bashTimeoutMs,
    input: [
      `awk() { command awk "$1" <<'MEMINFO'
MemTotal:       31922832 kB
MemAvailable:     646232 kB
SwapTotal:             0 kB
MEMINFO
}`,
      `docker() {
  case "$1:$2" in
    ps:-a) printf '%s\\n' microi-install-api microi-api mysql8.0 reports-worker ;;
    inspect:microi-install-api) echo '1073741824|1073741824|microi.slice|false|running|0' ;;
    inspect:microi-api|inspect:mysql8.0) echo '0|0||false|running|0' ;;
    inspect:reports-worker) echo '0|0||true|exited|0' ;;
    *) return 99 ;;
  esac
}`,
      audit,
      'audit_existing_resource_limits'
    ].join('\n')});
  assert.equal(run.status, 0, run.stderr);
  for (const name of ['microi-install-api', 'microi-api', 'mysql8.0', 'reports-worker']) {
    assert(run.stdout.includes(`  ${name} MemoryBytes`), run.stdout);
  }
  assert.match(run.stdout, /reports-worker .*true\|exited/);
  assert.match(run.stdout, /SwapTotal=\s*0 kB/);
  assert.match(run.stdout, /MemAvailable=\s*646232 kB/);
});

test('resource audit reports the live cgroup v2 leaf and its shared ancestor limits once', () => {
  const source = readFileSync(installer, 'utf8').replaceAll('\r\n', '\n');
  const diagnostic = source.match(/^audit_cgroup_v2_ancestors\(\) \{[\s\S]*?^\}/m)?.[0];
  const audit = source.match(/^audit_existing_resource_limits\(\) \{[\s\S]*?^\}/m)?.[0];
  assert(diagnostic, 'resource audit must inspect actual cgroup ancestry');
  assert(audit);
  const run = spawnSync(bash, ['-s'], {cwd: root, encoding: 'utf8', windowsHide: true, timeout: bashTimeoutMs,
    input: [
      `docker() {
  case "$1:$2" in
    ps:-a) printf '%s\\n' main-api main-db stopped-api ;;
    inspect:main-api) echo '0|0|configured.slice|false|running|101' ;;
    inspect:main-db) echo '10737418240|10737418240|configured.slice|false|running|102' ;;
    inspect:stopped-api) echo '0|0||false|exited|0' ;;
    *) return 99 ;;
  esac
}`,
      `fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT
mkdir -p "$fixture/proc/101" "$fixture/proc/102" "$fixture/cg/microi.slice/prod.slice/api.scope" "$fixture/cg/microi.slice/prod.slice/mysql.scope"
: > "$fixture/cg/cgroup.controllers"
printf '%s\\n' '0::/microi.slice/prod.slice/api.scope' > "$fixture/proc/101/cgroup"
printf '%s\\n' '0::/microi.slice/prod.slice/mysql.scope' > "$fixture/proc/102/cgroup"
printf '%s\\n' '15032400000' > "$fixture/cg/microi.slice/prod.slice/memory.current"
printf '%s\\n' '15032385536' > "$fixture/cg/microi.slice/prod.slice/memory.high"
printf '%s\\n' '17179869184' > "$fixture/cg/microi.slice/prod.slice/memory.max"
printf '%s\\n' 'max' > "$fixture/cg/microi.slice/prod.slice/api.scope/memory.max"
printf '%s\\n' '10737418240' > "$fixture/cg/microi.slice/prod.slice/mysql.scope/memory.max"
printf '%s\\n' '30064771072' > "$fixture/cg/microi.slice/memory.max"
printf '%s\\n' 'high 4321' 'max 12' 'oom 1' 'oom_kill 1' > "$fixture/cg/microi.slice/prod.slice/memory.events.local"
printf '%s\\n' 'anon 14200000000' 'file 200000000' 'workingset_refault_file 24300' 'pgscan_direct 72300' > "$fixture/cg/microi.slice/prod.slice/memory.stat"
printf '%s\\n' 'some avg10=10.50 avg60=2.00 avg300=0.33 total=12523241' 'full avg10=8.50 avg60=1.00 avg300=0.11 total=512323' > "$fixture/cg/microi.slice/prod.slice/io.pressure"
printf '%s\\n' '250000 100000' > "$fixture/cg/microi.slice/prod.slice/cpu.max"
printf '%s\\n' 'nr_periods 126' 'nr_throttled 9' 'throttled_usec 3300' > "$fixture/cg/microi.slice/prod.slice/cpu.stat"`,
      diagnostic, audit,
      'audit_existing_resource_limits "$fixture/cg" "$fixture/proc"'
    ].join('\n')
  });

  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, '');
  assert.match(run.stdout, /main-api ActualCgroup=\/microi\.slice\/prod\.slice\/api\.scope/);
  assert.match(run.stdout, /main-db ActualCgroup=\/microi\.slice\/prod\.slice\/mysql\.scope/);
  assert.doesNotMatch(run.stdout, /stopped-api ActualCgroup=/);
  assert.equal(run.stdout.match(/Cgroup=\/microi\.slice\/prod\.slice MemoryCurrentBytes=/g)?.length, 1);
  assert.match(run.stdout, /Cgroup=\/microi\.slice\/prod\.slice MemoryCurrentBytes=15032400000 MemoryHighBytes=15032385536 MemoryMaxBytes=17179869184/);
  assert.match(run.stdout, /workingset_refault_file=24300 pgscan_direct=72300/);
  assert.match(run.stdout, /high=4321 max=12 oom=1 oom_kill=1/);
  assert.match(run.stdout, /CpuMax=250000 100000/);
  assert.match(run.stdout, /IoPressureFull=avg10=8\.50 avg60=1\.00 avg300=0\.11 total=512323/);
});

test('real Compose templates expand every core and model leaf cap and contain no missing parent', () => {
  const source = readFileSync(installer, 'utf8').replaceAll('\r\n', '\n');
  const templates = [...source.matchAll(/cat > "[^\n]*\/docker-compose\.yml" <<EOF\n([\s\S]*?)\nEOF/g)]
    .map(match => match[1]).filter(value => /mem_limit:/.test(value));
  assert.equal(templates.length, 10, 'four databases, Redis, MongoDB, MinIO, OCR, translate and combined API/Web');
  const p = plan(16384);
  const run = spawnSync(bash, ['-s'], {cwd: root, encoding: 'utf8', windowsHide: true, timeout: bashTimeoutMs,
    env: {...process.env, ...p.values, MICROI_DOCKER_CGROUP_PARENT: 'microi.slice'},
    input: templates.map(value => `cat <<EOF\n${value}\nEOF`).join('\n')});
  assert.equal(run.status, 0, run.stderr);
  const caps = [...run.stdout.matchAll(/mem_limit: (\d+)m\n\s+memswap_limit: (\d+)m/g)];
  assert.equal(caps.length, 11, 'combined app has two independently bounded services');
  for (const cap of caps) { assert(Number(cap[1]) > 0); assert.equal(cap[1], cap[2]); }
  assert.equal((run.stdout.match(/cgroup_parent: "microi.slice"/g) || []).length, caps.length);
  assert.match(run.stdout, /--wiredTigerCacheSizeGB/);
});

test('actual verification rejects unlimited/mismatched leaves and accepts the declared cap', () => {
  const source = readFileSync(installer, 'utf8').replaceAll('\r\n', '\n');
  const verify = source.match(/^verify_container_shared_resource_pool\(\) \{[\s\S]*?^\}/m)?.[0];
  assert(verify);
  for (const [memory, swap, success] of [[0, 0, false], [1073741824, 2147483648, false], [1073741824, 1073741824, true]]) {
    const run = spawnSync(bash, ['-s'], {cwd: root, encoding: 'utf8', windowsHide: true, timeout: bashTimeoutMs,
      input: [`MICROI_API_MEMORY_LIMIT_MB=1024`, `MICROI_DOCKER_CGROUP_PARENT=microi.slice`,
        `docker() { echo 'microi.slice|${memory}|${swap}'; }`, verify,
        'verify_container_shared_resource_pool microi-install-api'].join('\n')});
    assert.equal(run.status === 0, success, run.stdout + run.stderr);
  }
});

test('legacy install detection exits before model shutdown, swap preparation and parent replacement', () => {
  const source = readFileSync(installer, 'utf8').replaceAll('\r\n', '\n');
  const main = source.slice(source.indexOf('\nensure_docker_daemon\n'));
  const guard = main.indexOf('\n# === 检查已有容器/编排 ===');
  assert(guard > 0);
  assert.doesNotMatch(main.slice(0, guard), /^enforce_optional_model_memory_guard$|^prepare_low_memory_swap$/m);
  assert.match(main.slice(guard), /audit_existing_resource_limits \|\| true[\s\S]*?\n  exit 1\nfi\n[\s\S]*?calculate_microi_resource_plan\nenforce_optional_model_memory_guard/);
});
