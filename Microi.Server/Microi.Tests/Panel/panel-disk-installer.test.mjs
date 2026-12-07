import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const source = path.join(root, 'Microi.Server/Microi.Panel/HostMaintenance');
const bash = process.platform === 'win32'
    ? ['D:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/bin/bash.exe'].find(fs.existsSync)
    : 'bash';
const read = file => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

for (const name of ['install-microi.sh', 'install-microi-panel.sh']) {
    test(`${name} embeds the native activation installer and valid Bash`, () => {
        const text = read(path.join(root, '数据库、案例、文档、资料', name));
        const match = text.match(/<<'MICROI_DISK_GUARD_INSTALL_SOURCE'[^\n]*\n([\s\S]*?)\nMICROI_DISK_GUARD_INSTALL_SOURCE\n/);
        assert.ok(match);
        assert.equal(`${match[1]}\n`, read(path.join(source, 'install.sh')));
        assert.doesNotMatch(text, /MICROI_DISK_GUARD_PYTHON|python-runtime.tar.gz|MICROI_DISK_GUARD_DAEMON_SOURCE/);
        const result = spawnSync(bash, ['-n'], { input: text, encoding: 'utf8', windowsHide: true });
        assert.equal(result.status, 0, result.stderr);
    });
}

test('guarded installer passes one command and deduplicates protection at the host coordinator', () => {
    const input = read(path.join(source, 'installer-functions.sh'));
    const implementation = input.match(/^microi_disk_run\(\) \{[\s\S]*?^\}/m)?.[0];
    assert.ok(implementation);
    const prefix = `set -e
cat() { [ "$1" = /proc/sys/kernel/random/uuid ] && printf fixture-uuid || command cat "$@"; }
microi_disk_guard_active() { return 0; }
microi_disk_guard_migrate_active() { return 0; }
microi_disk_guard_connect() { MICROI_DISK_GUARD_BINARY=record_guarded; }
record_guarded() { printf '%s\\n' "$@"; }
API_IMAGE=api:v1
CLIENT_IMAGE=web:v1
`;
    const normal = spawnSync(bash, ['-s'], { input: `${prefix}${implementation}\nmicroi_disk_run docker compose -f /owned/compose.yml up -d\n`, encoding: 'utf8', windowsHide: true });
    assert.equal(normal.status, 0, normal.stderr);
    assert.match(normal.stdout, /--images\n\["api:v1","web:v1"\]/);
    assert.match(normal.stdout, /--required-bytes\n2147483648\n--\ndocker\ncompose\n-f\n\/owned\/compose.yml\nup\n-d/);
    const invalid = spawnSync(bash, ['-s'], { input: `${prefix}${implementation}\nAPI_IMAGE='"invalid' microi_disk_run docker pull fixture\n`, encoding: 'utf8', windowsHide: true });
    assert.notEqual(invalid.status, 0);
    assert.equal(invalid.stdout, '');
});

test('read-only Docker operations keep the native maintenance service untouched', () => {
    const implementation = read(path.join(source, 'installer-functions.sh')).match(/^microi_disk_run\(\) \{[\s\S]*?^\}/m)[0];
    const prefix = 'set -e\nmicroi_disk_guard_connect() { echo UNEXPECTED >&2; return 99; }\ndocker() { printf "%s\\n" "$*"; }\n';
    const result = spawnSync(bash, ['-s'], { input: `${prefix}${implementation}\nmicroi_disk_run docker compose config --quiet\n`, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'compose config --quiet');
    assert.doesNotMatch(result.stderr, /UNEXPECTED/);
});

test('the root unit gates activation on the new binary and retains the original service on a failed readback', () => {
    const installer = read(path.join(source, 'install.sh'));
    assert.match(installer, /\$binary" check-idle\nchanged=1/);
    assert.match(installer, /cmp -s "\$unit" "\$stage\/new\.service"[\s\S]*?systemctl stop "\$service"[\s\S]*?before\.service/);
    assert.match(installer, /"\$binary" ready --expect-sha256 "\$release_hash"/);
    assert.match(installer, /ExecStart=\$binary serve/);
    assert.match(installer, /RestrictAddressFamilies=AF_UNIX/);
    assert.match(installer, /ReadWriteDirectories=\/run\/microi-disk-guard \/var\/lib\/microi-disk-guard/);
    assert.doesNotMatch(installer, /ExecStart=.*python|(?:rm|mv) [^\n]*maintenance\.sqlite3/);
});
