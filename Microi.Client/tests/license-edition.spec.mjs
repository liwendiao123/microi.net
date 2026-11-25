import assert from "node:assert/strict";
import test from "node:test";
import { hasPaidLicense, licenseEditionLabel } from "../src/utils/license-edition.js";

test("only a verified personal or enterprise edition enters the paid-license summary", () => {
    for (const ProductType of ["Personal", "Enterprise"]) {
        assert.equal(hasPaidLicense({ IsLicensed: true, ProductType }), true);
        assert.equal(hasPaidLicense({ IsLicensed: false, ProductType }), false);
        assert.equal(hasPaidLicense({ IsLicensed: "true", ProductType }), false);
    }
    for (const ProductType of ["OpenSource", "", undefined, "Unknown", "personal"]) {
        assert.equal(hasPaidLicense({ IsLicensed: true, ProductType }), false);
    }
    assert.equal(hasPaidLicense(null), false);
});

test("empty and open-source application records do not display as personal edition", () => {
    assert.equal(licenseEditionLabel("Enterprise"), "企业版 Enterprise");
    assert.equal(licenseEditionLabel("Personal"), "个人版 Personal");
    assert.equal(licenseEditionLabel("OpenSource"), "开源版 OpenSource");
    assert.equal(licenseEditionLabel(undefined), "开源版 OpenSource");
    assert.equal(licenseEditionLabel(""), "开源版 OpenSource");
    assert.equal(licenseEditionLabel("Unknown"), "未知授权类型");
});
test("permanent runtime is distinct from finite, missing and separate update expiry values", async () => {
    const { formatLicenseExpiration, permanentLicenseExpiration } = await import("../src/utils/license-edition.js");
    for (const value of [permanentLicenseExpiration, "9999-12-31 23:59:59", "9999-12-31T23:59:59.9999999Z"]) {
        assert.equal(formatLicenseExpiration(value), "永久有效");
    }
    assert.equal(formatLicenseExpiration("2036-09-14 04:58:21"), "2036-09-14 04:58:21");
    assert.equal(formatLicenseExpiration(null), "未登记");
});
