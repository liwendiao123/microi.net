import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateOfficialPackageChangeLog } from './resource-sync-core.mjs';

const root = dirname(fileURLToPath(import.meta.url));
export const resourceName = 'app.microi.ai-engine.json';
export const archiveKey = 'platform-mcp-conversation';
const engineId = '01M7HDFAG9SH0DZHXGM5Z1N7Q7';
const hash = text => createHash('sha256').update(text).digest('hex');

/** 只扩展已发布AI包，保持其它模型、配置、业务资源和历史原文；不生成运行数据。 */
export function configureConversationPackage(baseline, archiveSource, runtimeSource, releaseTime, liveEngineId = engineId, reviseCandidate = false) {
  const model = structuredClone(baseline);
  const existing = model.SysApiEngines.find(engine => engine.ApiEngineKey === archiveKey);
  if (existing && existing.ApiV8Code === archiveSource && model.SysApiEngines.find(engine => engine.ApiEngineKey === 'platform-ai-runtime')?.ApiV8Code === runtimeSource) return model;
  if (reviseCandidate && existing && model.PackageInfo.Version === 'v9.0.6' && existing.Version === 'v1.0.0') {
    existing.ApiV8Code = archiveSource;
    model.SysApiEngines.find(engine => engine.ApiEngineKey === 'platform-ai-runtime').ApiV8Code = runtimeSource;
    return model;
  }
  if (model.PackageInfo.Version !== 'v9.0.5') throw new Error('AI_PACKAGE_BASELINE_CHANGED');
  const archiveVersion = archiveSource.match(/\bVersion:\s*(v1\.0\.[0-8])\b/)?.[1];
  if (!archiveVersion || !runtimeSource.includes('Version: v1.1.8')) throw new Error('AI_ARCHIVE_SOURCE_VERSION_MISMATCH');
  const runtime = model.SysApiEngines.find(engine => engine.ApiEngineKey === 'platform-ai-runtime');
  if (!runtime || runtime.Version !== 'v1.1.6') throw new Error('AI_RUNTIME_BASELINE_CHANGED');
  const archive = {
    Id: liveEngineId, ApiEngineKey: archiveKey, ApiName: '开发客户端会话归档与恢复',
    ApiAddress: '/apiengine/' + archiveKey, ApiRoutes: '', ApiV8Code: archiveSource,
    Version: archiveVersion, Category: '平台内置', IsEnable: 1, IsDeleted: 0, AllowAnonymous: 0,
    StopHttp: 0, EnableLog: 0, ApiRole: '[{"Id":"$authenticated","Name":"已登录用户"}]', V8Limit: 0, V8Unlimited: 1,
    LimitRecursion: 5000, LimitMemory: 2048, MaxStatements: 100000000, Timeout: 600,
    ResponseFile: 0, ResponseType: '', Lock: 0, Files: '[]', ChangeHistory: '',
  };
  if (existing) throw new Error('AI_ARCHIVE_ALREADY_EXISTS_REVIEW_REQUIRED');
  model.SysApiEngines.push(archive);
  model.ResourcePolicies.ApiEngines[archiveKey] = { Ownership: 'Platform', UpgradePolicy: 'Managed' };
  runtime.ApiV8Code = runtimeSource;
  runtime.Version = 'v1.1.8';
  const content = '新增开发客户端会话增量归档、幂等核对、分页恢复及当前租户管理员团队查询，复用mic_ai_record；仅记录用户主动消息和最终回答，客户端安装及会话隔离，不保存思考、工作过程或工具正文，不向租户Hook传递正文。配套MCP、静默CLI加密队列、Skills强制规则与PC团队只读入口；不自动读取宿主聊天目录，不代表各宿主原生事件已验收，不包含用户会话或配置数据。';
  const info = model.PackageInfo;
  info.Version = 'v9.0.6';
  info.ApiEngineCount = model.SysApiEngines.length;
  info.ChangeLog = { Version: info.Version, Title: '开发客户端会话增量归档与团队恢复',
    ChangeType: 'Feature', Content: content, ReleaseTime: releaseTime };
  info.ChangeHistory = `${releaseTime.slice(0, 10)} ${info.Version} ${content}\n${info.ChangeHistory || ''}`;
  info.RequiredPlatformCapabilities = [...new Set([...info.RequiredPlatformCapabilities,
    'ApiEngine:platform-mcp-conversation@' + archiveVersion, 'ApiEngine:platform-ai-runtime@v1.1.8'])];
  validateOfficialPackageChangeLog(resourceName, JSON.stringify(model));
  return model;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const file = resolve(root, resourceName);
  const original = readFileSync(file, 'utf8');
  const source = name => readFileSync(resolve(root, name), 'utf8');
  const time = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium', hour12: false }).format(new Date());
  const model = configureConversationPackage(JSON.parse(original), source('platform-mcp-conversation.js'), source('platform-ai-runtime.js'), time,
    process.argv.slice(2).find(value => !value.startsWith('--')) || engineId, process.argv.includes('--revise-candidate'));
  const content = JSON.stringify(model, null, 2) + '\n';
  if (content !== original) writeFileSync(file, content);
  console.log(JSON.stringify({ name: resourceName, version: model.PackageInfo.Version,
    oldSha256: hash(original), sha256: hash(content), bytes: Buffer.byteLength(content), engines: model.SysApiEngines.length, published: false }));
}
