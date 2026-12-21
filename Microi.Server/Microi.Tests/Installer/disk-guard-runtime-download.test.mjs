import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const bash = process.platform === 'win32'
    ? ['D:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/bin/bash.exe'].find(existsSync)
    : 'bash';
const installer = readFileSync(new URL('../../../数据库、案例、文档、资料/install-microi.sh', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const template = installer.match(/^# MICROI_DISK_GUARD_GENERATED_BEGIN\n([\s\S]*?)^# MICROI_DISK_GUARD_GENERATED_END/m)?.[1];
assert.ok(template);
assert.ok(bash);

const fixture = `
set -e
${template}
findmnt() { if [[ "$SITUATION" == readonly ]]; then echo ro; else echo rw; fi; }
df() {
  if [[ "$1" == -Pi ]]; then
    used=10
    if [[ "$SITUATION" == inodes ]]; then used=95; fi
    printf 'Filesystem Inodes IUsed IFree IUse%% Mounted on\\n/dev/test 100 %s 90 %s%% /tmp\\n' "$used" "$used"
    return
  fi
  available=20971520
  if [[ "$SITUATION" == full ]]; then available=1048576; fi
  printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n/dev/test 31457280 10485760 %s 33%% /tmp\\n' "$available"
}
docker() {
  if [[ "$1" == info ]]; then printf '/tmp\\n'; return; fi
  printf 'executed %s\\n' "$*"
}
microi_disk_guard_active() { [[ "$SITUATION" == broken-service ]]; }
microi_disk_guard_migrate_active() { return 0; }
microi_disk_guard_connect() { return 1; }
microi_install_disk_guard() { echo 'unexpected installation'; return 99; }
curl() { echo 'unexpected download'; return 99; }
if [[ "$SITUATION" == explicit ]]; then MICROI_DISK_GUARD_REQUIRED=1; fi
microi_disk_run docker pull official/test
`;

function run(situation) {
    const result = spawnSync(bash, ['-s'], { input: fixture, encoding: 'utf8', timeout: 15000, env: { ...process.env, SITUATION: situation } });
    assert.ifError(result.error);
    assert.doesNotMatch(result.stdout, /unexpected/);
    return result;
}

test('the core installer validates the Docker disk and runs a pull without host Python', () => {
    const result = run('normal');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /executed pull official\/test/u);
});

test('insufficient space, exhausted inodes and read-only mounts block Docker writes', () => {
    for (const situation of ['full', 'inodes', 'readonly']) {
        const result = run(situation);
        assert.equal(result.status, 1, result.stderr);
        assert.doesNotMatch(result.stdout, /executed/u);
        assert.match(result.stderr, /不足|保护阈值|只读/u);
    }
});

test('installed active and explicitly required guards cannot silently fall back', () => {
    for (const situation of ['broken-service', 'explicit']) {
        const result = run(situation);
        assert.equal(result.status, 1, result.stderr);
        assert.doesNotMatch(result.stdout, /executed/u);
        assert.match(result.stderr, /维护未就绪/u);
    }
});

test('ready verifies the release digest even after nested permission checks in strict Bash', () => {
    const result = spawnSync(bash, ['-s'], { input: `
set -eu
work=$(mktemp -d)
trap 'rm -f -- "$binary"; rmdir -- "$(dirname "$binary")" "$work/releases" "$work"' EXIT
digest=$(printf 'a%.0s' {1..64})
binary="$work/releases/$digest/microi-disk-guard"
mkdir -p "$(dirname "$binary")"
printf '%s\\n' '#!/usr/bin/env bash' '[[ "$*" == "ready --expect-sha256 $digest" ]]' > "$binary"
chmod +x "$binary"
export digest
${template.replaceAll('/opt/microi-disk-guard', '$work')}
readlink() { printf '%s\\n' "$work/releases/$digest/microi-disk-guard"; }
stat() { if [[ "$2" == '%u:%a' ]]; then echo '0:700'; else echo "0 \${modeBits:-700}"; fi; }
microi_disk_guard_connect
[[ "$MICROI_DISK_GUARD_BINARY" == "$binary" ]]
modeBits=777
if microi_disk_guard_connect; then exit 3; fi
`, encoding: 'utf8', timeout: 15000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
});
