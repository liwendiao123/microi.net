import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {exportOfficialPackageViaConfiguredMcp, readResourcesViaConfiguredMcp, publishResourcesViaConfiguredMcp} from './mcp-resource-publisher.mjs';

const resourceName = 'app.microi.saas-engine.json';
const tableName = 'sys_osclients';
const tableId = '6fc136be-9346-4508-af0d-988b25987d51';
const engineKey = 'platform-ocr-recognize';
const fieldNames = ['OcrVideoMaxFileMB', 'OcrVideoSourcesJson'];
const directory = path.dirname(fileURLToPath(import.meta.url));
const sha256 = value => createHash('sha256').update(value).digest('hex');

export function reconcileOcrRuntimeResource(original, mother) {
  const model = structuredClone(original);
  const engines = mother.SysApiEngines.filter(engine => engine.ApiEngineKey === engineKey);
  if (engines.length !== 1 || !['v1.0.4', 'v1.0.5'].includes(engines[0].Version)
      || Number(engines[0].EnableLog) !== 0 || !engines[0].ApiV8Code.includes('Microi.OCR/2')
      || (engines[0].Version === 'v1.0.5' && !engines[0].ApiV8Code.includes('ImagePreprocessProtocolVersion'))) {
    throw new Error('OCR 母版协议、版本或日志设置未核验。');
  }
  if (model.ResourcePolicies?.ApiEngines?.[engineKey]?.UpgradePolicy !== 'Managed')
    throw new Error('OCR 必须保留唯一 Managed 所有者。');
  const targets = model.SysApiEngines.filter(engine => engine.ApiEngineKey === engineKey);
  if (targets.length !== 1) throw new Error('SaaS 包的 OCR 所有者不唯一。');
  Object.assign(targets[0], structuredClone(engines[0]));
  const motherDdl = mother.DDLStatements.find(item => item.TableName === tableName && /CREATE TABLE/i.test(item.DDL));
  const targetDdl = model.DDLStatements.find(item => item.TableName === tableName && /CREATE TABLE/i.test(item.DDL));
  if (!motherDdl || !targetDdl) throw new Error('缺少权威 SaaS 物理建表定义。');
  for (const name of fieldNames) {
    const fields = mother.DiyFields.filter(field => field.TableId === tableId && field.Name === name);
    const columns = mother.PhysicalColumns.filter(column => column.TABLE_NAME === tableName && column.COLUMN_NAME === name);
    const lines = motherDdl.DDL.split('\n').filter(line => line.trimStart().startsWith('`' + name + '` '));
    if (fields.length !== 1 || columns.length !== 1 || lines.length !== 1 || columns[0].IS_NULLABLE !== 'YES'
        || columns[0].COLUMN_DEFAULT !== null) throw new Error(`OCR 字段母版不完整或包含租户值：${name}`);
    const existingFields = model.DiyFields.filter(field => field.TableId === tableId && field.Name === name);
    const existingColumns = model.PhysicalColumns.filter(column => column.TABLE_NAME === tableName && column.COLUMN_NAME === name);
    if (existingFields.length > 1 || existingColumns.length > 1) throw new Error(`OCR 字段重复：${name}`);
    if (existingFields.length) Object.assign(existingFields[0], structuredClone(fields[0]));
    else model.DiyFields.push(structuredClone(fields[0]));
    if (existingColumns.length) Object.assign(existingColumns[0], structuredClone(columns[0]));
    else model.PhysicalColumns.push(structuredClone(columns[0]));
    // 只投影本次两列，不能用整个实时表DDL覆盖其它任务尚未发布的资源。
    const columnPattern = new RegExp('^\\s*`' + name + '` .*(?:\\r?\\n|$)', 'm');
    if (columnPattern.test(targetDdl.DDL)) targetDdl.DDL = targetDdl.DDL.replace(columnPattern, lines[0] + '\n');
    else {
      const opening = targetDdl.DDL.indexOf('(\n');
      if (opening < 0) throw new Error('无法安全定位 SaaS DDL 开始位置。');
      targetDdl.DDL = targetDdl.DDL.slice(0, opening + 2) + lines[0] + '\n' + targetDdl.DDL.slice(opening + 2);
    }
  }
  model.PackageInfo.FieldCount = model.DiyFields.length;
  model.PackageInfo.PhysicalColumnCount = model.PhysicalColumns.length;
  model.PackageInfo.ApiEngineCount = model.SysApiEngines.length;
  return {model, changed: JSON.stringify(model) !== JSON.stringify(original)};
}

