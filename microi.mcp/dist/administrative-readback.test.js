import test from 'node:test';
import assert from 'node:assert/strict';
import { projectAdministrativeReadback } from './administrative-readback.js';
test('small write readback retains evidence without returning unrelated configuration', () => {
    const result = { Operation: 'update', TableName: 'sys_config', Data: { Id: '1', SysTitle: '同心通信', UnrelatedScript: 'x'.repeat(50000), Secret: '[REDACTED]' }, SensitiveFieldsRedacted: true, Warnings: ['cache pending'] };
    const projected = projectAdministrativeReadback(result, ['SysTitle', 'Secret']);
    assert.deepEqual(projected.Data, { Id: '1', SysTitle: '同心通信', Secret: '[REDACTED]' });
    assert.equal(projected.SensitiveFieldsRedacted, true);
    assert.deepEqual(projected.Warnings, ['cache pending']);
    assert.ok(JSON.stringify(projected).length < 500);
    assert.equal(result.Data.UnrelatedScript.length, 50000);
});
test('full legacy response and errors without row envelope are preserved', () => {
    const value = { Code: 0, Msg: 'permission denied', Errors: [{ field: 'X' }] };
    assert.equal(projectAdministrativeReadback(value, ['X']), value);
    const full = { Data: { Id: '1', Other: 1 } };
    assert.equal(projectAdministrativeReadback(full), full);
    assert.equal(projectAdministrativeReadback(full, []), full);
    assert.deepEqual(projectAdministrativeReadback({ Data: [{ Id: 'a', Name: 'A', Heavy: 'ignored' }, null] }, ['Name']).Data, [{ Id: 'a', Name: 'A' }, null]);
});
//# sourceMappingURL=administrative-readback.test.js.map