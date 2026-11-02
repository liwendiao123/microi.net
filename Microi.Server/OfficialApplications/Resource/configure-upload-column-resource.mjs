import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { reconcileUploadColumns } from './upload-column-contract.mjs';
import { readResourcesViaConfiguredMcp, publishResourcesViaConfiguredMcp, exportOfficialPackageViaConfiguredMcp } from './mcp-resource-publisher.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const names = ['module-engine', 'saas-engine', 'sys-config', 'sys_user'].map(n => `app.microi.${n}.json`);
const publish = process.argv.includes('--publish');
const check = process.argv.includes('--check');
const mother = JSON.parse(fs.readFileSync(path.join(directory, 'fixtures', 'upload-column-mother-20261030.json')));
const hash = value => createHash('sha256').update(value).digest('hex');
const reports = [];
if (publish) {
  // 发行只基于本次远端完整包及实时母版；共享工作区中的其他未发布改动不会进入此次 CAS。
  const liveMother = await exportOfficialPackageViaConfiguredMcp({ TableIds: mother.DiyTables.map(t => t.Id) });
  const { resources } = await readResourcesViaConfiguredMcp(names);
  const changes = [];
  for (const name of names) {
    const remote = resources.get(name);
    if (hash(remote.Content) !== remote.Sha256) throw Error(`远端资源哈希不一致：${name}`);
    const { model, changed } = reconcileUploadColumns(JSON.parse(remote.Content), liveMother);
    if (changed.length) {
      const parts = model.PackageInfo.Version.replace(/^v/, '').split('.').map(Number); parts[parts.length - 1]++;
      const version = 'v' + parts.join('.');
      const message = '上传字段统一使用大文本，修复系统设置图标、背景图及附件描述超出列长度；保留原数据和控件配置。';
      model.PackageInfo.Version = version;
      model.PackageInfo.ChangeHistory = `2026-10-30 ${version} ${message}\n${model.PackageInfo.ChangeHistory || ''}`;
      model.PackageInfo.ChangeLog = { Version: version, Title: '上传字段容量修复', ChangeType: 'Fix', Content: message, ReleaseTime: '2026-10-30 17:40:00' };
      changes.push({ name, content: JSON.stringify(model, null, 2) + '\n', expectedRemoteSha256: remote.Sha256 });
    }
    reports.push({ name, changed: changed.length, version: model.PackageInfo.Version });
  }
  if (changes.length) await publishResourcesViaConfiguredMcp(changes);
  const { resources: verified } = await readResourcesViaConfiguredMcp(names);
  for (const report of reports) {
    const actual = verified.get(report.name);
    const expected = changes.find(c => c.name === report.name)?.content || resources.get(report.name).Content;
    if (actual.Content !== expected || actual.Sha256 !== hash(expected)) throw Error(`发布回读失败：${report.name}`);
    if (reconcileUploadColumns(JSON.parse(actual.Content), liveMother).changed.length) throw Error('幂等回读仍有类型漂移');
    report.sha256 = actual.Sha256; report.bytes = Buffer.byteLength(actual.Content); report.source = actual.Source;
  }
}
for (const name of names) {
  const file = path.join(directory, name);
  const before = fs.readFileSync(file, 'utf8');
  const { model, changed } = reconcileUploadColumns(JSON.parse(before), mother);
  if (check && changed.length) throw Error(`${name} 上传列未同步：${changed.join(',')}`);
  if (!check && changed.length) fs.writeFileSync(file, JSON.stringify(model, null, 2) + '\n');
  if (!publish) reports.push({ name, changed: changed.length, version: model.PackageInfo.Version });
}
console.log(JSON.stringify({ publish, check, reports }, null, 2));
