---
name: uniapp-mall-assets
description: Microi UniApp、H5、商城与 PC 页面中的上传图片、附件、FileServer、私有文件临时 URL 和富文本资源安全规范。
---

> **Microi吾码基础规范（强制）：** 任何 AI 模型与宿主每次新建或接续吾码任务，先完整读取 `../workspace-conventions/SKILL.md`，必须执行版本播报、`@microi.net/cli` 后台自动升级、Skills/MCP 同步和进度播报。安装与诊断读取 `../microi-codex-installer/SKILL.md`；更新失败延后重试，不阻断当前工作。

# Microi UniApp / 商城资源路径规范

本 Skill 只描述平台通用资源规则。不得写入客户名称、真实 `OsClient`、客户应用路径、客户接口 Key 或特定商城结算规则。

## 先识别资源类型

Microi 上传字段存在四种必须长期兼容的存储形态，不能假设字段一定是字符串：

| 存储形态 | 示例 | 兼容要求 |
|---|---|---|
| 旧版绝对地址字符串 | `https://cdn.example.com/a.png` | 校验协议和允许域名后原样使用，禁止再次拼接 `FileServer` |
| 旧版相对路径字符串 | `/tenant/a.png` | 仅此类纯相对对象 Key 拼接当前租户 `FileServer` |
| 新版单图对象 | `{ FilePathName:'/tenant/a.png', Name:'a.png' }` | 提取路径字段；保留对象的名称、大小、Id 等元数据，不得把整个对象转成字符串 |
| 新版多图数组 | `[{ FilePathName:'/tenant/a.png' }, ...]` | 逐项解析并保持原顺序；单图展示取第一个有效路径，多图展示返回全部有效项 |

数据库或接口还可能返回上述对象/数组的 JSON 字符串，解析器也必须兼容。标准路径键按以下顺序识别：`Url`、`FileUrl`、`FileURL`、`PreviewUrl`、`PreviewURL`、`FullUrl`、`Path`、`FilePathName`、`FilePath`、`FullPath`、`Src`、`Href`，并兼容相应 camelCase 键。

页面不能把相对路径直接交给 `<image>` / `<img>`，也不能一律拼接 API Base。项目已使用 `microi.v8.js` 时，优先直接复用 `V8.extractUploadPath`、返回路径数组的 `V8.normalizeUploadValue`、保留 `{ item, path }` 元数据的 `V8.normalizeUploadEntries`、`V8.assetUrl` / `V8.resolveAssetUrl` 和 `V8.resolveFileUrl`，不得在业务页面另造一套不完整的解析规则。

| 类型 | 处理方式 |
|---|---|
| 已允许的 `https://` 绝对地址 | 校验协议和允许域名后使用 |
| 公有对象存储相对路径 | 拼接当前租户 `FileServer` |
| `/file/...` 平台本地文件路由 | 拼接当前 API Base |
| `/micro-app/{tenantLower}/{AppKey}/index.html` 当前公开体验入口 | 应用体验专用 authority resolver 生成可信 API Base 下的绝对 URL；直接返回已提交 HTML，地址栏不跳到 typed v3、CDN/NAS 或版本目录；不能拼 `FileServer` |
| `/micro-app/v3/...` 内部应用资产解析路由 | 拼接当前 API Base；这是内部动态指针协议，不是 HDFS 对象 Key，也不作为用户当前体验链接 |
| 私有对象 | 后端鉴权后签发短期 URL，前端只使用临时 URL |
| `blob:` | 仅用于本页创建且能及时 `revokeObjectURL` 的预览 |
| `data:` | 仅允许经过大小和 MIME 校验的图片预览；禁止用于富文本任意 HTML |

`FileServer` 是对象存储/CDN 地址，不等同于 API 服务。租户切换时必须使用当前 `OsClient` 的运行期配置，禁止在源码中写死域名或租户目录。

当前体验 URL 的租户段使用可信连接 OsClient 小写，AppKey 与公开范围取同源权威应用记录。显式历史版本使用已回读的实际 `{可信FileServer}/{tenantLower}/micro-app/{AppKey}/{exactPublishedVersion}/index.html`，保留 FileServer 路径前缀；数字 `CurrentVersion` 不能推算语义版本。旧 `/{version}/...` 短 API 或 `?version=` 不是通用 V3 历史读取协议。签名 URL、历史地址、私有或未知公开性的入口不改写成 current；数据库相对 `PreviewUrl/PublicPublishPath` 与 typed `StableResolverPath` 保持内部协议，不为展示批量改表。

