import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compileTemplate, parse } from '@vue/compiler-sfc';
import { directoryCanonical, directoryHash, directoryIds, directoryResolutionRows,
    validateDirectoryResolutions, directoryRoleTree, directoryMenuGrants, directoryIsProtected, directoryAssignments,
    directoryAddMembers, directoryDepartmentTree, directoryDepartmentIds } from '../../Microi.Server/OfficialApplications/PlatformService/src/enterprise-directory.js';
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
    assert.equal(rows[0].Disposition, 'KeepLocal');
    assert.equal(rows[0].SourceId, '');
    assert.equal(rows[1].Disposition, 'KeepLocal');
    rows[0].Disposition = 'Bind';
    assert.throws(() => validateDirectoryResolutions(rows), /核对/);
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

test('existing tables open the built-in directory microservice through page and batch V8 actions', () => {
    const table = readFileSync(new URL('../src/views/form-engine/diy-table.vue', import.meta.url), 'utf8');
    const split = readFileSync(new URL('../src/views/form-engine/left-right/LeftTreeJoinRightForm.vue', import.meta.url), 'utf8');
    assert.match(split, /DiyTableRowlist/);
    assert.doesNotMatch(split, /EnterpriseDirectoryPanel/);
    assert.doesNotMatch(table, /EnterpriseDirectoryPanel|OpenEnterpriseDirectory/);
    assert.doesNotMatch(table, /EnterpriseDirectoryPageAction|EffectiveBatchSelectMoreBtns/);
    const resources = '../../Microi.Server/OfficialApplications/Resource/';
    const accountPackage = JSON.parse(readFileSync(new URL(`${resources}app.microi.sys_user.json`, import.meta.url)));
    const saasPackage = JSON.parse(readFileSync(new URL(`${resources}app.microi.saas-engine.json`, import.meta.url)));
    const tables = {
        '/mic-sys-user': 'sys_user', '/mic-job': 'diy_job', '/system/dept': 'sys_dept',
        '/system/role': 'sys_role', '/osclients': 'sys_osclients'
    };
    const dialogs = [];
    const V8 = { OpenAppDialog: options => dialogs.push(options) };
    for (const [route, tableName] of Object.entries(tables)) {
        const menu = [...accountPackage.SysMenus, ...saasPackage.SysMenus].find(item => item.Url === route);
        const button = JSON.parse(menu.PageBtns).find(item => item.Id.startsWith('mci-enterprise-directory-'));
        assert.ok(button);
        new Function('V8', button.V8Code)(V8);
        const dialog = dialogs.at(-1);
        assert.equal(dialog.AppKey, 'microi-platform-service');
        assert.equal(dialog.RoutePath, '/enterprise-directory');
        assert.equal(dialog.Data.TableName, tableName);
    }
    const users = accountPackage.SysMenus.find(menu => menu.Url === '/mic-sys-user');
    V8.TableRowSelected = [{ Id: 'user-1', Name: '成员', Account: 'member', State: 1, Level: 1, Password: 'private' }];
    const batch = JSON.parse(users.BatchSelectMoreBtns).find(button => button.Id === 'mci-enterprise-directory-assign');
    new Function('V8', batch.V8Code)(V8);
    assert.deepEqual(dialogs.at(-1).Data.SelectedRows, [{ Id: 'user-1', Name: '成员', Account: 'member', State: 1, Level: 1 }]);
    const bundle = saasPackage.ApplicationBundles.find(item => item.Application.AppKey === 'microi-platform-service');
    assert.ok(bundle.Routes.some(route => route.RoutePath === '/enterprise-directory'));
    const source = readFileSync(new URL('../../Microi.Server/OfficialApplications/PlatformService/src/EnterpriseDirectory.vue', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /router\.push|window\.location\s*=/);
    assert.match(source, /platform-enterprise-directory/);
    const { descriptor, errors } = parse(source);
    assert.deepEqual(errors, []);
    assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: 'EnterpriseDirectory.vue', id: 'enterprise-directory' }).errors, []);
});

