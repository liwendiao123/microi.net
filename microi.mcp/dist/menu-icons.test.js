import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveMenuIconClass } from './menu-icons.js';
import { harness } from './manifest-context-fixtures.js';
import { MicroiClient } from './microi-client.js';
test('菜单按业务语义选择已注册图标，未知名称稳定分散', () => {
    assert.equal(resolveMenuIconClass('客户管理'), 'UserFilled');
    assert.equal(resolveMenuIconClass('产品管理'), 'Goods');
    assert.equal(resolveMenuIconClass('合同管理'), 'DocumentChecked');
    assert.equal(resolveMenuIconClass('回款管理'), 'Wallet');
    const fallback = Array.from({ length: 20 }, (_, i) => resolveMenuIconClass(`模块${i}`));
    assert.ok(new Set(fallback).size > 5);
    assert.equal(resolveMenuIconClass('模块甲'), resolveMenuIconClass('模块甲'));
});
test('不接受 URL、HTML 或脚本作为侧栏类名', () => {
    for (const value of ['https://example.test/icon.png', '<svg onload=alert(1)>', 'javascript:alert(1)', 'UserFilled\nonclick']) {
        assert.throws(() => resolveMenuIconClass('客户管理', value), /iconClass/);
    }
});
for (const existing of ['', 'Calendar']) {
    test(`旧后端创建回读与幂等兼容：已有图标=${existing || '空'}`, async (t) => {
        let saved = existing;
        const updates = [];
        const original = globalThis.fetch;
        const client = new MicroiClient({ apiBaseUrl: 'https://microi.test', osClient: 'fixture', username: '', password: '', token: 'fixture-token' });
        t.after(() => { globalThis.fetch = original; client.destroy(); });
        globalThis.fetch = async (input, options) => {
            const body = JSON.parse(String(options?.body || '{}'));
            const url = String(input);
            let result;
            if (url.endsWith('/CreateModule'))
                result = { Code: 1, Data: { ModuleId: 'menu-1', Skipped: true } };
            else if (url.endsWith('/GetModule'))
                result = { Code: 1, Data: { Id: 'menu-1', IconClass: saved, Icon: 'https://example.test/original.webp' } };
            else if (url.endsWith('/UpdateModule')) {
                updates.push(body);
                saved = body.IconClass;
                result = { Code: 1, Data: { ModuleId: 'menu-1' } };
            }
            else
                throw Error(url);
            return new Response(JSON.stringify(result), { status: 200, headers: { 'Content-Type': 'application/json' } });
        };
        const first = await client.createModule({ Name: '客户管理', Icon: 'https://example.test/new.webp', IconClass: 'UserFilled' });
        assert.equal(first.Code, 1, JSON.stringify(first));
        assert.equal(first.Data.IconClass, existing || 'UserFilled');
        assert.equal(updates.length, existing ? 0 : 1);
        if (updates.length) {
            assert.equal(updates[0].IconClass, 'UserFilled');
            assert.equal(updates[0].Icon, undefined);
        }
        const count = updates.length;
        assert.equal((await client.createModule({ Name: '客户管理' })).Code, 1);
        assert.equal(updates.length, count, '重复创建不覆盖已有正确图标');
    });
}
test('旧后端虚假成功但未保存图标时拒绝宣称创建验收通过', async (t) => {
    const original = globalThis.fetch;
    const client = new MicroiClient({ apiBaseUrl: 'https://microi.test', osClient: 'fixture', username: '', password: '', token: 'fixture-token' });
    t.after(() => { globalThis.fetch = original; client.destroy(); });
    globalThis.fetch = async (input) => new Response(JSON.stringify(String(input).endsWith('/GetModule')
        ? { Code: 1, Data: { Id: 'menu-1', IconClass: '' } }
        : { Code: 1, Data: { ModuleId: 'menu-1' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    assert.equal((await client.createModule({ Name: '产品管理' })).Code, 0);
});
test('Manifest 创建沿用窄范围模块更新并回读三个工具栏开关', async (t) => {
    const original = globalThis.fetch;
    const client = new MicroiClient({ apiBaseUrl: 'https://microi.test', osClient: 'fixture', username: '', password: '', token: 'fixture-token' });
    t.after(() => { globalThis.fetch = original; client.destroy(); });
    const updates = [];
    const row = { Id: 'menu-1', IconClass: 'UserFilled', HideFormFieldSearch: 1, HideFormRecordSearch: 0 };
    globalThis.fetch = async (input, options) => {
        const url = String(input);
        let result;
        if (url.endsWith('/CreateModule'))
            result = { Code: 1, Data: { ModuleId: row.Id, Skipped: true } };
        else if (url.endsWith('/GetModule'))
            result = { Code: 1, Data: row };
        else if (url.endsWith('/UpdateModule')) {
            const patch = JSON.parse(String(options?.body));
            updates.push(patch);
            Object.assign(row, patch);
            result = { Code: 1, Data: { ModuleId: row.Id } };
        }
        else
            throw Error(url);
        return new Response(JSON.stringify(result), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const patch = { Name: '客户管理', HideFormFieldSearch: 1, HideFormRecordCount: 1 };
    assert.equal((await client.createModule(patch)).Code, 1);
    assert.deepEqual(updates, [{ OsClient: 'fixture', ModuleId: row.Id, HideFormRecordCount: 1 }]);
    assert.equal((await client.createModule(patch)).Code, 1);
    assert.equal(updates.length, 1);
    assert.equal(row.HideFormRecordSearch, 0);
});
test('侧栏 IconClass 与桌面图片 Icon 独立，兼容旧 icon 类名', () => {
    assert.equal(resolveMenuIconClass('客户管理', 'Calendar', 'https://example.test/icon.webp'), 'Calendar');
    assert.equal(resolveMenuIconClass('客户管理', undefined, 'https://example.test/icon.webp'), 'UserFilled');
    assert.equal(resolveMenuIconClass('客户管理', undefined, 'el-icon-star-on'), 'el-icon-star-on');
});
test('Manifest 菜单把图标写入实际侧栏字段，保留图片地址', async () => {
    const fixture = harness();
    const result = await fixture.call('microi_generate_system', {
        manifest: { name: '图标回归', modules: [
                { name: '客户管理', openType: 'SecondMenu', icon: 'https://example.test/customer.webp' },
                { name: '产品管理', openType: 'SecondMenu', iconClass: 'Box' },
            ] }, dryRun: false, confirmExecution: 'tenant',
    });
    assert.notEqual(result.isError, true, JSON.stringify(result));
    const rows = fixture.calls.filter(call => call.method === 'createModule').map(call => call.value);
    assert.equal(rows[0].IconClass, 'UserFilled');
    assert.equal(rows[0].Icon, 'https://example.test/customer.webp');
    assert.equal(rows[1].IconClass, 'Box');
});
//# sourceMappingURL=menu-icons.test.js.map