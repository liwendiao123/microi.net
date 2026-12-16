import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

const packageModel = JSON.parse(await readFile(
  new URL("./app.microi.saas-engine.json", import.meta.url),
  "utf8",
));
const accountPackageModel = JSON.parse(await readFile(
  new URL("./app.microi.sys_user.json", import.meta.url),
  "utf8",
));

function sourceHash(value) {
  return createHash("sha256").update(String(value || ""), "utf8").digest("hex");
}

test("SaaS engine declares every changed legacy managed-engine baseline", () => {
  const fixtures = {
    admin_get_empty_database_sanitization_sql: {
      // current校验当前交付正文，不是共同基线；BaseHash与兼容历史必须保持原值。
      current: {
        "v1.6.17": "79b0acf2eda7685ce99235f7b296cc64bd430545baeaa8434cdf4d0ab98be365",
        "v1.7.0": "5db8ed77540453b7bd9702d99d361d683aa4db55202acd915daf6bc786372ade",
        "v1.7.1": "9e8c3841d2f60e44cb2bd1f95fa08aa8fa8b5c83a397315ca4617d5f4bafe5f7",
        "v1.7.2": "947e8ff3be1a7f4a4a9e9b486ae475f4cb3d93b204b17f63d4b6e870eb19ca84",
      },
      base: "e4a57b281874338cea6cf7f324f4eaac766040f9f42ee56ea998f21d23d9471a",
      compatible: [
        "a9fdf1568db3de5401c7d8341adf241e1ffd10a47790934795f17bef37399d80",
        "0630af69830abb822cdcf9657b6662b915c89119dcd3b169ab95fdf05a27d3ec",
        "3f877b2f71deb2c553ed6d3515839e307a1e82ecbf45d7bbc865ca1380cc4df0",
        "db42fca3c905fdd1ecf42586c3cfc40bb3b292a647118ca14c416743f7dbccc6",
        "330cb0bc0d12eba45e1492907ee2e3c98c43c714df4f5634abe25c1b72558677",
      ],
    },
    admin_build_sanitized_empty_database: {
      // 正式 v1.1.3 存储兼容正文；发布共同基线继续保留，不用新正文改写 BaseHash。
      current: "245e102346a45806a6efb64a4796654e1864364b58586fac6fa500e5a7f39d8e",
      base: "85b761933d95ab62267a5dbd3bdd480c47b841897214dfae2f5c2ded70260508",
      compatible: [],
    },
  };

  for (const [key, expected] of Object.entries(fixtures)) {
    const engine = packageModel.SysApiEngines.find((item) => item.ApiEngineKey === key);
    const policy = packageModel.ResourcePolicies.ApiEngines[key];
    assert.ok(engine, `${key} engine missing`);
    const expectedHash = typeof expected.current === "string" ? expected.current : expected.current[engine.Version];
    assert.equal(sourceHash(engine.ApiV8Code), expectedHash);
    assert.equal(policy.UpgradePolicy, "Managed");
    assert.equal(policy.BaseHash, expected.base);
    assert.deepEqual(policy.CompatibleBaseHashes || [], expected.compatible);
  }
});