function directoryPanel() {
    const source = readFileSync(new URL('../../Microi.Server/OfficialApplications/PlatformService/src/EnterpriseDirectory.vue', import.meta.url), 'utf8');
    const script = parse(source).descriptor.script.content.replace(/^import\s[\s\S]*?;\s*/gm, '').replace('export default', 'return');
    const icons = ['ArrowDown', 'Connection', 'Refresh', 'VideoPlay', 'Plus', 'User', 'OfficeBuilding', 'Postcard', 'Switch', 'Files', 'SysroleMenuPermissionRow'];
    const elements = ['ElAlert', 'ElButton', 'ElCheckbox', 'ElCheckboxGroup', 'ElDatePicker', 'ElDialog', 'ElForm', 'ElFormItem',
        'ElIcon', 'ElInput', 'ElOption', 'ElResult', 'ElSelect', 'ElSelectV2', 'ElTreeSelect', 'ElSkeleton', 'ElSwitch', 'ElTabPane', 'ElTable',
        'ElTableColumn', 'ElTabs', 'ElTag'];
    const bindings = [...icons, ...elements];
    return new Function(...bindings, 'markRaw', 'directoryModeLabels', 'directoryIsProtected', script)(
        ...bindings.map(() => ({})), value => value, {}, directoryIsProtected);
}

function panelContext(overrides = {}) {
    const component = directoryPanel();
    const context = { ...component.data(), kind: 'User', ...overrides };
    for (const [name, method] of Object.entries(component.methods)) context[name] ??= method.bind(context);
    for (const [name, getter] of Object.entries(component.computed)) {
        if (!(name in context)) Object.defineProperty(context, name, { get: getter.bind(context) });
    }
    return context;
}

test('opening the user directory requests only bootstrap and the visible page', async () => {
    const calls = [];
    let resolveBootstrap;
    const bootstrap = new Promise(resolve => { resolveBootstrap = resolve; });
    const context = panelContext({
        call: async (action, parameters) => {
            calls.push([action, parameters]);
            if (action === 'Bootstrap') return bootstrap;
            return { Rows: Array.from({ length: 100 }, (_, index) => ({ Id: `person-${index}` })) };
        }
    });
    const opening = context.open();
    assert.deepEqual(calls, [['Bootstrap', undefined], ['Read', { Kind: 'User', Page: 1 }]]);
    resolveBootstrap({ Actor: { Owner: 'main', IsMaster: true, Administrator: true, Installed: true }, Tenants: [] });
    await opening;
    assert.equal(context.rows.length, 100);
    assert.equal(context.initializing, false);
});

test('members list renders independently of its directory label lookup', async () => {
    const calls = [];
    let resolveLookup;
    const lookup = new Promise(resolve => { resolveLookup = resolve; });
    const context = panelContext({ visible: true, target: 'child', owner: 'main', section: 'members',
        call: async action => {
            calls.push(action);
            return action === 'Read' ? lookup : [{ Id: 'member' }];
        }
    });
    await context.loadSection();
    assert.deepEqual(calls, ['Members', 'Read']);
    assert.deepEqual(context.rows, [{ Id: 'member' }]);
    assert.equal(context.sectionLoading, false);
    resolveLookup({ Rows: [] });
    await context.loadRoot('User');
});

test('directory search starts on page one and keeps terms with subsequent pages', async () => {
    const queries = [];
    const context = panelContext({ target: 'main', owner: 'main', page: 7, directorySearch: '  星海  ',
        call: async (_, parameters) => { queries.push(parameters); return { Rows: [] }; } });
    await context.applyDirectorySearch();
    await context.loadSection();
    assert.deepEqual(queries.map(({ Page, Search }) => ({ Page, Search })), [
        { Page: 1, Search: '星海' }, { Page: 1, Search: '星海' }
    ]);
});

test('adoption search combines text and managed-only status', () => {
    const context = panelContext({ managedOnly: true, adoptionSearch: 'XINGHAI',
        bootstrap: { Tenants: [{ OsClient: 'xinghai-oa' }, { OsClient: 'xinghai-biz' }, { OsClient: 'other' }],
            Policies: [{ TargetOsClient: 'xinghai-oa', Mode: 'Managed' }, { TargetOsClient: 'other', Mode: 'Managed' }] } });
    assert.deepEqual(context.filteredSystems.map(system => system.OsClient), ['xinghai-oa']);
});

