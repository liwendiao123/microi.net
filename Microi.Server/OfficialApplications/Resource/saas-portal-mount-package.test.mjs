import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { configureSaasPortalMountPackage, saasPortalMountButton, saasPortalMountRowButton } from "./configure-saas-portal-mount-resource.mjs";

const packageFile = process.env.MICROI_SAAS_PORTAL_PACKAGE || new URL("./app.microi.saas-engine.json", import.meta.url);
const pkg = JSON.parse(readFileSync(packageFile, "utf8"));

test("the SaaS package owns the three mount columns and both PC-gated entries", () => {
    const actual = configureSaasPortalMountPackage(pkg, pkg, pkg.PackageInfo.Version, pkg.PackageInfo.ChangeLog.ReleaseTime);
    assert.deepEqual(actual, pkg);
    assert.equal(pkg.PackageInfo.FieldCount, pkg.DiyFields.length);
    assert.equal(pkg.PackageInfo.PhysicalColumnCount, pkg.PhysicalColumns.length);
    assert.equal(pkg.DataSets.some(row => String(row.TableName).toLowerCase() === "sys_osclients"), false);
    assert.equal(pkg.SysMenus.filter(row => String(row.PageBtns || "").includes(saasPortalMountButton.Id)).length, 1);
    assert.equal(pkg.SysMenus.filter(row => String(row.MoreBtns || "").includes(saasPortalMountRowButton.Id)).length, 1);
});

test("the row action carries the selected registration Id and leaves old PC and other row actions available", () => {
    const push = [];
    const V8 = {
        CurrentUser: { Level: 9999 },
        SysConfig: { IsMainTenant: 1 },
        OsClient: "iTdos",
        Form: { Id: "fixture+registration", OsClient: "child" },
        Router: { Push: path => push.push(path) }
    };
    const visible = new Function("V8", saasPortalMountRowButton.V8CodeShow);
    assert.equal(visible(V8), false);
    V8.SaasPortalRowSettingsPath = "/osclients/portal";
    assert.equal(visible(V8), true);
    assert.equal(visible({ ...V8, CurrentUser: { Level: 100 } }), false);
    assert.equal(visible({ ...V8, Form: { Id: "master", OsClient: "ITDOS" } }), false);
    new Function("V8", saasPortalMountRowButton.V8Code)(V8);
    assert.deepEqual(push, ["/osclients/portal?registration=fixture%2Bregistration"]);
    const prior = structuredClone(pkg);
    const row = prior.SysMenus.find(row => row.Url === "/osclients");
    const oldButtons = JSON.parse(row.MoreBtns).filter(button => button.Id !== saasPortalMountRowButton.Id);
    row.MoreBtns = JSON.stringify(oldButtons);
    const merged = configureSaasPortalMountPackage(prior, pkg, pkg.PackageInfo.Version, "");
    assert.deepEqual(JSON.parse(merged.SysMenus.find(row => row.Url === "/osclients").MoreBtns).slice(0, -1), oldButtons);
});

test("the generator refuses a partial official mother schema", () => {
    const withoutRevision = { ...pkg, PhysicalColumns: pkg.PhysicalColumns.filter(row => row.COLUMN_NAME !== "PortalMountRevision") };
    assert.throws(() => configureSaasPortalMountPackage(pkg, withoutRevision, pkg.PackageInfo.Version, ""), /PortalMountRevision/);
});
