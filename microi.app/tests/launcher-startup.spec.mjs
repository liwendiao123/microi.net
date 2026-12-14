import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const launcher = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(match => match[1]).join('\n').replace('printerBridge: false', 'printerBridge: true');

test('5+ 把原生加载器放在独立脚本中，保护远程模块的严格模式', () => {
    // Android 基座的 javascript: 标签在普通脚本中有效，在模块中会形成非法的带标签函数声明。
    const nativeScript = 'javascript:function __load__plus__(){}';
    const entry = 'window.started = true;';
    const strictEntry = source => new vm.Script('"use strict";\n' + source);
    assert.throws(() => strictEntry(nativeScript + entry), SyntaxError);
    const mode = manifest.plus.launchwebview.plusrequire;
    const runtime = vm.createContext({ window: {} });
    strictEntry(mode === 'ahead' ? nativeScript + entry : entry).runInContext(runtime);
    assert.equal(mode, 'normal');
    new vm.Script(nativeScript).runInContext(runtime);
    assert.equal(runtime.window.started, true);
    assert.equal(typeof runtime.__load__plus__, 'function');
});

function launch({ connected = true, alreadyReady = false } = {}) {
    const events = {};
    const jobs = [];
    const calls = [];
    const elements = new Map();
    const document = {
        getElementById(id) {
            if (!elements.has(id)) elements.set(id, { style: {} });
            return elements.get(id);
        },
        addEventListener(event, handler) { events[event] = handler; }
    };
    const plus = {
        os: { name: 'Android' },
        navigator: { closeSplashscreen() {}, setStatusBarStyle() {}, setStatusBarBackground() {} },
        webview: { currentWebview: () => ({ appendJsFile: path => calls.push(path) }) },
        networkinfo: { CONNECTION_NONE: 1, getCurrentType: () => connected ? 3 : 1 }
    };
    const runtime = {
        document,
        location: { replace: url => calls.push(url) },
        localStorage: { getItem: key => key === 'microi_apk_server_url' ? 'https://target.example/' : null },
        setTimeout: (fn, delay) => jobs.push({ fn, delay }),
        setInterval() { throw new Error('壳内不应模拟进度'); }
    };
    runtime.window = runtime;
    if (alreadyReady) runtime.plus = plus;
    vm.runInNewContext(launcher, runtime);
    runtime.plus = plus;
    return { calls, document, events, jobs, runtime, connect() { connected = true; } };
}

test('plusready 到达后先注册打印桥，立即跳转一次，迟到的兜底不会重复导航', () => {
    const app = launch();
    assert.deepEqual(app.calls, []);
    app.events.plusready();
    const expected = ['_www/printer-bridge.js', 'https://target.example/'];
    assert.deepEqual(app.calls, expected);
    app.events.plusready();
    for (const job of app.jobs) job.fn();
    assert.deepEqual(app.calls, expected);
});

test('原生对象已就绪时直接启动，离线重试先复查网络再导航', () => {
    const app = launch({ connected: false, alreadyReady: true });
    assert.equal(app.document.getElementById('errorPanel').style.display, 'flex');
    app.runtime.retryLoad();
    assert.deepEqual(app.calls, ['_www/printer-bridge.js']);
    app.connect();
    app.runtime.retryLoad();
    assert.deepEqual(app.calls, ['_www/printer-bridge.js', 'https://target.example/']);
});
