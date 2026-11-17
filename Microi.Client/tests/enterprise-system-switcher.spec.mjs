import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from '@vue/compiler-sfc';

const component = name => parse(readFileSync(new URL(`../src/layout/components/${name}.vue`, import.meta.url), 'utf8')).descriptor;
const switcher = component('EnterpriseSystemSwitcher');
const methods = new Function(switcher.script.content.replace(/^import .+;$/gm, '').replace('export default', 'return')).call({}).methods;

test('system switch is immediately after personal center in the account dropdown and has no separate navbar trigger', () => {
    const navbar = component('Navbar').template.content;
    const account = navbar.slice(navbar.indexOf('<el-dropdown class="avatar-container'), navbar.indexOf('<!-- 遮罩层 -->'));
    assert.match(account, /OpenPersonalSettings[\s\S]*?<\/el-dropdown-item>\s*<el-dropdown-item @click="\$refs\.enterpriseSystemSwitcher\.open\(\)">[\s\S]*?切换系统[\s\S]*?OpenChangePassword/);
    assert.equal((navbar.match(/<EnterpriseSystemSwitcher/g) || []).length, 1);
    assert.match(navbar, /<\/el-dropdown>\s*<\/div>\s*<EnterpriseSystemSwitcher ref="enterpriseSystemSwitcher"/);
    assert.doesNotMatch(switcher.template.content, /@click="open"/);
});

test('opening the account switcher reloads authorized systems and handles an empty membership', async () => {
    const calls = [];
    const context = { systems: [{ OsClient: 'old' }], DiyCommon: { ApiEngine: { Run: async (...args) => {
        calls.push(args);
        return { Code: 1, Data: { Systems: [] } };
    } } } };
    await methods.open.call(context);
    assert.deepEqual(calls, [['platform-enterprise-session', { Action: 'Systems' }]]);
    assert.equal(context.visible, true);
    assert.equal(context.loading, false);
    assert.equal(context.error, '');
    assert.deepEqual(context.systems, []);
});

test('opening failure clears stale memberships and exposes the failure without leaving a spinner', async () => {
    const context = { systems: [{ OsClient: 'old' }], DiyCommon: { ApiEngine: { Run: async () => { throw new Error('网络不可用'); } } } };
    await methods.open.call(context);
    assert.equal(context.loading, false);
    assert.equal(context.error, '网络不可用');
    assert.deepEqual(context.systems, []);
});
