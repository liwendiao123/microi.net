---
name: microi-frontend-sdk
description: Microi 前端 SDK 使用规范，适用于 Vue 3、uni-app、H5、PC 网站与 Microi.Client 扩展。用于创建或修改前端请求、登录态、Token 续签、终端会话、上传、文件 URL、ApiEngine、FormEngine 或应用启动代码。
---

> **Microi吾码基础规范（强制）：** 任何 AI 模型与宿主每次新建或接续吾码任务，先完整读取 `../workspace-conventions/SKILL.md`，必须执行版本播报、`@microi.net/cli` 后台自动升级、Skills/MCP 同步和进度播报。安装与诊断读取 `../microi-codex-installer/SKILL.md`；更新失败延后重试，不阻断当前工作。

# Microi 前端 SDK

所有 Vue 3 前端项目都应使用 `microi.skills/microi.v8.js` 作为统一的 Microi 前端 SDK。新项目不要复制旧版 Vue2/Vuex 请求封装，也不要重新手写 token、上传、文件 URL、ApiEngine 或 FormEngine 层。

菜单式微服务优先 `const page = await V8.ModuleEngine.Bind(moduleKey)`。用 `page.GetTableData(query)`、`page.Can(id, row)` 和 `page.RunButton(id, row, selected, callback)`。页面绑定失败应清空旧数据并提示，禁止移除菜单参数重试。完整授权与接口复核示例见 `microi-microservice`。

<!-- microi-progressive:begin -->
<!-- microi-progressive:chunk id=microi-frontend-sdk-000 sha256=06f944bc009a4e773ae6d5496d435d3e4a4fdb23d59107dac9cedffcfdf18f86 -->
## 必须采用的模式

将 SDK 复制到项目源码目录，通常是：

- uni-app: `src/utils/microi.v8.js`
- PC Vue 3 网站: `src/utils/microi.v8.js`
- Microi.Client 扩展页面：如果已有平台请求层就复用；否则从本地工具模块引入 SDK。

在项目请求模块里只创建一个已配置实例：

```js
import { createMicroiV8 } from './microi.v8.js';

export const V8 = createMicroiV8({
  apiBase: config.apiBase,
  fileServer: config.fileServer,
  webBase: config.webBase,
  osClient: config.osClient,
  tokenKey: 'microi_token',
  userKey: 'microi_user',
  formQueryEngineKey: 'mall_form_query',
  maxConcurrent: 8,
  appendOsClientQuery: true,
  onAuthExpired: () => {
    V8.clearToken();
    uni.reLaunch({ url: '/pages/login/login' });
  }
});
```

在 Vue 3 启动入口挂载：

```js
import { V8 } from './utils/request.js';

export function createApp() {
  const app = createSSRApp(App);
  V8.install(app);
  return { app };
}
```

页面和业务接口模块应从项目请求模块导入已配置实例或薄封装函数，不要直接从标准 skill 文件导入。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=microi-frontend-sdk-001 sha256=10266c4d4ddc3e732f131b87137ada7cf5fde043a0dff1dae0db9b7ef4d5336f -->
## 必须委托 SDK 的能力

- `ApiEngine.Run`：直接调用 `/apiengine/{key}` 时使用 `V8.ApiEngine.Run(key, data)`。
- 独立 SDK 的 `ApiEngine.Run(key,data,options,callback)` 支持第三参选项、旧回调及两者组合；对象重载另传 options，不能把 timeout 混入业务 data。超时单位毫秒，fetch 超时归一为 `TimeoutError/MICROI_HTTP_TIMEOUT`，不自动重试。旧内嵌 SDK 曾丢弃第三参，修改模板不代表已有微服务已更新；必须拉取完整私有源码、三方合并、CAS 同步并重新发布实际内嵌副本。CDN 524 仍有独立等待窗口，OCR 优先使用稳定 RequestId 的持久任务。
- 旧版 `/api/ApiEngine/Run` 只有在老系统仍然需要时才使用 `V8.ApiEngine.RunLegacy(key, data)`。
- FormEngine CRUD 使用 `V8.FormEngine.*`，或使用 `formEngineGet` 这类项目薄封装。
- 上传使用 `V8.uploadFile`。
- 图片、头像、富文本图片、二维码、付款凭证、证件和私有文件使用 `V8.assetUrl`、`V8.resolveFileUrl` 或 `V8.resolveAvatarUrl`。
- Token 与用户缓存使用 `V8.getToken`、`V8.setToken`、`V8.clearToken`、`V8.getUser` 和 `V8.setUser`。
- 公有 HDFS 上的 AI 应用使用 `microi-ai-app-auth.js` 统一桥接登录：页面和只读演示保持匿名可见，首次持久化 `app_*` 操作弹出登录框，登录成功后携带 Token 重试。后端必须再次识别写代码并以 `V8.CurrentUser.Id` 覆盖 `ClientKey`、`ActorKey`、`UserId`，禁止只靠前端按钮判断。
- JavaScript 需要平台安全区数值时使用 `V8.getSafeArea`；CSS 仍使用 `env(safe-area-inset-*)`。

