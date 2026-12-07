import assert from 'node:assert/strict';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { guanceReleasePlan, guanceWebEntry, verifyGuanceWebSmoke } from '../../tools/release-guance.mjs';
import { verifyArtifact } from '../../tools/release-artifact.mjs';
import { cleanupReleaseScratch, createReleaseScratch } from '../../tools/release-scratch.mjs';

const root = await realpath(fileURLToPath(new URL('../../../', import.meta.url)));

test('观测云发布从合并源码读取统一版本，镜像计划只包含版本和 latest 标签', async () => {
    const plan = await guanceReleasePlan(root);
    assert.match(plan.version, /^\d+\.\d+\.\d+$/);
    const targets = [plan.api, plan.web].flatMap(row => row.split('|')[3].split(','));
    assert.deepEqual(targets, [
        'microi-api-guance:{version}', 'microi-api-guance:{latest}',
        'microi-web-guance:{version}', 'microi-web-guance:{latest}',
    ]);
});

test('观测云镜像修订保留平台统一版本，并在下一次合入新版本时失效', async t => {
    const fixture = createReleaseScratch(tmpdir());
    t.after(() => cleanupReleaseScratch(fixture));
    await mkdir(path.join(fixture, 'Microi.Server/Microi.net.Api'), { recursive: true });
    await mkdir(path.join(fixture, 'Microi.Client'));
    const versionFile = path.join(fixture, 'Microi.Server/Directory.Build.props');
    const clientFile = path.join(fixture, 'Microi.Client/package.json');
    const revisionFile = path.join(fixture, 'Microi.Server/Microi.net.Api/guance-image-release.json');
    await writeFile(versionFile, '<MicroiNetVersion>9.5.2</MicroiNetVersion>');
    await writeFile(clientFile, '{"version":"9.5.2"}');
    assert.equal((await guanceReleasePlan(fixture)).imageVersion, '9.5.2');
    await writeFile(revisionFile, '{"platformVersion":"9.5.2","imageRevision":1}');
    assert.equal((await guanceReleasePlan(fixture)).imageVersion, '9.5.2-guance.1');
    await writeFile(versionFile, '<MicroiNetVersion>9.5.4</MicroiNetVersion>');
    await writeFile(clientFile, '{"version":"9.5.4"}');
    assert.equal((await guanceReleasePlan(fixture)).imageVersion, '9.5.4');
    await writeFile(revisionFile, '{"platformVersion":"9.5.2","imageRevision":0}');
    await assert.rejects(guanceReleasePlan(fixture), /修订号无效/);
});

test('观测云 Web 冒烟必须命中实际产物，且回执不能作为普通平台门禁证据', () => {
    const entry = guanceWebEntry('<script type="module" crossorigin src="/static/js/index-DO-7jAX3.js"></script>');
    assert.equal(entry, '/static/js/index-DO-7jAX3.js');
    assert.equal(guanceWebEntry('<script src="./assets/index-123.js" type="module"></script>'), '/assets/index-123.js');
    assert.equal(guanceWebEntry('<script type="module" src="//other.example/static/js/index.js"></script>'), '');
    const files = { 'dist/index.html': 'a'.repeat(64), [`dist${entry}`]: 'b'.repeat(64) };
    const smoke = { schema: 1, passed: true, indexSha256: files['dist/index.html'],
        entry, entrySha256: files[`dist${entry}`] };
    const candidate = { scope: 'Guance', files: {} };
    const receipt = { schema: 1, gate: 'Guance', candidate, testsExecuted: false, files, smoke };
    assert.doesNotThrow(() => verifyArtifact(receipt, candidate, files, 'client', 'Guance'));
    assert.throws(() => verifyArtifact(receipt, candidate, files, 'client', 'PlatformRelease'), /policy/);
    assert.throws(() => verifyArtifact({ ...receipt, testsExecuted: true }, candidate, files, 'client', 'Guance'), /provenance/);
    assert.throws(() => verifyArtifact({ ...receipt, smoke: null }, candidate, files, 'client', 'Guance'), /冒烟/);
    assert.throws(() => verifyGuanceWebSmoke({ ...smoke, entry: '/assets/other.js' }, files), /冒烟/);
});