test("SaaS engine delivers role and department management as low-code tree-table resources", () => {
  const versionParts = String(packageModel.PackageInfo.Version || "")
    .replace(/^v/u, "")
    .split(".")
    .map(Number);
  assert.ok(versionParts.length === 3 && versionParts.every(Number.isInteger));
  assert.ok(
    versionParts[0] > 7
      || (versionParts[0] === 7 && versionParts[1] > 4)
      || (versionParts[0] === 7 && versionParts[1] === 4 && versionParts[2] >= 8),
    `SaaS engine package version ${packageModel.PackageInfo.Version} predates the low-code role/dept delivery`,
  );

  const roleTable = packageModel.DiyTables.find((item) => item.Name === "sys_role");
  const departmentTable = packageModel.DiyTables.find((item) => item.Name === "sys_dept");
  const roleLimitTable = packageModel.DiyTables.find((item) => item.Name === "sys_rolelimit");
  assert.ok(roleTable);
  assert.ok(departmentTable);
  assert.ok(roleLimitTable);
  assert.match(roleTable.SubmitBeforeServerV8, /Version: v1\.2\.3/u);
  assert.match(roleTable.SubmitAfterServerV8, /Version: v1\.1\.1/u);
  assert.match(roleTable.SubmitBeforeServerV8, /hasOwnProperty.call\(details, 'Mcp'\)/u);
  assert.match(roleTable.SubmitAfterServerV8, /SaveMcpRolePermissions/u);
  assert.match(roleTable.SubmitBeforeServerV8, /GetDirectTableGrantPolicies/u);
  assert.match(roleTable.SubmitBeforeServerV8, /parentLimit = \{ Id: parentId, Permission: '\["Read"\]' \}/u);
  assert.match(roleTable.SubmitBeforeServerV8, /isRootMenuParentId/u);
  assert.match(roleTable.SubmitBeforeServerV8, /00000000-0000-0000-0000-000000000000/u);
  assert.match(roleTable.SubmitAfterServerV8, /Type: 'Table'/u);
  assert.match(roleTable.SubmitAfterServerV8, /\['Type', '=', 'Table'\]/u);
  assert.ok(packageModel.PackageInfo.RequiredPlatformCapabilities.includes(
    "V8.Method.GetDirectTableGrantPolicies",
  ));
  assert.match(departmentTable.SubmitBeforeServerV8, /Version: v1\.0\.1/u);
  assert.match(departmentTable.SubmitAfterServerV8, /Version: v1\.0\.0/u);
  assert.equal(departmentTable.IsTree, 1);
  assert.equal(departmentTable.TreeParentField, "ParentId");

  const permissionField = packageModel.DiyFields.find(
    (item) => item.TableId === roleTable.Id && item.Name === "RolePermissionDetails",
  );
  assert.equal(permissionField.Component, "DevComponent");
  assert.equal(permissionField.IsVirtual, 1);
  const permissionConfig = JSON.parse(permissionField.Config);
  assert.equal(permissionConfig.DevComponentName, "SysrolePermissionField");
  assert.equal(permissionConfig.DevComponentPath, "/system/components/sysrole-permission-field.vue");
  assert.equal(permissionConfig.ParamData.PermissionSection, "Menu");
  assert.deepEqual(JSON.parse(roleTable.Tabs).map(tab => tab.Name), ["基础信息", "MCP配置", "表直连权限"]);
  assert.equal(permissionField.Tab, "基础信息");
  for (const [name, tab, section] of [["RoleMcpPermissionSection", "MCP配置", "Mcp"], ["RoleTablePermissionSection", "表直连权限", "Table"]]) {
    const host = packageModel.DiyFields.find(item => item.TableId === roleTable.Id && item.Name === name);
    assert.ok(host, `${name} metadata host missing`);
    assert.equal(host.Component, "Divider");
    assert.ok(!host.Type, "layout hosts must not create physical columns");
    assert.equal(host.Tab, tab);
    assert.equal(JSON.parse(host.Config).ParamData.PermissionSection, section);
    assert.equal(packageModel.PhysicalColumns.some(item => item.TABLE_NAME === "sys_role" && item.COLUMN_NAME === name), false);
  }
  const readOnlyLimit = packageModel.DiyFields.find(item => item.TableId === roleTable.Id && item.Name === "BaseLimit");
  assert.equal(readOnlyLimit.Label, "只读限制");
  assert.deepEqual(JSON.parse(readOnlyLimit.Data).map(item => item.Key), ["OnlyGet"]);
  assert.equal(packageModel.PhysicalColumns.some(
    (item) => item.TABLE_NAME === "sys_role" && item.COLUMN_NAME === "RolePermissionDetails",
  ), false);

  for (const route of ["/system/role", "/system/dept"]) {
    const menu = packageModel.SysMenus.find((item) => item.Url === route);
    assert.ok(menu, `${route} menu missing`);
    assert.equal(menu.ComponentPath, "/diy/left-right/LeftTreeJoinRightForm");
  }

  const dataSet = packageModel.DataSets.find(
    (item) => item.TableName === "diy_LeftJoinRightView",
  );
  assert.equal(dataSet.ConflictPolicy, "UpsertById");
  const leftRightTable = packageModel.DiyTables.find(
    (item) => item.Name === "diy_LeftJoinRightView",
  );
  assert.ok(leftRightTable, "SaaS package data must not reference a table it does not create");
  assert.equal(leftRightTable.Id, dataSet.TableId);
  assert.ok(packageModel.DDLStatements.some(
    (item) => item.TableName === "diy_LeftJoinRightView" && /CREATE TABLE IF NOT EXISTS/u.test(item.DDL),
  ));
  assert.equal(
    packageModel.DiyFields.filter((item) => item.TableId === leftRightTable.Id).length,
    39,
  );
  assert.equal(
    packageModel.PhysicalColumns.filter((item) => item.TABLE_NAME.toLowerCase() === "diy_leftjoinrightview").length,
    39,
  );
  assert.deepEqual(new Set(dataSet.RowIds), new Set([
    "01M0CZAY7TSGSTC2RK6CVQTM17",
    "01M0CZAYK3JW93QY0ZY3WD860G",
    "01M6Q977R5PJZCCZPN8499P8MN",
  ]));
  assert.equal(dataSet.Rows.length, 3);
  assert.deepEqual(new Set(dataSet.Rows.map(row => row.Id)), new Set(dataSet.RowIds));
  const accountTree = dataSet.Rows.find(row => row.Id === "01M6Q977R5PJZCCZPN8499P8MN");
  const accountPackage = accountPackageModel;
  const accountData = accountPackage.DataSets.find(row => row.TableName === "diy_LeftJoinRightView");
  assert.deepEqual(accountData.Rows, [accountTree], "两个独立安装闭包共享同一声明式组织树配置，不能覆盖成不同条件");
  assert.deepEqual(accountData.RowIds, [accountTree.Id]);
  assert.equal(accountTree.GuanlianBD, "sys_dept");
  assert.equal(accountTree.FubiaoGLZD, "Id");
  assert.ok(JSON.parse(accountTree.GuanlianCD).includes("33441a33-de79-4e8a-ae65-b96175e1d334"));
  const V8 = { Form: { Id: "fixture-dept" } };
  new Function("V8", accountTree.ShujieDDJSJ)(V8);
  assert.deepEqual(V8.Result.PropsWhere, [
    { Name: "DeptId", Type: "In", Value: '["fixture-dept"]', GroupStart: true },
    { AndOr: "OR", Name: "DeptIds", Type: "Like", Value: '"fixture-dept"', GroupEnd: true },
  ], "执行实际节点V8后主部门与兼职部门须为分组OR，不是裸Id文字或放宽全部行");
  assert.ok(dataSet.Rows.some(
    (item) => item.GuanlianBD === "sys_dept"
      && item.ZibiaoGLZD === "DeptIds"
      && item.GuanlianPPLJ === "Like",
  ));
  assert.ok(dataSet.Rows.some(
    (item) => item.GuanlianBD === "sys_dept"
      && item.ZibiaoGLZD === "ParentId"
      && item.GuanlianPPLJ === "=",
  ));
  assert.equal(packageModel.PackageInfo.TableCount, packageModel.DiyTables.length);
  assert.equal(packageModel.PackageInfo.FieldCount, packageModel.DiyFields.length);
  assert.equal(packageModel.PackageInfo.DDLCount, packageModel.DDLStatements.length);
  assert.equal(packageModel.PackageInfo.PhysicalColumnCount, packageModel.PhysicalColumns.length);
});

