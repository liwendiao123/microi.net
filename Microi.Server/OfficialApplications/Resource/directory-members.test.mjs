import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const source = fs.readFileSync(new URL('./platform-directory-members.js', import.meta.url), 'utf8');
const run = new Function('V8', source);
test('角色与部门的列表、编辑页使用独立按钮打开同一成员管理组件', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('./app.microi.saas-engine.json', import.meta.url), 'utf8'));
    const engine = pkg.SysApiEngines.find(row => row.ApiEngineKey === 'platform-directory-members');
    assert.equal(engine.ApiV8Code, source.replaceAll('\r\n', '\n'));
    assert.equal(pkg.ResourcePolicies.ApiEngines[engine.ApiEngineKey].UpgradePolicy, 'Managed');
    for (const [url, kind] of [['/system/role', 'Role'], ['/system/dept', 'Department']]) {
        const menu = pkg.SysMenus.find(item => item.Url === url);
        for (const key of ['FormBtns', 'MoreBtns']) {
            const button = JSON.parse(menu[key]).find(b => b.Name === '管理成员');
            let dialog;
            const V8 = { Form: { Id: 'record', Name: '人员组' }, OpenDialog: value => { dialog = value; } };
            assert.equal(new Function('V8', button.V8CodeShow)(V8), true);
            new Function('V8', button.V8Code)(V8);
            assert.equal(dialog.ComponentName, 'DirectoryMembers');
            assert.equal(dialog.DataAppend.TargetId, 'record');
            assert.equal(dialog.DataAppend.Kind, kind);
        }
    }
});
function fixture() {
    const roles = [{ Id: 'staff', Name: '职员', Level: 5 }, { Id: 'manager', Name: '主管', Level: 100 }];
    const departments = [{ Id: 'root', Name: '总部', State: 1 }, { Id: 'team', Name: '项目组', ParentId: 'root', State: 1 }];
    const users = Array.from({ length: 100 }, (_, i) => ({
        Id: 'user-' + i, Name: '人员' + i, Account: 'account-' + i, DeptId: 'prior',
        DeptIds: '[["root","other"]]', RoleIds: '["staff"]', Level: 5
    }));
    const writes = [];
    const v8 = {
        CurrentUser: { Id: 'admin' }, Method: { ManageSystemDirectory: () => ({ Code: 1 }) },
        FormEngine: {
            GetFormData(table, args) {
                return { Code: 1, Data: (table === 'sys_role' ? roles : departments).find(x => x.Id === args.Id) };
            },
            GetTableData(table, args) {
                if (table === 'sys_role') return { Code: 1, Data: roles.filter(role => args.Ids.includes(role.Id)) };
                const start = (args._PageIndex - 1) * args._PageSize;
                return { Code: 1, Data: users.slice(start, start + args._PageSize), DataCount: users.length };
            },
            UptFormData(table, edit, trans) {
                assert.equal(table, 'sys_user');
                assert.equal(edit._InvokeType, 'Client');
                assert.equal(trans, v8.DbTrans);
                writes.push(edit);
                Object.assign(users.find(x => x.Id === edit.Id), edit);
                return { Code: 1 };
            }
        },
        DbTrans: {
            FromSql(sql) {
                assert.match(sql, /FOR UPDATE/);
                assert.doesNotMatch(sql, /user-/);
                const ids = [];
                return { AddInParameter(key, value) { ids.push(value); }, ToArray() { return users.filter(x => ids.includes(x.Id)); } };
            }
        }
    };
    function apply(action, data = {}) {
        v8.Param = { Kind: 'Role', TargetId: 'manager', Action: action, Users: users.map(({ Id, DeptId }) => ({ Id, DeptId })), ...data };
        return run(v8);
    }
    return { apply, v8, writes, users, roles };
}

