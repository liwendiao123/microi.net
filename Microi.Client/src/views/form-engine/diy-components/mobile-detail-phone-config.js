export function addMobileDetailPhoneBinding(schema, scene = "MobileDetail") {
    if (!["MobileDetail", "MobileCard"].includes(scene)) throw new Error("不支持的电话组合场景");
    // 仅用户点添加时创建扩展，打开设计器不能写入空配置或改动已有 Detail/Edit 视图。
    if (!schema[scene] || typeof schema[scene] !== "object" || Array.isArray(schema[scene])) schema[scene] = {};
    if (!Array.isArray(schema[scene].PhoneBindings)) schema[scene].PhoneBindings = [];
    schema[scene].PhoneBindings.push({ PersonField: "", PhoneField: "", Enabled: true, ShowNumber: true, EnableDial: true, HidePhoneRow: true });
}

export function mobileDetailPhoneBindingErrors(schema, fields = [], scene = "MobileDetail") {
    if (!["MobileDetail", "MobileCard"].includes(scene)) return ["不支持的电话组合场景"];
    if (schema[scene]?.PhoneBindings === undefined) return [];
    const bindings = schema[scene]?.PhoneBindings;
    if (!Array.isArray(bindings)) return ["人员电话组合必须是数组"];
    if (bindings.length > 50) return ["人员电话组合最多配置 50 组"];
    const errors = [];
    const used = new Set();
    const fieldNames = new Set(fields.map(item => String(item.Name || "").toLowerCase()));
    bindings.forEach((binding, index) => {
        if ([false, 0, "0", "false"].includes(binding?.Enabled)) return;
        const prefix = `人员电话组合第 ${index + 1} 组：`;
        const names = [binding?.PersonField, binding?.PhoneField].map(value => typeof value === "string" ? value.trim() : "");
        if (names.some(name => !name || name.length > 100 || ["__proto__", "constructor", "prototype"].includes(name.toLowerCase()))) {
            errors.push(prefix + "请选择人员字段和电话字段");
            return;
        }
        names.forEach(name => {
            const key = name.toLowerCase();
            if (used.has(key)) errors.push(prefix + "同一字段不能重复或交叉绑定");
            if (fieldNames.size && !fieldNames.has(key)) errors.push(prefix + `绑定表中不存在字段 ${name}`);
            used.add(key);
        });
        if ([false, 0, "0", "false"].includes(binding.ShowNumber) && [false, 0, "0", "false"].includes(binding.EnableDial)) {
            errors.push(prefix + "请至少开启显示号码或拨号图标");
        }
    });
    return errors;
}
