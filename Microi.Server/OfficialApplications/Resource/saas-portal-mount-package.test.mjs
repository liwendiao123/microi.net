import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { configureSaasPortalMountPackage, saasPortalMountButton } from "./configure-saas-portal-mount-resource.mjs";

const pkg = JSON.parse(readFileSync(new URL("./app.microi.saas-engine.json", import.meta.url), "utf8"));

test("the published SaaS package owns three nullable columns and one PC-gated button", () => {
    const actual = configureSaasPortalMountPackage(pkg, pkg, pkg.PackageInfo.Version, pkg.PackageInfo.ChangeLog.ReleaseTime);
    assert.deepEqual(actual, pkg);
    assert.equal(pkg.PackageInfo.FieldCount, pkg.DiyFields.length);
    assert.equal(pkg.PackageInfo.PhysicalColumnCount, pkg.PhysicalColumns.length);
    assert.equal(pkg.DataSets.some(row => String(row.TableName).toLowerCase() === "sys_osclients"), false);
    assert.equal(pkg.SysMenus.filter(row => String(row.PageBtns || "").includes(saasPortalMountButton.Id)).length, 1);
});

test("the generator refuses a partial official mother schema", () => {
    const withoutRevision = { ...pkg, PhysicalColumns: pkg.PhysicalColumns.filter(row => row.COLUMN_NAME !== "PortalMountRevision") };
    assert.throws(() => configureSaasPortalMountPackage(pkg, withoutRevision, pkg.PackageInfo.Version, ""), /PortalMountRevision/);
});
