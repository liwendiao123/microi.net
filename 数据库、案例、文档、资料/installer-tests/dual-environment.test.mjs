import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const installer = fileURLToPath(new URL('../install-microi.sh', import.meta.url));
const git = process.platform === 'win32'
  ? execFileSync('where.exe', ['git'], { encoding: 'utf8' }).trim().split(/\r?\n/)[0]
  : '';
const bash = process.env.MICROI_TEST_BASH || (git ? path.resolve(path.dirname(git), '../bin/bash.exe') : 'bash');
if (git) assert.ok(existsSync(bash), 'Git Bash must be installed for Windows installer verification');

function run(body, functions = []) {
  const script = `set -euo pipefail
source_file="$1"
load_function() {
  local name="$1" source
  source=$(awk -v head="$name() {" -v subshell="$name() (" '($0==head || $0==subshell){found=1} found{print} found && (/^}$/ || /^\\)$/){exit}' "$source_file")
  [ -n "$source" ] || { echo "Missing function: $name" >&2; exit 1; }
  eval "$source"
}
${functions.map(name => `load_function ${name}`).join('\n')}
${body}`;
  return execFileSync(bash, ['-s', '--', installer.replaceAll('\\', '/')],
    { input: script, encoding: 'utf8', timeout: 15000 });
}

test('single environment remains default; dual mode isolates identity and uses formal web image', () => {
  run(`OS_CLIENT=example
configure_install_environments
[ "$INSTALL_DUAL_ENVIRONMENT" = 0 ]
configure_install_environments 2
[ "$DEV_OS_CLIENT" = example_dev ]
[[ "$CLIENT_IMAGE" == */microi-client:latest ]]
OS_CLIENT=$(printf '%047d' 0)
if configure_install_environments 2; then exit 1; fi
if configure_install_environments 0; then exit 1; fi`, ['configure_install_environments']);
});

test('unsupported dual database and custom archives fail before deployment', () => {
  run(`INSTALL_DUAL_ENVIRONMENT=1 SQL_SOURCE_MODE=official DATABASE_CHOICE=1
validate_dual_environment_preflight
DATABASE_CHOICE=3
validate_dual_environment_preflight
DATABASE_CHOICE=6
validate_dual_environment_preflight
DATABASE_CHOICE=5
if validate_dual_environment_preflight; then exit 1; fi
DATABASE_CHOICE=1 SQL_SOURCE_MODE=custom
if validate_dual_environment_preflight; then exit 1; fi
SQL_SOURCE_MODE=official MICROI_OFFLINE_ROOT=/offline
if validate_dual_environment_preflight; then exit 1; fi`, ['validate_dual_environment_preflight']);
});

test('development compose contains only two application containers and ten API bootstrap values', () => {
  const output = run(`DEV_API_IMAGE=fixture/api-dev DEV_CLIENT_IMAGE=fixture/web-dev
APP_API_SERVICE_NETWORK='    networks: [microi]' APP_API_EXTRA_HOSTS=''
COMPOSE_SERVICE_NETWORK='    networks: [microi]' APP_COMPOSE_EXTERNAL_NETWORKS='networks: {microi: {external: true}}'
MICROI_DOCKER_CGROUP_PARENT=fixture MICROI_API_MEMORY_LIMIT_MB=1024 MICROI_WEB_MEMORY_LIMIT_MB=64
DEV_API_PORT=61701 DEV_MQTT_PORT=61702 DEV_TCP_INGRESS_PORT=61703 DEV_VUE_PORT=61700 ACCESS_IP=203.0.113.2
DEV_OS_CLIENT=example_dev RUNTIME_OS_CLIENT_TYPE=Product RUNTIME_OS_CLIENT_NETWORK=Internal DATABASE_TYPE=MySql
DEV_DB_CONN_ENV_ENTRY='"OsClientDbConn=Database=example_dev;"' REDIS_PASSWORD=fixture MONGO_ROOT_PASSWORD=fixture
emit_development_app_compose`, ['emit_development_app_compose']);
  assert.match(output, /OsClient=example_dev/);
  assert.match(output, /Database=example_dev/);
  assert.match(output, /ApiBase=http:\/\/203\.0\.113\.2:61701/);
  assert.equal((output.match(/container_name:/g) || []).length, 2);
  const apiEnvironment = output.split('    environment:')[1].split('    volumes:')[0];
  assert.equal((apiEnvironment.match(/^\s+- /gm) || []).length, 10);
  assert.doesNotMatch(output, /container_name: microi-install-(database|redis|mongodb|minio)\s/);
});

