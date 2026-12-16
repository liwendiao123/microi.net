import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const resourceRoot = path.dirname(fileURLToPath(import.meta.url));
const webosIconReleaseTime = '2026-09-02 12:05:00';
const webosIconTitle = 'WebOS iOS 拟物透明图标升级';
const webosIconContent = '将 WebOS 菜单图标升级为 320×320 真透明 WebP，按系统、AI、表单、模块等语义分类交付，单图约 23–39KB；菜单默认优先显示图片并保留内置离线兜底，修复图标未居中、暗色底板和主题切换失真。';
const webosIconDataSetContent = `${webosIconContent} SaaS 基础包新增 99 条 microi_icon Upsert 数据，使其他吾码用户安装或更新平台后获得同一图标目录。`;

const mobileRowButtonsReleaseTime = '2026-12-07 16:39:00';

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
  "version": "v7.8.10",
  "serverMinVersion": "v9.2.6",
  "clientMinVersion": "v9.2.5",
  "title": "企业统一管理组织同步与批量授权",
  "changeType": "Update",
  "content": "同步平台服务 v2.0.62，企业统一管理增加组织树、独立组织同步、成员分页和跨页批量授权。请配套更新系统账号应用及 API 至支持该能力的版本。",
  "releaseTime": "2026-12-14 02:33:40"
}),
  "app.microi.module-engine.json": Object.freeze({
  "version": "v8.4.16",
  "serverMinVersion": "9.6.1",
  "title": "微服务菜单的按钮与数据权限",
  "changeType": "Feature",
  "content": "微服务菜单可选业务表，切换页面保留绑定。角色管理按稳定操作标识授权，模块设计可设置业务显隐和点击代码，支持页面原生操作。请先将 API 升级至 9.6.1。",
  "releaseTime": "2026-12-14 20:43:27"
}),
  "app.microi.store.json": Object.freeze({
  "version": "v9.6.0",
  "serverMinVersion": "8.7.10",
  "clientMinVersion": "8.5.10",
  "title": "修复导入随包记录时的自动编号冲突",
  "changeType": "Fix",
  "content": "导入随包数据时区分临时生成的编号和包内原号，保留原号并在安装事务内回读。真实唯一键冲突会终止安装。",
  "releaseTime": "2026-12-14 20:43:27"
}),
  "app.microi.saas-engine.json": Object.freeze({
  "version": "v9.5.13",
  "serverMinVersion": "9.6.3",
  "clientMinVersion": "9.6.3",
  "title": "完善子租户授权信息",
  "changeType": "Feature",
  "content": "子租户管理员可只读查看授权公司、硬件指纹、当前与主租户和授权格式。主租户保留激活账号、联系人及节点管理权限。",
  "releaseTime": "2026-12-16 13:38:32"
}),
  "app.microi.sso.json": Object.freeze({
  "version": "v8.3.7",
  "title": "字段呈现共享结构兼容",
  "changeType": "Fix",
  "content": "同步字段呈现和日志/评论/版本写入事件的可空共享物理快照，使新安装与增量升级保持结构一致；不修改 SSO 协议、身份绑定、租户配置或业务数据。",
  "releaseTime": "2026-11-05 16:50:00"
}),
  "app.microi.sys_user.json": Object.freeze({
  "version": "v8.7.29",
  "serverMinVersion": "9.5.9",
  "clientMinVersion": "9.1.18",
  "title": "企业组织独立同步与分批授权",
  "changeType": "Fix",
  "content": "支持按系统仅同步组织，成员分页查询，按组织跨页选人并分批授权。",
  "releaseTime": "2026-12-14 02:33:40"
}),
  "app.microi.sys-config.json": Object.freeze({
  "version": "v8.6.25",
  "serverMinVersion": "9.1.12",
  "clientMinVersion": "9.1.12",
  "title": "可隐藏 AI 助手联网搜索",
  "changeType": "Feature",
  "content": "在隐藏框架功能中增加 AI 助手联网搜索选项，保留既有设置。",
  "releaseTime": "2026-12-16 13:08:01"
}),
  "app.microi.message-notification.json": Object.freeze({
  "version": "v8.8.20",
  "serverMinVersion": "8.7.10",
  "clientMinVersion": "8.5.2",
  "title": "企业统一管理组织同步与批量授权",
  "changeType": "Update",
  "content": "同步平台服务 v2.0.62，企业统一管理增加组织树、独立组织同步、成员分页和跨页批量授权。请配套更新系统账号应用及 API 至支持该能力的版本。",
  "releaseTime": "2026-12-14 02:33:40"
}),
  "app.microi.ai-engine.json": Object.freeze({
  "version": "v9.1.7",
  "serverMinVersion": "9.2.2",
  "title": "直接提问联网查资料和天气",
  "changeType": "Feature",
  "content": "勾选联网搜索后由当前模型提取公开主题，查询带日期的城市预报或多来源资料，返回实际引用。支持与授权业务数据联合分析。",
  "releaseTime": "2026-12-16 15:24:08"
}),
  "app.microi.sys-log.json": Object.freeze({
  "version": "v8.8.23",
  "serverMinVersion": "9.3.9",
  "title": "企业统一管理组织同步与批量授权",
  "changeType": "Update",
  "content": "同步平台服务 v2.0.62，企业统一管理增加组织树、独立组织同步、成员分页和跨页批量授权。请配套更新系统账号应用及 API 至支持该能力的版本。",
  "releaseTime": "2026-12-14 02:33:40"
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
