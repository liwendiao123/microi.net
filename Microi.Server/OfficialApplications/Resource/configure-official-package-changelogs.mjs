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
  "version": "v7.8.1",
  "serverMinVersion": "8.9.3",
  "clientMinVersion": "8.9.3",
  "title": "表单属性事件分区与窄栏导航",
  "changeType": "Enhancement",
  "content": "日志、评论、数据版本共十二个四阶段写入事件归入既有事件Tab，增加三个仅元数据的事件分隔标题；保留原事件代码、字段与物理结构。配套新版前端按属性栏容器宽度紧凑显示分组，保留业务标题和手机触控目标。",
  "releaseTime": "2026-11-07 11:22:44"
}),
  "app.microi.module-engine.json": Object.freeze({
  "version": "v8.4.10",
  "title": "菜单身份恢复运维能力声明",
  "changeType": "Feature",
  "content": "声明后端9.0.1新增的正式MCP菜单恢复能力：管理员先Inspect固定菜单及重复项、权限和引用摘要，再凭ExpectedHash在同一事务恢复软删除原菜单身份；只允许显式重复入口及其管理员链接退役，保留原菜单权限与历史。该可选运维功能需要9.0.1，不提高普通模块配置的全包最低版本，不自动恢复菜单或修改业务数据。",
  "releaseTime": "2026-11-11 18:52:00"
}),
  "app.microi.store.json": Object.freeze({
  "version": "v8.9.11",
  "serverMinVersion": "8.7.10",
  "clientMinVersion": "8.5.10",
  "title": "保留已接管微服务菜单的稳定身份",
  "changeType": "Fix",
  "content": "导入器v3.1.5区分已绑定同一微服务页面的旧路由别名与尚未迁移的历史入口；升级和重复安装保留原菜单Id、URL、层级和角色权限，仅按显式Retire声明退役未接管壳。修复SaaS消息通知已迁移菜单每次升级被软删除并重建的问题，不自动恢复历史软删除菜单、不修改租户业务数据。",
  "releaseTime": "2026-11-11 18:48:29"
}),
  "app.microi.saas-engine.json": Object.freeze({
  "version": "v8.8.22",
  "serverMinVersion": "9.0.1",
  "clientMinVersion": "8.5.13",
  "title": "本机媒体配置的写入事件安全前提",
  "changeType": "Fix",
  "content": "本机媒体运行配置最低后端提升为9.0.1，要求可信服务端写入事件不受客户端禁用提示影响，避免任务归属和准入检查被绕过。保留AiLocalMediaRuntime字段、默认空与关闭、主租户配置归属及原物理闭包，不复制客户Endpoint、GPU、批准图、凭据或启用状态。",
  "releaseTime": "2026-11-11 18:52:00"
}),
  "app.microi.sso.json": Object.freeze({
  "version": "v8.3.7",
  "title": "字段呈现共享结构兼容",
  "changeType": "Fix",
  "content": "同步字段呈现和日志/评论/版本写入事件的可空共享物理快照，使新安装与增量升级保持结构一致；不修改 SSO 协议、身份绑定、租户配置或业务数据。",
  "releaseTime": "2026-11-05 16:50:00"
}),
  "app.microi.sys_user.json": Object.freeze({
  "version": "v8.7.15",
  "serverMinVersion": "8.7.4",
  "title": "系统账号卡片状态右上展示",
  "changeType": "Improvement",
  "content": "系统账号卡片的启用、禁用状态使用模块RightFields展示于右上角，避免挤占姓名、登录账号及主体信息；保留角色、部门、岗位与原有批量操作和树表联动配置。",
  "releaseTime": "2026-11-07 22:42:00"
}),
  "app.microi.sys-config.json": Object.freeze({
  "version": "v8.6.15",
  "title": "玻璃材质、账号目录与导航体验完善",
  "changeType": "Feature",
  "content": "新增独立界面材质设置，支持实色、普通玻璃、磨砂玻璃和液态玻璃；与显示模式及主题色组合，个人空值继续继承租户默认。",
  "releaseTime": "2026-11-06 10:00:00"
}),
  "app.microi.message-notification.json": Object.freeze({
  "version": "v8.8.6",
  "title": "通用平台提醒与 SaaS 系统提醒",
  "changeType": "Feature",
  "content": "平台提醒支持公告、试用到期、定时重复、单个/选中/全部子租户、当前租户用户及官方产品版本范围；内置管理界面、发布撤回与关闭回执随包交付。合并最新平台SDK：修复小程序资源路由及请求适配，保持四个内置应用运行时一致。",
  "releaseTime": "2026-11-09 19:25:24"
}),
  "app.microi.ai-engine.json": Object.freeze({
  "version": "v7.8.1",
  "serverMinVersion": "9.0.1",
  "title": "本机媒体任务的写入事件安全前提",
  "changeType": "Fix",
  "content": "本机媒体任务最低后端提升为9.0.1，要求客户端不能禁用可信服务端写入事件，保证业务任务归属、准入和积分预留检查始终执行。保留两张原生协调表、只读字段、唯一索引、三项Managed动作和原有AI功能；默认关闭，不携带客户配置、批准图、模型或业务执行数据。",
  "releaseTime": "2026-11-11 18:52:00"
}),
  "app.microi.sys-log.json": Object.freeze({
  "version": "v8.8.6",
  "title": "平台内置微服务运行时同步",
  "changeType": "Update",
  "content": "同步平台内置微服务 v2.0.46 的已校验运行产物与个人外观设置。合并最新平台SDK：修复小程序资源路由及请求适配，保持四个内置应用运行时一致。",
  "releaseTime": "2026-11-09 19:25:24"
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
