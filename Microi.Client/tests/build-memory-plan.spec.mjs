import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as memory from '../scripts/build-memory-plan.mjs';

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('32 GiB modern stage uses the complete measured process tree once and retains 1 GiB', () => {
    const plan = memory.calculateBuildMemoryPlan({
        totalMemory: 32 * GB, heapLimitMb: 6144, processTreePeakMb: 5632
    });
    assert.equal(plan.systemSafetyMemory, GB);
    assert.equal(plan.phaseBudgetMemory, 5.5 * GB);
    assert.equal(plan.requiredStartMemory, 6.5 * GB);
});

test('large hosts retain the actual pause reserve; small and unknown stages stay conservative', () => {
    const large = memory.calculateBuildMemoryPlan({
        totalMemory: 64 * GB, heapLimitMb: 6144, processTreePeakMb: 5632
    });
    assert.ok(Math.abs(large.systemSafetyMemory / GB - 1.92) < 1e-10);
    assert.ok(Math.abs(large.requiredStartMemory / GB - 7.42) < 1e-10);
    const small = memory.calculateBuildMemoryPlan({ totalMemory: 4 * GB, heapLimitMb: 1024 });
    assert.equal(small.systemSafetyMemory, 1.5 * GB);
    assert.equal(small.phaseBudgetMemory, (1024 + 768) * MB);
    const unknown = memory.calculateBuildMemoryPlan({ totalMemory: 32 * GB, heapLimitMb: 6144 });
    assert.ok(Math.abs(unknown.phaseBudgetMemory / GB - 7.2) < 1e-10);
    for (const [heap, expected] of [[1536, 3.25], [2048, 3.75]]) {
        const stage = memory.calculateBuildMemoryPlan({ totalMemory: 32 * GB, heapLimitMb: heap });
        assert.equal(stage.requiredStartMemory, expected * GB);
    }
    for (const invalid of [0, -1, NaN, Infinity]) {
        assert.throws(() => memory.calculateBuildMemoryPlan({ totalMemory: invalid, heapLimitMb: 6144 }));
        assert.throws(() => memory.calculateBuildMemoryPlan({ totalMemory: 32 * GB, heapLimitMb: invalid }));
        assert.throws(() => memory.calculateBuildMemoryPlan({ totalMemory: 32 * GB, heapLimitMb: 6144, processTreePeakMb: invalid }));
    }
});

test('97% pauses at the boundary; only five consecutive samples at or below 95% resume', () => {
    const pressure = (usageRatio, paused = false, stableSamples = 0) =>
        memory.evaluateBuildMemoryPressure({ usageRatio, paused, stableSamples });
    assert.equal(pressure(0.969999).shouldPause, false);
    assert.equal(pressure(0.97).shouldPause, true);
    assert.equal(pressure(1).shouldPause, true);
    assert.equal(pressure(NaN).shouldPause, true, 'unreadable memory cannot disable the guard');
    let stableSamples = 0;
    for (let sample = 1; sample <= 4; sample += 1) {
        const state = pressure(0.95, true, stableSamples);
        assert.equal(state.shouldResume, false);
        stableSamples = state.stableSamples;
    }
    assert.equal(pressure(0.950001, true, stableSamples).stableSamples, 0);
    assert.equal(pressure(NaN, true, stableSamples).stableSamples, 0);
    assert.equal(pressure(0.95, true, stableSamples).shouldResume, true);
    stableSamples = 0;
    for (const usage of [0.94, 0.95, 0.94, 0.95, 0.94]) {
        const state = pressure(usage, true, stableSamples);
        stableSamples = state.stableSamples;
        assert.equal(state.shouldResume, stableSamples === 5);
    }
});

function preflight({ freeGiB, totalGiB = 32, heapMb }) {
    const guardUrl = pathToFileURL(path.join(projectDir, 'scripts', 'build-with-memory-guard.mjs')).href;
    const env = { ...process.env };
    delete env.MICROI_BUILD_SKIP_MEMORY_WAIT;
    delete env.MICROI_BUILD_HEAP_MB;
    if (heapMb !== undefined) env.MICROI_BUILD_HEAP_MB = String(heapMb);
    return spawnSync(process.execPath, ['--input-type=module', '-e', `
        import os from 'node:os';
        process.stdout._handle?.setBlocking(true);
        process.stderr._handle?.setBlocking(true);
        os.totalmem = () => ${totalGiB} * 1024 ** 3;
        os.freemem = () => ${freeGiB} * 1024 ** 3;
        Object.defineProperty(process, 'platform', { value: 'linux' });
        process.argv = [process.execPath, 'build-with-memory-guard.mjs', '--preflight-only'];
        await import(${JSON.stringify(guardUrl)});
    `], { cwd: projectDir, encoding: 'utf8', env, timeout: 10000 });
}

test('actual guard preflight accepts 6.5 GiB exactly and refuses below it without spawning builds', () => {
    const accepted = preflight({ freeGiB: 6.5 });
    assert.equal(accepted.status, 0, accepted.stderr || accepted.stdout);
    assert.match(accepted.stdout, /堆上限 6144 MB/);
    assert.match(accepted.stdout, /现代 Vite 6\.5 GB/);
    assert.match(accepted.stdout, /达到 97%.*降至 95%.*稳定 5 秒/);
    assert.match(accepted.stdout, /预检通过.*未启动构建/);
    assert.doesNotMatch(accepted.stdout, /已通过.*跳过/);
    const refused = preflight({ freeGiB: 6.5 - 1 / GB });
    assert.equal(refused.status, 2, refused.stderr || refused.stdout);
    const small = preflight({ totalGiB: 4, freeGiB: 3.25 });
    assert.equal(small.status, 0, small.stderr || small.stdout);
    assert.match(small.stdout, /堆上限 1024 MB/);
    assert.match(small.stdout, /现代 Vite 3\.3 GB/);
    const custom = preflight({ freeGiB: 6.5, heapMb: 7168 });
    assert.equal(custom.status, 2, custom.stderr || custom.stdout);
    assert.match(custom.stdout, /堆上限 7168 MB/);
});
