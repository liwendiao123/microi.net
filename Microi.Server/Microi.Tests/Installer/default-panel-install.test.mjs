import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const installer = readFileSync(resolve(root, '数据库、案例、文档、资料/install-microi.sh'), 'utf8').replaceAll('\r\n', '\n');
const bash = process.platform === 'win32'
    ? ['D:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/bin/bash.exe'].find(existsSync)
    : 'bash';
const functions = installer.slice(installer.indexOf('microi_panel_check_readiness()'), installer.indexOf('# MICROI_DISK_GUARD_GENERATED_BEGIN'));

function run(script, overrides = {}) {
    assert.ok(bash, 'Bash is required to exercise installer behavior');
    const result = spawnSync(bash, ['-s'], {
        encoding: 'utf8',
        env: { ...process.env, MICROI_OFFLINE_ROOT: '', PANEL_IDS: '', OPS_IDS: '', LEGACY_ID: '', EXEC_STATUS: '0', ...overrides },
        input: `${functions}
docker() {
  case "$*" in
    'ps -aq --filter label=io.microi.panel.controller=true') printf '%s\\n' "$PANEL_IDS";;
    'ps -aq --filter label=io.microi.ops.controller=true') printf '%s\\n' "$OPS_IDS";;
    'ps -aq --filter name=^/microi-ops$') printf '%s\\n' "$LEGACY_ID";;
    'exec '*' dotnet Microi.Panel.dll --ready-check') return "$EXEC_STATUS";;
    *) printf 'unexpected operation: %s\\n' "$*" >&2; return 88;;
  esac
}
microi_install_online_panel() { printf 'online install\\n'; }
microi_offline_install_panel() { printf 'offline install\\n'; }
${script}
`
    });
    assert.ifError(result.error);
    return result;
}

test('reuse works for containers carrying both generations of labels', () => {
    const result = run('microi_install_ops', { PANEL_IDS: 'abcdef012345', OPS_IDS: 'abcdef012345' });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /online install|offline install/);
});

test('retains a legacy controller but reports an unready or stopped panel', () => {
    const result = run('microi_install_ops', { LEGACY_ID: 'abcdef012345', EXEC_STATUS: '1' });
    assert.equal(result.status, 1, result.stderr);
    assert.doesNotMatch(result.stdout, /online install|offline install/);
});

test('multiple controllers and missing controllers cannot be reported ready', () => {
    assert.equal(run('microi_panel_check_readiness', { PANEL_IDS: 'abcdef012345\n123456abcdef' }).status, 1);
    assert.equal(run('microi_panel_check_readiness').status, 1);
});

test('default installation verifies fixed script identity and requires readiness', () => {
    assert.match(installer, /panel_url='https:\/\/file\.microi\.net\/[^'\n]+'/);
    assert.match(installer, /panel_sha='[a-f0-9]{64}'/);
    assert.match(installer, /sha256sum -c - \|\| return 1/);
    assert.match(installer, /if microi_install_ops; then[\s\S]*?record_optional_component_failure 'Microi.Panel'/);
    assert.equal(run('microi_install_ops', { MICROI_OFFLINE_ROOT: '/offline' }).status, 1);
});
