import assert from "node:assert/strict";
import test from "node:test";
import {
    installPortalFrameStorage, portalFrameEventMatches, portalFrameProtocol,
    portalGatewayBase, portalNavigationRows, portalRuntimeUrl, startPortalFrame
} from "../src/utils/saas-portal-frame.js";

test("the child frame and gateway share the main addresses without its tenant override", () => {
    const child = new URL(portalRuntimeUrl(
        "http://localhost:61500/?OsClient=master&ApiBase=main#/systems/mes",
        "mes", "5".repeat(32), "/orders"));
    assert.equal(child.origin, "http://localhost:61500");
    assert.equal(child.searchParams.get("OsClient"), null);
    assert.equal(child.searchParams.get("ApiBase"), null);
    assert.equal(child.hash, "#/orders");
    assert.equal(portalGatewayBase("https://api.example.net/path", "mes"),
        "https://api.example.net/path/subsystem-api/mes");
    assert.deepEqual(portalNavigationRows([
        { Key: "mes", Title: "制造系统" }, { Key: "finance", Title: "财务系统" }, { Key: "invalid/path", Title: "无效" }
    ]).map(route => [route.path, route.meta.title]), [["/systems/mes", "制造系统"], ["/systems/finance", "财务系统"]]);
});

test("mounted storage and messages are scoped to one sandbox and one frame", async () => {
    const first = { document: {} };
    const second = { document: {} };
    installPortalFrameStorage(first);
    installPortalFrameStorage(second);
    first.localStorage.setItem("record", "mes");
    second.localStorage.setItem("record", "finance");
    assert.equal(first.localStorage.getItem("record"), "mes");
    assert.equal(second.localStorage.getItem("record"), "finance");
    first.document.cookie = "authorization=rejected";
    assert.equal(first.document.cookie, "");

    const event = { source: first, origin: "null", data: { protocol: portalFrameProtocol, key: "mes", frameId: "one" } };
    assert.equal(portalFrameEventMatches(event, first, "mes", "one"), true);
    assert.equal(portalFrameEventMatches(event, first, "finance", "one"), false);
    assert.equal(portalFrameEventMatches(event, second, "mes", "one"), false);
    await assert.rejects(startPortalFrame({
        location: { href: "https://portal.example.net/?mciSubsystem=mes&frame=" + "5".repeat(32) },
        origin: "https://portal.example.net", parent: {}
    }), /主工作台/);
});
