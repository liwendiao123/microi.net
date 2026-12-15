import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const loader = readFileSync(new URL('../public/static/js/microi.loading.js', import.meta.url), 'utf8');
const entry = { tagName: 'SCRIPT', type: 'module', src: 'https://app.example/static/js/index-123.js' };

function startup(userAgent = 'Android Mobile Chrome/150.0 MicroiApp') {
    const callbacks = {};
    const elements = {};
    const intervals = new Set();
    const classes = new Set();
    let time = 0;
    let reloads = 0;
    const document = {
        getElementById(id) {
            return elements[id] ??= {
                style: {},
                classList: {
                    add: name => classes.add(name),
                    remove: name => classes.delete(name),
                    contains: name => classes.has(name)
                }
            };
        },
        querySelector: () => null,
        querySelectorAll: () => [entry]
    };
    const runtime = {
        navigator: { userAgent },
        document,
        location: { reload() { reloads++; } },
        Date: { now: () => time },
        setInterval(callback) { intervals.add(callback); return callback; },
        clearInterval(callback) { intervals.delete(callback); },
        setTimeout: () => 1,
        addEventListener(event, callback) { callbacks[event] = callback; }
    };
    runtime.window = runtime;
    vm.runInNewContext(loader, runtime);
    return {
        callbacks, elements, classes, runtime,
        advance(milliseconds) {
            time += milliseconds;
            for (const callback of [...intervals]) callback();
        },
        reloads: () => reloads
    };
}

test('入口模块严格模式错误立即显示手机重试，忽略后续进度更新', () => {
    const app = startup();
    app.callbacks.error({
        filename: entry.src,
        message: 'Uncaught SyntaxError: In strict mode code, functions can only be declared at top level or inside a block.',
        error: new SyntaxError()
    });
    assert.ok(app.classes.has('startup-failed'));
    app.advance(500);
    const detail = app.elements.startupErrorMessage.textContent;
    assert.match(detail, /SyntaxError/);
    assert.match(detail, /重新加载/);
    assert.doesNotMatch(detail, /Ctrl|360|电脑/);
    assert.equal(app.elements.loadPercent.textContent, '启动失败');
    app.elements.startupRetry.onclick();
    assert.equal(app.reloads(), 1);
});

test('内存保护时启动页面展示业务原因和后端退避时间', () => {
    const app = startup();
    app.callbacks['microi:app-boot-failed']({ detail: {
        kind: 'service', message: '当前服务节点内存压力较高', busy: true, retryAfterSeconds: 10
    } });
    assert.equal(app.elements.loadPercent.textContent, '服务繁忙');
    assert.match(app.elements.startupErrorMessage.textContent, /内存压力/);
    assert.match(app.elements.startupStatus.textContent, /10 秒/);
    assert.doesNotMatch(app.elements.startupErrorMessage.textContent, /网络连接/);
    app.elements.startupRetry.onclick();
    assert.equal(app.reloads(), 1);
});

test('模块下载和动态导入失败归到脚本，桌面保留刷新提示', () => {
    const app = startup('Chrome/150.0');
    app.callbacks.error({ target: entry });
    assert.match(app.elements.startupErrorMessage.textContent, /Ctrl\+F5/);
    const dynamic = startup();
    dynamic.callbacks['microi:app-boot-failed']({ detail: { kind: 'script', message: '模块解析失败' } });
    assert.match(dynamic.elements.startupStatus.textContent, /脚本/);
    assert.match(dynamic.elements.startupErrorMessage.textContent, /模块解析失败/);
});

test('可选脚本出错、挂载后后端慢响应均允许继续，页面就绪后才显示 100%', () => {
    const app = startup();
    app.callbacks.error({ filename: 'https://cdn.example/optional.js', error: new SyntaxError(), message: 'optional' });
    assert.equal(app.classes.has('startup-failed'), false);
    app.callbacks['microi:app-mounted']();
    app.runtime.LoadRate(100);
    for (let tick = 0; tick < 120; tick++) app.advance(500);
    assert.match(app.elements.startupStatus.textContent, /等待/);
    assert.notEqual(app.elements.loadPercent.textContent, '100%');
    assert.equal(app.classes.has('startup-failed'), false);
    app.callbacks['microi:app-ready']();
    assert.equal(app.elements.loadPercent.textContent, '100%');
});

test('启动超时独立于模拟百分比，迟到的就绪事件可正常撤销故障状态', () => {
    const app = startup();
    app.advance(46000);
    assert.ok(app.classes.has('startup-failed'));
    app.callbacks['microi:app-ready']();
    assert.equal(app.classes.has('startup-failed'), false);
    assert.equal(app.elements.loadPercent.textContent, '100%');
});
