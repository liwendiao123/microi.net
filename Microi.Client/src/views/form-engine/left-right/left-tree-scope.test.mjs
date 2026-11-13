import test from 'node:test';
import assert from 'node:assert/strict';
import { loadLeftTreeScope, nodeScopeWhere } from './left-tree-scope.mjs';
const config = { Id: 'config', RightLoadDescendants: 1, ZibiaoGLZD: 'DeptId', GuanlianPPLJ: '=' };
const node = { Id: 'selected' };
const response = () => ({ Code: 1, Data: { Protocol: 'LeftTreeScope/1', MenuId: 'menu', ConfigId: 'config',
    SelectedId: 'selected', IncludeDescendants: true, RightField: 'DeptId', Comparison: '=', Values: ['selected', 'child'] } });
test('default/false config stays on original single-node path without request', async () => {
    for (const value of [undefined, null, false, 0, '1']) {
        assert.equal(await loadLeftTreeScope({ ...config, RightLoadDescendants: value }, node, 'menu', () => assert.fail('no POST')), null);
    }
});
test('scope request has only current menu and selected node; equality uses structured In', async () => {
    const calls = []; const scope = await loadLeftTreeScope(config, node, 'menu', async (...args) => { calls.push(args); return response(); });
    assert.deepEqual(calls, [['/apiengine/platform-left-tree-scope', { SysMenuId: 'menu', SelectedId: 'selected' }]]);
    assert.deepEqual(scope.where, [{ Name: 'DeptId', Type: 'In', Value: '["selected","child"]' }]);
    assert.deepEqual(nodeScopeWhere(scope), scope.where);
});
test('cross-menu/config/node/field and malformed/duplicate result fail closed', async () => {
    for (const change of [{ MenuId: 'other' }, { ConfigId: 'other' }, { SelectedId: 'other' }, { RightField: 'Owner' },
        { Values: [] }, { Values: ['x', 'x'] }, { Values: [null] }, { IncludeDescendants: false }]) {
        const reply = response(); Object.assign(reply.Data, change);
        await assert.rejects(loadLeftTreeScope(config, node, 'menu', async () => reply));
    }
});
test('rejection/network Unknown never returns an empty scope or automatically retries', async () => {
    let count = 0;
    await assert.rejects(loadLeftTreeScope(config, node, 'menu', async () => { count++; throw new Error('timeout'); }));
    assert.equal(count, 1);
    await assert.rejects(loadLeftTreeScope(config, node, 'menu', async () => ({ Code: 0, Msg: 'NoAuth' })));
});
test('Like descendant filters stay grouped, and custom node events must acknowledge scope', async () => {
    const reply = response(); reply.Data.Comparison = 'Like';
    const scope = await loadLeftTreeScope({ ...config, GuanlianPPLJ: 'Like' }, node, 'menu', async () => reply);
    assert.equal(scope.where[0].GroupStart, true); assert.equal(scope.where[1].GroupEnd, true); assert.equal(scope.where[1].AndOr, 'OR');
    assert.throws(() => nodeScopeWhere(scope, { PropsWhere: [{ Name: 'DeptId', Value: 'selected' }] }));
    const custom = { TreeScopeApplied: true, PropsWhere: [{ Name: 'DeptIds', Type: 'Like', Value: '"child"' }] };
    assert.deepEqual(nodeScopeWhere(scope, custom), custom.PropsWhere);
    assert.notEqual(nodeScopeWhere(scope, custom), custom.PropsWhere);
});