test('selecting multiple managed systems keeps each system role distinct and deduplicates people', () => {
    const systems = [{ OsClient: 'oa' }, { OsClient: 'biz' }];
    assert.deepEqual(directoryAssignments(['employee', 'employee'], ['oa', 'biz'], { oa: ['viewer'], biz: ['operator'] }, systems),
        [{ target: 'oa', people: ['employee'], roleIds: ['viewer'] }, { target: 'biz', people: ['employee'], roleIds: ['operator'] }]);
    assert.throws(() => directoryAssignments(['employee'], ['independent'], {}, systems), /纳管状态/);
});

test('batch assignment preserves existing authorization and reads back uncertain writes before reporting', async () => {
    const systems = [{ OsClient: 'oa' }, { OsClient: 'biz' }];
    const calls = [];
    const assignments = directoryAssignments(['one', 'two'], ['oa', 'biz'], { oa: ['viewer'] }, systems);
    const results = await directoryAddMembers(assignments, {
        requestIdFor: (target, person) => `${target}:${person}`,
        call: async (action, input) => {
            calls.push([action, input]);
            if (action === 'Members') return [{ SourceUserId: 'two', Enabled: 1 }];
            if (input.Target === 'biz' && input.SourceUserId === 'two') throw new Error('timeout');
            return { Existing: input.SourceUserId === 'two', Member: { Enabled: 1 } };
        }
    });
    assert.deepEqual(results.map(({ status }) => status), ['added', 'existing', 'added', 'existing']);
    assert.equal(calls.filter(([action]) => action === 'AddMember').length, 4);
    assert.deepEqual(calls.find(([action]) => action === 'Members'), ['Members', { Target: 'biz' }]);
});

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


test('成员分页只请求所选系统的当前页并保留搜索条件', async () => {
    const calls = [];
    const context = panelContext({ bootstrap: { DirectoryPaging: 1 }, page: 9, section: 'members', target: 'oa', appliedMemberSearch: '销售',
        call: async (action, params) => { calls.push([action, params]); return { Rows: [{ SourceName: '李明', SourceAccount: 'li' }] }; } });
    await context.loadSection();
    assert.deepEqual(calls, [['Browse', { Target: 'oa', Section: 'members', Page: 9, Search: '销售' }]]);
    assert.equal(context.memberName(context.rows[0]), '李明 · li');
});

test('组织树按 Id 分支并排除自身和所有后代，循环关系拒绝', () => {
    const rows = [{ Id: 'a', Name: '业务' }, { Id: 'b', Name: '业务', ParentId: 'a' }, { Id: 'c', ParentId: 'b' }];
    assert.deepEqual(directoryDepartmentIds(directoryDepartmentTree(rows), 'b'), ['b', 'c']);
    assert.deepEqual(directoryDepartmentTree(rows, 'b')[0].children, []);
    assert.throws(() => directoryDepartmentTree([{ Id: 'x', ParentId: 'x' }]), /循环/);
});

test('3000 人跨 22 套系统分批，限制并发，超时只核对当批', async () => {
    const users = Array.from({length:3000}, (_, i) => 'u' + i);
    const inputs = Array.from({length:22}, (_, i) => ({ target: 't'+i, people: users, roleIds: [] }));
    let active = 0, max = 0, writes = 0, checks = 0;
    const results = await directoryAddMembers(inputs, { batch: true, requestIdFor: (t,id) => t + id,
        call: async (action, {SourceUserIds}) => {
            assert.ok(SourceUserIds.length <= 50);
            if (action === 'ReadAssignments') checks++;
            else if (++writes === 1) throw new Error('timeout');
            max = Math.max(++active, max);
            await Promise.resolve();
            active--;
            return SourceUserIds.map(SourceUserId => ({SourceUserId, Status:'existing'}));
        } });
    assert.equal(writes, 1320);
    assert.equal(max, 3);
    assert.equal(results.length, 66000);
    assert.equal(checks, 1);
});