test("company-scoped save preserves the built-in administrator role in both packages", async () => {
  const standalone = JSON.parse(await readFile(
    new URL("./StandaloneApplications/app.microi.sys-role.json", import.meta.url), "utf8",
  ));
  for (const pkg of [packageModel, standalone]) {
    const role = pkg.DiyTables.find(item => item.Name === "sys_role");
    const execute = new Function("V8", role.SubmitBeforeServerV8);
    const saved = {
      Id: "5DB47859-35A3-411A-A1F7-99482E057D24",
      Level: 9998,
      TenantId: "historical-company",
    };
    function run(form, action = "Upt", current = saved) {
      form.RolePermissionDetails = { Menu: [], Table: [] };
      const result = execute({
        CurrentUser: { _IsAdmin: true, TenantId: "company", TenantName: "Company" },
        Form: form,
        OldForm: {},
        FormSubmitAction: action,
        FormEngine: {
          GetFormData: () => ({ Code: 1, Data: current }),
          GetTableData: () => ({ Code: 1, Data: [] }),
        },
      });
      return result?.Code;
    }
    const builtIn = { Id: saved.Id, Name: "超级管理员", Level: 9999, TenantId: saved.TenantId };
    assert.equal(run(builtIn), 1);
    assert.equal(builtIn.Level, 9999);
    assert.equal(builtIn.TenantId, saved.TenantId);
    assert.equal(run({ ...builtIn, Level: 9998 }), 0);
    assert.equal(run({ ...builtIn, TenantId: "company" }), 0);
    assert.equal(run({ ...builtIn }, "Del"), 0);
    const ordinary = { Id: "ordinary-role", Name: "普通角色", Level: 9999 };
    assert.equal(run(ordinary, "Upt", { Id: ordinary.Id, Level: 10 }), 1);
    assert.equal(ordinary.Level, 9998);
    assert.equal(ordinary.TenantId, "company");
  }
});

