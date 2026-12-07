import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const bash = process.platform === 'win32'
    ? ['D:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/bin/bash.exe'].find(existsSync)
    : 'bash';
const template = readFileSync(new URL('../../Microi.Panel/HostMaintenance/installer-functions.sh', import.meta.url), 'utf8');
const download = template.slice(template.indexOf('microi_download_disk_guard_runtime()'), template.indexOf('\nmicroi_install_disk_guard()'));
assert.ok(bash && download.includes('--continue-at -'));

const fixture = `
set -e
scratch=$(mktemp -d)
trap 'rm -- "$scratch/archive" "$scratch/trace"; rmdir -- "$scratch"' EXIT
archive="$scratch/archive"
trace="$scratch/trace"
touch "$trace" "$archive"
sleep() { :; }
curl() {
  local src="\${!#}" size
  size=$(wc -c < "$archive")
  [[ "$*" == *'--continue-at -'* ]] || return 99
  printf '%s %s\\n' "\${src%%/itdos/*}" "$size" >> "$trace"
  if [[ "$SITUATION" == resume && "$size" == 0 ]]; then printf a >> "$archive"; return 28; fi
  if [[ "$SITUATION" == bad && "$src" == *file.microi.net* ]]; then printf abd > "$archive"; return 0; fi
  if [[ "$SITUATION" == failed ]]; then return 22; fi
  if [[ "$size" == 0 ]]; then printf abc > "$archive"; else printf bc >> "$archive"; fi
}
${download.replace('17c4978a36c496dc53c08899ef8dad1ad2734f6325f08d6033a1e66419e0af26', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad').replace('size=30574046', 'size=3')}
status=0
microi_download_disk_guard_runtime "$archive" || status=$?
printf 'result=%s\\n' "$status"
cat "$trace"
`;

function run(situation) {
    const result = spawnSync(bash, ['-s'], { input: fixture, encoding: 'utf8', timeout: 15000, env: { ...process.env, SITUATION: situation } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
}

test('slow transfer resumes from the previous byte on the verified CDN', () => {
    assert.match(run('resume'), /result=0[\s\S]*https:\/\/file\.microi\.net 0\nhttps:\/\/file\.microi\.net 1/u);
});

test('corrupt CDN object is discarded before using the upstream mirror', () => {
    assert.match(run('bad'), /result=0[\s\S]*https:\/\/file\.microi\.net 0\nhttps:\/\/github\.com\/[^\n]+ 0/u);
});

test('errors from both sources return a failure without claiming readiness', () => {
    assert.match(run('failed'), /result=1/u);
});
