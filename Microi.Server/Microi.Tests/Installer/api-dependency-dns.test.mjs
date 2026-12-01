import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const root = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const source = readFileSync(resolve(root, '数据库、案例、文档、资料/install-microi.sh'), 'utf8').replaceAll('\r\n', '\n');
const bash = process.platform === 'win32'
  ? ['D:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/bin/bash.exe'].find(existsSync)
  : 'bash';

function runCase(extra = '') {
  assert.ok(bash, 'Bash is required');
  const fn = source.match(/^ensure_api_dependency_resolution\(\) \{[\s\S]*?^\}/m)?.[0];
  assert.ok(fn, 'The installer must check DNS inside the actual API container');
  const parent = resolve(root, '.tmp');
  mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(resolve(parent, 'api-dns-test-'));
  try {
    return spawnSync(bash, ['-s'], {
      encoding: 'utf8', windowsHide: true,
      env: { ...process.env, MICROI_DNS_TEST_DIR: directory },
      input: `set -eu
TEST_DIR=$(cygpath -u "$MICROI_DNS_TEST_DIR" 2>/dev/null || printf '%s' "$MICROI_DNS_TEST_DIR")
compose_file="$TEST_DIR/docker-compose.yml"
printf 'services:\n  microi-install-api:\n    image: fixture/api\n' > "$compose_file"
MODE=managed; BROKEN=microi-install-mysql80; BAD_IP=0; MISSING_TOOL=0; NEVER_RECOVERS=0; FAIL_CONFIG=0; FAIL_RECREATE=0; EXEC_FAILURE=0; CHANGE_IP=0; REPEAT=0
DB_CONNECTION='Data Source=microi-install-mysql80;Database=iTdos;Password=DoNotPrintMe;Port=3306;'
sleep(){ :; }
repair_read_container_environment_value(){
  case "$2" in OsClientDbConn) printf '%s' "$DB_CONNECTION";; esac
}
docker(){
  printf '%s\n' "$*" >> "$TEST_DIR/commands"
  if [ "$1" = inspect ]; then
    case "$*" in
      *com.microi.database.mode*) printf '%s\n' "$MODE";;
      *'NetworkSettings.Networks "microi"'*)
        case "$2" in
          microi-install-api) printf 'yes\n';;
          microi-install-mysql80)
            if [ "$BAD_IP" = 1 ]; then printf '127.0.0.1;touch unsafe\n'
            elif [ "$CHANGE_IP" = 1 ] && [ -f "$TEST_DIR/inspected" ]; then printf '172.21.0.9\n'
            else printf '172.21.0.2\n'; touch "$TEST_DIR/inspected"; fi;;
          microi-install-redis) printf '172.21.0.3\n';;
          microi-install-mongodb) printf '172.21.0.4\n';;
          *) return 99;;
        esac;;
      *) return 99;;
    esac
  elif [ "$1" = exec ]; then
    if [ "$3" = node ]; then [ "\${TCP_FAILURE:-0}" = 0 ]; return; fi
    [ "$MISSING_TOOL" != 1 ] || return 127
    [ "$EXEC_FAILURE" != 1 ] || return 1
    local host="\${@: -1}" ip
    if [ "$host" = "$BROKEN" ] && { [ ! -f "$TEST_DIR/recreated" ] || [ "$NEVER_RECOVERS" = 1 ]; }; then return 2; fi
    case "$host" in microi-install-mysql80) ip=172.21.0.2;; microi-install-redis) ip=172.21.0.3;; microi-install-mongodb) ip=172.21.0.4;; *) return 99;; esac
    printf '%s STREAM %s\n' "$ip" "$host"
  else return 99; fi
}
microi_compose(){
  printf 'compose %s\n' "$*" >> "$TEST_DIR/commands"
  if [ "\${@: -1}" = config ]; then
    [ "$FAIL_CONFIG" != 1 ] || return 1
    cat "$compose_file"
    local previous='' arg
    for arg in "$@"; do
      if [ "$previous" = -f ] && [ "$arg" != "$compose_file" ]; then cat "$arg"; fi
      previous="$arg"
    done
  else
    [ "$FAIL_RECREATE" != 1 ] || return 1
    touch "$TEST_DIR/recreated"
  fi
}
${fn}
${extra}
if ensure_api_dependency_resolution "$compose_file" fixture-project; then status=0; else status=$?; fi
if [ "$status" = 0 ] && [ "$REPEAT" = 1 ]; then
  if ensure_api_dependency_resolution "$compose_file" fixture-project; then status=0; else status=$?; fi
fi
cat "$TEST_DIR/commands"
cat "$compose_file"
if find "$TEST_DIR" -maxdepth 1 -name '.api-dns-*' | read -r _; then echo TEMP_LEAK; fi
exit "$status"
`,
    });
  } finally {
    // 每个用例独占一个目录，失败也回收，不能留下包含编排或凭据的夹具。
    rmSync(directory, { recursive: true });
  }
}

