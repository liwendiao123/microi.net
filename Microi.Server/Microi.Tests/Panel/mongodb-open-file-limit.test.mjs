import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../../../', import.meta.url);
const read = relativePath => readFileSync(new URL(relativePath, root), 'utf8').replaceAll('\r\n', '\n');
const installer = read('数据库、案例、文档、资料/install-microi.sh');
const offline = read('数据库、案例、文档、资料/install-microi-offline.sh');
const guide = read('microi.doc/docs/doc/getting-started/docker-run.md');
const bash = process.platform === 'win32'
    ? ['D:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/bin/bash.exe'].find(existsSync)
    : 'bash';

test('MongoDB receives an explicit file limit in the online, offline and documented Compose paths', () => {
    const step = installer.match(/MONGO_DIR=.*?\n(?<script>[\s\S]+?)\necho '.*MongoDB 部署完成/m)?.groups.script;
    assert.ok(step);
    assert.match(step, /^MONGO_NOFILE_LIMIT=64000$/m);
    assert.match(step, /^  microi-install-mongodb:\n[\s\S]*?^    ulimits:\n      nofile:\n        soft: \$\{MONGO_NOFILE_LIMIT\}\n        hard: \$\{MONGO_NOFILE_LIMIT\}$/m);
    assert.match(step, /^compose_up "\$\{MONGO_DIR\}"\nverify_mongodb_open_file_limit microi-install-mongodb "\$\{MONGO_NOFILE_LIMIT\}"$/m);
    assert.match(offline, /bash "\$ROOT\/install-microi\.sh"/);
    assert.match(guide, /^  microi-mongodb:\n[\s\S]*?^    ulimits:\n      nofile:\n        soft: 64000\n        hard: 64000$/m);
});

test('MongoDB installation detects omitted, reduced or ineffective open-file limits', () => {
    const verify = installer.match(/^verify_mongodb_open_file_limit\(\) \{[\s\S]*?^\}/m)?.[0];
    assert.ok(verify);
    assert.ok(bash, 'Git Bash is required by the installer regressions on Windows');
    const fixture = `docker() {
    case "$1" in
        inspect)
            [ "$2" = fixture-mongo ] || return 91
            [ -n "$FIXTURE_LIMIT" ] || return 92
            printf '%s\\n' "$FIXTURE_LIMIT"
            ;;
        exec)
            [ "$2" = fixture-mongo ] && [ "$3" = cat ] && [ "$4" = /proc/1/limits ] || return 93
            [ "$FIXTURE_ACTUAL" != unavailable ] || return 94
            printf 'Limit Soft Limit Hard Limit Units\\nMax open files %s files\\n' "$FIXTURE_ACTUAL"
            ;;
        *) return 95 ;;
    esac
}
`;
    for (const item of [
        { configured: '64000 64000', actual: '64000 64000', expected: 0 },
        { configured: '90000 100000', actual: '90000 100000', expected: 0 },
        { configured: '64000 64000', actual: '64000 unlimited', expected: 0 },
        { configured: '', actual: '1024 524288', expected: 1 },
        { configured: 'unknown unknown', actual: '64000 64000', expected: 1 },
        { configured: '1024 524288', actual: '1024 524288', expected: 1 },
        { configured: '64000 64000', actual: '1024 64000', expected: 1 },
        { configured: '64000 64000', actual: 'unavailable', expected: 1 },
    ]) {
        const regression = spawnSync(bash, ['-s'], {
            input: fixture + verify + '\nverify_mongodb_open_file_limit fixture-mongo 64000\n',
            encoding: 'utf8',
            windowsHide: true,
            env: { ...process.env, FIXTURE_LIMIT: item.configured, FIXTURE_ACTUAL: item.actual },
        });
        assert.equal(regression.status, item.expected, `${JSON.stringify(item)} ${regression.stdout} ${regression.stderr}`);
    }
});
