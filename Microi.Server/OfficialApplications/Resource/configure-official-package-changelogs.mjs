import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const resourceRoot = path.dirname(fileURLToPath(import.meta.url));
const webosIconReleaseTime = '2026-09-02 12:05:00';
const webosIconTitle = 'WebOS iOS 拟物透明图标升级';
const webosIconContent = '将 WebOS 菜单图标升级为 320×320 真透明 WebP，按系统、AI、表单、模块等语义分类交付，单图约 23–39KB；菜单默认优先显示图片并保留内置离线兜底，修复图标未居中、暗色底板和主题切换失真。';
const webosIconDataSetContent = `${webosIconContent} SaaS 基础包新增 99 条 microi_icon Upsert 数据，使其他吾码用户安装或更新平台后获得同一图标目录。`;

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
  "version": "v7.8.1",
  "serverMinVersion": "8.9.3",
  "clientMinVersion": "8.9.3",
  "title": "表单属性事件分区与窄栏导航",
  "changeType": "Enhancement",
  "content": "日志、评论、数据版本共十二个四阶段写入事件归入既有事件Tab，增加三个仅元数据的事件分隔标题；保留原事件代码、字段与物理结构。配套新版前端按属性栏容器宽度紧凑显示分组，保留业务标题和手机触控目标。",
  "releaseTime": "2026-11-07 11:22:44"
}),
  "app.microi.module-engine.json": Object.freeze({
  "version": "v8.4.12",
  "serverMinVersion": "9.0.5",
  "title": "菜单组织树后代范围的受权Managed入口",
  "changeType": "Feature",
  "content": "新增platform-left-tree-scope固定Managed入口，在后端9.0.5按当前有效用户、原菜单与组织树配置解析受权后代范围。客户端不能传SQL或声明权限，默认不展开后代；保留原菜单身份、模块字段、权限和个性化扩展，安装不替客户修改组织或业务记录。",
  "releaseTime": "2026-11-12 19:07:17"
}),
  "app.microi.store.json": Object.freeze({
  "version": "v9.1.20",
  "serverMinVersion": "8.7.10",
  "clientMinVersion": "8.5.10",
  "title": "平台内置微服务运行时同步",
  "changeType": "Update",
  "content": "重新嵌入平台内置微服务 v2.0.51 DatabaseOnly 运行时，确保应用商城可独立交付当前离线兜底产物。修复通过 HTTP 或 IP 打开企业统一管理时目录加载失败的问题，兼容批量授权、表单提交和角色保存所需的请求编号及 SHA-256 校验。",
  "releaseTime": "2026-11-21 17:27:00"
}),
  "app.microi.saas-engine.json": Object.freeze({
  "version": "v8.8.46",
  "serverMinVersion": "9.1.14",
  "clientMinVersion": "9.1.18",
  "title": "平台内置微服务运行时同步",
  "changeType": "Update",
  "content": "重新嵌入平台内置微服务 v2.0.51 DatabaseOnly 运行时，确保官方在线应用与 SaaS 离线兜底产物一致。修复通过 HTTP 或 IP 打开企业统一管理时目录加载失败的问题，兼容批量授权、表单提交和角色保存所需的请求编号及 SHA-256 校验。",
  "releaseTime": "2026-11-21 17:27:00"

}),
  "app.microi.sso.json": Object.freeze({
  "version": "v8.3.7",
  "title": "字段呈现共享结构兼容",
  "changeType": "Fix",
  "content": "同步字段呈现和日志/评论/版本写入事件的可空共享物理快照，使新安装与增量升级保持结构一致；不修改 SSO 协议、身份绑定、租户配置或业务数据。",
  "releaseTime": "2026-11-05 16:50:00"
}),
  "app.microi.sys_user.json": Object.freeze({
  "version": "v8.7.21",
  "serverMinVersion": "9.1.18",
  "clientMinVersion": "9.1.18",
  "title": "企业目录搜索与跨域单点登录",
  "changeType": "Feature",
  "content": "企业统一管理由模块页面 V8 按钮打开。系统帐号支持批量授权，目录支持搜索。切换使用 SaaS 登记域名和一次性授权码，在目标系统完成单点登录。",
  "releaseTime": "2026-11-18 18:03:49"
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
  "version": "v8.8.10",
  "serverMinVersion": "8.7.10",
  "clientMinVersion": "8.5.2",
  "title": "通用平台提醒与 SaaS 系统提醒",
  "changeType": "Feature",
  "content": "平台提醒支持公告、试用到期、定时重复、单个/选中/全部子租户、当前租户用户及官方产品版本范围；内置管理界面、发布撤回与关闭回执随包交付。修复通过 HTTP 或 IP 打开企业统一管理时目录加载失败的问题，兼容批量授权、表单提交和角色保存所需的请求编号及 SHA-256 校验。",
  "releaseTime": "2026-11-21 17:27:00"
}),
  "app.microi.ai-engine.json": Object.freeze({
  "version": "v9.1.2",
  "serverMinVersion": "9.1.11",
  "title": "授权数据库聚合",
  "changeType": "Improvement",
  "content": "安全业务问数在支持的 API 上由数据库完成授权后的计数、定点数值合计与状态分布，明细继续分页。旧版 API 在滚动升级期间沿用原汇总限制。只变更日期的追问保留原统计方式。",
  "releaseTime": "2026-11-21 17:40:00"
}),
  "app.microi.sys-log.json": Object.freeze({
  "version": "v8.8.10",
  "serverMinVersion": "8.7.12",
  "title": "平台内置微服务运行时同步",
  "changeType": "Update",
  "content": "同步平台内置微服务 v2.0.51 的已校验运行产物与个人外观设置。修复通过 HTTP 或 IP 打开企业统一管理时目录加载失败的问题，兼容批量授权、表单提交和角色保存所需的请求编号及 SHA-256 校验。",
  "releaseTime": "2026-11-21 17:27:00"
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
        if (definition.serverMinVersion) sourceInfo.ServerMinVersion = definition.serverMinVersion;
        if (definition.clientMinVersion) sourceInfo.ClientMinVersion = definition.clientMinVersion;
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
