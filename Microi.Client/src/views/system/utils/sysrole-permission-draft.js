// One form can host Menu/Mcp/Table in separate global Tabs. Only the owner of
// a branch may replace that branch; a late load/flush must preserve its peers.
const drafts = new WeakMap();
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

function parse(value) {
    try {
        const result = typeof value === "string" ? JSON.parse(value || "{}") : value;
        return result && typeof result === "object" && !Array.isArray(result) ? clone(result) : {};
    } catch { return {}; }
}

function state(form) {
    const roleId = String(form?.Id || "");
    const serialized = typeof form.RolePermissionDetails === "string"
        ? form.RolePermissionDetails : JSON.stringify(form.RolePermissionDetails || {});
    let current = drafts.get(form);
    if (!current || current.roleId !== roleId || current.serialized !== serialized) {
        current = { roleId, serialized, value: parse(form.RolePermissionDetails) };
        drafts.set(form, current);
    }
    return current;
}

export function readRolePermissionBranch(form, branch) {
    return clone(state(form).value[branch]);
}

export function mergeRolePermissionBranches(form, expectedRoleId, branches, initialize = false) {
    if (String(form?.Id || "") !== String(expectedRoleId || "")) return null;
    const current = state(form);
    for (const branch of ["Menu", "Table", "Mcp"]) {
        if (!Object.prototype.hasOwnProperty.call(branches, branch) || branches[branch] === undefined) continue;
        if (initialize && Object.prototype.hasOwnProperty.call(current.value, branch)) continue;
        current.value[branch] = clone(branches[branch]);
    }
    const value = JSON.stringify(current.value);
    current.serialized = value;
    form.RolePermissionDetails = value;
    return value;
}
