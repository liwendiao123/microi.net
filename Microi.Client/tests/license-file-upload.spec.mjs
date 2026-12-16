import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { formatLicenseExpiration, permanentLicenseExpiration } from "../src/utils/license-edition.js";
import { normalizePowerBy } from "../src/utils/deployment-brand.js";

const helper = new URL("../src/utils/license-file.js", import.meta.url);

test("license upload preserves signed bytes and accepts a UTF-8 BOM", async () => {
    const { readLicenseFile } = await import(helper);
    const content = JSON.stringify({ LicenseData: '{"HID":"customer-hid"}', Signature: "c2lnbmF0dXJl" });
    assert.equal(await readLicenseFile({ name: "microi.net.lic", size: content.length, text: async () => content }), content);
    assert.equal(await readLicenseFile({ name: "license.lic", size: content.length + 3, text: async () => "\uFEFF" + content }), content);
});

test("empty, oversized, malformed and unsigned uploads fail before a server request", async () => {
    const { readLicenseFile, MAX_LICENSE_FILE_BYTES } = await import(helper);
    for (const file of [
        { name: "empty.lic", size: 0, text: async () => "" },
        { name: "huge.lic", size: MAX_LICENSE_FILE_BYTES + 1, text: async () => { throw Error("must not read"); } },
        { name: "invalid.lic", size: 4, text: async () => "oops" },
        { name: "unsigned.lic", size: 20, text: async () => '{"HID":"customer"}' },
        { name: "invalid-data.lic", size: 40, text: async () => '{"LicenseData":"oops","Signature":"test"}' },
    ]) await assert.rejects(readLicenseFile(file));
});

test("signed file validation accepts both download names and explains invalid files without branding", async () => {
    const { readLicenseFile } = await import(helper);
    const content = JSON.stringify({ LicenseData: '{"HID":"customer-hid"}', Signature: "c2lnbmF0dXJl" });
    for (const name of ["microi.net.lic", "cswork.lic"]) {
        assert.equal(await readLicenseFile({ name, size: content.length, text: async () => content }), content);
    }
    await assert.rejects(
        readLicenseFile({ name: "unsigned.lic", size: 4, text: async () => "{}" }),
        /请上传已签发的授权文件/
    );
});