test("角色复用账号的树形分层和搜索，保留按角色数据范围筛选，两个安装入口一致", async () => {
  const standalone = JSON.parse(await readFile(new URL("./StandaloneApplications/app.microi.sys-role.json", import.meta.url), "utf8"));
  const trees = packageModel.DataSets.find(row => row.TableName === "diy_LeftJoinRightView").Rows;
  const account = trees.find(row => row.Id === "01M6Q977R5PJZCCZPN8499P8MN");
  const role = trees.find(row => row.Id === "01M0CZAY7TSGSTC2RK6CVQTM17");
  assert.deepEqual(standalone.DataSets.find(row => row.TableName === "diy_LeftJoinRightView").Rows, [role]);
  for (const key of ["ShubiaoT","ZuoyouXSZB","ChushiHDM"]) assert.equal(role[key], account[key]);
  const init = Object.values(role).find(value => String(value).startsWith("async function accountDepartmentTree"));
  const V8 = {
    Form: { inputText: "技术" },
    ApiEngine: { Run: async () => ({ Code: 1, Data: {} }) },
    FormEngine: { GetTableData: async () => ({ Code: 1, DataCount: 3, Data: [
      { Id: "company", ParentId: null, Name: "企业" }, { Id: "dept", ParentId: "company", Name: "技术部" }, { Id: "other", ParentId: "", Name: "其他" }
    ] }) }
  };
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  await new AsyncFunction("V8", init)(V8);
  assert.equal(V8.Result.Data.length, 1);
  assert.equal(V8.Result.Data[0]._Child[0].Id, "dept");
  V8.TreeScope = { Values: ["company", "dept"] };
  new Function("V8", role.ShujieDDJSJ)(V8);
  assert.deepEqual(V8.Result.PropsWhere.map(row => row.Name), ["DeptIds", "DeptIds"]);
});

test("standalone role updates preserve the shared permission editors and cannot restore legacy role events", async () => {
  const standalone = JSON.parse(await readFile(new URL("./StandaloneApplications/app.microi.sys-role.json", import.meta.url), "utf8"));
  const role = packageModel.DiyTables.find(item => item.Name === "sys_role");
  const delivered = standalone.DiyTables.find(item => item.Name === "sys_role");
  assert.deepEqual(delivered, role, "独立角色应用必须与共享责任包的当前权限事件及分组一致");
  assert.deepEqual(standalone.DiyFields.filter(item => item.TableId === role.Id), packageModel.DiyFields.filter(item => item.TableId === role.Id));
  assert.equal(standalone.PackageInfo.FieldCount, standalone.DiyFields.length);
  assert.equal(standalone.PackageInfo.ChangeLog.Version, standalone.PackageInfo.Version);
  assert.ok(standalone.DataSets.some(item => item.TableName === "diy_LeftJoinRightView" && item.Rows.length === 1));
  for (const name of ["RoleMcpPermissionSection", "RoleTablePermissionSection"]) {
    assert.ok(!standalone.PhysicalColumns.some(item => item.TABLE_NAME === "sys_role" && item.COLUMN_NAME === name));
  }
});


test('开库补齐的官方布局投影逐字段匹配 SaaS 包，禁止引入用户身份和其他目录', async () => {
  const layouts = JSON.parse(await readFile(new URL('./official-directory-layouts.json', import.meta.url), 'utf8'));
  const seeds = packageModel.DataSets.find(row => row.TableName === 'diy_LeftJoinRightView').Rows;
  assert.equal(layouts.length, 3);
  for (const {MenuId, Url, TableId, Config} of layouts) {
    const { UserName, UserId, CreateTime, UpdateTime, ...source } = seeds.find(row => row.Id === Config.Id);
    assert.deepEqual(Config, source);
    const menu = [...packageModel.SysMenus, ...accountPackageModel.SysMenus].find(row => row.Id === MenuId);
    assert.equal(menu.Url, Url);
    assert.equal(menu.DiyTableId, TableId);
    assert.equal(JSON.parse(Config.GuanlianCD).at(-1), MenuId);
  }
});