test('角色与部门共用账号树，服务端解析节点范围，分页及全选不接受客户端提供的下级', () => {
    const { apply, v8 } = fixture();
    const menu = '33441a33-de79-4e8a-ae65-b96175e1d334';
    v8.ApiEngine = { Run(key, params) {
        assert.equal(key, 'platform-left-tree-scope');
        assert.deepEqual(params, { SysMenuId: menu, SelectedId: 'root' });
        return { Code: 1, Data: { MenuId: menu, Protocol: 'LeftTreeScope/1', SelectedId: 'root',
            IncludeDescendants: true, RightField: 'DeptId', Values: ['root', 'team'] } };
    } };
    const queries = [];
    v8.FormEngine.GetTableData = (key, params) => {
        assert.equal(key, 'sys_user');
        queries.push(params);
        return { Code: 1, Data: [], DataCount: 0 };
    };
    for (const Size of [50, 100]) {
        const result = apply('List', { Size, FilterDeptId: 'root', Values: ['other'], Keyword: '访客' });
        assert.equal(result.DataAppend.FilterDeptId, 'root');
    }
    assert.deepEqual(queries[0]._Where, queries[1]._Where);
    assert.deepEqual(queries[0]._Where.slice(-3), [
        ['AND', '(', 'DeptId', 'In', ['root', 'team']],
        ['OR', 'DeptIds', 'Like', '"root"'], ['OR', 'DeptIds', 'Like', '"team"', ')']
    ]);
    v8.ApiEngine.Run = () => ({ Code: 0 });
    assert.equal(apply('List', { FilterDeptId: 'root' }).Code, 0);
    assert.equal(apply('List', { FilterDeptId: ['root'] }).Code, 0);
    assert.equal(queries.length, 2);
});

test('100 人按角色增量分配和移出，回读关系与级别，重试不重复写入', () => {
    const { apply, users, writes } = fixture();
    assert.equal(apply('Add', { DryRun: true }).Data.Changed, 100);
    assert.equal(writes.length, 0);
    assert.equal(apply('Add').Data.Changed, 100);
    assert.equal(users[50].Level, 100);
    assert.equal(apply('Add').Data.Changed, 0);
    const page = apply('List', { Page: 2, Size: 50 });
    assert.equal(page.DataCount, 100);
    assert.equal(page.Data[0].Id, 'user-50');
    assert.equal(page.Data[0].Relation, 'Role');
    assert.equal(page.Data[0].RoleIds, undefined);
    assert.equal(apply('Remove').Data.Changed, 100);
    assert.deepEqual(JSON.parse(users[50].RoleIds).map(x => x.Id), ['staff']);
    assert.equal(users[50].Level, 5);
    assert.equal(writes.length, 200);
});

test('保留原主部门与其他兼职，主部门调动需独立确认，兼容旧路径与重复请求', () => {
    const { apply, users } = fixture();
    users[0].DeptId = '';
    const target = { Kind: 'Department', TargetId: 'team' };
    assert.equal(apply('Add', target).Code, 1);
    assert.equal(users[0].DeptId, 'team');
    assert.equal(users[1].DeptId, 'prior');
    assert.deepEqual(JSON.parse(users[1].DeptIds), [['root', 'other'], ['root', 'team']]);
    assert.equal(apply('Add', target).Data.Changed, 0);
    assert.equal(apply('Remove', target).Code, 0);
    assert.equal(apply('Remove', { ...target, Users: [{ Id: 'user-1' }] }).Code, 1);
    assert.deepEqual(JSON.parse(users[1].DeptIds), [['root', 'other']]);
    assert.equal(apply('SetPrimary', { ...target, Users: [{ Id: 'user-1', DeptId: 'stale' }] }).Code, 0);
    assert.equal(apply('SetPrimary', target).Data.Changed, 99);
    assert.equal(users[2].DeptName, '项目组');
    assert.deepEqual(JSON.parse(users[2].DeptIds), [['root', 'other']]);
});

test('拒绝跨组织、过期角色、管理员提升、伪造身份、缺失和重复人员', () => {
    const { apply, v8, writes, users, roles } = fixture();
    assert.equal(apply('Add', { Users: [{ Id: 'absent' }] }).Code, 0);
    assert.equal(apply('Add', { Users: [{ Id: 'same' }, { Id: 'same' }] }).Code, 0);
    assert.equal(apply('Add', { Users: [{ Id: 'bad input' }] }).Code, 0);
    roles[1].Level = 9999;
    assert.equal(apply('Add').Code, 0);
    roles[1].Level = 100;
    roles[1].TenantId = 'foreign';
    assert.equal(apply('Add').Code, 0);
    roles[1].TenantId = '';
    users.at(-1).Level = 9999;
    assert.equal(apply('Add').Code, 0);
    users.at(-1).Level = 1;
    users.at(-1).RoleIds = '["deleted"]';
    assert.equal(apply('Add').Code, 0);
    v8.Method.ManageSystemDirectory = () => ({ Code: 0 });
    assert.equal(apply('List', { Level: 9999 }).Code, 0);
    assert.equal(writes.length, 0);
});
