export function matchesSearchFieldArea(field, area) {
    if (!field || field.Hide === true) return false;
    const displayArea = String(field.DisplayType ?? "").trim() || "In";
    return !area || displayArea === area;
}
