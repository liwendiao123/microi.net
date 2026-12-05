import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const resourceRoot = path.dirname(fileURLToPath(import.meta.url));
const webosIconReleaseTime = '2026-09-02 12:05:00';
const webosIconTitle = 'WebOS iOS 拟物透明图标升级';
const webosIconContent = '将 WebOS 菜单图标升级为 320×320 真透明 WebP，按系统、AI、表单、模块等语义分类交付，单图约 23–39KB；菜单默认优先显示图片并保留内置离线兜底，修复图标未居中、暗色底板和主题切换失真。';
const webosIconDataSetContent = `${webosIconContent} SaaS 基础包新增 99 条 microi_icon Upsert 数据，使其他吾码用户安装或更新平台后获得同一图标目录。`;
const observabilityReleaseTime = '2026-12-05 11:39:23';
const observabilityRuntimeContent = '同步内置平台服务 v2.0.59 的数据库内嵌运行包与源码清单。';
const moduleFormSearchReleaseTime = '2026-12-06 00:13:23';
const moduleFormSearchTitle = '增加表单搜索独立开关';
const moduleFormSearchContent = '模块设计新增隐藏表单字段搜索和隐藏表单数据搜索切换两个独立开关。默认继续显示搜索，开启后仅影响当前模块的表单工具栏。';

// 历史 CPU/卷包投影仅能生成自身具备的资源；升级日志由当前完整包单独负责。
export const localMediaReleaseDefinitions = Object.freeze({
  "app.microi.ai-engine.json": Object.freeze({
  "version": "v9.0.4",
  "serverMinVersion": "9.0.3",
  "title": "私有音频与CPU时间线永久收据结构",
  "changeType": "Feature",
  "content": "增加系统内部CPU音频检查与时间线导出永久收据表及NativeTaskId唯一索引，保留全部原AI模型、向量配置、订阅、两张GPU协调表和Managed v1.1.6五项CPU动作。最低后端9.0.3，CPU普通工具免费，AI推理继续独立准入和计费；默认关闭，不携带客户配置、音频、模型或执行数据。",
  "releaseTime": "2026-11-12 13:35:43"
}),
  "app.microi.saas-engine.json": Object.freeze({
  "version": "v8.8.25",
  "serverMinVersion": "9.0.3",
  "clientMinVersion": "8.5.13",
  "title": "角色保存的旧MCP授权草稿修复",
  "changeType": "Fix",
  "content": "角色读取时清空历史提交草稿，重新读取当前菜单、表直连及MCP授权；避免持久化的旧MCP版本导致反复保存失败。保持真实并发冲突校验、原授权记录和同一窗口的未提交草稿，不清理业务数据。",
  "releaseTime": "2026-11-12 17:42:00"
})
});