应用导航与上传资源解析分开：官网、工作台和商城的专用体验 resolver 先按权威应用身份生成绝对 API URL；通用 `V8.assetUrl/resolveAssetUrl` 不承担相对短入口识别，不能把相对短入口直接交给它或声称本次已升级 SDK。其既有绝对 HTTP(S) 地址分支继续保留原地址；下方示例用于上传资源，不代替应用体验入口决策。

- 历史配置的原始 `FileServer` 主地址兼容 HTTP/HTTPS。公有相对路径的兼容回退保留协议、端口和路径前缀，不强制升级 HTTPS，也不改拼 API Base；仅此原始主地址允许 HTTP。备用绑定、源地址映射和别名仍限定 HTTPS 并通过原验证，私有路径、带凭据地址及危险协议的限制不变。
- 公共解析器以 `Microi.Client/src/utils/public-resource-router.mjs` 为单一事实源；修改后运行 `node microi.skills/scripts/sync-public-resource-router.mjs --write` 同步三份 SDK 生成块并执行 `--check`。PlatformService 的 SDK 属于其源码输入，变更后必须按原生 Bundle 入口重建及更新四个所属应用包，不能只更新 PC 或手改嵌入 Base64。
- 小程序运行时可能没有 `URL`、`AbortController` 或 `queueMicrotask`。公有资源解析必须在缺少这些能力时保留经过校验的原始 `FileServer` 地址，不得因浏览器 API 异常把有效路径变为空串；备份路由仅在依赖齐全时启用，不向全局伪造浏览器对象。回归需在隔离运行时移除这些 API，覆盖公有图片、端口/路径前缀、私有拒绝、危险路径与租户切换；普通 Node/H5 测试不能代替该兼容检查。只改本地 SDK 不等于应用包已发布。

### 跨端上传字段的形态与桶属性

- 控件读取嵌套 `Config.ImgUpload/FileUpload.Multiple` 与 `MaxCount`；`Multiple=false` 保存单图对象，不能因数量上限或默认九图值而保存数组。已有单元素数组在单图控件中按第一项读取，不在查看时回写业务数据。
- 上传时透传字段授权上下文与配置的 `Limit`，后端仍独立校验字段策略。上传响应中的实际 `Limit` 属于可持久化元数据，必须保留；临时 `Url/PreviewUrl` 与本地预览地址不得入库。
- 内容安全审核引擎调用 `V8.Method.Upload` 时必须显式传入 `ContentSecurityRequired:true`，不能只传 `Limit:true`：字段的权威公有配置会覆盖普通 `Limit`，审核标记才会使存储策略强制使用私有桶。送审签名地址与实际存储桶必须一致，返回元数据保留实际 `Limit:true`，以便公有字段中的已审图片仍按私有方式预览。回归必须同时覆盖公有和私有字段，以及关闭审核后的普通上传；不能把微信接收送审请求等同于审核通过。
- 历史对象缺少 `Limit` 时，以字段配置作为取址依据。已有对象明确 `Limit=true/1` 时，即使字段当前为公有，也必须签名；私有字段上下文与实际私有标记优先于公有提示。签发失败保持空地址，禁止尝试把私有路径拼到公有 CDN。

## 统一资源解析函数

未使用 `microi.v8.js` 的项目，应在共享请求/资源模块中实现等价的“提取上传路径 + 解析资源 URL”两层函数，所有页面复用同一逻辑：

