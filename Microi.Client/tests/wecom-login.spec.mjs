import assert from "node:assert/strict";
import test from "node:test";
import { readLoginSourceSync } from "./helpers/login-source.mjs";
import {
    DEFAULT_LOGIN_METHOD_KEYS,
    LOGIN_METHOD_DISABLED_SETTINGS,
    isLoginMethodDisplayEnabled
} from "../src/utils/login-method-visibility.js";

test("企业微信入口有独立开关且不改变微信入口", () => {
    assert.ok(DEFAULT_LOGIN_METHOD_KEYS.includes("WeCom"));
    assert.equal(LOGIN_METHOD_DISABLED_SETTINGS.WeCom, "DisableLoginWeCom");
    for (const value of [undefined, null, "", 0, false]) {
        assert.equal(isLoginMethodDisplayEnabled({ DisableLoginWeCom: value }, "WeCom"), true);
    }
    for (const value of [1, "1", true, "true"]) {
        assert.equal(isLoginMethodDisplayEnabled({ DisableLoginWeCom: value }, "WeCom"), false);
    }
    assert.equal(isLoginMethodDisplayEnabled({ DisableLoginWeChat: 1 }, "WeCom"), true);
    assert.equal(isLoginMethodDisplayEnabled({ DisableLoginWeCom: 1 }, "WeChat"), true);
});

test("企业微信气泡复用真实能力与外部授权链路", () => {
    const login = readLoginSourceSync();
    assert.ok(/key: "WeCom", name: "企业微信登录"[\s\S]*?tone: "wecom"/.test(login));
    assert.ok(/\.login-method-bubble\.is-wecom\s*\{/.test(login));
    assert.ok(/available: providerAvailable/.test(login));
    assert.ok(/if \(method\.provider\) return this\.LoginWithExternal\(method\.provider\)/.test(login));
});
