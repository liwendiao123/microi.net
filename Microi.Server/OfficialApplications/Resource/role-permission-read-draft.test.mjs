import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { readRolePermissionBranch, mergeRolePermissionBranches } from '../../../Microi.Client/src/views/system/utils/sysrole-permission-draft.js';

const packagePaths = ['./app.microi.saas-engine.json', './StandaloneApplications/app.microi.sys-role.json'];
const policy = { Enabled: false, Scope: 'Role', CanWrite: false, CanDelete: false };

for (const packagePath of packagePaths) {
    const app = JSON.parse(fs.readFileSync(new URL(packagePath, import.meta.url), 'utf8'));
    const source = app.DiyTables.find(row => row.Name === 'sys_role').ServerDataV8 || '';

    test(`${packagePath}: a new role form loads current permissions instead of a persisted submit draft`, () => {
        const stale = { Menu: [{ Id: 'old-menu', Permission: '["Read"]' }], Mcp: { Policy: policy, Version: 'none' }, Table: [] };
        const form = { Id: 'role-one', Name: '业务角色', Level: 100, RolePermissionDetails: JSON.stringify(stale) };
        const V8 = { Form: form, NotSaveField: ['OtherTransient'] };
        vm.runInNewContext(`(function(){${source}})()`, { V8 });
        assert.equal(readRolePermissionBranch(form, 'Mcp'), undefined);
        assert.equal(readRolePermissionBranch(form, 'Menu'), undefined);
        assert.deepEqual({ Id: form.Id, Name: form.Name, Level: form.Level }, { Id: 'role-one', Name: '业务角色', Level: 100 });
        assert.ok(V8.NotSaveField.includes('RolePermissionDetails'));
        assert.ok(V8.NotSaveField.includes('OtherTransient'));

        // 只在新的读取响应上移除历史草稿；同一编辑窗口切换 Tab 后仍保留未提交变更和原版本。
        const fresh = { Policy: policy, Version: 'current-version' };
        mergeRolePermissionBranches(form, form.Id, { Mcp: fresh }, true);
        mergeRolePermissionBranches(form, form.Id, { Menu: [{ Id: 'current-menu', Permission: '["Read"]' }] }, true);
        assert.deepEqual(readRolePermissionBranch(form, 'Mcp'), fresh);
        mergeRolePermissionBranches(form, form.Id, { Mcp: { Policy: policy, Version: 'later-version' } }, true);
        assert.deepEqual(readRolePermissionBranch(form, 'Mcp'), fresh);
    });

    test(`${packagePath}: missing, invalid and duplicate transient values do not write or widen permissions`, () => {
        for (const value of [undefined, null, '', '{invalid', '{}']) {
            const form = { Id: 'role-two', Name: '只读角色', RolePermissionDetails: value };
            const V8 = { Form: form };
            vm.runInNewContext(`(function(){${source}})()`, { V8 });
            assert.equal(form.RolePermissionDetails, '');
            assert.deepEqual(Array.from(V8.NotSaveField), ['RolePermissionDetails']);
            vm.runInNewContext(`(function(){${source}})()`, { V8 });
            assert.deepEqual(Array.from(V8.NotSaveField), ['RolePermissionDetails']);
        }
    });
}
