import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

export const publicResourceRuntimeEngines = ['mci-file-resource-runtime', 'mci-file-resource-public-url', 'mci-file-resource-archive-download'];
// 这些已发布引擎只同步受管源码；匿名、StopHttp、路由和超时继续取原正式定义，不能套用通用下载模板。
export const publicResourceSourceOnlyEngines = ['mci-file-resource-empty-database-download',
  'mci-file-resource-chromium-download', 'mci-file-resource-chromium-download-mac-x64', 'mci-file-resource-chromium-download-mac-arm64',
  'mci-cdn-chromium-redirect', 'mci-cdn-aliyun', 'mci-cdn-core'];
export function configurePublicResourceRuntime(input) {
  const pkg = structuredClone(input);
  assert.equal(pkg.PackageInfo.AppId, 'app.microi.sys-log');
  for (const key of publicResourceRuntimeEngines) {
    const code = fs.readFileSync(new URL(`../PlatformService/engines/${key}.js`, import.meta.url), 'utf8');
    const anonymous = key === 'mci-file-resource-public-url' || key === 'mci-file-resource-archive-download';
    const index = pkg.SysApiEngines.findIndex(row => row.ApiEngineKey === key);
    const prior = index >= 0 ? pkg.SysApiEngines[index] : null;
    const engine = { Id: prior?.Id || crypto.createHash('sha256').update((key === 'mci-file-resource-archive-download' ? 'managed-file-resource/1|engine/' : 'public-resource-offload/2|') + key).digest('hex').slice(0, 32),
      ApiEngineKey: key, ApiName: prior?.ApiName || (key === 'mci-file-resource-archive-download' ? '历史安装包公开下载' : anonymous ? '公开热点下载地址选择' : '热点公开资源采集复制与分流'), ApiAddress: '/apiengine/' + key,
      ApiV8Code: code, Version: code.match(/Version:\s*(v\d+\.\d+\.\d+)/)?.[1] || 'v1.0.0', IsEnable: 1, StopHttp: 0, AllowAnonymous: anonymous ? 1 : 0,
      V8Unlimited: 1, V8Limit: 0, EnableLog: 0, IsDeleted: 0, ResponseType: key === 'mci-file-resource-archive-download' ? 'HTTP' : 'JSON', Category: '系统日志/监控/CDN', ApiRole: '[]',
      Lock: 0, Timeout: anonymous ? 15 : 60, LimitRecursion: 200, LimitMemory: 128, MaxStatements: 5000000 };
    if (index >= 0) pkg.SysApiEngines[index] = engine; else pkg.SysApiEngines.push(engine);
    pkg.ResourcePolicies ||= {}; pkg.ResourcePolicies.ApiEngines ||= {};
    pkg.ResourcePolicies.ApiEngines[key] = { Ownership: 'Application', UpgradePolicy: 'Managed' };
  }
  for (const key of publicResourceSourceOnlyEngines) {
    const matches = pkg.SysApiEngines.filter(row => row.ApiEngineKey === key);
    assert.equal(matches.length, 1, `既有公开资源引擎必须唯一：${key}`);
    const code = fs.readFileSync(new URL(`../PlatformService/engines/${key}.js`, import.meta.url), 'utf8');
    const version = code.match(/Version:\s*(v\d+\.\d+\.\d+)/)?.[1];
    assert.ok(version, `源码缺少版本：${key}`);
    assert.equal(pkg.ResourcePolicies?.ApiEngines?.[key]?.UpgradePolicy, 'Managed', `不能覆盖租户Hook：${key}`);
    Object.assign(matches[0], { ApiV8Code: code, Version: version });
  }
  pkg.PackageInfo.ApiEngineCount = pkg.SysApiEngines.length;
  return pkg;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.includes('--write'), '仅显式 --write 更新本地母版；不修改官网或发行候选');
  const file = new URL('system-observability-package-source.json', import.meta.url);
  const before = fs.readFileSync(file, 'utf8'), after = JSON.stringify(configurePublicResourceRuntime(JSON.parse(before)), null, 2) + '\n';
  assert.equal(fs.readFileSync(file, 'utf8'), before, '母版并发变化');
  if (after !== before) fs.writeFileSync(file, after);
  console.log(JSON.stringify({ localMasterOnly: true, engines: publicResourceRuntimeEngines }));
}
