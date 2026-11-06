export const MENU_CHILD_EXPAND_MODE = Object.freeze({
    DOWN: "Down",
    RIGHT: "Right"
});

const DOWN_MODE_ALIASES = new Set([
    "down",
    "vertical",
    "向下展开"
]);

/**
 * Unconfigured menus open to the right; an explicit downward choice is retained.
 */
export function normalizeMenuChildExpandMode(value) {
    const normalized = String(value ?? "").trim().toLowerCase();
    return DOWN_MODE_ALIASES.has(normalized)
        ? MENU_CHILD_EXPAND_MODE.DOWN
        : MENU_CHILD_EXPAND_MODE.RIGHT;
}

export function isRightMenuChildExpandMode(value) {
    return normalizeMenuChildExpandMode(value) === MENU_CHILD_EXPAND_MODE.RIGHT;
}
