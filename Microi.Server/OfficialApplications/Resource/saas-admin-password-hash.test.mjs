import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const content = await readFile(new URL('./app.microi.saas-engine.json', import.meta.url), 'utf8');
const app = JSON.parse(content);
const worker = app.SysApiEngines.find(engine => engine.ApiEngineKey === 'admin_create_empty_saas_tenant');
const execute = new Function('V8', worker.ApiV8Code);
const passwordHash = `pbkdf2-sha256$210000$${Buffer.alloc(16, 9).toString('base64')}$${Buffer.alloc(32, 7).toString('base64')}`;

function provision(param, permissions = 9999) {
    let submitted;
    let legacyCalls = 0;
    const result = execute({
        CurrentUser: { Level: permissions },
        Param: { TenantKey: 'fixture', SystemName: '验收企业', _BackgroundTaskId: 'fixture-task', ...param },
        Method: {
            ProvisionAdminTenant(input) {
                submitted = input;
                return { Code: 1, Data: { OsClient: 'fixture' } };
            },
        },
        EncryptHelper: { DESEncode() { legacyCalls++; return 'legacy-encrypted'; } },
    });
    return { result, submitted, legacyCalls };
}

test('持久租户开通接受兼容摘要，保留可信任务身份且不回传密码材料', () => {
    const { result, submitted, legacyCalls } = provision({ AdminPasswordHash: passwordHash });
    assert.equal(result.Code, 1);
    assert.equal(submitted.EncryptedPwd, passwordHash);
    assert.equal(submitted._BackgroundTaskId, 'fixture-task');
    assert.equal(legacyCalls, 0);
    assert.equal(JSON.stringify(result).includes(passwordHash), false);
});

test('拒绝错误摘要、同时传入明文和非管理员调用，兼容现有页面入参', () => {
    for (const [param, level] of [
        [{ AdminPasswordHash: 'invalid' }, 9999],
        [{ AdminPasswordHash: passwordHash, AdminPassword: 'legacy-example' }, 9999],
        [{ AdminPasswordHash: passwordHash }, 1],
    ]) {
        const { result, submitted } = provision(param, level);
        assert.equal(result.Code, 0);
        assert.equal(submitted, undefined);
    }
    const legacy = provision({ AdminPassword: 'legacy-example' });
    assert.equal(legacy.result.Code, 1);
    assert.equal(legacy.legacyCalls, 1);
    assert.equal(legacy.submitted.EncryptedPwd, 'legacy-encrypted');
});