export const officialPackageChangeLogDefinitions = Object.freeze({
  "app.microi.form-engine.json": Object.freeze({
  "version": "v7.8.6",
  "serverMinVersion": "v9.2.6",
  "clientMinVersion": "v9.2.5",
  "title": "表单引擎平台微服务同步",
  "changeType": "Update",
  "content": `${observabilityRuntimeContent} 表单引擎保留独立物理表加载入口。`,
  "releaseTime": observabilityReleaseTime
}),
  "app.microi.module-engine.json": Object.freeze({
  "version": "v8.4.13",
  "serverMinVersion": "9.0.5",
  "title": moduleFormSearchTitle,
  "changeType": "Feature",
  "content": moduleFormSearchContent,
  "releaseTime": moduleFormSearchReleaseTime
}),
  "app.microi.store.json": Object.freeze({
  "version": "v9.3.8",
  "serverMinVersion": "8.7.10",
  "clientMinVersion": "8.5.10",
  "title": "应用商城平台微服务同步",
  "changeType": "Update",
  "content": observabilityRuntimeContent,
  "releaseTime": observabilityReleaseTime
}),
  "app.microi.saas-engine.json": Object.freeze({
  "version": "v8.8.64",
  "serverMinVersion": "9.3.4",
  "clientMinVersion": "9.1.18",
  "title": moduleFormSearchTitle,
  "changeType": "Feature",
  "content": moduleFormSearchContent,
  "releaseTime": moduleFormSearchReleaseTime
}),
  "app.microi.sso.json": Object.freeze({
  "version": "v8.3.7",
  "title": "字段呈现共享结构兼容",
  "changeType": "Fix",
  "content": "同步字段呈现和日志/评论/版本写入事件的可空共享物理快照，使新安装与增量升级保持结构一致；不修改 SSO 协议、身份绑定、租户配置或业务数据。",
  "releaseTime": "2026-11-05 16:50:00"
}),
  "app.microi.sys_user.json": Object.freeze({
  "version": "v8.7.27",
  "serverMinVersion": "9.1.18",
  "clientMinVersion": "9.1.18",
  "title": "保存系统帐号后刷新已有会话权限",
  "changeType": "Fix",
  "content": "提交系统帐号的编辑后，从当前租户主库刷新角色、组织、级别和资料到共享登录身份，浏览器刷新即可使用原会话读取最新权限。删除或禁用继续执行帐号停用和撤销会话流程。",
  "releaseTime": "2026-12-03 12:38:26"
}),
  "app.microi.sys-config.json": Object.freeze({
  "version": "v8.6.22",
  "serverMinVersion": "9.1.12",
  "clientMinVersion": "9.1.12",
  "title": "新增企业微信扫码登录",
  "changeType": "Feature",
  "content": "新增企业微信 WeCom OAuth Provider：企业自建应用扫码、本人外部账号绑定与登录；新增独立能力与入口开关、公开 CorpId/AgentId 和禁用的空 Secret 模板；主体按企业和成员隔离，授权期间变更企业或应用即拒绝。需配套前后端 9.1.12 或更高版本并配置本企业凭据和回调域名，不分发绑定或真实密钥。",
  "releaseTime": "2026-11-17 14:00:00"
}),
  "app.microi.message-notification.json": Object.freeze({
  "version": "v8.8.16",
  "serverMinVersion": "8.7.10",
  "clientMinVersion": "8.5.2",
  "title": "通用平台提醒与 SaaS 系统提醒",
  "changeType": "Feature",
  "content": `${observabilityRuntimeContent} 平台提醒管理继续随包交付。`,
  "releaseTime": observabilityReleaseTime
}),
  "app.microi.ai-engine.json": Object.freeze({
  "version": "v9.1.3",
  "serverMinVersion": "9.2.2",
  "title": "本机媒体任务超时保护",
  "changeType": "Fix",
  "content": "为图片和视频分别增加可配置的等待与执行时限。超时仅取消已核验的原单，继续保留未确认回执及先完成的成果。",
  "releaseTime": "2026-11-23 12:55:00"
}),
  "app.microi.sys-log.json": Object.freeze({
  "version": "v8.8.19",
  "serverMinVersion": "9.3.9",
  "title": "存量库补齐网络流量汇总索引",
  "changeType": "Fix",
  "content": "系统日志应用随包安装流量汇总的五个索引，使节点汇总和历史查询按时间、节点或维度定位记录。已有同名等价索引继续复用。",
  "releaseTime": "2026-12-05 22:13:04"
})
});

function historyLine(definition) {
  return `${definition.releaseTime.substring(0, 10)} ${definition.version} ${definition.content}`;
}

function compareSemver(left, right) {
  const parse = value => {
    const match = /^v?(\d+)\.(\d+)\.(\d+)$/i.exec(String(value || '').trim());
    return match ? match.slice(1).map(Number) : [0, 0, 0];
  };
  const leftParts = parse(left);
  const rightParts = parse(right);
  for (let index = 0; index < 3; index += 1) {
    if (leftParts[index] !== rightParts[index]) return leftParts[index] - rightParts[index];
  }
  return 0;
}

function ensureCurrentHistory(packageInfo, definition) {
  const existing = packageInfo.ChangeHistory;
  if (Array.isArray(existing)) {
    const first = existing[0];
    if (String(first?.Version || '') === definition.version
      && String(first?.Date || '') === definition.releaseTime.substring(0, 10)
      && String(first?.Description || '') === definition.content) {
      return;
    }
    const withoutCurrent = existing.filter(item => String(item?.Version || '') !== definition.version);
    packageInfo.ChangeHistory = [{
      Version: definition.version,
      Date: definition.releaseTime.substring(0, 10),
      Description: definition.content,
    }, ...withoutCurrent];
    return;
  }

  const line = historyLine(definition);
  const lines = String(existing || '').split(/\r?\n/).filter(Boolean);
  if (lines[0] === line) return;
  const withoutCurrent = lines.filter(item => !item.includes(` ${definition.version} `));
  // Keep the mother's existing history termination. Adding/removing a trailing
  // newline is an unrelated byte change, especially after an incremental export.
  packageInfo.ChangeHistory = [line, ...withoutCurrent].join('\n')
    + (/\r?\n$/.test(String(existing || '')) ? '\n' : '');
}