`Microi.Client` 主后台运行时已内置前后端同构的 `V8.Http.Get/Post/Patch` 及对应 Response 方法；表单事件、按钮 V8 等宿主前端新代码必须优先使用 `V8.Http`，旧 `V8.Post/Get` 仅作兼容保留，其参数和兼容规则以 `v8-http-integration/SKILL.md` 为准。独立项目使用本 SDK、且不在主后台 V8 宿主中时，才使用 SDK 自身的小写 `V8.get/post`、`ApiEngine`、`FormEngine`；不要把它们与宿主旧版大写 `V8.Post/Get` 混为一谈，也不要假设浏览器可以绕过第三方接口的 CORS。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=microi-frontend-sdk-002 sha256=713c6662f9300075831b51b56d219cd6a7562e01837ca1934de03e220dabb611 -->
## 登录与验证码封装

SDK 或项目请求模块必须提供登录所需的系统配置和验证码薄封装，不要让页面散落手写。

要求：
- 提供 `isEnabledFlag(value)` 或等价工具，统一判断 `Sys_Config.EnableCaptcha`。它必须把 `true`、`1`、`'true'`、`'1'` 识别为开启，把 `false`、`0`、`'false'`、`'0'`、空值识别为关闭。
- 提供 `getSysConfig()`，内部调用 `V8.GetSysConfig(true)` 或 `/apiengine/platform-sys-config`，并保持 Query、Header、Body 中的当前租户 `OsClient` 一致。
- 提供 `getCaptcha()`，内部调用 `GET /api/Captcha/GetCaptcha`，`responseType:'arraybuffer'`，从响应头读取 `captchaid`，返回 `{ CaptchaId, ImageSrc }`。
- 提供账号登录封装时，只有在页面传入验证码时才追加 `_CaptchaId/_CaptchaValue`；不要在未开启验证码时提交空字段。
- PC Vue、UniApp H5、微信小程序和 App 的账号密码登录都必须使用同一套验证码判断和登录参数契约。

参考薄封装：

```js
export function isEnabledFlag(value) {
  if (value === true || value === 1) return true;
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    return text === '1' || text === 'true' || text === 'yes' || text === 'on';
  }
  return false;
}

export async function getSysConfig() {
  return await V8.GetSysConfig(true);
}

export async function login(account, pwd, captcha = {}) {
  return V8.Login({
    Account: account,
    Pwd: pwd,
    _CaptchaId: captcha.CaptchaId || undefined,
    _CaptchaValue: captcha.CaptchaValue || undefined
  });
}
```

### MicroService 独立运行认证（强制）

AI 生成的前端微服务不能假定永远在主平台 iframe/micro-app 宿主中运行：