export function releaseInfo(model, version, releaseTime) {
  const imageProtocol = model.SysApiEngines.find(engine => engine.ApiEngineKey === engineKey)?.Version === 'v1.0.5';
  if (imageProtocol) {
    const time = releaseTime || new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium',
    }).format(new Date());
    const content = '图片 OCR 可按已知方向、原图像素裁剪或有条件放大小图。同步及持久任务回读原生能力并保留原图坐标。';
    model.PackageInfo.Version = version;
    model.PackageInfo.ChangeHistory = `${time.slice(0, 10)} ${version} ${content}\n${model.PackageInfo.ChangeHistory || ''}`;
    model.PackageInfo.ChangeLog = { Version: version, Title: '图片 OCR 预处理', ChangeType: 'Update', Content: content, ReleaseTime: time };
    return;
  }
  const message = 'OCR 增加本人持久任务、输入摘要幂等与有界视频协议发现；同步视频附件上限及可信流配置，不启用租户流、不覆盖配置值。视频需配套原生协议 v1 后端与固定解码工具。';
  model.PackageInfo.Version = version;
  model.PackageInfo.ChangeHistory = `2026-11-17 ${version} ${message}\n${model.PackageInfo.ChangeHistory || ''}`;
  model.PackageInfo.ChangeLog = {Version:version, Title:'OCR 持久任务与视频采样', ChangeType:'Update', Content:message, ReleaseTime:'2026-11-17 01:10:00'};
}

async function main() {
  const options = {startDirectory:path.resolve(directory, '../../..'), mcpName:'microi_itdos_api_microi_net'};
  const mother = await exportOfficialPackageViaConfiguredMcp({TableIds:[tableId], ApiEngineKeys:[engineKey]}, options);
  if (sha256(mother.SysApiEngines[0].ApiV8Code) !== sha256(fs.readFileSync(path.join(directory, 'platform-ocr-recognize.js'))))
    throw new Error('母版正文与本次规范源不一致，停止发布。');
  const {resources} = await readResourcesViaConfiguredMcp([resourceName], options);
  const remote = resources.get(resourceName);
  if (sha256(remote.Content) !== remote.Sha256) throw new Error('远端包摘要不匹配。');
  const original = JSON.parse(remote.Content);
  const candidate = reconcileOcrRuntimeResource(original, mother);
  let content = remote.Content;
  if (candidate.changed) {
    const parts = original.PackageInfo.Version.replace(/^v/, '').split('.').map(Number);
    if (parts.some(value => !Number.isSafeInteger(value))) throw new Error('远端版本不可单调递增。');
    parts[parts.length - 1]++;
    releaseInfo(candidate.model, 'v' + parts.join('.'));
    content = JSON.stringify(candidate.model, null, 2) + '\n';
    if (process.argv.includes('--publish'))
      await publishResourcesViaConfiguredMcp([{name:resourceName, content, expectedRemoteSha256:remote.Sha256}], options);
  }
  if (!process.argv.includes('--publish')) {
    console.log(JSON.stringify({published:false,changed:candidate.changed,version:candidate.model.PackageInfo.Version,sha256:sha256(content)}));
    return;
  }
  const {resources:verified} = await readResourcesViaConfiguredMcp([resourceName], options);
  const actual = verified.get(resourceName);
  if (actual.Content !== content || actual.Sha256 !== sha256(content)) throw new Error('OCR 包发布回读失败。');
  if (reconcileOcrRuntimeResource(JSON.parse(actual.Content), mother).changed) throw new Error('OCR 包再次生成仍有差异。');
  const localPath = path.join(directory, resourceName);
  const local = reconcileOcrRuntimeResource(JSON.parse(fs.readFileSync(localPath)), mother).model;
  if (candidate.changed && local.PackageInfo.Version === original.PackageInfo.Version) {
    releaseInfo(local, candidate.model.PackageInfo.Version, candidate.model.PackageInfo.ChangeLog.ReleaseTime);
  }
  fs.writeFileSync(localPath, JSON.stringify(local, null, 2) + '\n');
  fs.writeFileSync(path.join(directory, '.resource-sync-base', resourceName), content);
  console.log(JSON.stringify({published:true,version:JSON.parse(content).PackageInfo.Version,
    sha256:actual.Sha256,bytes:Buffer.byteLength(content),source:actual.Source,idempotent:true}));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
