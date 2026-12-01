export const formDescriptionAppearanceKey = Symbol("formDescriptionAppearance");

export function normalizeLayoutDescriptionMode(value, fallback = "inline") {
    const mode = typeof value === "string" ? value.trim().toLowerCase() : "";
    return mode === "tooltip" || mode === "inline" ? mode : fallback;
}
