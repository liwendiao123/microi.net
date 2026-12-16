export const FRAMEWORK_FUNCTIONS = Object.freeze([
    'Chat', 'BackgroundTasks', 'Search', 'Language', 'Theme', 'AI', 'Bluetooth', 'SystemStyle', 'FullScreen',
    'FrameworkStatusTop', 'FrameworkStatusSidebar', 'AiData', 'AiImage', 'AiVideo', 'AiMusic', 'AiBuilder',
    'AiModels', 'AiStore', 'AiShortcuts', 'AiVoiceInput', 'AiReadAloud', 'AiWebSearch'
]);

export function assistantFeatureVisible(config, key) {
    return !normalizeHiddenFrameworkFunctions(config?.HideFrameworkFunctions).includes('Ai' + key);
}

export function normalizeHiddenFrameworkFunctions(value) {
    let items = value;
    if (typeof value === 'string') {
        try { items = JSON.parse(value); }
        catch { items = value.split(/[,;，]/); }
    }
    if (!Array.isArray(items)) return [];
    const keys = new Map(FRAMEWORK_FUNCTIONS.map(key => [key.toLowerCase(), key]));
    return [...new Set(items.map(item => keys.get(String(item?.Key ?? item?.Value ?? item).trim().toLowerCase())).filter(Boolean))];
}

export function isFrameworkStatusHidden(config, placement) {
    return normalizeHiddenFrameworkFunctions(config?.HideFrameworkFunctions).includes(placement === 'sidebar' ? 'FrameworkStatusSidebar' : 'FrameworkStatusTop');
}