- `window.microApp` 存在且宿主下发 Token 时，直接配置同一个 SDK 实例并进入业务页，不重复显示登录。
- 平台会话验证使用 `platform-current-user` 等权威身份接口，不得用某个业务模块的 `Options/Bootstrap` 成功与否判断是否已登录。`ROLE_DENIED`、未配置职责、业务初始化失败和网络错误分别显示权限/配置/重试状态，不能把有效平台会话降级为账号密码页。
- 嵌入宿主时不渲染独立登录表单；短暂等待上下文显示骨架，失败显示原始原因与重新连接入口，真实失效才引导从主站恢复登录。独立地址保留平台账号登录；子应用收到响应续签必须通过 `micro-app:token` 把新旧 Token 回传宿主，防止切换页面后重新使用旧会话。
- 独立访问时从 `.microi-micro-app.json`/构建配置取得 `apiBase` 与 `osClient`，先复用 SDK 已保存的有效 Token；无 Token 时显示平台帐号密码登录。
- 初始化必须调用 `V8.GetSysConfig(true)` 并按 `EnableCaptcha` 动态决定验证码。验证码接口固定为 `GET /api/Captcha/GetCaptcha`，响应头读取 `captchaid`；只有启用时才向 `V8.Login` 追加 `_CaptchaId/_CaptchaValue`。
- 登录仍签发平台 DiyToken，不创建平行 Token、平行用户表或微服务自有密码体系。失效事件回到登录态，Token 续签仍按本 Skill 的单实例规则处理。
- 宿主额外传入 `permissionContext={sysMenuId,moduleEngineKey,diyTableId}`。SDK/服务层需要访问 FormEngine 时使用真实授权 `moduleEngineKey`；该对象不能代替后端权限，也不能成为放宽匿名接口的理由。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=microi-frontend-sdk-003 sha256=d5d1984e6cd4efbb2340f984473146c66bb342d60bb571454c457f5673b1c68f -->
## 请求头规则

SDK 的 `buildHeaders` 必须集中处理所有请求头，不能让页面、业务 wrapper 或上传逻辑各自拼接租户和鉴权头。

- `osclient` 必须作为唯一租户请求头键，值来自当前运行期租户，例如 `demo`。写入前删除已有 `OsClient` / `osclient` / 任意大小写变体。
- `Authorization` 写入前也必须删除已有 `Authorization` / `authorization` 变体。需要同时兼容平台 Token 时，可以保留单独的 `Token` 请求头，但它也必须先做大小写去重。
- 页面传入的 `headers` / `header` 要先合并，再统一去重；禁止 `headers.OsClient = ...` 和 `headers.osclient = ...` 同时存在。
- 小程序授权登录、账号登录、刷新 Token、FormEngine、ApiEngine、上传都必须走同一套去重逻辑。
- 验收时检查真实网络请求：不得出现 `osclient: demo, demo`、`Authorization: Bearer xxx, Bearer xxx` 这类逗号合并值。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=microi-frontend-sdk-004 sha256=af471c5be701b78f12dc037a4e1ce2289c6443c0921de1546659fefc29216ddd -->
## 上传规则

`V8.uploadFile` 是 Microi 前端唯一允许的上传入口。SDK 实现必须：

- 使用 multipart 上传头。`uni.uploadFile` 或 `fetch(FormData)` 不得发送 `Content-Type: application/json`。
- 租户请求头只发送一个键：`osclient`。添加配置租户前，先移除传入的 `osclient` / `OsClient` 重复键。
- `formData` 中发送 `OsClient`；开启 `appendOsClientQuery` 时保留接口查询参数 `?OsClient=tenant`。
- 标准表单的 `ImgUpload`、`FileUpload`、`RichText` 必须通过 `formFieldContext`（或等价 `formData`）发送 `FormEngineKey + FieldId + SysMenuId`；编辑已有记录再传 `FormDataId`，TableChild 再传 JSON 化的 `_TableChildAuth`。服务端以当前租户字段配置和 FormEngine 动作授权决定实际 `Limit/Path`，SDK 不能按帐号等级强制私有，也不能信任页面传入的 `Limit=false`。
- 上传 `Path` 统一从 `options.path`、`formData.Path` 或 `formData.path` 归一化。
- 移动端上传路径必须是安全相对路径，例如 `mall/pay-proof` 或 `mall/member/avatar`。不要使用 `/mall/pay-proof`、完整 URL、磁盘路径、`..`、`:`、`//` 或 `~`。
- 项目薄封装要通过 `{ ...options, path: options.path || defaultPath }` 透传全部选项，避免丢失页面级 `headers`、`action`、`anonymous`、`file`、`formData` 和 `silentError`。
- H5 页面要保留 `uni.chooseImage` 返回的真实 `File` 对象（可用时为 `tempFiles[0].file`）。如果 H5 只返回 `tempFiles[0]` 或 `blob:` / `data:` 临时路径，也要继续传入，不要丢弃。调用 `V8.uploadFile(..., { file, preferFetch:true })`。SDK 必须识别 `File` / `Blob`、`file` / `raw` / `blob` / `originFileObj` 等常见嵌套字段，以及 `blob:` / `data:` 路径，然后优先使用 `fetch + FormData`，必要时在 `uni.uploadFile` 与 fetch 之间回退。
- 上传提交处理不得使用空 `catch`。要用 `body.Msg` / `error.message` 提示用户，记录错误便于诊断，并在 `finally` 中重置上传状态。
- 上传响应与普通请求一样可能通过 `Authorization` / `Token` 响应头轮换登录令牌；`fetch(FormData)` 和 `uni.uploadFile` 成功回调都必须先接收新 Token，再发起后续接口。