```js
const uploadPathKeys = [
  'Url', 'FileUrl', 'FileURL', 'PreviewUrl', 'PreviewURL', 'FullUrl',
  'Path', 'FilePathName', 'FilePath', 'FullPath', 'Src', 'Href',
  'url', 'fileUrl', 'previewUrl', 'fullUrl', 'path', 'filePathName', 'filePath', 'fullPath', 'src', 'href'
];

export function extractUploadPath(raw, depth = 0) {
  if (depth > 4 || raw === null || raw === undefined) return '';
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const path = extractUploadPath(item, depth + 1);
      if (path) return path;
    }
    return '';
  }
  if (typeof raw === 'object') {
    for (const key of uploadPathKeys) {
      const path = extractUploadPath(raw[key], depth + 1);
      if (path) return path;
    }
    return '';
  }
  const value = String(raw).trim();
  if (!value) return '';
  if (/^[{[]/.test(value)) {
    try { return extractUploadPath(JSON.parse(value), depth + 1); } catch (_) {}
  }
  return value;
}

export function normalizeUploadValue(raw) {
  let value = raw;
  if (typeof value === 'string' && /^[{[]/.test(value.trim())) {
    try { value = JSON.parse(value); } catch (_) {}
  }
  const items = Array.isArray(value) ? value : [value];
  return items.map(item => ({ item, path: extractUploadPath(item) })).filter(entry => entry.path);
}

export function resolveAssetUrl(raw, {
  apiBase,
  fileServer,
  allowedHosts = []
}) {
  const value = extractUploadPath(raw);
  if (!value) return '';

  if (/^https:\/\//i.test(value)) {
    const host = new URL(value).hostname.toLowerCase();
    return allowedHosts.includes(host) ? value : '';
  }
  if (/^blob:/i.test(value)) return value;
  if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(value)) return value;
  if (value.startsWith('/file/')) return `${apiBase.replace(/\/$/, '')}${value}`;
  if (/^\/?micro-app\/v3(?:\/|$)/i.test(value)) {
    return `${apiBase.replace(/\/$/, '')}/${value.replace(/^\/+/, '')}`;
  }

  const relative = value.replace(/^\/+/, '');
  return `${fileServer.replace(/\/$/, '')}/${relative}`;
}
```

示例：

```vue
<script setup>
import { resolveAssetUrl } from '@/utils/assets.js';

function imageUrl(path) {
  return resolveAssetUrl(path, {
    apiBase: runtimeConfig.apiBase,
    fileServer: runtimeConfig.fileServer,
    allowedHosts: runtimeConfig.assetAllowedHosts
  });
}
</script>

<template>
  <image v-if="row.MainImg" :src="imageUrl(row.MainImg)" mode="aspectFill" />
</template>
```

不要让业务页面各自拼 `${API_BASE}/${path}` 或 `${FILE_SERVER}/${path}`；这会造成租户切换、私有桶、绝对 URL 和本地文件路由行为不一致。

## 大资源与小程序包体门禁

- Hero、Banner、资讯封面、视频、音频、字体和大型占位图等公开资源，先按真实显示尺寸压缩，再上传当前 `OsClient` 的公有 HDFS；数据库和配置只保存相对 `Path`，客户端运行时读取 `SysConfig.FileServer` 组成 CDN 地址。
- 发布前扫描真实小程序构建目录。单个非离线关键资源超过 `256 KB` 时默认不得进入主包；主包静态资源达到 `1.5 MB` 或距平台硬上限不足 `300 KB` 时必须中止上传并输出最大文件清单。
- 上传完成必须执行 CDN 匿名 GET 回读，验证 `200`、媒体类型、字节数，重要资源比对 SHA-256；同时回读业务字段确认已由 `/static/...` 改为 HDFS 相对路径。只有上传成功、数据库回读、CDN 回读和构建产物瘦身全部通过，才能关闭问题。
- 原始设计素材移到不会参与构建的资料目录；主包只保留轻量失败占位和离线关键图标。远程资源加载失败时显示该占位，禁止回退为同一张大图的本地副本。

## 私有文件

- 私有对象 Key 不能直接转换成可长期访问的公网地址。
- 前端通过受保护接口请求临时 URL；后端使用 `V8.Method.GetPrivateFileUrl({ FilePathName })` 或等价受控能力。
- 后端必须验证当前用户、`OsClient`、记录范围和字段绑定关系，不能只凭文件路径签名。
- 临时 URL 设置较短有效期，不写入数据库、不进入长期缓存、不记录完整签名参数。
- 下载响应使用安全的 `Content-Disposition`、MIME 白名单与文件名清洗。

## 富文本与 CSS 资源

