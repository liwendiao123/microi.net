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
  "version": "v9.1.13",
  "serverMinVersion": "8.7.10",
  "clientMinVersion": "8.5.10",
  "title": "合并容量测量与已发布试用控制面",
  "changeType": "Fix",
  "content": "在已发布9.1.12的官方试用申请与按选集投影控制面之上，合并AI助手9.1.0容量测量入口v1.1.0的完整源码、协议及最低后端9.1.11合同。保留旧六接口历史包、完整试用七接口闭包、官方授权、CAS、同输入幂等及客户数据；以新版本同步唯一内嵌控制面，不覆盖已发布同版本正文。",
  "releaseTime": "2026-11-17 13:35:00"
}),
  "app.microi.saas-engine.json": Object.freeze({
  "version": "v8.8.39",
  "serverMinVersion": "9.1.10",
  "clientMinVersion": "9.1.10",
  "title": "合并空库存储兼容与完整提醒结构",
  "changeType": "Fix",
  "content": "保留已发布8.8.38空库物理存储选项和官方试用初始化兼容，合入提醒四张建表声明与缺失两条索引；按真实建表/索引身份保留完整六条提醒索引。保留企业统一目录、稳定身份、既有资源、历史、配置和业务数据，通知责任包不变；以新版本交付，不覆盖已发布8.8.38正文。",
  "releaseTime": "2026-11-17 13:35:00"
}),
  "app.microi.sso.json": Object.freeze({
  "version": "v8.3.7",
  "title": "字段呈现共享结构兼容",
  "changeType": "Fix",
  "content": "同步字段呈现和日志/评论/版本写入事件的可空共享物理快照，使新安装与增量升级保持结构一致；不修改 SSO 协议、身份绑定、租户配置或业务数据。",
  "releaseTime": "2026-11-05 16:50:00"
}),
  "app.microi.sys_user.json": Object.freeze({
  "version": "v8.7.19",
  "serverMinVersion": "9.1.10",
  "clientMinVersion": "9.1.10",
  "title": "企业统一目录与存量系统选择性纳管",
  "changeType": "Feature",
  "content": "复用账号、组织、岗位、角色和SaaS入口，提供存量身份核对、原Id映射、成员与岗位授权、可靠同步、角色退役、统一密码和已授权系统切换、离职撤权及安全退出。七张协议表仅交付空结构，不携带人员、纳管实例、密码、连接或任务；独立系统保持独立。需配套9.1.10及以上后端和前端。",
  "releaseTime": "2026-11-17 04:42:23"
}),
  "app.microi.sys-config.json": Object.freeze({
  "version": "v8.6.21",
  "serverMinVersion": "9.0.9",
  "clientMinVersion": "9.0.9",
  "title": "统一资源历史与框架状态显隐",
  "changeType": "Feature",
  "content": "增加顶部/侧栏独立隐藏选项、Mongo最新与历史只读接口及128项多设备/租户扩展目录；保留客户布局、显隐选择和CreateIfMissing Hook。完整采集与圆仪表需配套本轮更新后的后端/前端，最低9.0.9。",
  "releaseTime": "2026-11-14 00:59:29"
}),
  "app.microi.message-notification.json": Object.freeze({
  "version": "v8.8.8",
  "serverMinVersion": "8.7.10",
  "clientMinVersion": "8.5.2",
  "title": "通用平台提醒与 SaaS 系统提醒",
  "changeType": "Feature",
  "content": "平台提醒支持公告、试用到期、定时重复、单个/选中/全部子租户、当前租户用户及官方产品版本范围；内置管理界面、发布撤回与关闭回执随包交付。新增搜索引擎与对象存储管理页面、独立原生控制台入口及管理员租户隔离的索引状态查询",
  "releaseTime": "2026-11-15 15:25:00"
}),
  "app.microi.ai-engine.json": Object.freeze({
  "version": "v9.1.0",
  "serverMinVersion": "9.1.11",
  "title": "本机媒体首次容量测量与独立审批",
  "changeType": "Feature",
  "content": "增加当前主租户管理员首次容量测量的六项窄动作，冻结真实未投递原单和工作节点，持续保存签名样本并独立复读后以CAS登记批准。测量与生产共用持久资源门、claim和fence，未知原单不重投；保留原并发配置、权限和租户数据，不自动启用媒体池或提高并发。最低后端9.1.11，真实GPU组合仍须实测。",
  "releaseTime": "2026-11-17 10:12:00"
}),
  "app.microi.sys-log.json": Object.freeze({
  "version": "v8.8.8",
  "serverMinVersion": "8.7.12",
  "title": "平台内置微服务运行时同步",
  "changeType": "Update",
  "content": "同步平台内置微服务 v2.0.48 的已校验运行产物与个人外观设置。新增搜索引擎与对象存储管理页面、独立原生控制台入口及管理员租户隔离的索引状态查询",
  "releaseTime": "2026-11-15 15:25:00"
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