当上传突然报 `移动端文件上传路径不合法！` 时，先检查实际 multipart 表单字段和请求头。在 Microi 移动端/会员 Token 流程中，后端会在 HDFS 上传前校验 `Path`；错误的 `Content-Type` 会导致后端读不到表单字段，并表现为路径错误。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=microi-frontend-sdk-005 sha256=c1d756f5276ce9089c5ea42939e2d05cf2a06c695785fcdcb8eb9338c4b68ce0 -->
## 项目封装规则

支付专用HTTPS协议由项目请求模块薄封装，复用同一SDK的当前Token、唯一osclient头与续签规则，不改走通用ApiEngine/普通FormEngine传秘密。客户端只传稳定业务Id/RequestId，金额与积分由服务器冻结；未知结果查询原单，支付跳转/二维码扫描不代表入账。隐藏或会话变化取消轮询并丢弃迟到结果，二维码本地生成，不把URI交给外部服务。

面向业务页面的函数名要保持稳定。如果已有项目导出 `callEngine`、`formEngineGet`、`getImageUrl`、`parseImages` 或 `uploadFile`，保留这些导出，内部委托给 `V8`。这样既能统一 SDK，又能避免大面积改页面。

正确写法：

```js
export function callEngine(key, params = {}, options = {}) {
  return V8.ApiEngine.Run(key, params, { checkCode: true, ...options });
}

export function getImageUrl(value) {
  return V8.assetUrl(value);
}
```

避免写法：

```js
uni.request({ url: apiBase + '/apiengine/' + key, header: { Token: token } });
```

<!-- /microi-progressive:chunk -->
## 详细参考路由（渐进披露）

仅在当前任务涉及对应主题时读取；下列文件合计保留了原 SKILL.md 的全部详细知识。

- [references/progressive-01-token-当前登录用户与当前终端登录协议.md](references/progressive-01-token-当前登录用户与当前终端登录协议.md)：Token、当前登录用户与当前终端登录协议；仅支持 Vue 3；Key-Value 枚举的跨端约定（强制）；界面层独立；验证；搭配 MCI-UI；MicroApp 宿主 Token 同步
<!-- microi-progressive:end -->

## 复盘：FormEngine 新增请求只在外层保留 Id

独立前端调用 `AddFormData(table, row)` 时，第二参数是业务行，会整体进入 `_RowModel`。需要显式菜单授权时使用完整对象重载：`AddFormData({ FormEngineKey: table, _SysMenuId: menuId, _RowModel: row })`；不要把 `_SysMenuId`、`_FormData` 再包进字符串重载的业务行。由平台生成主键时从 row 中省略 `Id`，不能传空字符串；确需预生成 Id 时按下述双位置契约传有效值。使用实际内嵌 SDK 的传输测试核对外层权限和行模型，再以普通角色完成真实表单新增及 After 回读。

- 触发场景：uni-app/微信小程序预生成记录 Id 后调用 `V8.FormEngine.AddFormData(table, row)`，服务端表单事件中 `V8.Form.Id` 仍为空，按父 Id 查询子表时误命中外键为空的孤儿数据。
- 根因：SDK 将 `Id` 从业务行模型 `_RowModel` 中移出后只写到请求外层；外层 Id 可用于接口寻址，但不会稳定进入表单事件的 `V8.Form`。
- 通用规则：新增请求遇到 `Id` 时必须同时保留 `request.Id` 与 `request._RowModel.Id`；服务端涉及父子表聚合或删除的事件还必须对父 Id 做非空熔断，禁止使用空值或 `Like` 查询子表。
- 自动化检查：FormEngine 写入契约测试必须断言预生成 Id 在请求外层和 `_RowModel` 中完全一致，并覆盖后端事件在空 Id 时拒绝执行、有效 Id 时只查询对应子记录。

## 公有媒体异步入口与同步兼容