function writeOrCheck(file, model, checkOnly) {
  const projected = `${JSON.stringify(model, null, 2)}\n`;
  if (checkOnly) {
    if (fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== projected) {
      throw new Error(`${path.basename(file)} 与日志生成器的版本、最低要求或历史记录不一致`);
    }
  } else {
    fs.writeFileSync(file, projected, 'utf8');
  }
}

export function configureOfficialPackageChangeLogs(root = resourceRoot, { fileNames = null, checkOnly = false } = {}) {
  const summaries = [];
  const requested = Array.isArray(fileNames) && fileNames.length ? new Set(fileNames) : null;
  for (const [fileName, definition] of Object.entries(officialPackageChangeLogDefinitions)) {
    if (requested && !requested.has(fileName)) continue;
    const filePath = path.join(root, fileName);
    const packageModel = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const packageInfo = packageModel.PackageInfo ||= {};
    if (compareSemver(packageInfo.Version, definition.version) > 0) {
      throw new Error(
        `${fileName} 当前版本 ${packageInfo.Version} 高于日志生成器定义 ${definition.version}，` +
        '请先维护 configure-official-package-changelogs.mjs 后再发布。',
      );
    }

    packageInfo.Version = definition.version;
    if (definition.serverMinVersion) packageInfo.ServerMinVersion = definition.serverMinVersion;
    if (definition.clientMinVersion) packageInfo.ClientMinVersion = definition.clientMinVersion;

    packageInfo.ChangeLog = {
      Version: definition.version,
      Title: definition.title,
      ChangeType: definition.changeType,
      Content: definition.content,
      ReleaseTime: definition.releaseTime,
    };
    ensureCurrentHistory(packageInfo, definition);
    writeOrCheck(filePath, packageModel, checkOnly);
    // 日志包由母版事实源重新生成；只改生成结果会在下一次 verify 中丢失本轮日志。
    // 正文、共享 Bundle、元数据及种子仍由各自原生生成器维护。
    if (fileName === 'app.microi.sys-log.json') {
      const sourcePath = path.join(root, 'system-observability-package-source.json');
      if (fs.existsSync(sourcePath)) {
        const sourceModel = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
        const sourceInfo = sourceModel.PackageInfo ||= {};
        if (compareSemver(sourceInfo.Version, definition.version) > 0) {
          throw new Error('系统日志母版版本高于中央日志定义，禁止回退');
        }
        sourceInfo.Version = definition.version;
        if (definition.serverMinVersion) sourceInfo.ServerMinVersion = definition.serverMinVersion;
        if (definition.clientMinVersion) sourceInfo.ClientMinVersion = definition.clientMinVersion;
        sourceInfo.ChangeLog = { ...packageInfo.ChangeLog };
        ensureCurrentHistory(sourceInfo, definition);
        writeOrCheck(sourcePath, sourceModel, checkOnly);
      }
    }
    summaries.push({ fileName, version: definition.version });
  }
  return summaries;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const packageIndex = process.argv.indexOf('--package');
  const requestedPackage = packageIndex >= 0 ? String(process.argv[packageIndex + 1] || '').trim() : '';
  if (packageIndex >= 0 && !requestedPackage) throw new Error('--package 必须提供官方包文件名');
  const checkRuntime = process.argv.includes('--check-runtime-packages');
  const runtimeTargets = checkRuntime
    ? JSON.parse(fs.readFileSync(path.join(resourceRoot, 'platform-service-release.json'), 'utf8')).PackageTargets
        .map(target => path.basename(target))
    : null;
  if (runtimeTargets?.some(target => !Object.hasOwn(officialPackageChangeLogDefinitions, target))) {
    throw new Error('共享运行包缺少官方版本日志定义');
  }
  process.stdout.write(`${JSON.stringify(configureOfficialPackageChangeLogs(resourceRoot, {
    fileNames: runtimeTargets ?? (requestedPackage ? [requestedPackage] : null),
    checkOnly: checkRuntime || process.argv.includes('--check'),
  }), null, 2)}\n`);
}
