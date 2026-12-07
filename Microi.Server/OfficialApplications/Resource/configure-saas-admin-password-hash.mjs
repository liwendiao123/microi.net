import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const workerKey = 'admin_create_empty_saas_tenant';
const change = 'SaaS 管理员开通后台任务支持传入 PBKDF2 密码摘要，集成方无需将初始口令写入任务参数。';

function replaceOnce(source, before, after) {
    if (source.split(before).length !== 2) throw new Error('SaaS 开通接口变更需要重新核对上游。');
    return source.replace(before, () => after);
}

export function protectTenantWorkerPassword(source) {
    source = replaceOnce(source, "var adminPassword = toText(V8.Param.AdminPassword || V8.Param.Password);",
        "var adminPassword = toText(V8.Param.AdminPassword || V8.Param.Password);\n"
        + "var adminPasswordHash = toText(V8.Param.AdminPasswordHash);\n"
        + "var validPasswordHash = /^pbkdf2-sha256\\$210000\\$[A-Za-z0-9+/]{22}==\\$[A-Za-z0-9+/]{43}=$/.test(adminPasswordHash);");
    source = replaceOnce(source, "if (!adminPassword || adminPassword.length < 6) {",
        "if (adminPasswordHash && (!validPasswordHash || adminPassword)) {\n"
        + "  return fail(1, 'admin 密码摘要格式无效，或同时提交了明文。');\n"
        + "}\n"
        + "if (!adminPasswordHash && (!adminPassword || adminPassword.length < 6)) {");
    source = replaceOnce(source, "if (!V8.EncryptHelper || typeof V8.EncryptHelper.DESEncode !== 'function') {",
        "if (!validPasswordHash && (!V8.EncryptHelper || typeof V8.EncryptHelper.DESEncode !== 'function')) {");
    return replaceOnce(source, "var encryptedPassword = V8.EncryptHelper.DESEncode(adminPassword);",
        "// 已有页面仍使用原口令参数；受信集成只需提供与 sys_user 兼容的单向摘要。\n"
        + "var encryptedPassword = validPasswordHash ? adminPasswordHash : V8.EncryptHelper.DESEncode(adminPassword);");
}

export function updateSaasPackage(content, releaseTime) {
    if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(releaseTime)) throw new Error('需要北京时间发行时间。');
    const model = JSON.parse(content);
    const info = model.PackageInfo;
    const worker = model.SysApiEngines?.find(engine => engine.ApiEngineKey === workerKey);
    if (info?.Version !== 'v8.8.67' || worker?.Version !== 'v1.1.0' ||
        model.ResourcePolicies?.ApiEngines?.[workerKey]?.UpgradePolicy !== 'Managed') {
        throw new Error('SaaS 应用包基线已变化，需要重新核对版本。');
    }
    worker.ApiV8Code = replaceOnce(protectTenantWorkerPassword(worker.ApiV8Code), 'Version: v1.1.0', 'Version: v1.1.1');
    worker.Version = 'v1.1.1';
    worker.UpdateTime = releaseTime;
    info.Version = 'v8.8.68';
    info.ChangeHistory = `${releaseTime.slice(0, 10)} ${info.Version} ${change}\n${info.ChangeHistory}`;
    info.ChangeLog = { Version: info.Version, Title: '租户开通支持初始口令摘要',
        ChangeType: 'Fix', Content: change, ReleaseTime: releaseTime };
    return `${JSON.stringify(model, null, 2)}\n`;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    const path = new URL('./app.microi.saas-engine.json', import.meta.url);
    const content = await readFile(path, 'utf8');
    await writeFile(path, updateSaasPackage(content, process.argv[2]), 'utf8');
}
