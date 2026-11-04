const GB = 1024 ** 3;
const MB = 1024 ** 2;

export const buildMemoryGuardPolicy = Object.freeze({
    pauseMemoryUsageRatio: 0.97,
    resumeMemoryUsageRatio: 0.95,
    resumeStableSampleCount: 5
});

export function calculateBuildMemoryPlan({
    totalMemory,
    heapLimitMb,
    processTreePeakMb,
    pauseMemoryUsageRatio = buildMemoryGuardPolicy.pauseMemoryUsageRatio
}) {
    if (!Number.isFinite(totalMemory) || totalMemory <= 0) {
        throw new TypeError('totalMemory 必须是正数。');
    }
    if (!Number.isFinite(heapLimitMb) || heapLimitMb <= 0) {
        throw new TypeError('heapLimitMb 必须是正数。');
    }
    if (processTreePeakMb !== undefined &&
        (!Number.isFinite(processTreePeakMb) || processTreePeakMb <= 0)) {
        throw new TypeError('processTreePeakMb 必须是正数。');
    }

    const criticalFreeMemory = totalMemory * (1 - pauseMemoryUsageRatio);
    // 常规主机保留至少 1 GiB，并覆盖暂停水位；不足 8 GiB 的主机继续保留更保守的 1.5 GiB。
    const systemSafetyMemory = Math.max(totalMemory < 8 * GB ? 1.5 * GB : GB, criticalFreeMemory);
    const nativeOverheadMemory = Math.max(
        768 * MB,
        Math.min(1.5 * GB, heapLimitMb * MB * 0.2)
    );
    // 有实测进程树峰值时，它已包含 Node 堆、原生内存和子进程，不重复叠加；
    // 尚无实测数据的阶段才用“堆上限 + 有界原生开销”作为保守回退。
    const phaseBudgetMemory = processTreePeakMb === undefined
        ? heapLimitMb * MB + nativeOverheadMemory
        : processTreePeakMb * MB;
    const requiredStartMemory = systemSafetyMemory + phaseBudgetMemory;

    return {
        criticalFreeMemory,
        systemSafetyMemory,
        nativeOverheadMemory,
        phaseBudgetMemory,
        requiredStartMemory
    };
}

export function evaluateBuildMemoryPressure({ usageRatio, paused, stableSamples = 0 }) {
    // 内存探针失效按高占用处理，不能因此恢复已暂停的构建。
    const knownUsage = Number.isFinite(usageRatio) && usageRatio >= 0 && usageRatio <= 1;
    const nextStableSamples = paused && knownUsage && usageRatio <= buildMemoryGuardPolicy.resumeMemoryUsageRatio
        ? stableSamples + 1 : 0;
    return {
        shouldPause: !paused && (!knownUsage || usageRatio >= buildMemoryGuardPolicy.pauseMemoryUsageRatio),
        shouldResume: paused && nextStableSamples >= buildMemoryGuardPolicy.resumeStableSampleCount,
        stableSamples: nextStableSamples
    };
}
