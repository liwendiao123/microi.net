import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const resourceRoot = path.dirname(fileURLToPath(import.meta.url));
const webosIconReleaseTime = '2026-09-02 12:05:00';
const webosIconTitle = 'WebOS iOS 拟物透明图标升级';
const webosIconContent = '将 WebOS 菜单图标升级为 320×320 真透明 WebP，按系统、AI、表单、模块等语义分类交付，单图约 23–39KB；菜单默认优先显示图片并保留内置离线兜底，修复图标未居中、暗色底板和主题切换失真。';
const webosIconDataSetContent = `${webosIconContent} SaaS 基础包新增 99 条 microi_icon Upsert 数据，使其他吾码用户安装或更新平台后获得同一图标目录。`;

export const officialPackageChangeLogDefinitions = Object.freeze({
  "app.microi.form-engine.json": Object.freeze({
  "version": "v7.7.9",
  "serverMinVersion": "8.9.3",
  "clientMinVersion": "8.9.3",
  "title": "字段呈现与日志评论版本写入事件",
  "changeType": "Feature",
  "content": "新增字段级表格对齐和表级说明显示模式；新增日志、评论、数据版本各四阶段共十二个表事件及共享评论请求摘要列。事件空配置保留旧流程，启用后需配套新版前后端的权限、幂等与同父事务管线。官方母版元数据及可空物理列随包交付，保留既有业务值与权限。",
  "releaseTime": "2026-11-05 16:50:00"
}),
  "app.microi.module-engine.json": Object.freeze({
  "version": "v8.4.9",
  "title": "列表对齐与字段说明共享结构",
  "changeType": "Optimize",
  "content": "同步字段呈现和日志/评论/版本写入事件的可空共享物理快照，配套新版前端按类型对齐并隐藏无值复合标签；保留显式复合列 Align、零值、布尔值、权限及业务数据。应用包本身不替换客户端。",
  "releaseTime": "2026-11-05 16:50:00"
}),
  "app.microi.store.json": Object.freeze({
  "version": "v8.8.4",
  "title": "官方资源域名与共享运行时更新",
  "changeType": "Fix",
  "content": "官方构建资源默认使用 api.microi.net/file.microi.net，保留历史域兼容并维持官方 CDN 凭据缺失时失败关闭。同步平台微服务 v2.0.44 与字段呈现共享物理列；不改变应用权限、安装数据及私有资源边界。",
  "releaseTime": "2026-11-05 16:50:00"
}),
  "app.microi.saas-engine.json": Object.freeze({
  "version": "v8.8.13",
  "title": "新租户资源下载与导航默认完善",
  "changeType": "Fix",
  "content": "新租户空库使用现行官方域名和可信备用文件服务；创建结果以填写地址为主入口、宿主入口为备用，数据库兼容游标不再混作产品版本。导航空值默认顶部+侧边/向右。配套表单引擎的评论请求摘要与活动事件幂等核验；同步活动事件/字段呈现共享结构及平台微服务 v2.0.44，保留既有值与密钥。",
  "releaseTime": "2026-11-05 16:50:00"
}),
  "app.microi.sso.json": Object.freeze({
  "version": "v8.3.7",
  "title": "字段呈现共享结构兼容",
  "changeType": "Fix",
  "content": "同步字段呈现和日志/评论/版本写入事件的可空共享物理快照，使新安装与增量升级保持结构一致；不修改 SSO 协议、身份绑定、租户配置或业务数据。",
  "releaseTime": "2026-11-05 16:50:00"
}),
  "app.microi.sys_user.json": Object.freeze({
  "version": "v8.7.11",
  "title": "个人导航跟随与字段呈现兼容",
  "changeType": "Optimize",
  "content": "个人导航继续以 System 跟随租户默认，支持顶部+侧边；同步字段对齐、字段说明模式可空物理快照。保留已保存的明确个人偏好、账号数据、权限与租户 Hook。",
  "releaseTime": "2026-11-05 16:50:00"
}),
  "app.microi.sys-config.json": Object.freeze({
  "version": "v8.6.14",
  "title": "导航默认布局与字段呈现结构",
  "changeType": "Optimize",
  "content": "系统导航未配置时采用顶部+侧边导航、菜单子级向右展开，更新设计期默认值并保留已有明确设置；同步字段对齐、说明模式可空物理快照。恢复新安装上传 Hook 的安全 JSON 对象示例，不覆盖租户已保存 Hook 或设置值。",
  "releaseTime": "2026-11-05 16:50:00"
}),
  "app.microi.message-notification.json": Object.freeze({
  "version": "v8.8.4",
  "title": "共享平台运行时与呈现结构同步",
  "changeType": "Fix",
  "content": "同步平台微服务 v2.0.44 及字段对齐、字段说明模式可空物理列，保持四个内置平台包运行产物一致；不改变消息权限、历史消息、通知配置与既有租户数据。",
  "releaseTime": "2026-11-05 16:50:00"
}),
  "app.microi.ai-engine.json": Object.freeze({
  "version": "v7.7.9",
  "title": "字段呈现共享结构与 AI 知识同步",
  "changeType": "Optimize",
  "content": "同步字段对齐、字段说明模式的可空共享物理列。配套发行内嵌 Skills 与 MCP 识别新配置并明确禁止业务接口执行客户端 SQL；不更改用户模型密钥、业务数据或 AI 权限。",
  "releaseTime": "2026-11-05 16:50:00"
}),
  "app.microi.sys-log.json": Object.freeze({
  "version": "v8.8.4",
  "title": "官方空库与 Chromium 下载域名修复",
  "changeType": "Fix",
  "content": "空库和 Chromium 下载默认使用现行 api.microi.net/file.microi.net，遵循可信 FileServerBak 与完整性元数据；旧精确域名规则继续可识别和回滚。同步平台微服务 v2.0.44 与字段呈现共享结构，保留现有匿名、内部接口和云端变更权限边界。",
  "releaseTime": "2026-11-05 16:50:00"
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
  packageInfo.ChangeHistory = [line, ...withoutCurrent].join('\n') + '\n';
}

export function configureOfficialPackageChangeLogs(root = resourceRoot, { fileNames = null } = {}) {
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
    fs.writeFileSync(filePath, `${JSON.stringify(packageModel, null, 2)}\n`, 'utf8');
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
        sourceInfo.ChangeLog = { ...packageInfo.ChangeLog };
        ensureCurrentHistory(sourceInfo, definition);
        fs.writeFileSync(sourcePath, `${JSON.stringify(sourceModel, null, 2)}\n`, 'utf8');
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
  process.stdout.write(`${JSON.stringify(configureOfficialPackageChangeLogs(resourceRoot, {
    fileNames: requestedPackage ? [requestedPackage] : null,
  }), null, 2)}\n`);
}