- `assetUrl` 是同步兼容 API，不能用它声称 NAS 路由已经生效。公有媒体先等待 `resolvePublicResource(value,{private:false})`，或者将明确的上传元数据 `{Path,Limit:false}` 交给 `resolveFileUrl`；首个 `src` / Three.js loader 调用必须等结果后才设置，避免先 OSS 再 NAS 双下载。
- 同一个 SDK 实例应配置当前 `apiBase/osClient/fileServer/fileServerBak`；租户或 API 切换时调用 `configure`。带明确私有标记、`Limit` 非 `false`、签名 URL 和未知类型保留旧访问链路；匿名 HTTPS 字符串只可作为原本公开媒体消费者的候选发现，不构成公开授权。
- 复用单一 `public-resource-router.mjs` 生成的 SDK 内嵌实现，不另写别名白名单或拼接 NAS 地址。变更路由器后用 `node microi.skills/scripts/sync-public-resource-router.mjs --write` 更新三份已存在的内嵌区块，再以不带 `--write` 的命令验证；该工具不重置各 SDK 的其它差异。`AliasCandidates` 仅发现；实际选择必须通过同源 `PublicSourceUrlRoutes/1`，由后端核对当前来源、公有 ACL、版本、完整依赖组、Ready 与健康，并绑定精确原 URL、最长 60 秒。
- NAS 加载失败时调用 `reportPublicResourceFailure`，当前元素最多回退一次到原地址；源值/租户改变与卸载后丢弃迟到结果。GLTF/GLB 不得仅凭入口文件 Ready 改写整组依赖。
- PageEngine 图片、视频、HDR/GLTF 组件可复用实例级媒体控制器。旧 HTML、`srcset`、CSS URL、任意脚本和平台 bootstrap 不属于全局替换范围，不挂全局 fetch/DOM 拦截器。独立应用必须更新实际内嵌 SDK 并重新发布，不能把模板更新等同存量应用已升级。
- 验收分别记录纯路由/SDK/SFC 测试、实际客户端发布、运行时请求与完整日账单。原生能力和真实浏览器链路未执行时必须保留未验收状态。


- HTML 媒体只在拥有的 PageEngine/RichText 容器内、插入 DOM 前用惰性 template 投影，复用 resolver 和 sanitizer，私有/签名及 srcset/CSS/脚本不改。hydration 用编辑器原生 disable 锁并禁用源码/附件入口，旧响应不得回填或释放新锁；源码 Edit→等待 View→Edit 同步取消旧轮。保存 canonicalize 回原 URL，错误只在当前容器最多一次回退，真实浏览器首请求与编辑保存另验。


## 冷启动核验、跨标签撤销与身份代次

- 发现SDK缓存Token只表示有待核验凭据，不表示已登录。冷启动、刷新和端点切换后保持明确的checking/正在核验状态，直到当前apiBase/osClient上的权威本人接口确认当前有效账号；不能先显示缓存账号、积分或无限权益再回退。本人核验失败若是网络/服务错误，应显示可重试错误，不能假装匿名或把业务Bootstrap成功当本人认证。
- 每次退出、换号、租户/API切换以及接收其它标签页撤销信号都推进身份代次，立即清除当前界面的旧用户、余额/配额、菜单和私有业务投影。异步本人/积分/任务响应必须同时匹配发起时的端点代次、会话代次和本人UserId；旧账号的迟到成功/失效响应既不能复活旧会话，也不能清掉新账号。
- 复用既有SDK的Token维护和单实例机制。Web在同源storage/BroadcastChannel等受控会话通知后重新读取SDK当前凭据并核验，不另造JWT或平行密码体系；通知仅表达变化，不能把客户端广播当服务端授权，不向业务日志、URL或自定义广播输出Token原文。页面销毁清理监听/订阅。
- 续签与换号必须区分：只有原会话仍有效且requestToken/身份代次匹配时才能接力新Token；外部标签已退出或换成另一账号时丢弃旧请求续签结果。关闭标签、恢复前台和网络重连都要复查真实当前会话。
- 验收包括：缓存Token冷启动与刷新全过程checking；A标签退出使B标签清除旧身份；A账号请求未返回时切B账号；旧本人/积分响应晚到；合法同账号续签保持登录；错误端点/网络故障独立反馈。单元测试与真实双标签/手机浏览器证据分别登记，不能把本地缓存或HTTP200当完整验收。
