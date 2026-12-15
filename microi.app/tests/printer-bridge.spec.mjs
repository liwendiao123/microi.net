import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const origin = 'https://mobile.example.org';
const source = readFileSync(new URL('../printer-bridge.js', import.meta.url), 'utf8')
    .replace('__MICROI_APP_ORIGIN__', origin).replace('__MICROI_APP_ID__', 'demo');

function fixture({site = origin, sdk = 30, transport = 'spp'} = {}) {
    const values = new Map([['microi_ble_info', JSON.stringify({transport, deviceId: '11:22:33:44:55:66'})]]);
    const listeners = {};
    let status = 'idle';
    const calls = [];
    const actions = {
        getAssets: () => ({}),
        open: file => { assert.equal(file, 'apps/demo/www/printer.dex'); return {}; },
        available: () => 512,
        allocateDirect: () => ({}),
        newChannel: () => ({}),
        read: () => 512,
        flip() {}, close() {}, getClassLoader() {},
        loadClass: name => { assert.equal(name, 'net.microi.print.PrinterChannel'); return {}; },
        newInstance: () => ({}),
        status: () => status,
        start: () => { status = 'connecting'; },
        send: data => { calls.push(atob(data)); status = 'writing'; return true; },
        cancel: () => { status = 'closed'; }
    };
    const android = {
        runtimeMainActivity: () => ({}),
        importClass: () => ({SDK_INT: sdk}),
        newObject: () => ({}),
        invoke: (_, key, ...args) => actions[key](...args)
    };
    const window = {
        plus: {android},
        addEventListener: (name, callback) => { listeners[name] = callback; },
        localStorage: {getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key)},
        sessionStorage: {getItem: () => null}
    };
    window.top = window;
    const document = {createElement: () => ({}), head: {appendChild() {}}};
    vm.runInNewContext(source, {window, document, location: {origin: site}, btoa, setTimeout});
    return {window, listeners, values, calls, setStatus(value) { status = value; }, status: () => status};
}

test('migrate only the remembered SPP connection on the configured origin without waking the printer', () => {
    const original = fixture();
    assert.equal(original.values.has('microi_ble_info'), false);
    assert.equal(original.values.has('microi_spp_info_v2'), true);
    assert.equal(original.status(), 'idle');
    assert.equal(fixture({transport: 'ble'}).values.has('microi_ble_info'), true);
    const other = fixture({site: 'https://other.example.org'});
    assert.equal(other.window.MicroiSpp, undefined);
    assert.equal(other.values.has('microi_ble_info'), true);
    assert.equal(fixture({sdk: 25}).window.MicroiSpp, undefined);
});

test('handshake yields, sends binary data only once, closes when the host page goes away', async () => {
    const runtime = fixture();
    const channel = runtime.window.MicroiSpp.open('11:22:33:44:55:66');
    assert.equal(runtime.status(), 'connecting');
    assert.equal(channel.isConnected(), false);
    runtime.setStatus('ready');
    await channel.ready;
    assert.ok(channel.isConnected());
    const writing = channel.write(Uint8Array.of(0, 128, 255));
    assert.equal(runtime.status(), 'writing');
    runtime.setStatus('ready');
    await writing;
    assert.deepEqual(runtime.calls, ['\x00\x80\xff']);
    runtime.listeners.pagehide();
    assert.equal(runtime.status(), 'closed');
    await assert.rejects(channel.write([1]), /断开/);
});

test('cancel and native timeouts release a pending connection without replay', async () => {
    for (const cancel of [true, false]) {
        const runtime = fixture();
        const channel = runtime.window.MicroiSpp.open('11:22:33:44:55:66');
        if (cancel) channel.close();
        else runtime.setStatus('error:经典蓝牙连接超时');
        await assert.rejects(channel.ready, cancel ? /取消/ : /超时/);
        assert.equal(channel.isConnected(), false);
        assert.deepEqual(runtime.calls, []);
    }
});