test("upload remains available for licensed servers and uses the protected deployment boundary", async () => {
    const source = await readFile(new URL("../src/views/system/license.vue", import.meta.url), "utf8");
    const upload = source.match(/<el-card v-if="canManageLicense" class="[^"]*\blicense-upload-card\b[^"]*"[^>]*>[\s\S]*?<\/el-card>/)?.[0];
    assert.ok(upload, "The file upload must remain available for users who can manage licenses");
    assert.match(upload, /accept="\.lic,\.json"/);
    assert.match(upload, /:href="licenseWebsiteUrl"/);
    assert.doesNotMatch(upload, /(?<!:)href\s*=\s*["']https?:\/\//i);
    assert.match(source, /async uploadLicenseFile/);
    assert.match(source, /readLicenseFile\(file\)/);
    assert.match(source, /writeLicenseContent\(content/);
    assert.match(source, /WriteLicenseFile/);
    const summary = await readFile(new URL("../src/views/system/components/license-summary.vue", import.meta.url), "utf8");
    // 授权页可按部署品牌显示名称，但签发服务的地址由运行配置提供。
    for (const component of [source, summary]) {
        assert.doesNotMatch(component.split("<script")[0], /\bapi\.(?:chongstech\.com|microi\.net)\b/i);
    }
});

async function deploymentFixture({ main = true, confirmation = "confirm", response = { Code: 1 }, powerBy, stateResponse, nodesResponse } = {}) {
    const source = await readFile(new URL("../src/views/system/license.vue", import.meta.url), "utf8");
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
        .replace(/^import .+;$/gm, "").replace("export default", "return");
    const messages = [], requests = [], issuerReads = [], reads = [];
    const downloads = [];
    const document = {
        createElement() { return { click() { downloads.push(this.download); } }; },
        body: { appendChild() {}, removeChild() {} }
    };
    const component = new Function("ElMessage", "ElMessageBox", "LicenseSummary", "readLicenseFile", "hasPaidLicense", "licenseEditionLabel",
        "formatLicenseExpiration", "permanentLicenseExpiration", "normalizePowerBy",
        "Refresh", "Monitor", "CopyDocument", "EditPen", "Promotion", "Search", "Download", "Upload", "Connection",
        "globalThis", "document", "fetch", script)(
        { success: value => messages.push(["success", value]), error: value => messages.push(["error", value]), warning: value => messages.push(["warning", value]) },
        { confirm: async () => { if (confirmation !== "confirm") throw confirmation; } }, {},
        (await import(helper)).readLicenseFile, () => true, value => value,
        formatLicenseExpiration, permanentLicenseExpiration, normalizePowerBy,
        {}, {}, {}, {}, {}, {}, {}, {}, {}, { PowerBy: powerBy }, document,
        async (url, options) => {
            issuerReads.push({ url, options });
            return { json: async () => ({ Code: 1, Data: { CaptchaRequired: false } }) };
        }
    );
    let refreshes = 0;
    const instance = { ...component.data(), ...component.methods, isMainTenant: main, canManageLicense: main, hid: "current-hid",
        checkResult: { LicenseContent: "previous" },
        DiyCommon: {
            Post(url, body, done, failed) { requests.push({ url, body }); response === "network-error" ? failed() : done(response); },
            Get(url, params, done, failed) {
                reads.push(url);
                const result = url.endsWith("/GetManagementState") ? stateResponse : nodesResponse;
                result === "network-error" ? failed() : done(result);
            },
        },
    };
    if (stateResponse === undefined) {
        instance.loadVerify = done => { refreshes++; done?.(); };
        instance.loadLicenseServers = () => {};
    }
    return { instance, messages, requests, issuerReads, reads, downloads, refreshes: () => refreshes };
}

test("read-only child keeps the effective grant and never requests the protected node inventory", async () => {
    const { instance, reads } = await deploymentFixture({
        main: false,
        powerBy: "cswork",
        stateResponse: { Code: 1, Data: {
            IsLicensed: true, ProductType: "Enterprise", ExpirationDate: "2036-09-03 22:55:26",
            IssuedDate: "2026-11-30 07:02:06", OnlineAiLicensed: true, CurrentOsClient: "child",
            MainOsClient: "owner", IsMainTenant: false, CanManageLicense: false, CanReadServerNodes: false,
            Company: "示例企业", HID: "signed-hid", LicenseVersion: 2, Phone: "private", Account: "private",
        } },
    });
    await instance.init();
    assert.deepEqual(reads, ["/api/License/GetManagementState"]);
    assert.equal(instance.licenseInfo.ProductType, "Enterprise");
    assert.equal(instance.licenseInfo.IssuedDate, "2026-11-30 07:02:06");
    assert.equal(instance.licenseInfo.LicenseVersion, 2);
    assert.equal(instance.licenseInfo.Company, "示例企业");
    assert.equal(instance.licenseInfo.HID, "signed-hid");
    assert.equal(instance.mainOsClient, "owner");
    assert.equal(instance.hid, "");
    assert.equal(instance.licenseInfo.Phone, "");
    assert.equal(instance.licenseInfo.Account, "");
    const summary = await readFile(new URL("../src/views/system/components/license-summary.vue", import.meta.url), "utf8");
    assert.doesNotMatch(summary, /issuerHost|<dt>授权服务|更新服务到期/);
    assert.match(summary, /<h2[^>]*>.*info.Company/);
    assert.match(summary, /联系电话[\s\S]+激活账号\/姓名/);
    assert.match(summary, /技术支持到期/);
    assert.equal(instance.canManageLicense, false);
    assert.equal(instance.canReadServerNodes, false);
});

test("main node reads support the legacy contract and distinguish a failed read from an empty inventory", async () => {
    const stateResponse = { Code: 1, Data: {
        IsLicensed: true, ProductType: "Enterprise", IsMainTenant: true, CanManageLicense: true,
        CurrentOsClient: "main", MainOsClient: "main", HID: "current-hid",
    } };
    const nodes = [{ HID: "current-hid", Status: "Deployed" }];
    const loaded = await deploymentFixture({ stateResponse, nodesResponse: { Code: 1, Data: nodes } });
    assert.equal(loaded.instance.ensureMainTenant(), true);
    await loaded.instance.init();
    assert.deepEqual(loaded.reads, ["/api/License/GetManagementState", "/api/License/GetServerNodes"]);
    assert.equal(loaded.instance.canReadServerNodes, true);
    assert.deepEqual(loaded.instance.licenseServers, nodes);
    assert.equal(loaded.instance.licenseServersError, "");

    const failed = await deploymentFixture({ stateResponse, nodesResponse: "network-error" });
    await failed.instance.init();
    assert.equal(failed.instance.licenseServersLoading, false);
    assert.match(failed.instance.licenseServersError, /读取失败/);

    const denied = await deploymentFixture({ stateResponse, nodesResponse: {
        Code: 1, Data: [], DataAppend: { CanReadServerNodes: false },
    } });
    await denied.instance.init();
    assert.equal(denied.instance.canReadServerNodes, false);
    assert.equal(denied.instance.licenseServersError, "");
});

test("a read-only main-tenant session and an unsuccessful state read cannot retain management actions", async () => {
    const denied = await deploymentFixture({ stateResponse: { Code: 1, Data: {
        IsLicensed: true, ProductType: "Enterprise", IsMainTenant: true, CanManageLicense: false, CanReadServerNodes: false,
    } } });
    await denied.instance.init();
    assert.equal(denied.instance.isMainTenant, true);
    assert.equal(denied.instance.ensureMainTenant(false), false);
    assert.deepEqual(denied.reads, ["/api/License/GetManagementState"]);

    const failed = await deploymentFixture({ stateResponse: "network-error" });
    await failed.instance.init();
    assert.match(failed.instance.licenseStateError, /读取失败/);
    assert.equal(failed.instance.ensureMainTenant(false), false);
    assert.equal(failed.instance.hid, "");
    assert.deepEqual(failed.reads, ["/api/License/GetManagementState"]);
});

test("online application uses the permanent UTC value only when selected", async () => {
    const { instance, requests } = await deploymentFixture({ response: { Code: 0, Msg: "fixture" } });
    const finite = "2036-11-21T10:00:00+08:00";
    instance.captchaPolicyResolved = true;
    instance.loadCaptcha = () => {};
    Object.assign(instance.applyForm, {
        Account: "fixture", Password: "fixture-password", Company: "fixture company", Name: "fixture name", Phone: "fixture phone",
        ExpirationDate: finite, Permanent: true
    });
    instance.submitApply();
    instance.applyForm.Permanent = false;
    instance.submitApply();
    instance.applyForm.ExpirationDate = "";
    instance.submitApply();
    assert.deepEqual(requests.map(({ url, body }) => [url, body.ExpirationDate]), [
        ["/api/License/ApplyCurrentServer", permanentLicenseExpiration],
        ["/api/License/ApplyCurrentServer", finite],
        ["/api/License/ApplyCurrentServer", null]
    ]);
});

test("license issuer follows the exact deployment brand and the password stays on the protected submission path", async () => {
    for (const powerBy of [undefined, "CSWork", "cswork ", "cswork"]) {
        const cswork = powerBy === "cswork";
        const { instance, requests, issuerReads, downloads } = await deploymentFixture({ powerBy });
        assert.equal(instance.licenseWebsiteUrl, cswork
            ? "https://www.chongstech.com/profile.html#/license-issue"
            : "https://microi.net/profile.html#/license-files");
        const legacy = "请通过 Microi吾码 官网获取授权，并联系 Microi官方。";
        assert.equal(instance.formatLicenseMessage(legacy), "请通过 授权门户获取授权，并联系 授权服务方。");
        const missingFile = "未找到License文件。请将microi.net.lic文件放置到程序运行目录。您的HID: fixture";
        assert.equal(instance.formatLicenseMessage(missingFile), "未找到已部署的 License，请在本页上传已签发的授权文件。");
        instance.downloadLicense();
        assert.deepEqual(downloads, [cswork ? "cswork.lic" : "microi.net.lic"]);
        instance.checkLicense();
        assert.equal(issuerReads[0].url, `https://${cswork ? "api.chongstech.com" : "api.microi.net"}/api/License/Check`);
        assert.deepEqual(JSON.parse(issuerReads[0].options.body), { HID: "current-hid" });
        instance.captchaPolicyResolved = true;
        instance.loadCaptcha = () => {};
        Object.assign(instance.applyForm, {
            Account: "fixture", Password: "fixture-password", Company: "fixture company", Name: "fixture name", Phone: "fixture phone"
        });
        instance.submitApply();
        assert.equal(requests[0].url, "/api/License/ApplyCurrentServer");
        assert.equal(requests[0].body.PowerBy, cswork ? "cswork" : undefined);
        assert.equal(requests[0].body.Password, "fixture-password");
    }
});

test("confirmed deployment sends the exact signed file through the existing protected endpoint", async () => {
    const content = JSON.stringify({ LicenseData: '{"HID":"customer-hid"}', Signature: "c2lnbmF0dXJl" });
    for (const powerBy of [undefined, "cswork"]) {
        for (const name of ["cswork.lic", "microi.net.lic"]) {
            const fixture = await deploymentFixture({ powerBy });
            const input = { value: name, files: [{ name, size: content.length, text: async () => content }] };
            await fixture.instance.uploadLicenseFile({ target: input });
            assert.deepEqual(fixture.requests, [{ url: "/api/License/WriteLicenseFile", body: { LicenseContent: content } }]);
            assert.equal(input.value, "");
            assert.equal(fixture.instance.checkResult, null);
            assert.equal(fixture.instance.deploying, false);
            assert.equal(fixture.refreshes(), 1);
        }
    }
});

test("child tenants and cancelled confirmation never submit a file", async () => {
    for (const options of [{ main: false }, { confirmation: "cancel" }]) {
        const fixture = await deploymentFixture(options);
        await fixture.instance.writeLicenseContent("signed-file", "microi.net.lic");
        assert.equal(fixture.requests.length, 0);
        assert.equal(fixture.instance.deploying, false);
    }
});

test("partial success and unknown transport outcomes refresh state without automatic resubmission", async () => {
    for (const response of [{ Code: 0, Msg: "文件已写入但恢复节点保存失败" }, "network-error"]) {
        const fixture = await deploymentFixture({ response });
        await fixture.instance.writeLicenseContent("signed-file", "microi.net.lic");
        assert.equal(fixture.requests.length, 1);
        assert.equal(fixture.refreshes(), 1);
        assert.equal(fixture.messages.some(([kind]) => kind === "success"), false);
        assert.equal(fixture.messages.some(([kind]) => kind === "error"), true);
        assert.equal(fixture.instance.deploying, false);
    }
});

test("file selection clears the native input after handling and rejects unsigned bytes locally", async () => {
    const fixture = await deploymentFixture();
    const input = { value: "chosen-file", files: [{ name: "bad.lic", size: 4, text: async () => "oops" }] };
    await fixture.instance.uploadLicenseFile({ target: input });
    assert.equal(input.value, "");
    assert.equal(fixture.requests.length, 0);
    assert.equal(fixture.messages[0][0], "error");
});
