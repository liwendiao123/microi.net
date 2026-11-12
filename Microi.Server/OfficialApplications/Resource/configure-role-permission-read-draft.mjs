import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const directory = path.dirname(fileURLToPath(import.meta.url));
export const rolePermissionReadSource = fs.readFileSync(new URL('./sys_role.server-data.js', import.meta.url), 'utf8');
export const rolePermissionReadMessage = '角色读取时清空历史提交草稿，重新读取当前菜单、表直连及MCP授权；避免持久化的旧MCP版本导致反复保存失败。保持真实并发冲突校验、原授权记录和同一窗口的未提交草稿，不清理业务数据。';
const versions = new Map([
    ['app.microi.saas-engine', ['v8.8.24', 'v8.8.25']],
    ['app.microi.sys-role', ['v5.6.1', 'v5.6.2']],
]);

/** 只投影已通过官方母版回读的读取事件；保留其它表、字段、接口和租户扩展。 */
export function projectRolePermissionReadDraft(input, motherSource = rolePermissionReadSource) {
    assert.equal(motherSource, rolePermissionReadSource, '官方母版读取事件与本次审阅源码不一致');
    const model = structuredClone(input);
    const info = model.PackageInfo;
    const pair = versions.get(info.AppId || info.AppKey);
    assert.ok(pair, '只允许本修复明确拥有角色元数据的两个包');
    assert.ok(pair.includes(info.Version), `包版本已变化：${info.Version}`);
    const role = model.DiyTables.filter(row => row.Name.toLowerCase() === 'sys_role');
    assert.equal(role.length, 1, '角色表必须唯一');
    if (role[0].ServerDataV8 === motherSource) {
        assert.equal(info.Version, pair[1], '修复正文存在但包版本未推进');
        return { model, changed: false };
    }
    assert.equal(String(role[0].ServerDataV8 || ''), '', '已有读取事件发生变化，须先合并');
    assert.equal(info.Version, pair[0], '不能覆盖同版本已发布的不同正文');
    role[0].ServerDataV8 = motherSource;
    info.Version = pair[1];
    info.ChangeLog = { Version: pair[1], Title: '角色保存的旧MCP授权草稿修复', ChangeType: 'Fix', Content: rolePermissionReadMessage, ReleaseTime: '2026-11-12 17:42:00' };
    info.ChangeHistory = `2026-11-12 ${pair[1]} ${rolePermissionReadMessage}\n${info.ChangeHistory || ''}`;
    return { model, changed: true };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
    assert.ok(process.argv.includes('--write') || process.argv.includes('--check'));
    for (const name of ['app.microi.saas-engine.json', 'StandaloneApplications/app.microi.sys-role.json']) {
        const file = path.join(directory, name);
        const before = fs.readFileSync(file, 'utf8');
        const result = projectRolePermissionReadDraft(JSON.parse(before));
        if (process.argv.includes('--check')) assert.equal(result.changed, false, `${name} 尚未包含修复`);
        else if (result.changed) {
            assert.equal(fs.readFileSync(file, 'utf8'), before, '本地候选发生并发变化');
            fs.writeFileSync(file, JSON.stringify(result.model, null, 2) + '\n');
        }
        console.log(JSON.stringify({ name, version: result.model.PackageInfo.Version, changed: result.changed }));
    }
}
