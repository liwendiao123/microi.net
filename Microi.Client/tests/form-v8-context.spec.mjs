import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { parse } from '@vue/compiler-sfc';
import { createFormBoundSetter } from '../src/views/form-engine/form-v8-context.js';

function fixture() {
    const writes = [];
    const host = { FormDiyTableModel: { Id: 'record1' }, _v8FormGeneration: 1,
        FormSet(...args) { writes.push(args); this.FormDiyTableModel[args[0]] = args[1]; return 'saved'; } };
    return { host, writes, set: createFormBoundSetter(host) };
}
test('当前表单的正常 FormSet 参数、事件链和返回值保持不变', () => {
    const { host, writes, set } = fixture();
    assert.equal(set('Phone', 0, { Name: 'Phone' }), 'saved');
    assert.equal(host.FormDiyTableModel.Phone, 0); assert.equal(writes.length, 1);
});
test('切换为新表单对象后旧事件不能通过同一个组件回写新记录', () => {
    const { host, writes, set } = fixture();
    host.FormDiyTableModel = { Id: 'record2' };
    assert.equal(set('Phone', 'old-result'), false); assert.equal(writes.length, 0);
});
test('同一对象切记录、重开同记录和卸载都使旧事件失效', () => {
    for (const change of [host => { host.FormDiyTableModel.Id = 'record2'; }, host => { host._v8FormGeneration++; }, host => { host._isDestroyed = true; }]) {
        const { host, writes, set } = fixture(); change(host);
        assert.equal(set('Phone', 'old-result'), false); assert.equal(writes.length, 0);
    }
});

test('真实 diy-form 初始化及缓存刷新都绑定表单上下文，不只测试未接线的辅助函数', () => {
    const require = createRequire(new URL('../../microi.mcp/package.json', import.meta.url));
    const ts = require('typescript');
    const script = parse(fs.readFileSync(new URL('../src/views/form-engine/diy-form.vue', import.meta.url), 'utf8')).descriptor.script.content;
    const tree = ts.createSourceFile('form.js', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const methods = new Map();
    function walk(node) {
        if (ts.isMethodDeclaration(node) && ['SetV8DefaultValue', 'RefreshCachedV8Context'].includes(node.name.getText(tree))) methods.set(node.name.getText(tree), node.getText(tree));
        ts.forEachChild(node, walk);
    }
    walk(tree);
    for (const source of methods.values()) {
        const fn = new Function('createFormBoundSetter', 'initV8ScanCode', 'initV8IdentityVerification', 'initV8Print', `return ({${source}})[${JSON.stringify(source.slice(0, source.indexOf('(')).trim())}];`)(createFormBoundSetter, () => {}, () => {}, () => {});
        const { host, writes } = fixture();
        host.DiyCommon = { IsNull: value => value === undefined || value === null || value === '', GetOsClient: () => 'test', GetClientType: () => 'PC', BindV8FormEngine() {} };
        const V8 = {}; fn.call(host, V8);
        host.FormDiyTableModel = { Id: 'next' };
        assert.equal(V8.FormSet('Phone', 'old'), false); assert.equal(writes.length, 0);
    }
    assert.equal(methods.size, 2);
});
