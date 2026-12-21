import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as signalR from "@microsoft/signalr";
import * as realtime from "../src/utils/realtime-connection.js";
import {
    REALTIME_RETRY_DELAYS_MS,
    buildRealtimeHubUrl,
    getRealtimeRetryDelay,
    getRealtimeStatusText
} from "../src/utils/realtime-connection.js";

test("SignalR automatic reconnect uses a bounded backoff", () => {
    assert.deepEqual([...REALTIME_RETRY_DELAYS_MS], [0, 2000, 5000, 10000, 30000]);
    REALTIME_RETRY_DELAYS_MS.forEach((delay, previousRetryCount) => {
        assert.equal(getRealtimeRetryDelay({ previousRetryCount }), delay);
    });
    assert.equal(getRealtimeRetryDelay({ previousRetryCount: REALTIME_RETRY_DELAYS_MS.length }), null);
    assert.match(getRealtimeStatusText("Exhausted"), /已暂停/);
});

test("hub URL carries the explicit tenant and device identity", () => {
    const url = new URL(buildRealtimeHubUrl(
        "https://api.example.com/",
        "lx wb",
        "device/1"
    ));
    assert.equal(url.pathname, "/diy-websocket");
    assert.equal(url.searchParams.get("OsClient"), "lx wb");
    assert.equal(url.searchParams.get("DeviceClientId"), "device/1");
});

test("main connection reads a fresh token and exposes all visible states", () => {
    const source = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
    const navbar = readFileSync(
        new URL("../src/layout/components/Navbar.vue", import.meta.url),
        "utf8"
    );

    assert.match(source, /accessTokenFactory:\s*\(\)\s*=>\s*isCurrentRealtimeIdentity\(identity\)\s*\?\s*DiyCommon\.getToken\(\)/);
    assert.match(source, /withAutomaticReconnect\([\s\S]*?getRealtimeRetryDelay/);
    assert.match(source, /buildRealtimeHubUrl\(identity\.apiBase, identity\.osClient/);
    assert.match(source, /__microiIdentityKey/);
    assert.match(navbar, /RealtimeStatusText/);
    assert.match(navbar, /chat-realtime-indicator__dot/);
});

// 用入口真实的连接管理逻辑模拟代理阻断、Token 轮换和租户切换，避免只匹配配置字符串。
function chatSession(start) {
    const source = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
    const connectionCode = source.slice(source.indexOf("let websocketInitialRetryCount"), source.indexOf("window.getRealtimeConnectionState"));
    const attempts = [];
    const properties = {};
    const session = { token: "first", tenant: "demo" };
    class Builder {
        withUrl(url, options) {
            this.url = url;
            this.options = options;
            return this;
        }
        withAutomaticReconnect(policy) {
            this.policy = policy;
            return this;
        }
        build() {
            return this;
        }
        onreconnecting(callback) { this.reconnecting = callback; }
        onreconnected(callback) { this.reconnected = callback; }
        onclose(callback) { this.closed = callback; }
        async start() {
            attempts.push(this);
            await start?.(this, session);
            this.state = "Connected";
        }
        async stop() { this.stopped = true; }
    }
    const events = [];
    const context = {
        ...realtime,
        app: { config: { globalProperties: properties } },
        websocket: { HubConnectionBuilder: Builder, HttpTransportType: { WebSockets: 1 } },
        window: { dispatchEvent: event => events.push(event), setTimeout: () => 1, clearTimeout() {} },
        console: { error() {} },
        CustomEvent: class { constructor(type, { detail }) { Object.assign(this, { type, detail }); } },
        dispatchRealtimeState: value => value,
        DiyCommon: {
            GetApiBase: () => "https://example.test",
            GetOsClient: () => session.tenant,
            GetDid: () => "device",
            getToken: () => session.token
        },
        useDiyStore: () => ({ GetCurrentUser: { Id: "a" }, IsPhoneView: false }),
        getPortalFrame: () => null,
        isWebosEmbeddedRuntime: false
    };
    const connect = vm.runInNewContext(connectionCode + "\n() => startRealtimeConnection(currentRealtimeIdentity())", context);
    return { connect, attempts, properties, session, events };
}

test("聊天首连和自动重连使用直连，重连读取续签的 Token，允许空连接 ID", async () => {
    const room = chatSession();
    await Promise.all([room.connect(), room.connect()]);
    assert.equal(room.attempts.length, 1);
    const ws = room.properties.$websocket;
    assert.equal(ws.options.transport, 1);
    assert.equal(ws.options.skipNegotiation, true);
    assert.equal(ws.options.accessTokenFactory(), "first");
    assert.equal(ws.keepAliveIntervalInMilliseconds, 15000);
    room.session.token = "renewed";
    assert.equal(ws.options.accessTokenFactory(), "renewed");
    assert.equal(ws.policy.nextRetryDelayInMilliseconds({ previousRetryCount: 5 }), null);
    ws.reconnected(undefined);
    assert.deepEqual(room.events.map(event => event.detail.state), ["Connected", "Reconnected"]);
});

test("聊天首次直连失败才协商，清理失败连接并只发布一次成功事件", async () => {
    const room = chatSession(ws => {
        if (ws.options.skipNegotiation) throw new Error("Upgrade blocked");
    });
    await room.connect();
    assert.equal(room.attempts.length, 2);
    assert.equal(room.attempts[0].stopped, true);
    assert.equal(room.attempts[1].options.skipNegotiation, undefined);
    assert.equal(room.attempts[1].options.transport, undefined);
    assert.equal(room.properties.$websocket, room.attempts[1]);
    assert.equal(room.events.length, 1);
});

test("直连期间切换租户，旧地址不能携带新身份进行协商", async () => {
    const room = chatSession((ws, session) => {
        session.tenant = "another";
        session.token = "different";
        throw new Error("Upgrade blocked");
    });
    await room.connect();
    assert.equal(room.attempts.length, 1);
    assert.equal(room.attempts[0].options.accessTokenFactory(), "");
    assert.equal(room.events.length, 0);
});

test("SignalR 主动停止和明确的拒绝授权均不触发兼容重试", async () => {
    for (const error of [new signalR.AbortError(), new signalR.HttpError("unauthorized", 401), new signalR.HttpError("forbidden", 403)]) {
        let stopped = 0;
        const createConnection = () => ({
            async start() { throw error; },
            async stop() { stopped++; }
        });
        await assert.rejects(realtime.startRealtimeHub(signalR, createConnection, () => true), error);
        assert.equal(stopped, 1);
    }
});

test("双重建连失败清理两次，后续重试交给原有退避策略", async () => {
    const room = chatSession(() => { throw new Error("offline"); });
    await room.connect();
    assert.equal(room.attempts.length, 2);
    assert.ok(room.attempts.every(ws => ws.stopped));
    assert.equal(room.events.length, 0);
});