- 富文本 HTML 先做标签、属性和协议白名单清洗，再改写允许的 `src` / `href`。
- 禁止 `javascript:`、任意 `data:text/html`、事件属性和未知 iframe。
- `background-image`、Markdown 图片、视频封面和头像与普通 `<image>` 使用同一资源解析策略。
- 商品详情等富文本可让图片自适应宽度，但文本容器仍需留出安全边距；不得在文件名或页面文案暴露成本、导入批次、内部目录或生成规则。

## 上传与预览边界

- 微信通过 Base64 导出 PDF 等文档时，`USER_DATA_PATH` 文件不会因预览成功自动回收；不得每次添加时间戳后永久累积。使用统一文件入口、独立命名空间和串行写入；新文档成功打开后再回收上一份，当前文件仍供原生分享菜单使用。写入/打开失败清理本次文件，清理失败须阻止后续无限新增；H5 继续回收本页创建的对象 URL。
- 本地文件额度错误与服务端生成失败分开处理。只回收确定属于导出器的缓存；旧版无命名空间时仅兼容当前同一报告的已知文件模式及日期版本，不能遍历删除所有 PDF、附件、二维码或业务缓存。确实释放空间后最多用原内容重写一次，仍不足给出中文提示，不重新请求服务端生成。回归覆盖重复/并发导出、旧缓存迁移、部分写入、打开失败、权限错误、当前分享文件保留及 H5 下载。
- 前端扩展名、大小提示只是体验校验；服务端仍须验证单文件大小、请求总量、租户配额、真实 MIME、魔数和文件名。
- 对象 Key 必须由服务端生成并包含租户隔离前缀，不能信任客户端提交的完整路径。
- SVG、HTML、脚本、压缩包和办公文档按风险策略处理；可执行内容不在同源页面直接渲染。
- 预览失败时显示受控占位，不回退到未经校验的原始 URL。
- 跨端附件有持久化 `Path` 但没有 PC 队列 `State` 时，展示层按已上传兼容；明确的等待/失败状态必须保留，不为修复展示而批量改写业务记录。
- 小程序 `downloadFile` 得到的私有文档临时路径可能无后缀；`openDocument` 必须从原始 `Name/Path` 推导支持的 `fileType`，不从签名代理 URL 推断。覆盖 DOCX、PDF、下载失败、不支持格式和原生预览错误码回归。
- 未保存表单中的本地临时文档（`wxfile://`、开发者工具的 `http(s)://tmp/`）直接交给 `openDocument`，不重新下载或要求先保存业务记录。普通附件按原始名称/存储路径分流图片、视频和文档，MP4 不能误交文档预览；视频播放器可关闭并在删除/切换附件时释放。保留已保存文件的授权取址、审核拦截和单对象/多数组 JSON；回归断言预览不改业务值、不持久化临时 URL，也不回退拼接私有路径。
- PC 预览按附件元数据识别类型；视频支持页内播放，未配置 OnlyOffice 的 DOCX 可复用现有只读组件。不得把私有文档发送给外部在线转换服务；配置了 OnlyOffice 时保留现有授权、编辑与版本流程。

## 验收清单

- [ ] 公有对象、本地文件、精确 API 固定入口、`/micro-app/v3` 内部动态路由、私有对象、绝对 URL 的路径分支均有测试；历史与签名地址不被规范化为 current
- [ ] 绝对地址字符串、相对路径字符串、单图对象、多图数组及其 JSON 字符串均有测试
- [ ] 单图从数组取第一个有效路径，多图保持原顺序；解析 URL 时不丢失或改写上传对象元数据
- [ ] 切换两个 `OsClient` 后使用各自 `FileServer`，无跨租户路径或缓存复用
- [ ] 私有 URL 越权、过期、篡改签名和复制到其它账号均失败
- [ ] 网络面板中没有硬编码客户域名、真实租户或永久签名 URL
- [ ] 关键列表、详情、上传、预览页面有截图和真实资源加载断言
- [ ] `blob:` URL 及时释放，大文件预览不会持续占用内存
- [ ] 富文本协议/标签白名单可阻止 XSS

参见 `microi.skills/v8-file-upload/SKILL.md`、`microi.skills/microi-uniapp-frontend/SKILL.md` 和 `microi.skills/playwright-e2e/SKILL.md`。
