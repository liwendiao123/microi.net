const listeners = new Set();
let pending = false;

export function subscribeFrameworkAppearanceCommit(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function notifyFrameworkAppearanceCommit() {
    if (pending) return;
    pending = true;
    // 一次外观设置可能同时应用配色、材质、密度和边角。只在这一批写入完成后读取快照。
    queueMicrotask(() => {
        pending = false;
        for (const listener of listeners) listener();
    });
}
