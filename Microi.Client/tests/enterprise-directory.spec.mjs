import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from '@vue/compiler-sfc';
import { directoryCanonical, directoryHash, directoryIds, directoryResolutionRows,
    validateDirectoryResolutions, directoryRoleTree, directoryMenuGrants } from '../src/utils/enterprise-directory.js';
import { setRoleMenuChecked, ensureRoleMenuPathReadable } from '../src/views/system/utils/sysrole-menu-permission.js';

test('browser optimistic hashes match canonical UTF-8 snapshots for Chinese and explicit empty values', async () => {
    const snapshot = { Name: '采购部', Avatar: '', Extra: null, Nested: { State: 0, Enabled: false } };
    const expected = createHash('sha256').update(JSON.stringify(directoryCanonical(snapshot))).digest('hex');
    assert.equal(await directoryHash(snapshot), expected);
    assert.notEqual(await directoryHash({ Name: '' }), await directoryHash({}));
});

test('legacy IDs accept stable Id objects and never use a display name as identity', () => {
    assert.deepEqual(directoryIds('[{"Id":"role-1","Name":"经理","Level":1}]'), ['role-1']);
    assert.deepEqual(directoryIds('["job-1","job-2"]'), ['job-1', 'job-2']);
    assert.throws(() => directoryIds('[{"Name":"同名人员"}]'), /稳定 Id/);
    assert.deepEqual(directoryIds('[["dept-1","dept-2"],{"Id":"dept-2"}]'), ['dept-1', 'dept-2']);
    assert.throws(() => directoryIds('{"Id":"wrong-shape"}'));
});

test('candidate suggestions are not preselected as identity bindings', () => {
    const rows = directoryResolutionRows({ SummaryJson: JSON.stringify({ Candidates: [
        { Kind: 'User', TargetId: 'old-1', CandidateSourceIds: [{ Id: 'candidate-1' }], Protected: false },
        { Kind: 'User', TargetId: 'admin', CandidateSourceIds: [], Protected: true }
    ] }) });
    assert.equal(rows[0].Disposition, '');
    assert.equal(rows[0].SourceId, '');
    assert.equal(rows[1].Disposition, 'KeepLocal');
    assert.throws(() => validateDirectoryResolutions(rows), /核对/);
    rows[0].Disposition = 'Bind';
    rows[0].SourceId = 'candidate-1';
    assert.deepEqual(validateDirectoryResolutions(rows), [{ Kind: 'User', TargetId: 'old-1',
        Disposition: 'Bind', SourceId: 'candidate-1', NewAccount: '' }]);
});

test('role permission editing uses the target menu tree and preserves parent path read access', () => {
    const catalog = { Menus: [
        { Id: 'target-root', Name: '采购', ParentId: '', MoreBtns: [] },
        { Id: 'target-child', Name: '订单', ParentId: 'target-root', MoreBtns: [{ Id: 'target-button', Name: '审核' }] }
    ], Limits: [] };
    const tree = directoryRoleTree(catalog, 'role-1');
    const child = tree.roots[0]._Child[0];
    setRoleMenuChecked(child, true);
    ensureRoleMenuPathReadable(child, tree.parentById);
    const grants = directoryMenuGrants(tree.roots);
    assert.deepEqual(JSON.parse(grants[0].Permission), ['Read']);
    assert.ok(JSON.parse(grants[1].Permission).includes('target-button'));
    assert.equal(catalog.Menus[0]._Check, undefined);
});

test('role tree rejects cycles without silently dropping the inaccessible portion', () => {
    assert.throws(() => directoryRoleTree({ Menus: [
        { Id: 'A', ParentId: 'B' }, { Id: 'B', ParentId: 'A' }
    ], Limits: [] }, 'role-1'), /循环/);
});

test('existing menu hosts embed the directory panel without introducing a separate route', () => {
    for (const file of ['../src/views/form-engine/diy-table.vue', '../src/views/form-engine/left-right/LeftTreeJoinRightForm.vue']) {
        const source = readFileSync(new URL(file, import.meta.url), 'utf8');
        assert.match(source, /EnterpriseDirectoryPanel/);
    }
    const source = readFileSync(new URL('../src/views/system/components/enterprise-directory-panel.vue', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /router\.push|window\.location\s*=/);
    assert.match(source, /platform-enterprise-directory/);
});

function directoryPanel() {
    const source = readFileSync(new URL('../src/views/system/components/enterprise-directory-panel.vue', import.meta.url), 'utf8');
    const script = parse(source).descriptor.script.content.replace(/^import\s[\s\S]*?;\s*/gm, '').replace('export default', 'return');
    return new Function('Connection', 'Refresh', 'VideoPlay', 'SysroleMenuPermissionRow', script)({}, {}, {}, {});
}

test('role scope without a managed system never loads editable master roles', async () => {
    const component = directoryPanel();
    const calls = [];
    const context = {
        generation: 0, section: 'directory', selectedKind: 'Role', target: 'main', owner: 'main',
        managedSystems: [], rows: [{ Id: 'stale-master-role' }], roleCatalog: { Roles: [{ Id: 'stale-master-role' }] },
        call: async (...parameters) => { calls.push(parameters); return { Rows: [{ Id: 'master-role' }] }; }
    };
    await component.methods.loadSection.call(context);
    assert.equal(context.target, '');
    assert.deepEqual(context.rows, []);
    assert.deepEqual(context.roleCatalog, { Roles: [], Menus: [], Limits: [] });
    assert.deepEqual(calls, []);
});

test('role scope chooses an enrolled system and preserves its actual permission catalog', async () => {
    const component = directoryPanel();
    const catalog = { Roles: [{ Id: 'target-role' }], Menus: [], Limits: [] };
    const calls = [];
    const context = {
        generation: 0, section: 'directory', selectedKind: 'Role', target: '', owner: 'main', page: 1,
        managedSystems: [{ OsClient: 'enrolled' }], rows: [],
        call: async (...parameters) => { calls.push(parameters); return { Rows: catalog.Roles, RoleCatalog: catalog }; }
    };
    await component.methods.loadSection.call(context);
    assert.deepEqual(calls, [['Read', { Target: 'enrolled', Kind: 'Role', Page: 1 }]]);
    assert.equal(context.target, 'enrolled');
    assert.deepEqual(context.rows, catalog.Roles);
    assert.equal(context.roleCatalog, catalog);
});