test('trial key SQL uses fixed official endpoint and rejects injected values', () => {
  const key = 'sk-microi-trial-' + 'a'.repeat(64);
  const output = run(`DATABASE_CHOICE=1
generate_uuid() { printf 'fixture-id'; }
emit_ai_trial_config_sql '${key}'
if emit_ai_trial_config_sql "malicious'value"; then exit 1; fi`, ['emit_ai_trial_config_sql']);
  assert.match(output, /https:\/\/api\.microi\.net\/v1/);
  assert.match(output, /INSERT INTO `mic_ai`/);
  assert.match(output, /FROM DUAL WHERE NOT EXISTS/);
  assert.match(output, /MICROI_AI_TRIAL_CONFIGURED/);
});

test('development restore targets its own database and a creation race stops before importing', () => {
  const output = run(`INSTALL_DUAL_ENVIRONMENT=1 DATABASE_CHOICE=1 OS_CLIENT=example DEV_OS_CLIENT=example_dev DATABASE_NAME=example
PAUSE_SCHEDULE_SQL=pause PAUSE_SCHEDULE_VERIFY_SQL=verify RACE=0
generate_random_auth_secret() { printf 'fixture-authentication-secret-32-bytes'; }
run_mysql_client() {
  case "\${*: -1}" in
    SELECT*) printf 'MICROI_DEV_DATABASE_ABSENT\\n' ;;
    CREATE*) [ "$RACE" = 0 ] || return 1 ;;
  esac
}
database_exec_sql() { printf 'MICROI_SCHEDULES_PAUSED\\n'; }
restore_database_sql() { printf 'RESTORED:%s:%s\\n' "$DATABASE_NAME" "$OS_CLIENT"; }
normalize_postgresql_bit_storage() { return 0; }
ensure_runtime_main_tenant() { [ "$OS_CLIENT" = example_dev ]; }
enable_mqtt_for_official_install() { [ "$OS_CLIENT" = example_dev ]; }
initialize_development_database
[ "$DATABASE_NAME" = example ]
RACE=1
if initialize_development_database; then exit 1; fi`, ['initialize_development_database']);
  assert.equal((output.match(/RESTORED:/g) || []).length, 1);
  assert.match(output, /RESTORED:example_dev:example_dev/);
  assert.doesNotMatch(output, /RESTORED:example:example/);
});

test('the complete installer remains valid Bash', () => {
  execFileSync(bash, ['-n', installer], { timeout: 15000 });
});

test('development shares only successfully configured optional services and escapes their secrets', () => {
  const output = run(`DATABASE_CHOICE=1 DATABASE_TYPE=MySql DEV_OS_CLIENT=example_dev DEV_API_PORT=61701
RUNTIME_OS_CLIENT_TYPE=Product RUNTIME_OS_CLIENT_NETWORK=Internal ACCESS_IP=203.0.113.2
MINIO_ACCESS_KEY_SQL=fixture MINIO_SECRET_KEY_SQL=fixture MINIO_INTERNAL_ENDPOINT_SQL=minio:9000
MINIO_INTERNET_ENDPOINT_SQL=minio:9000 MINIO_PUBLIC_SSL_FLAG=0 MINIO_PRIVATE_SSL_FLAG=0
MINIO_PRIVATE_BUCKET_SQL=private MINIO_PUBLIC_BUCKET_SQL=public MINIO_REGION_SQL=''
SYS_CONFIG_FILE_SERVER=http://minio:9000/public
OCR_SAAS_CONFIG_READY=1 OCR_SERVICE_ENDPOINT=http://microi-install-ocr:8080/ocr
TRANSLATE_SAAS_CONFIG_READY=1 TRANSLATE_SERVICE_URL=http://microi-install-libretranslate:5000
LIBRETRANSLATE_API_KEY="fixture'key"
development_runtime_config_sql`, ['sql_escape_runtime_literal', 'development_runtime_config_sql']);
  assert.match(output, /`OcrEndpoint`='http:\/\/microi-install-ocr:8080\/ocr'/);
  assert.match(output, /`TranslateApiKey`='fixture''key'/);
  assert.match(output, /`OsClient`='example_dev'/);
  assert.match(output, /`ApiBase`='http:\/\/203\.0\.113\.2:61701'/);
});
