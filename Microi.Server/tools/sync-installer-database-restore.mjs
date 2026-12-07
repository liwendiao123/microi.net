import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const sourceRoot = new URL('../../数据库、案例、文档、资料/', import.meta.url);
const source = readFileSync(new URL('installer-database-functions.sh', sourceRoot), 'utf8').replace(/\r\n/g, '\n').trimEnd();
const start = '# MICROI_DATABASE_RESTORE_GENERATED_BEGIN';
const end = '# MICROI_DATABASE_RESTORE_GENERATED_END';
const check = process.argv.includes('--check');
const installers = [
    { url: new URL('install-microi.sh', sourceRoot), brand: 'Microi' },
    { url: new URL('../../microi.cswork/install-microi.sh', import.meta.url), brand: 'CSWork' },
];

for (const { url, brand } of installers) {
    if (!existsSync(url) && brand === 'CSWork') continue;
    const original = readFileSync(url, 'utf8').replace(/\r\n/g, '\n');
    const currentStart = original.indexOf(start);
    const currentEnd = original.indexOf(end);
    const begin = currentStart >= 0 ? currentStart : original.indexOf('# 校验数据库 ZIP：');
    const after = currentEnd >= 0 ? currentEnd + end.length : original.indexOf('\ndetect_physical_cpu_cores()');
    assert.ok(begin >= 0 && after > begin, `Missing restore block in ${fileURLToPath(url)}`);
    const brandedSource = source.replace(/Microi([：:])/g, `${brand}$1`);
    const next = `${original.slice(0, begin)}${start}\n${brandedSource}\n${end}${original.slice(after)}`;
    if (check) assert.equal(original, next, `Installer database restore functions are stale in ${fileURLToPath(url)}`);
    else writeFileSync(url, next);
}
