import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { formatLicenseExpiration, permanentLicenseExpiration } from "../src/utils/license-edition.js";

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

test("upload remains available for licensed servers and uses the protected deployment boundary", async () => {
    const source = await readFile(new URL("../src/views/system/license.vue", import.meta.url), "utf8");
    assert.match(source, /v-if="isMainTenant" class="[^"]*license-upload-card/);
    assert.match(source, /accept="\.lic,\.json"/);
    assert.match(source, /async uploadLicenseFile/);
    assert.match(source, /readLicenseFile\(file\)/);
    assert.match(source, /writeLicenseContent\(content/);
    assert.match(source, /WriteLicenseFile/);
});

async function deploymentFixture({ main = true, confirmation = "confirm", response = { Code: 1 }, powerBy } = {}) {
    const source = await readFile(new URL("../src/views/system/license.vue", import.meta.url), "utf8");
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
        .replace(/^import .+;$/gm, "").replace("export default", "return");
    const messages = [], requests = [], issuerReads = [];
    const component = new Function("ElMessage", "ElMessageBox", "LicenseSummary", "readLicenseFile", "hasPaidLicense", "licenseEditionLabel",
        "formatLicenseExpiration", "permanentLicenseExpiration",
        "Refresh", "Monitor", "CopyDocument", "EditPen", "Promotion", "Search", "Download", "Upload", "Connection",
        "globalThis", "fetch", script)(
        { success: value => messages.push(["success", value]), error: value => messages.push(["error", value]), warning: value => messages.push(["warning", value]) },
        { confirm: async () => { if (confirmation !== "confirm") throw confirmation; } }, {},
        (await import(helper)).readLicenseFile, () => true, value => value,
        formatLicenseExpiration, permanentLicenseExpiration,
        {}, {}, {}, {}, {}, {}, {}, {}, {}, { PowerBy: powerBy },
        async (url, options) => {
            issuerReads.push({ url, options });
            return { json: async () => ({ Code: 1, Data: { CaptchaRequired: false } }) };
        }
    );
    let refreshes = 0;
    const instance = { ...component.data(), ...component.methods, isMainTenant: main, hid: "current-hid",
        checkResult: { LicenseContent: "previous" },
        DiyCommon: { Post(url, body, done, failed) { requests.push({ url, body }); response === "network-error" ? failed() : done(response); } },
        loadVerify(done) { refreshes++; done?.(); }, loadLicenseServers() {},
    };
    return { instance, messages, requests, issuerReads, refreshes: () => refreshes };
}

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
        const { instance, requests, issuerReads } = await deploymentFixture({ powerBy });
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
    const fixture = await deploymentFixture();
    await fixture.instance.writeLicenseContent("signed-file", "microi.net.lic");
    assert.deepEqual(fixture.requests, [{ url: "/api/License/WriteLicenseFile", body: { LicenseContent: "signed-file" } }]);
    assert.equal(fixture.instance.checkResult, null);
    assert.equal(fixture.instance.deploying, false);
    assert.equal(fixture.refreshes(), 1);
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
