import { advanceOfficialPackageVersion, validateOfficialPackageChangeLog } from "./resource-sync-core.mjs";

export const saasPortalMountButton = Object.freeze({
    Id: "mci-saas-portal-mount-settings",
    Name: "子系统挂载",
    Sort: 91,
    Icon: "fas fa-cubes",
    BtnStyle: "default",
    IsVisible: true,
    V8CodeShow: "return !!(V8.SaasPortalSettingsPath && V8.CurrentUser && Number(V8.CurrentUser.Level) >= 9999 && V8.SysConfig && Number(V8.SysConfig.IsMainTenant) === 1);",
    V8Code: "V8.Router.Push(V8.SaasPortalSettingsPath);"
});

const fieldTypes = {
    PortalMountEnabled: ["int", /^int(?:\(11\))?$/],
    PortalMountTitle: ["varchar(120)", /^varchar\(120\)$/],
    PortalMountRevision: ["varchar(32)", /^varchar\(32\)$/]
};

function selectSingle(rows, predicate, description) {
    const matches = (rows || []).filter(predicate);
    if (matches.length !== 1) throw new Error(`缺少唯一的${description}。`);
    return matches[0];
}

/** 只合并主租户回读的三列与入口按钮，包内无真实挂载值和企业成员记录。 */
export function configureSaasPortalMountPackage(baseline, mother, version, releaseTime) {
    const model = structuredClone(baseline);
    const table = selectSingle(model.DiyTables, row => row.Name.toLowerCase() === "sys_osclients", "SaaS表");
    const menu = selectSingle(model.SysMenus, row => row.Url === "/osclients", "SaaS模块");
    const liveMenu = selectSingle(mother.SysMenus, row => row.Id === menu.Id, "官方母版SaaS模块");
    const liveButton = selectSingle(JSON.parse(liveMenu.PageBtns || "[]"),
        row => row.Id === saasPortalMountButton.Id, "官方母版挂载按钮");
    if (Object.entries(saasPortalMountButton).some(([key, value]) => liveButton[key] !== value)) {
        throw new Error("官方母版的子系统挂载按钮与源码不一致。");
    }

    const ddl = selectSingle(model.DDLStatements, row => row.TableName.toLowerCase() === "sys_osclients"
        && /^CREATE TABLE /i.test(row.DDL), "SaaS建表DDL");
    const columns = [];
    for (const [name, [type, physicalType]] of Object.entries(fieldTypes)) {
        const field = selectSingle(mother.DiyFields, row => row.TableId === table.Id && row.Name === name, name + "字段");
        const physical = selectSingle(mother.PhysicalColumns, row => row.TABLE_NAME.toLowerCase() === "sys_osclients"
            && row.COLUMN_NAME === name, name + "物理列");
        if (field.Type !== type || Number(field.Visible) !== 0 || Number(field.AppVisible) !== 0 || Number(field.Readonly) !== 1
            || !physicalType.test(physical.COLUMN_TYPE) || physical.IS_NULLABLE !== "YES"
            || physical.COLUMN_DEFAULT != null) throw new Error(`${name} 必须为兼容存量的可空受管字段。`);
        model.DiyFields = model.DiyFields.filter(row => row.TableId !== table.Id || row.Name !== name);
        model.DiyFields.push(field);
        model.PhysicalColumns = model.PhysicalColumns.filter(row => row.TABLE_NAME.toLowerCase() !== "sys_osclients" || row.COLUMN_NAME !== name);
        model.PhysicalColumns.push(physical);
        if (!ddl.DDL.includes(`\`${name}\``)) columns.push(`  \`${name}\` ${type} NULL`);
    }
    if (columns.length) {
        const closure = /\n\)(?=\s*ENGINE=)/i;
        if (!closure.test(ddl.DDL)) throw new Error("SaaS建表DDL结构未知，停止合并。");
        ddl.DDL = ddl.DDL.replace(closure, `,\n${columns.join(",\n")}\n)`);
    }
    const buttons = JSON.parse(menu.PageBtns || "[]").filter(row => row.Id !== liveButton.Id);
    menu.PageBtns = JSON.stringify([...buttons, liveButton]);
    model.PackageInfo.FieldCount = model.DiyFields.length;
    model.PackageInfo.PhysicalColumnCount = model.PhysicalColumns.length;
    if (model.PackageInfo.Version !== version) {
        model.PackageInfo.ChangeLog.Title = "SaaS子系统挂载";
        model.PackageInfo.ChangeLog.Content = "在 SaaS 引擎中选择子租户挂载到主工作台。成员在主站访问目标菜单，权限由各目标系统管理。";
        advanceOfficialPackageVersion(model.PackageInfo, version, releaseTime);
    }
    validateOfficialPackageChangeLog("app.microi.saas-engine.json", JSON.stringify(model));
    return model;
}
