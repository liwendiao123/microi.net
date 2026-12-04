export function runV8ButtonVisibilityCode(code, context) {
    if (code == null || String(code).trim() === "") {
        return undefined;
    }
    var runner = new Function("V8", "row", "btn", "self", "v8", "_", String(code));
    return runner.call(context.self || null, context.V8, context.row, context.btn, context.self, context.v8, context._);
}

export async function runV8ButtonVisibilityCodeAsync(code, context) {
    if (code == null || String(code).trim() === "") {
        return undefined;
    }
    var runner = new Function("V8", "row", "btn", "self", "v8", "_", "return (async function() {\n" + String(code) + "\n}).call(this);");
    return await runner.call(context.self || null, context.V8, context.row, context.btn, context.self, context.v8, context._);
}

export function resolveV8ButtonVisibility(V8, returnValue, defaultValue = null) {
    if (returnValue === false || (V8 && V8.Result === false)) {
        return false;
    }
    if (returnValue === true || (V8 && V8.Result === true)) {
        return true;
    }
    return defaultValue;
}

export function canShowMenuButton({ user, menuId, buttonId, menuLimits, visible, viewOnly = false }) {
    // 业务状态可以隐藏已授权按钮，显隐脚本返回 true 仍需通过菜单角色授权。
    if (visible === false) return false;
    if (user?._IsAdmin === true) return true;
    if (viewOnly) return false;
    if (!menuId || !buttonId) return visible !== false;

    const id = String(menuId).toLowerCase();
    const limits = menuLimits ?? (user?._RoleLimits || []).filter(item =>
        item && String(item.FkId || "").toLowerCase() === id && (!item.Type || item.Type === "Menu"));
    const buttonKey = String(buttonId).toLowerCase();
    return limits.some(item => {
        if (item?.Type && item.Type !== "Menu") return false;
        let permissions = item?.Permission;
        if (typeof permissions === "string") {
            try { permissions = JSON.parse(permissions); }
            catch { return false; }
        }
        return Array.isArray(permissions)
            && permissions.some(value => typeof value === "string" && value.toLowerCase() === buttonKey);
    });
}
