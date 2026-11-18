import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const licenseFilesKey = 'official_account_licenses';
export const licenseFilesSource = fs.readFileSync(new URL('./official-account-licenses.js', import.meta.url), 'utf8');
export const licenseFilesRelease = Object.freeze({
  Title: '官网自助生成部署授权与本人文件下载',
  ChangeType: 'Feature',
  Content: '官网个人中心新增License文件授权页面，主库核验有效个人版和企业版权益后显示入口，复用官方账号密码和验证码申请协议签发文件。本人授权记录按需下载，服务端拒绝越权、停用、过期、撤销及未签发记录；列表不返回签名正文。客户授权页上传复用官方签名、HID和主租户管理员部署校验，界面需同步更新官网及PC前端；不修改客户已部署授权。',
});

export function configureLicenseFilesPackage(model, { version, releaseTime } = {}) {
  const engines = model.SysApiEngines?.filter(engine => engine.ApiEngineKey === licenseFilesKey) || [];
  if (engines.length !== 1 || model.ResourcePolicies?.ApiEngines?.[licenseFilesKey]?.UpgradePolicy !== 'Managed') {
    throw new Error('授权接口的唯一身份或 Managed 归属无效');
  }
  const engine = engines[0];
  if (engine.ApiV8Code === licenseFilesSource && engine.Version === 'v1.0.2') return false;
  if (!version || !/^v\d+\.\d+\.\d+$/.test(version) || !releaseTime) throw new Error('缺少明确的发行版本或时间');
  const parts = value => String(value).replace(/^v/, '').split('.').map(Number);
  const previous = parts(model.PackageInfo.Version), incoming = parts(version);
  const order = incoming[0] - previous[0] || incoming[1] - previous[1] || incoming[2] - previous[2];
  if (order <= 0) throw new Error('授权包版本必须单调递增');
  engine.ApiV8Code = licenseFilesSource;
  engine.Version = 'v1.0.2';
  const info = model.PackageInfo;
  info.Version = version;
  info.ChangeLog = { Version: version, ...licenseFilesRelease, ReleaseTime: releaseTime };
  info.ChangeHistory = `${releaseTime.slice(0, 10)} ${version} ${licenseFilesRelease.Content}\n${info.ChangeHistory || ''}`;
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = fileURLToPath(new URL('./app.microi.saas-engine.json', import.meta.url));
  const model = JSON.parse(fs.readFileSync(target, 'utf8'));
  const version = process.argv.find(item => item.startsWith('--version='))?.slice(10);
  const releaseTime = process.argv.find(item => item.startsWith('--release-time='))?.slice(15);
  const changed = configureLicenseFilesPackage(model, { version, releaseTime });
  if (changed) fs.writeFileSync(target, JSON.stringify(model, null, 2) + '\n');
  console.log(JSON.stringify({ Changed: changed, Version: model.PackageInfo.Version }));
}
