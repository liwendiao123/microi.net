import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fetchPlatformOfflinePackage, readPlatformOfflinePackage } from "../src/utils/platform-offline-package.js";
import { canShowMenuButton } from "../src/utils/v8-button-visibility.js";

const info = { ApplicationType: "Platform", AppId: "app.microi.sys-role", Version: "v5.6.4" };
const text = JSON.stringify({ PackageInfo: info });
const sha256 = createHash("sha256").update(text).digest("hex");
const entry = { AppId: info.AppId, AppVersion: info.Version, StoreId: "official-release" };

test("export reads an immutable public package without sending tenant credentials", async () => {
    const output = await fetchPlatformOfflinePackage(entry, async (address, options) => {
        assert.equal(new URL(address).hostname, "api.microi.net");
        assert.equal(options.credentials, "omit");
        assert.deepEqual(JSON.parse(options.body), {
            Id: entry.StoreId, ExpectedAppVersion: info.Version, PinCurrentVersion: true, IncludePackage: true
        });
        return Response.json({ Code: 1, Data: {
            Id: entry.StoreId, StoreVersionId: "immutable", Visibility: "Public", ApplicationType: "Platform",
            AppPakcet: text, PackageSha256: sha256, PackageSize: Buffer.byteLength(text)
        } });
    });
    assert.equal(output.text, text);
    assert.equal(output.sha256, sha256);
});

test("offline import accepts inline bundles and rejects references requiring Internet access", () => {
    const inline = JSON.stringify({ PackageInfo: info, ApplicationBundles: [
        { BuildAssets: [{ Path: "index.html", FileByteBase64: "YQ==" }] }
    ] });
    assert.equal(readPlatformOfflinePackage(inline).id, info.AppId);
    const external = JSON.stringify({ PackageInfo: info, ApplicationBundle: {
        SharedPublicRuntime: { EntryUrl: "https://example.com/index.html" }
    } });
    assert.throws(() => readPlatformOfflinePackage(external), /外部运行资源/u);
    assert.throws(() => readPlatformOfflinePackage(JSON.stringify({ PackageInfo: { Version: info.Version } })), /应用标识/u);
});

test("a newly assigned role uses exact button grants and still honors the business visibility result", () => {
    const snapshot = { _RoleLimits: [
        { FkId: "MENU", Type: "Menu", Permission: '["Read","partial-save"]' },
        { FkId: "menu", Type: "Menu", Permission: ["Modify"] },
        { FkId: "menu", Type: "Table", Permission: ["save"] }
    ] };
    const input = { menuId: "menu", buttonId: "save", user: snapshot };
    assert.equal(canShowMenuButton({ ...input, visible: true }), false);
    snapshot._RoleLimits.push({ FkId: "MENU", Type: "Menu", Permission: '["SAVE"]' });
    assert.equal(canShowMenuButton({ ...input, visible: true }), true);
    assert.equal(canShowMenuButton({ ...input, visible: false }), false);
    assert.equal(canShowMenuButton({ ...input, viewOnly: true }), false);
});