test('healthy API DNS does not rewrite Compose or recreate containers', () => {
  const result = runCase('BROKEN=none');
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.doesNotMatch(result.stdout, /compose |extra_hosts|TEMP_LEAK|DoNotPrintMe/);
  assert.match(result.stdout, /exec microi-install-api/);
});

test('API-only DNS failure persists inspected addresses and recreates only API', () => {
  const result = runCase();
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /microi-install-mysql80: "172\.21\.0\.2"/);
  assert.match(result.stdout, /up -d --no-deps --force-recreate --pull never microi-install-api/);
  assert.doesNotMatch(result.stdout, /docker (run|rm|restart)|TEMP_LEAK|DoNotPrintMe/);
});

test('resolved MongoDB with a closed port fails acceptance without rewriting Compose', () => {
  const result = runCase('BROKEN=none; TCP_FAILURE=1');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /TCP 27017/);
  assert.equal((result.stdout.match(/exec microi-install-api node -e/g) || []).length, 3);
  assert.doesNotMatch(result.stdout, /compose |extra_hosts|DoNotPrintMe/);
});

test('repair verifies MongoDB TCP after correcting DNS', () => {
  const result = runCase('BROKEN=microi-install-mongodb; TCP_FAILURE=1');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /TCP 27017/);
  assert.match(result.stdout, /microi-install-mongodb: "172\.21\.0\.4"/);
  assert.equal((result.stdout.match(/up -d/g) || []).length, 1);
});

test('external database host is never pinned or inspected', () => {
  const result = runCase('MODE=external; BROKEN=none');
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.doesNotMatch(result.stdout, /inspect microi-install-mysql80|extra_hosts|DoNotPrintMe/);
});

test('container-like text inside a quoted password cannot select a different database', () => {
  const result = runCase(`DB_CONNECTION='Data Source=microi-install-mysql80;Password="DoNotPrintMe;Server=microi-install-mysql57;";Port=3306;'`);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.doesNotMatch(result.stdout, /inspect microi-install-mysql57|DoNotPrintMe/);
});

test('invalid Docker address fails before Compose mutation', () => {
  const result = runCase('BAD_IP=1');
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /compose |extra_hosts|TEMP_LEAK|DoNotPrintMe/);
});

test('missing resolver tool is diagnosed without guessing a DNS failure', () => {
  const result = runCase('MISSING_TOOL=1');
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /getent/);
  assert.doesNotMatch(result.stdout, /compose |extra_hosts|TEMP_LEAK|DoNotPrintMe/);
});

test('Compose validation failure preserves the original configuration', () => {
  const result = runCase('FAIL_CONFIG=1');
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /extra_hosts|TEMP_LEAK|DoNotPrintMe|up -d/);
});

test('Docker exec failure cannot be treated as a missing DNS record', () => {
  const result = runCase('EXEC_FAILURE=1');
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /compose |extra_hosts|TEMP_LEAK|DoNotPrintMe/);
});

test('container address drift stops before replacing the application configuration', () => {
  const result = runCase('CHANGE_IP=1');
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /地址已变化/);
  assert.doesNotMatch(result.stdout, /up -d|^\s+extra_hosts:|TEMP_LEAK|DoNotPrintMe/m);
});

test('repeating successful repair does not recreate the API twice', () => {
  const result = runCase('REPEAT=1');
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal((result.stdout.match(/up -d/g) || []).length, 1);
  assert.doesNotMatch(result.stdout, /TEMP_LEAK|DoNotPrintMe/);
});

test('failed DNS readback restores original Compose and reports failure', () => {
  const result = runCase('NEVER_RECOVERS=1');
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /恢复/);
  assert.doesNotMatch(result.stdout, /^\s+extra_hosts:|TEMP_LEAK|DoNotPrintMe/m);
});

test('API recreation failure restores configuration and remains a failure', () => {
  const result = runCase('FAIL_RECREATE=1');
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /恢复/);
  assert.doesNotMatch(result.stdout, /^\s+extra_hosts:|TEMP_LEAK|DoNotPrintMe/m);
});

test('fresh install and app repair use the same API DNS gate before HTTP acceptance', () => {
  assert.ok(/ensure_api_dependency_resolution "\$\{selected_file\}" "\$\{project_name\}"/.test(source));
  assert.ok(/ensure_api_dependency_resolution "\$\{APP_DIR\}\/docker-compose\.yml"/.test(source));
});
