---
name: microi-microservice
description: Microi 前端微应用与后端微服务开发及交付指南。用于私有源码拉取校验、多人三方合并、版本冲突和热更新，或通过 MCP 管理微应用源码与运行时、交付 Vue3 微应用和多语言容器。覆盖 microi.routes.json、sys_menu、V8.OpenAppDialog、浏览器租户隔离和微应用宿主生命周期。
---

> **Microi吾码基础规范（强制）：** 任何 AI 模型与宿主每次新建或接续吾码任务，先完整读取 `../workspace-conventions/SKILL.md`，必须执行版本播报、`@microi.net/cli` 后台自动升级、Skills/MCP 同步和进度播报。安装与诊断读取 `../microi-codex-installer/SKILL.md`；更新失败延后重试，不阻断当前工作。

# Microi 前端微服务

先执行表单引擎优先判断。管理功能用原生列表、表单、模块权限和 V8 处理主要流程，少量特殊展示或校验用模板、按钮和事件补齐。只有表单引擎无法完成关键交互、连续工作区或页面状态管理时，才为缺口自动采用微服务。选型记录要给出一个具体操作和原生能力缺口。

### 让管理员配置按钮和列表范围

新建和维护前端微服务时默认检查业务权限，无需用户额外提醒。

1. 逐页列出模块 Key、菜单 Id、绑定表、行操作、页面操作和批量操作。读取 `microi_get_module` 和原角色授权。列表、详情、导出、统计都核对数据范围。纯展示或本地导航注明用途。
2. 新建用 `microi_scaffold_vue_microservice`，业务路由传 `moduleEngineKey`、`listFields`（含显示条件依赖）和 `rowActions: [{ id: "order.finish", name: "结项", apiEngineKey: "order-finish" }]`。预演 `moreBtns` 仅为登记候选。旧服务先取得 `microi_prepare_microservice_edit` 的可编辑回执，查 `permissionReview`，检查本次涉及页面、共享封装和真实写接口。缺失的绑定、稳定操作标识和授权校验在本次维护中补齐。保留原 Id、客户已有授权和无关页面。范围不明时不要猜谁能访问。
3. 通过 `microi_validate_menu_buttons` 校验，`microi_update_module` 按组完整合并并回读。页面回调使用 `ActionMode: "Native"`。禁止角色、账号和管理员等级硬编码。新建和旧页都要逐项核验服务端 `Require`、记录范围和业务状态。
4. `microi_module_button_permissions` 与 SaaS 引擎 v9.5.15 配套。先传 `roleId`、`menuId`、`grant` 或 `revoke` 数组。只在明确授予读取时附 `grantRead: true`。核对 `Previous`、`Proposed`、`NeedsRead` 后，按授权以 `expectedPlan=Plan`、`confirmExecution=roleId` 提交，重新查询。旧版工具通过角色管理勾选实际按钮，禁止用菜单级批量授权替代。
5. `microi_sync_microservice_source` 目录预演和同步都回读 `permissionReview`。检查缺少绑定、SDK、角色硬编码和直查列表。报告 `incomplete`、未覆盖的封装和仍需处理的文件。实际验收登录有权、无权账号，核验同一行显示、撤权后点击、直接请求、越界行和跨租户。仅 SDK 存在、静态扫描无告警或管理员通过都不能证明授权有效。

后端、PC 与 SDK 使用 9.6.1 配套能力，更新模块引擎至 v8.4.16。模块设计选择微服务、页面和可选业务表，在数据权限中配置列表范围。在按钮页签登记行、页面或批量操作，填写唯一且稳定的操作标识。角色管理为相应角色勾选菜单读取和具体按钮。业务状态决定已授权按钮何时可用。已有微服务需在页面接入新版 SDK。

```js
// 在菜单进入、缓存页面重新显示和用户切换时重新绑定。失败时清空旧的按钮和数据。
const orders = await V8.ModuleEngine.Bind('orders')
const result = await orders.GetTableData({ _PageIndex: 1, _PageSize: 20 })
const visible = orders.Can('order.finish', row)
await orders.RunButton('order.finish', row, [], () => V8.ApiEngine.Run('order-finish', { Id: row.Id }))
```

`Buttons` 仅含已授权操作的 Id、Name、Icon 和 Group。`Can` 执行同步 `V8CodeShow`，例如 `return V8.Form.State === 'Open'`。`RunButton` 点击时重新核验，配置了 `V8Code` 时执行菜单代码，否则调用页面回调。行和选中集合分别来自 `V8.Form` 和 `V8.TableRowSelected`。每个列表绑定对应的表和模块，复杂页面的其他表使用各自已授权模块。列表筛选由后端执行，切勿先下载全部数据再按角色筛选。

在业务接口开头用服务端固定的 Key 和按钮 Id 鉴权。授权成功后继续校验记录范围、状态、幂等和并发条件。

```js
var grant = V8.ApiEngine.Run('platform-module-actions', {
  Action: 'Require', ModuleEngineKey: 'orders', ButtonId: 'order.finish'
})
if (!grant || grant.Code !== 1) return { Code: 0, Msg: '无权完成订单' }
```

源码同步前检查排除目录和清单字节数。依赖、缓存、构建目录及测试录像应从源码同步排除，运行产物只发布实际输出目录。排查迁移大小时以 `CommittedPublishVersionId` 对照 `mci_ai_app_version.TotalSize`、`FileCount`，再按 `mci_ai_app_file.VersionId`、`StorageScope`、`Size` 核对。归档版本、分片会话、源码和当前运行产物分别统计，物理占用需按存储对象实测。

前端源码同步遇到已验证的编辑基线漂移时，可以在原工具调用内重新拉取并合并可自动处理的修改。若有重叠冲突，保留本地改动、远端正文和共同基线，解决后取得新的编辑回执。构建任务从已同步的合并源码重新生成产物。后端推送需同时核对构建对应的源码摘要和原编辑世代。

> **每次修改前必做：** 在当前 MCP 连接调用 `microi_prepare_microservice_edit`，传入 `kind`、`appIdOrKey` 和工程绝对 `directory`。以本轮 `readyToEdit=true`、实际文件数、字节数、版本、`sourceSha256` 和 `verifiedAt` 为开工证据，保留 `editId`。工具完整下载、核验和三方合并后才编辑。只读清单、最新哈希或运行世代不能代替开工回执。

这里的 MicroService 是运行在吾码主站中的前端微应用，不是 .NET/Java 后端微服务。
它适合复杂租户页面、多页面应用、完整表格/上传/步骤交互和独立版本交付；业务事务、
权限和最终校验仍放接口引擎或可信后端。

完整数据模型、文件/路由协议和宿主通信见 `references/runtime-delivery.md`。

设计、创建或修改吾码前端微服务页面、菜单应用或定制弹窗时，默认执行[前端界面任务默认路由](../microi-system-delivery/SKILL.md#前端界面任务默认路由)。用户直接提出页面需求时，同样先读取并应用 [吾码 UI 设计](../ui-design/SKILL.md) 和 [Microi.UI](../microi-ui/SKILL.md)。

## 何时使用

### 看板与复杂页面的三种实现方式

| 方式 | 推荐场景与顺序 | 必须验收 |
|---|---|---|
| 前端微服务 | 原生表单和界面引擎确实难以表达的多层图形交互、精细复刻或跨区复杂状态。使用 Vue 3 + TypeScript 维护 | 私有源码、公有产物、路由和菜单绑定，宿主主题/密度/生命周期，真实接口与同视口截图 |
| 界面引擎 | 当前原生组件和声明式场景可完整表达目标布局与交互时优先用于可视化配置、统计/报表；先验证组件能力再选择 | 原生节点、动态数据、设计器可编辑、目标客户端版本、响应式、空/失败状态与截图 |
| 接口引擎返回 HTML | 外部嵌入、极小独立文档、既有兼容页面等明确需要时使用；前两种无法满足时再选 | 输出转义/访问权限/响应类型、iframe内外路由与滚动；说明后续维护与迁移方式 |

三种方式的数据统计、事务与权限仍由接口引擎或可信后端承担；选择微服务并不意味着重写业务后端。不能因为缺少原生组件就把整个HTML放入界面引擎的iframe后声称已完成原生开发，也不能用Vue的 `v-html` 包裹整页冒充迁移。与参考页比较前固定同一视口、主题、密度和数据，分别核对布局、图形、动效和真实操作；未截图或仍有差异时如实报告，不宣布“一模一样”。已有可用页面迁移时保留原版，新增可对比入口，验收通过后再切换。

| 需求 | 选择 |
|---|---|
| 简单确认 | `V8.ConfirmTips` |
| 标准单表新增/编辑/查看 | FormEngine / `V8.OpenAnyForm` |
| 主前端已注册组件 | `V8.OpenDialog` |
| 3 个以上字段、联动、上传、表格、Tab、步骤条、代码编辑 | MicroService + `V8.OpenAppDialog` |
| 复杂区域需要固定嵌入表单、独立发布且不进入主前端 | `DevComponent` + MicroService 路由 |
| 独立菜单、多页面、AI 在线编辑、本地 Vite、独立发布 | MicroService |

## 默认发现顺序

开始写代码前：

1. `microi_list_applications` 盘点当前租户全部 Web、UniApp、MicroService 和文件清单。
2. `microi_get_application_context` 默认只读取元数据、文件哈希、运行时和页面；只读分析按需读取正文。准备修改已有应用时必须完整拉取源码到本地并逐文件验签，不能把默认元数据预览当成完整拉取。
3. 单个大文件按需使用 `microi_get_application_file`，不要为了查看清单把全量源码 Base64 拉入上下文。
4. 合适应用存在时在其中新增页面/路由，不创建“一页一个微服务”。
5. 没有合适应用时才脚手架/创建新 AppKey。

所有读写必须使用同一 MCP、ApiBase 和 OsClient。写操作先 dry-run，再按用户授权确认。

头像、私有附件等字段的保存值与显示地址分开：上传回执同时返回 `Path/FilePathName` 与 `Url/PreviewUrl` 时，保存持久对象路径，临时签名 URL 只供预览。通用显示解析器的 URL 优先语义不能直接用于私有字段保存；缺少对象路径时应明确失败并保留旧值，不剥掉 URL 的域名或签名来猜对象标识。头像回归覆盖私有/公开、复合回执、URL-only、文件类型与大小拒绝、保存后重新读取及授权预览。

## 源码与产物分离

### 后端镜像发布

业务服务调用吾码主 API 时，使用 `Microi.gRPC/proto/microi_form_engine.proto` 中的 `FormEngine`、`ApiEngine` 和 `Controller`，沿用原接口权限、DiyToken、`osclient` 和 `did`。吾码通过面板调用业务容器时，使用业务服务的 `.proto`、已登记操作和 `messageBase64`。本地跨语言夹具、面板容器和真实租户各有验收入口，结果分别回读。接入细节维护在官网「微服务 → 后端微服务 → 多语言运行与 gRPC」。

- Vue 前端发布静态产物，后端发布 Linux 容器。后端工程可以使用 Java、.NET、PHP、Node.js、Python、Go 等语言，Docker 镜像须匹配部署节点架构。源码 ZIP 一律同步到私有 HDFS。
- 同一租户下的多个服务分别登记 AppKey 和调用、发布授权。先用 `microi_prepare_microservice_edit kind=backend` 拉取并解包活动版本的私有源码 ZIP，核对面板记录的世代和 SHA-256。`Status` 用于查看状态和回读发布结果。面板未登记、证书不符或网络不可达时，保留本地工程并定位对应接入配置。
- 核对部署节点及已部署 API/面板/MCP 版本。运维启用归档导入时，用 `docker image save` 生成单平台 `.tar`，通过 `microi_deploy_backend_image` 提交镜像制品及 `editId`、`sourceDirectory`、`sourceArchivePath`、私有 ZIP 上传回执与期望世代。ZIP 内直接存工程相对路径，排除构建目录和 `.microi-source-edit`，放在工程目录外。前次结果未知时先回读，再复用原请求编号。
- HTTP 服务监听 `8080`，在 `/readyz` 返回当前版本。gRPC 服务使用容器内网 HTTP/2 与标准 `grpc.health.v1.Health/Check`，按已登记的一元方法验证业务数据。记录活动版本、失败候选和回滚回执，详见部署 Skill 及官网微服务指南。
- 后端容器调用主 API 前，从目标隔离网络验证 HTTP/2 TLS 与 trailers，并按需执行 `Login → Invoke → Logout`。探针区分 gRPC 传输失败和业务鉴权拒绝。只向页面回传必要结果，使用专用测试身份和独立设备标识。
- 需要公网 HTTPS 测试时，使用面板的独立工作负载监听和节点 `publicHttps` 登记。面板自动签发 IP SAN 证书，MCP `Status` 返回就绪地址、公开证书和 SHA-256。用回读的公开证书校验 TLS、IP、版本及切换结果。业务测试继续使用有权限的面板调用或受信吾码 API。

### Java 后端微服务试点

- 使用与容器发布相同的 `kind=backend` 开工流程。收到有效回执并处理冲突后再修改 Java 源码。Java JAR 发布需要同一工作目录、源码 ZIP、`editId` 与期望世代。
- 在 `AI应用/{appKey}` 开发完整 Java 工程，本地编译并独立验证 HTTP 契约和 `/readyz` 的版本。将源码快照通过 `microi_upload_file_stream` 的 `Primary` 目标上传并保留已完成回执。发布用 `microi_publish_java_workload` 提交本机 JAR、源码回执、版本、摘要、期望世代和稳定请求编号。
- 面板需绑定租户及应用。发布端只使用吾码 MCP 会话，机器凭据由可信 API 读取。首次接入由运维登记运行镜像、证书和专属网络。JAR 通过平台原始字节通道传给面板，应用可复用运维登记的 Java 运行镜像。
- 成功以面板实际活动版本和业务探测为准。结果未知时先回读活动世代与发布请求编号，复用原编号。回滚用 `microi_control_java_workload` 的 `Rollback` 携带当前世代。首版要求授权的交互式管理员。

- `sys_microistore`：应用主数据。
- `mci_ai_app_file`：私有源码清单，内容在私有 HDFS。
- `mci_ai_app_version`：构建版本。
- `sys_microiservice`：已发布运行时。
- `sys_microiservice_page`：页面路由。
- 编译后的 HTML/JS/CSS/图片放公有 HDFS，源码不公开。
- 当前公开 Web、UniApp、MicroService 的独立体验使用可信 ApiBase 的 `/micro-app/{tenantLower}/{AppKey}/index.html`：租户段取当前可信连接的 OsClient 小写，AppKey 取同源权威应用记录。直接返回当前已提交入口 HTML，地址栏保持该固定入口，不作顶层 30x 跳转到 typed v3、CDN/NAS 或版本目录。原生解析器核对当前发布清单、公开范围和 NAS Ready 回执；JS/CSS/图片等清单内资产仍可由 FileServerBak 分流，不能据文件直链 200 宣称入口或实际分流已验收。
- 官网公开目录、工作台和商城必须使用同源权威 AppKey/ApplicationType/IsPublic；已安装记录以目标租户为准，不借源商城公开性或同名应用推定权限。旧 ai_app_detail 未返回这些字段时，以当前 Token 的标准 FormEngine 按精确 Id 只读补齐；失败保留原路径。只转换同 FileServer、同租户、同 AppKey 的无版本公开入口；签名 URL、显式历史版本、私有/未知公开性和外部域保持原语义。typed v3 `StableResolverPath` 与数据库相对 `PreviewUrl/PublicPublishPath` 仍是内部发布协议，不批量改写为展示 URL。菜单友好路由与历史版本访问的准确边界见 [运行与交付参考](references/runtime-delivery.md#固定体验入口与历史版本)；私有源码、CDN 投影、API 入口及真实资源分流分别验收。

不能从 `sys_microiservice` 公有产物反推完整源码，也不把大 JS/CSS 长期塞数据库 JSON。

## 本地工程

新建和整体升级项目的通用前端架构遵守 `microi-ai-application`：默认使用 Vue 3 单文件组件、Composition API、Vite 和严格 TypeScript。本 Skill 继续负责 MicroService 特有的 Manifest、页面路由、宿主上下文、菜单绑定与发布协议。

项目至少有：

```text
.microi-micro-app.json
microi.routes.json
package.json
package-lock.json
tsconfig.json
vite.config.ts
index.html
src/
```

AppKey 稳定且只含安全字符。`microi.routes.json` 是页面事实源，删除/新增路由后由
发布流程同步 `sys_microiservice_page`，不要从 Vue 源码猜路由。

普通本地项目必须位于当前连接对应的 `Microi-V8-Engine/{系统名称} ({ApiBase域名})/{OsClient}.{OsClientType}.{OsClientNetwork}/AI应用/{appKey}`。该应用目录同时承载 MicroService 源码、Manifest、接口引擎、资源策略、测试和应用商城上传素材，是唯一事实源。受审计的官方内置应用若由独立 Git 仓库维护，必须有版本管理的发布契约唯一指向该源码根，所有构建、跨工程测试和发行包都读取契约；同名租户同步目录只能是只读镜像。禁止自动在多份副本中择新、创建平行 `microi.apps/` 发行根，或在应用内嵌套第二份可编辑 `microservice/` 工程。

构建前遵守本地 OOM 保护；已有 dev server 可复用时不重复启动。新脚手架必须支持独立
访问时的平台帐号登录，但独立 Vite 预览仍没有菜单/弹窗等完整宿主上下文，不能替代宿主验收。

- 原始字节进入源码清单或 Vue 生产样式标识的官方内置工程，必须在版本库中声明稳定的检出字节策略；当前平台微服务按 Git 记录原样检出，禁止 Windows 自动换行转换。新工作树从锁定依赖真实构建，再用原始校验器分别核对源码清单和全部内嵌运行文件。运行字节一致不代表源码清单也一致；两者均通过才继续 Full 和发行。共享运行包生成器在写入完整包后自动生成最小启动恢复投影，沿用既有资源白名单；`--verify-only` 同时检查恢复 JSON 与导入脚本，发现漂移时拒绝且不改写文件。不得只更新完整包却留下旧恢复投影。旧包恢复、放宽换行断言或复制另一份同名工程均不能替代当前唯一源码构建。

- Vite 微服务的 `package.json.scripts.dev` 必须存在且可直接启动，标准值为 `vite --host 0.0.0.0`。Microi VS Code 在创建、拉取、打开、保存项目文件、构建和推送前都要检查：缺失且能由 `vite.config.*`、Vite 依赖或既有构建脚本确认是 Vite 项目时幂等补齐；已有自定义 `dev` 命令必须原样保留；构建体系无法确认、`package.json` 非法或顶层不是对象时失败关闭，禁止猜测并改坏其它框架。

### 线上目标在本地 Microi.Client 复现（强制）

- 先在一次性隔离 browser context 打开线上友好路由并读取
  `window.__MICROI_RUNTIME_ENDPOINT__`；旧版回退读取页面全局、同源缓存和域名解析，禁止猜
  ApiBase/OsClient。
- 在新的独立 context 打开
  `http://localhost:61500/?OsClient=<encoded>&ApiBase=<encoded>#/micro-app/{OsClient}/{MsKey}/{RoutePath}`。
  两个 URL 参数是当前页面最高优先级；初始化后回读同一个运行时对象确认命中目标。
- 同源普通窗口共享 Token、CurrentUser、ApiBase、OsClient。并行不同目标必须一组目标一个
  Playwright `browser.newContext()` 或独立浏览器 Profile；多个无痕窗口不保证彼此隔离。
- 本地复现、主框架宿主验收、远端运行产物和生产部署分别报告；本地通过不能替代发布后回读。
- 新租户或历史还原库可能没有 `SysConfig.ApiBase`。微服务安装不得依赖该字段才能写入运行 HTML：按目标 `OsClient` 注入上下文，运行时使用同租户宿主的 `microApp.getData()` 或绑定该租户的 API 稳定入口，保留代理路径；不得沿用发布端上下文、跨租户宿主或把 HDFS/CDN 域名当成 API。独立 Web/UniApp 仍需有效的目标 API 配置。
- 登录用户的角色等历史字段可能返回数组、JSON 字符串或空值。列表运算前必须归一化类型，并优先使用当前接口给出的结构化字段；验收应使用真实旧格式数据验证页面渲染及导航，不能只断言接口成功或没有 `pageerror`，还应检查 Vue 捕获到的控制台异常。

迁移 Vue2 定制页到独立 Vite 微服务时，不得假设宿主会提供 Tailwind/UnoCSS 等原子类；
页面依赖的宽高、颜色、间距、响应式和打印/下载样式必须由组件自身的语义 class 明确声明，
并检查最终 CSS 产物确实包含这些规则。合并多个客户分支的同名组件前逐份比对功能，选择
业务能力超集并保留各分支共同的数据契约；不能仅按文件名去重，否则会静默丢失某一分支的
筛选、确认、导入参数或状态同步。验收需用旧版截图逐项核对标题、工具栏、选项、按钮、表格
和分页，而不只确认组件已挂载。

### 本地源码同步禁止人工分段

- 完整工程拉取与 AI 上下文预览必须分开。IDE 先读取私有源码清单，再使用同源受权的 `GetApplicationFile` 逐文件流式解码到临时文件；`MaxFileBytes` 绑定清单中的真实大小，不能把预览的单文件/总正文限额当成工程下载容量。核对文件大小、SHA-256 与下载前后远端清单，全部通过才应用到本地；失败清理临时文件，保留本地工程和同步基线。二进制工具也要完整保留，不静默过滤。旧服务端缺少哈希时仅兼容计算实际内容哈希，不借此绕过现有推送三方比较/CAS。

- 已有本地工程时，`microi_sync_microservice_source` 首选只传项目绝对路径 `directory`；先 dry-run 审阅文件数、总大小、逐文件哈希和清单哈希，再传 `confirmExecution`。
- 源码扫描、读取、哈希和上传内容组装必须在 MCP 进程内完成，模型上下文只接触清单。禁止让 AI 读取整个源码为 Base64，禁止生成 `.sync-seg-*`、`sync-source-files.json`，禁止把一个真实源码文件拆成多个临时文件反复调用工具。
- 目录扫描必须排除 `node_modules`、`dist`、`build`、`coverage`、缓存、版本库和 UniApp 构建目录；发现 `.env`、证书、私钥、符号链接或越过根目录时失败关闭。
- AI 工具单次读取上限不是 MicroService 源码文件上限。即使 `microi.v8.js` 等文件超过 50KB，也应保持一个完整文件，由 MCP 直接从磁盘读取。
- `sourceFiles` 仅用于调用方本来就持有内存文件的旧版兼容场景；不得把它作为本地工程默认路径，也不得用人工切片规避上下文限制。

### 多人协作发布前远端合并门禁（强制）

- 前端在开工前调用 `microi_prepare_microservice_edit kind=frontend`。同步传 `directory`、`editId` 及回执 `sourceSha256` 对应的 `expectedSourceManifestHash`。完整目录发布再传 `sourceDirectory`、当前 `editId` 及已同步的 `sourceManifestHash`。已有源码的运行切换依赖 API 的 `SourceEditPublishCas` 能力。空应用可以初始化。
- 回执中的 `parallelEdit=true` 表示共享状态已发现另一编辑会话。`parallelEdit=null` 表示当前无法读取该状态。编辑提示持续 30 分钟，重新拉取可刷新，完成或暂停用 `action=end` 释放。远端基线变化时提示可能有并行开发，需重新拉取、合并和构建。
- 自动合并互不冲突的新增、删除和文本改动。收到 `readyToEdit=false` 时，用 `conflicts`、`baseDirectory`、本地文件及 `incomingDirectory` 比较双方差异。手工合并后用原 `preparationId` 和 `resolution.files` 提交各文件当前 SHA-256，确认删除使用 `null`。新一轮核验成功后才继续；保留快照目录为私有，不加入 Git、镜像构建上下文或公有产物。
- 路由清单同时维护组件实际注册、`microi.routes.json` 和数据库页面映射。顶层或 `RouteMetaJson` 中的 `LegacyComponentPaths/LegacyMenuUrls` 都应保留。旧发布协议会合并现存兼容别名；V3 不可变快照若遗漏现有启用路由或兼容别名会报 `MICROSERVICE_ROUTE_BASELINE_LOST`。确需停用时保留路由并明确设置 `IsEnable=0`，不能通过空对象或漏传页面隐式删除。

- 每次同步、更新或仅发布编译产物前复核工具回执与远端当前版本。收到 `SOURCE_EDIT_RECEIPT_REQUIRED` 重新完成拉取，收到 `SOURCE_EDIT_BASELINE_CHANGED` 用当前私有源码三方比较、合并、重构建及测试。
- 以最近一次已确认同步的源码清单为 Base，对 Base、本地 Local、远端 Remote 做逐文件三方比较：仅远端变化先拉取，仅本地变化保留本地，双方变化必须按真实业务语义合并并重新构建测试；删除/重命名同样纳入冲突判断。没有可靠 Base、远端源码不完整或冲突未解决时失败关闭，不能把时间戳较新当作自动胜出规则。
- `replace`、`ReplacePrivateSourceOnly` 和流式发布都不是覆盖他人代码的授权。发现远端版本、文件正文或哈希晚于本地基线时，禁止直接用本地目录整包覆盖；必须先完成上述合并，并让本地唯一事实源保存合并结果。
- 合并完成后冻结 `expectedCurrentVersion`、`expectedAppVersion`、`SourceManifestHash`、`RuntimeManifestHash` 与 `DeliveryBatchId`。在源码同步、stage、finalize 任一步之前再次回读；任一版本或哈希漂移都说明期间有人发布，必须废弃当前 stage，重新拉取、三方合并、构建和预检。
- 发布后必须逐文件回读远端私有源码与公有运行产物并核对哈希，再把该远端清单保存为下一次三方比较的共同 Base。只回读入口 `200`、只核对版本号或只保留本地构建目录，都不能证明多人协作发布没有丢代码。
- `CurrentVersion`、`AppVersion`、文件时间和语义版本字符串都不能单独决定谁是“新代码”；它们只作为 CAS 世代的一部分。最终事实必须同时满足三方文件合并、期望远端源码清单哈希和服务端应用锁内 CAS，任何一个不一致都拒绝切换。

## 发布

- 创建/更新元数据：`microi_create_microservice`。
- 同步私有源码：`microi_sync_microservice_source`；本地工程必须优先传 `directory`，不构造 Base64 文件数组。
- 真实编译目录优先 `microi_publish_application_directory_stream` 流式发布。
- 已提交版本的只读回读使用同冻结请求的 `verificationOnly=true`，前提是已保存原 finalize 的 Committed 回执、fresh 应用双指针精确匹配，且保留原 CAS 不追认当前状态。已存在版本分支只取 Native 行版本，不重新上传或 finalize；此选项本身仍可能首次创建 stage，不能当作任意应用的通用只读开关。严格区分 phase 的 `Pending=false` 与 `ProjectionPending/RepairRequired`，并报告本地修复工具与 npm 已发布版本的区别，详见[已提交版本状态回读](references/v3-committed-status-read.md)。
- 发布前读取 `microi_get_status`，分开报告服务器在线和 `ApplicationAssetStreamGateReady`。`Actual=0` 表示当前读取没有有效门禁行，不证明用户无权限或主控登记缺失。保持用户指定子租户，不索要主租户账号/SSH，不调用补登记接口，不复制业务库 `sys_osclients`，不降级绕过门禁；提交平台排查后端取数来源和版本。
- 发布门禁由后端从启动主租户的主控库读取当前子租户 `OsClient + Type + Network` 的唯一有效 `sys_osclients` 行，文件、应用和版本仍在当前子租户。门禁转换审计在同一主控库事务中写入。缺少门禁列/审计结构属于平台侧 SaaS/应用商城责任包问题；缺少子租户的 `sys_microistore/mci_ai_app_version/mci_ai_app_file` 则通过该租户应用商城升级。不能因主控结构故障擅自更换业务连接。不执行已退役 Upgrade25，不手动 reset 锁、fence、Storage 或 active/committed 指针；缺少结构与真正 CAS 漂移分别诊断。
- `changeSummary` 是最多 2000 字符的版本说明文本，不能传对象；v3 在首次 stage 创建版本时存入 `mci_ai_app_version.ChangeSummary`，后续同请求重放和恢复保留原说明。历史节点若发布完成但摘要仍为空，应报告后端版本缺口，不得把编译文件验证成功等同于日志验收通过。
- 每次创建、修改、升级或重新发布微服务，必须先为目标精确 `AppVersion` 在 `sys_microistore_changelog` 写入完整日志，再同步源码、stage、finalize 或制作商城包。日志必须关联真实 `StoreId`，包含 `Title / ChangeType / Content / ReleaseTime`；流式发布显式传入与日志含义一致的非空 `changeSummary`。发布后同时回读商城日志、`mci_ai_app_version.ChangeSummary` 与包内 `PackageInfo.ChangeLog`；缺失或版本不一致必须失败关闭。
- 更新日志通过原生表单新增/保存触发表事件，由可信当前租户填写归属，使用实际枚举 Key。管理员直接写表成功不能代替原生事件；还须用公开详情接口回读对应版本的日志数量和正文，不能只核对数据库中存在一行。预先准备的下一版日志不代表该版本已经发布。
- 发布动作必须明确区分两种模式：默认“源码+编译产物”先把完整工程同步到私有桶并逐文件回读 SHA-256，再把 `dist` 流式发布到公有桶；显式“仅编译产物”只更新公有桶，必须在界面中告知其他用户仍会拉取上一次私有源码，禁止暗示源码已同步。
- 私有源码同步使用 `ReplacePrivateSourceOnly` 精确清理过期源码；兼容调用可以继续接受 `replace`，但实现不得用旧式全表 `Replace=true` 删除同一应用的公有运行产物元数据。
- 私有源码正常通道使用 `StageMicroServiceSourceFile`：每个普通文件以 multipart 流从磁盘上传，同一 `DeliveryBatchId + RelativePath + SHA-256` 的暂存重试必须幂等；全部完成后由 `FinalizeMicroServiceSourceManifest` 在应用锁内核对 `ExpectedCurrentVersion / ExpectedAppVersion / ExpectedSourceManifestHash`，逐文件从私有 HDFS 回读大小与 SHA-256，再一次切换 `PrivateSourceStaged → Private` 并归档旧清单。禁止把源码复用到公有 `UploadApplicationAssetStream` 路径。
- `write EPIPE`、超时或连接关闭发生在 stage 时，只能对上述幂等暂存单元作有界重试；发生在 legacy 整包请求或 finalize 时提交结果未知，先按完整路径集合、字节数和 SHA-256 回读，完全一致才能按成功恢复，否则停止并要求重新三方检查，禁止盲目重放非幂等请求。
- 旧服务器没有私有源码流式能力时，只允许小于等于 8 MiB 的源码使用单 JSON Base64 兼容接口，并且 HTTP 请求体仍必须 64 KiB 分块、遵守 socket backpressure。超过上限必须明确要求升级后端，禁止为了“避免 EPIPE”人工拆源码文件、循环部分覆盖或调大代理请求体上限。
- `mci_ai_app_file` 同时存在私有源码和公有编译产物。源码拉取/差异比较必须优先按 `StorageScope=PublicBuildStream|PublicBuildStreamArchived|PublicBuildOnly` 排除公有产物，并保留旧数据中 `HdfsPath == PublishHdfsPath` 的兼容判断；不能仅靠两个路径相等识别，否则版本路径与稳定别名不同的流式产物会被误读成私有源码。
- 只有服务器不支持流式端点且产物很小时，才兼容 `microi_publish_microservice`。
- 正常发布支持最多 20,000 个文件、总计 20GB；逐文件从磁盘流入 HDFS，不生成整包 Buffer/Base64。几百 MB、1GB 级项目不得自动降级到旧 Base64 发布器。
- 普通应用的 `StorageMode=db` 仅是显式的小型应急恢复模式，不是正常发布容量；当前最多 256 文件/5MB。超过该边界必须修复租户 HDFS/网关并恢复流式文件模式，不能调大数据库内联上限来承载大项目。
- 受信任的平台启动应用可把 `Source=NotIncluded + Build=DatabaseOnly + StorageMode=db` 作为长期启动/恢复介质，但只能携带已校验编译产物，仍受 256 文件/5MB 限制，不得携带可编辑源码或租户秘密。其数据库产物是离线权威；HDFS/CDN 只能作为逐文件回读哈希一致后的镜像，镜像故障或漂移时继续使用数据库产物。
- 每次交付使用同一 `DeliveryBatchId`，并保存 `SourceManifestHash` 与 `RuntimeManifestHash`；源码同步、运行清单、页面切换和入口探测必须能关联到同一批次。官方内置应用还必须在发布前核对唯一源码版本、源码清单、`dist`、路由与所有内置包，任何一处哈希漂移都失败关闭。
- 发布后用 `microi_get_application_context`、`microi_get_microservice` 回读。
- 回读成功还不等于页面可用：必须直接请求稳定入口、版本入口和清单内的 JS/CSS；入口 `502` 且运行时/清单存在时，优先检查 API 节点是否能通过租户 MinIO 内网端点读取公有桶对象。不要反复发布同一份产物掩盖存储读取故障。
- 服务器暂未部署修复且普通应用产物很小时，可把 `StorageMode=db` 与内联 `ContentBase64` 作为短期恢复手段；必须明确记录为临时方案。修复部署后重新流式发布到公有 HDFS，并恢复 `StorageMode=file`。只有上一条满足严格资源策略的受信任平台启动应用允许长期保留小型数据库产物；禁止借此把普通或大体积 JS/CSS 长期放进数据库 JSON。
- 子租户发布时，源码、版本资产、回读验签、页面与缓存全部绑定当前 Token 的 `OsClient`；禁止回退到主租户或宿主服务器默认租户。切换前必须由当前 API 节点通过该子租户 HDFS 配置读回每个版本文件并校验大小/SHA-256。
- CDN 同一不可变对象返回 200 而 API 稳定入口返回 404 时，先检查 API 读取到的当前租户 `FileServer`（含公有桶路径）和已提交 `ReleasePrefix`，不能把默认域名回退当作恢复。配置读取必须将 dynamic 数据显式转为 object/JObject，再调用扩展方法；缺失或无效配置失败关闭。
- CDN 刷新先验证当前租户可信 `FileServer` 与已校验路径组成的绝对 HTTP(S) 地址，拒绝 UserInfo、Query、Fragment。只有主机名精确匹配 `static.itdos.com`（不区分大小写）才走官方阿里云刷新并强制 HTTPS，刷新资产与入口的 Authority（主机、端口）必须一致；其它合法 HTTP/HTTPS 域名或 IP 不适用官方刷新，不读取其凭据或提交刷新任务。
- 私有 HTTP/IP 部署在对象投影通过后仍提示“固定入口缺少 HTTPS 公有文件域名”时，应升级 API 的刷新目标分类逻辑，不要求客户为此修改业务源码或伪造 HTTPS 地址。不适用刷新不等于已执行 purge，也不能跳过对象大小/SHA-256 回读、租户隔离与原 RequestId/finalize 门禁；原任务完成和页面实际可用继续分别验收。
- 首次 CDN 投影的目标尚不存在时，只有提供商验证的明确 `NoSuchKey` 才允许从已校验版本补写。MinIO/S3 必须实际签名 GET 返回 HTTP 404，并完整读取不超过 8 KiB 的合法 S3 XML；精确 Code 与可选 Key/BucketName 均校验通过。OSS 只接受实际 SDK 服务异常的精确 ErrorCode。HDFS 通过 `DataAppend.StorageReadErrorCode=NoSuchKey` 传递语义，MinIO/S3 同时提供 `StorageReadHttpStatusCode=404`；发布器不得按 Msg、路径或桶名中的词推断。普通代理 404、缺桶、拒绝访问、未知错误及不完整读取仍失败关闭。
- 旧 API 丢失错误码或仍按诊断文字分类时需升级全部 API 节点。恢复 `RepairRequired / ProjectionPending` 前回读原任务，再保留首次 finalize 的 RequestId、版本、清单哈希与原前置条件重放；禁止手工改状态、删除版本或新建同版本发布。验收必须含 Completed、投影完成、服务/页面登记、稳定/版本入口和资产哈希及真实交互。
- `microi-platform-service` 等受信任 DatabaseOnly 平台包以 `sys_microiservice.StorageMode=db / MsUrl=db` 和内联已验签字节为运行事实。安装后的 `PublicPublishPath=micro-app/{AppKey}/{Version}` 可以没有租户前缀；不能仅凭该字段补前缀或强改为 file。普通 file 应用则核对每项 HdfsPath/FilePathName、当前租户 FileServer 与真实对象。
- HTML/JS/CSS 被对象存储标为 `application/octet-stream` 时，文件字节可能完全正确。新上传统一设置对象 MIME；运行网关只对已提交资产的空/二进制通用标签按文件路径归一，保留类型兼容、HTML 完整性、大小、哈希及 `nosniff`。需更新全部 API 节点；旧对象的 CDN 直接入口另需修正元数据或正常发布新版本，不能把 API 兼容称为 CDN 已修复。

### 复盘：MinIO 首次 CDN 投影停在 HTTP 404

- 触发场景：不可变版本资产已校验，首次复制的 CDN 目标尚不存在，发布却停在 `RepairRequired / ProjectionPending`。
- 根因：可信 HDFS 签名读取将明确的 S3 `NoSuchKey` 丢失为通用 HTTP 404，发布器因无法区分代理或权限故障而拒绝补写。
- 通用规则：MinIO/S3 验证真实 HTTP 404、完整有界 S3 XML 和对象身份，OSS 验证实际 SDK 的精确错误码；只向发布器传递结构化缺对象码，不扫描诊断文字、路径或桶名。部署全部 API 节点后回读并恢复原任务，不改业务源码或发布状态。
- 自动化检查：`MicroiHdfsMinioStreamReadTests`、`MicroiHdfsStreamErrorContractTests` 与 `ApplicationCdnCredentialTests` 覆盖 MinIO/S3 成功流、提供商缺对象码、路径/桶名词碰撞、权限/缺桶/代理 404、错误 XML、错误桶/Key、超限正文、取消和超时；完整发布与页面验收继续独立执行。

### 宿主路由查询参数

嵌入微服务的 iframe 地址与宿主地址隔离，不能仅通过子应用 location.hash 读取站点、业务Id等查询参数。菜单宿主下发 microRoute 及 route.query；应用应合并自身白名单参数，保留完整路径和查询参数，并监听宿主数据变化。同一路径的查询参数变化也应刷新业务数据、取消旧请求，主题或尺寸快照不得覆盖应用内部导航。弹窗可从 microRoute 查询串或 dialogData 读取声明参数；独立访问才回退自身hash。

生成宿主页面链接时使用可信上下文的 webBase、apiBase 与 osClient，不猜测父窗口地址，不把Token写入URL。验收覆盖嵌入冷启动、同路径换参数、独立入口、无效参数和跨请求迟到响应。

## 菜单、弹窗与表单嵌入

菜单微服务在 Tab 名称和关闭按钮之间展示主题色来源图标，右键【微服务详情】使用同一图标。
来源标识和详情只向有效 `Level >= 9999` 且非受限访问密钥会话的当前登录用户展示。
标准弹层的标识在标题区，子应用不得自画或通过元数据指定用户等级。

详情按右击的 Tab 解析应用和页面坐标，同时核验异步结果的目标世代和登录身份。等级降低时
隐藏入口并关闭详情。源码读取和 MCP 继续独立鉴权。此行为随 Microi.Client 前端更新生效。

菜单 `OpenType=MicroService` 时一次绑定 `MicroServiceId`、
`MicroServicePageId`、`MicroServiceRoutePath`、`MicroServiceKey`。
上述四项是业务绑定核对项，不代表所有历史租户都存在四个同名物理列。更新已有菜单前先查当前
Schema：若仅有前三列，使用正式更新工具保存三项真实关联，并从关联的 `sys_microiservice.MsKey`
独立核对稳定 Key；不要向普通增量更新传入不存在的 `MicroServiceKey` 列。Manifest/创建工具中的
`microServiceKey` 仍是可移植语义引用，不能删除。工具提示“接口返回成功但远端回读不一致”时，
先核对已生效字段、原菜单身份及真实服务/页面关系，再处理未完成部分，不盲目重放全部绑定。
完整系统 Manifest 不得固化不同租户会变化的两个 Id；模块声明 `openType=MicroService`、`microServiceKey` 和 `microServiceRoutePath` 即可，由 `microi_generate_system` 在任何写入前回读 `sys_microiservice/sys_microiservice_page`，解析并校验当前租户的 `MicroServiceId/MicroServicePageId`。微服务或页面不存在时必须在首个写操作前失败，不能留下半套系统。
复杂弹窗用 `V8.OpenAppDialog`，业务参数放 `Data`，回调放顶层。

### 独立、菜单、弹层与表单嵌入四种入口

- 同一发布物必须支持：直接打开独立运行、`sys_menu` 使用 `/micro-app/{OsClient}/{AppKey}/{RoutePath}` 打开指定路由、`V8.OpenAppDialog` 按 AppKey/RoutePath 以 Dialog 或 Drawer 打开、表单 `DevComponent` 按组件路径别名嵌入指定 RoutePath。
- 表单嵌入时，在 `microi.routes.json` 的目标页面声明稳定、唯一的 `LegacyComponentPaths`；字段 `Config.DevComponentPath` 与其归一化后匹配。主前端存在同路径 Vue 文件时本地组件优先；不存在时 `DynamicComponentCache` 才交给 MicroService 组件宿主。新项目使用不与 `/src/views` 真实文件冲突的虚拟路径，历史字段无需逐租户改配置。
- 组件宿主必须下发 `componentMode=true`、可序列化的 `componentData`、当前路由和权限上下文；子应用用 `dev-component:resize` 同步 80～1600px 高度，用 `dev-component:event` 回传 `update:modelValue`、`CallbackFormValueChange`、`FormSet` 或 `ParentFormSet`。禁止依赖父页面 DOM、Vue 实例、函数或 `ParentV8` 跨 iframe 传递。
- 菜单路由必须同时回读并传入 `SysMenuId`、`ModuleEngineKey`、`DiyTableId`；弹层与表单组件默认继承调用菜单，也允许跨模块时显式传真实授权模块。宿主统一下发 `{ sysMenuId, moduleEngineKey, diyTableId }` 的 `permissionContext`。
- `permissionContext` 只是选择正确 API 调用上下文，不是授权凭证。后端仍依据 DiyToken、OsClient、角色、菜单、表、按钮和数据范围校验；禁止删除权限参数、改成匿名接口或写死管理员 Token 来消除“没权限”。

### 独立运行的认证门

- 嵌入菜单、表单定制组件或 `V8.OpenAppDialog` 时直接复用宿主 Token，不显示第二套登录页；同一个 V8 SDK 实例继续处理 Token 轮换。
- 独立访问时先配置当前 `apiBase/osClient` 并复用本地有效 Token；没有有效 Token 才显示吾码帐号密码登录。
- 页面启动时调用 `V8.GetSysConfig(true)`，用统一 `isEnabledFlag` 解析 `EnableCaptcha`。开启时请求 `GET /api/Captcha/GetCaptcha?OsClient=...`、读取响应头 `captchaid`，登录提交 `_CaptchaId/_CaptchaValue`；关闭时不渲染、不提交验证码字段。
- 登录使用统一 `V8.Login` 与 DiyToken，不创建第二套用户体系。Token 失效后回到认证门；禁止在 URL、日志、源码、`.env` 或业务数据中保存 Token。
- “无权限”排查顺序固定为：Token/OsClient → 目标 `ModuleEngineKey` → 宿主 `permissionContext` → 当前角色的菜单/表/按钮/数据范围。登录成功不等于拥有全部模块权限。

微服务内部禁止调用浏览器原生 `alert/confirm/prompt`。优先复用宿主 `Tips`/`V8.ConfirmTips`；需要由子应用自行承载时，使用 teleport 到 `body` 的品牌化可访问弹层，固定在当前视口正中央并高于宿主滚动内容。长列表只允许一次性加载后在前端内存搜索时，不得随着关键词重复请求服务器。

Token 只通过宿主上下文传递，不硬编码、不放 URL、不写日志。子应用回传成功/取消/
错误事件，宿主负责提示、关闭和刷新。

菜单型微服务通过 `window.microApp.getData().hostCapabilities` 发现主框架能力，禁止直接操作
父页面 DOM、Pinia 或 Vue Router。能力协议固定为 `microi.host.v1`，请求使用：

```js
window.microApp.dispatch({
  type: 'micro-app:host-action',
  action: 'closeTab',
  requestId: 'optional-id',
  data: {}
});
```

AI 生成菜单微服务时，应优先封装一个 `callMicroiHost(action, data)`，先检查
`hostCapabilities.actions`，再 dispatch。当前标准动作是：`closeTab`、`navigate`、
`replaceTab`、`back`、`forward`、`reloadTab`、`setTabTitle`、`showMessage`、`setGlobalOverlay`。
`setGlobalOverlay` 只负责平台级遮罩、宿主滚动锁和必要时提升微应用层级，不替代子应用自己的 Dialog、焦点管理和权限。平台级详情/确认弹层打开时传 `visible/blur/lockScroll/mask/promote`，关闭、路由离开、错误和 `onBeforeUnmount` 都必须发送 `visible:false, lockScroll:false, promote:false`；多个弹层用本地计数或统一 computed 保证最后一个关闭后才撤销。
`navigate/replaceTab` 只传以 `/` 开头的站内 path 或 `{name,params,query,hash}`；禁止传
外部 URL、登录页、访问密钥页或内部 redirect。目标仍要存在于当前用户动态路由并经过路由守卫，
宿主桥接不授予菜单或数据权限。业务保存成功后才能关闭/跳转，不能把尽力返回的
`micro-app:host-action-result` 当作业务持久化确认。

微服务需要平台普通打印时使用 `openPlatformPrint`，并先确认它存在于
`hostCapabilities.actions`。参数只传 `mic_print.Id`、标题和当前 `apiBase` 同源且以
`/apiengine/` 开头的数据地址；地址必须明确携带与页面一致的 `OsClient`，不得携带 Token、
帐号密码或其它 URL 凭据。该动作只表示 Print Engine 预览已打开，不代表浏览器已打印或
打印机已出纸，也不是 BLE/SPP 蓝牙代理。独立运行没有宿主时应隐藏/禁用入口。可复制示例见
[`references/runtime-delivery.md`](references/runtime-delivery.md#微服务调用平台普通打印)。

微服务自己的左侧菜单、页签和详情层级属于**子应用内部路由**，必须由子应用 Vue Router、
状态机或 iframe 内 Hash 管理；禁止为 `/overview`、`/portal` 等同一 AppKey 页面调用宿主
`navigate/replaceTab`。吾码 TagsView 以主框架 `$route.fullPath` 作为组件 key，修改宿主路由会
卸载并重新挂载整个微服务。内部页面较多时使用 `defineAsyncComponent`，并把 `Suspense` 骨架屏
放在右侧内容容器内，使微服务导航栏和顶部栏保持挂载；浏览器 `popstate/hashchange` 要能恢复
内部路由。只有确实要离开当前微服务、打开另一个吾码后台菜单或替换顶部 Tab 时才调用宿主路由动作。

### 页面打开与路由切换骨架屏（强制）

所有新建或修改的 MicroService，在首次打开、内部路由切换、菜单页签冷启动以及影响主要内容几何的
异步数据读取期间，都必须先同步呈现骨架屏；禁止只显示转圈图标、纯文字“加载中”、整页
`v-loading` 遮罩、空白画布或等待接口结束后才补 Loading。顶部栏、子应用导航和不依赖新数据的
操作保持挂载，骨架只接管正在变化的内容容器。

- 路由组件使用 `defineAsyncComponent + Suspense fallback`；已缓存组件再次切换也要有短暂且可观测的路由骨架，组件挂载后的接口加载继续使用页面内骨架，避免两者之间闪白。
- 骨架必须复刻最终页面的主要几何：列表保留工具栏、行和分页轮廓，表单保留分组与字段轮廓，设计器保留节点库/画布/属性栏，3D、图表和大屏保留画布边界、图例及主体轮廓。不能用一组与最终布局无关的灰条冒充。
- 加载容器必须设置 `aria-busy="true"` 并提供可读状态文本；`prefers-reduced-motion: reduce` 时停用 shimmer。成功、空数据、失败和无权限是四种独立终态，失败不得永久停留在骨架。
- 骨架必须在 import/fetch 之前进入 DOM，切换期间不销毁宿主导航；真实浏览器验收要用网络节流或可控延迟分别截取首次打开和至少一次内部路由切换的骨架，再确认最终页面、前进/后退与错误重试均正常。

复盘：AI 工作流业务蓝图曾在路由切换后先显示空白/转圈，根因是只给异步组件配置了加载逻辑，
没有把路由加载、页面数据加载和最终几何统一成状态协议。通用规则是“路由 fallback + 页面内骨架 +
明确终态”三层同时存在，并以真实浏览器慢网截图作为交付门禁。

### 3D 数字孪生动态资产与许可门禁

- 通用 3D 引擎导入 Tekla `.lis` 时，先确认它是型材／截面库而非完整工程模型；缺少构件长度、位置与装配关系，不能宣称自动还原楼宇或钢结构。保留 GLB/GLTF 原加载流程，LIS 使用独立的文本解析与参数化几何流程。
- 型材库先列出规格、搜索／分页和可预览状态，不自动选择或一次性实例化全部规格；用户手动选择后输入毫米长度，再明确添加到场景。尺寸统一按 `1000 mm = 1 m` 转换，长度不能伪装成文件提供的工程数据。保存／导出场景携带已校验的截面参数和长度，重新打开时重建几何，沿用原有场景保存、渲染、材质和变换流程，不依赖原电脑文件路径或新增一套持久化。
- 当前 LIS 适配的 `PROFILE_TYPE/PROFILE_SUB_TYPE` 精确组合为 H／I `1/1001`、L `2/2001`、圆管 `7/7001`、矩形空心 `8/8002`、C `9/9001`、T `10/10001`。BP 类型 `20`、H 特殊子类型 `1002`、其它组合、实心圆钢、变截面及非零截面坐标偏移必须展示具体原因并拒绝生成，不能只按规格名称猜形状。H／I／L／矩形空心／C／T 的圆角或斜翼缘采用近似轮廓时，界面和交付文档明确显示“近似预览”；圆管必须保留内孔。预览不作为加工、结构计算或施工精度依据。
- LIS 文件内容是数据，不执行脚本、宏、表达式或外部资源；先校验文件大小、记录数量、字段类型、有限数值、壁厚与内孔，再创建有界几何。浏览器本地预览无需上传原文件，保存服务器场景继续使用已有租户和权限边界。验收至少覆盖非法文本、超限与非有限尺寸、不支持类型、内孔、毫米换算、长度校验、保存恢复、旧 GLB/GLTF、页面卸载释放及真实 WebGL 画面。
- 官方引擎必须从版本管理的应用源码契约定位唯一源码根，测试归应用自身 `tests/`；不能从旧主前端同名目录或其它同步副本择新构建。交付分别回读私有源码、公有运行清单、包含对应运行版本的官方平台包、目标租户安装与页面实际操作，Docker 更新不能代替目标应用安装。
- 通用 3D 设计器/渲染器与某一楼宇的定制数字孪生应使用不同 AppKey、源码目录、路由清单、运行资产与商城安装包。官方 `Platform` 包只拥有通用引擎和平台菜单；项目专属模型/贴图、业务表与字段、IoT 接口、演示数据和业务菜单属于独立业务应用（本项目采用 `MicroService`）。批量“安装/更新全部平台应用”只覆盖 `ApplicationType=Platform`，不得借平台包向所有租户散发某个客户的项目。拆分时要检查旧商城包的 `SelectMenu/SelectTable/SelectApiEngine/SelectData` 回退选择，清空旧选择后重新制作安装包，并分别回读两个包的资源快照与真实浏览器入口。
- 道路车辆、人物、设备动画不能只靠静态截图验收。浏览器测试应同时断言对象数量、时间推进后的坐标/骨骼变化、路径末端回绕、切换楼层后的恢复及 `prefers-reduced-motion` 设置下的实际行为；测试探针只暴露非敏感数量和位置，不暴露 Token、人员或设备隐私。若持续运动本身是用户明确要求的核心功能，不得把系统的“减少动态效果”误用为整体动画总开关；只降级装饰性过渡，并提供可见、可键盘操作的暂停/恢复控制。页面隐藏或暂停期间冻结业务动画时钟，恢复时扣除停顿时间，避免物体瞬移。
- 镜头过渡与物理动画分别计时：物理步长可限幅以免跳跃，镜头完成期限使用页面可见期间的真实经过时间，不能把低帧率下累计的限幅步长当成墙钟。验收包含约 1 FPS 时镜头仍在声明时长内完成并返回真实执行回执；隐藏期间暂停或明确拒绝，超时先回读，不自动重放。独立页同时监听 `visibilitychange`，与宿主隐藏事件合并暂停轮询、观察器和昂贵任务，恢复时只启动一套任务。
- 外部 GLB/GLTF 进入官方运行包前，逐项保存作者、原始地址、许可证、是否允许商用和再分发、署名方式、三角面数、纹理大小及优化记录。“免费下载”、搜索摘要或仓库内没有许可证都不构成可再分发授权；`NC`、`ND` 或用途不明的资产默认不进入商业应用包。
- 可再分发的外部树木等高模要先校验原站提供的文件校验和，再用免费离线工具焊接顶点、做 LOD 简化和 WebP 纹理压缩；将运行 GLB 与原始下载、处理工具分离。单个共享资产实例化时不要给每棵树复制几何/贴图，也不要在销毁一个场景时释放仍被共享模板引用的 GPU 资源；异步加载完成后须确认原场景仍挂载，防止切换楼层后回填已卸载对象。测试应同时覆盖 GLB 魔数/大小、运行时加载数量与失败降级计数、移动端绘制预算、总览和近景截图。
- 品牌车辆和真实建筑只能在拥有明确资产/商标使用依据时描述为精确复刻。程序化或原创近似模型使用“风格化/演示模型”措辞，不得把车型标签当作厂商认证。视觉签收与功能、运行发布、商城包、目标租户安装是不同证据层。
- 运动物体优先使用可复用几何/材质、LOD、实例化和离屏回绕；相机近景仍要检查曲面法线、透明车窗、轮胎方向、脚底接地、穿模和阴影。页面隐藏时暂停动画，恢复时避免累积大时间差导致物体瞬移。
- 三维数据标牌可以使用透明 PBR 厚度几何、纹理文字与空间连线，但必须保留对齐的 DOM 点击/键盘目标、读屏文本和焦点环。小屏避碰要测试真实矩形交集，不能仅检查页面无横向滚动；把冲突标牌一律向上推会在工具条边界堆叠。玻璃 transmission 会额外渲染场景，密集人群应先量测绘制次数，再选择透明近似或折射质量档。
- 先明确标牌属于实体世界还是屏幕 HUD。用户要求嵌入场景的玻璃牌时，位置、米制尺寸和朝向由世界坐标/业务锚点决定，随相机产生透视缩小并参与深度遮挡；不能为保持字号和避碰，每帧把它反投影到固定屏幕槽、复制相机四元数或关闭 depthTest。无操作的只读牌不能用透明 DOM 矩形拦截旋转/缩放；可访问文本与键盘入口另保留。验收固定同一业务锚点，仅改变相机，断言世界矩阵不变、画面投影变化、遮挡正确、背面文字不镜像。
- 镜头切换的裁剪参数依据相机实际位置与沿途净空，不能只因选中了室内目标就提前使用室内近裁平面，否则相机仍在远景时会丢失深度精度。异步几何/着色器准备期间保留旧场景完整可见，在准备成功且导航世代仍有效后一次提交目标层、剖切、灯光和镜头；不得跨 await 隐藏正在显示的对象，也不能用周期性全屏暗遮罩掩盖准备闪烁。验收应录制总览到室内、跨楼层、连续快览及快速重复切换的实际运动帧，静态像素检查不代替动态验收。
- 模型库中有精细原型不等于真实业务已使用它。先从当前租户真实 Bootstrap 或资产表取得实际 ModelKey（以真实响应字段为准）及逐键实例数，区分生产设备、布局单元和 IoT；再将细部几何绑定到实际 CAD/业务根，逐条串联业务 Id、模型键、库节点、嵌套实例与运行截图。顶层同名键实例为零时也须检查原型是否已嵌入 CAD 子树，不能由库中存在或某一个计数直接宣称全量可见、全部未展示或逐机一致。
- 静态 AO 烘焙必须使用当前实际实例的 T·R·S 与对应建筑/设备几何，保留原 UV0，另建独立 UV1；标量 occlusionTexture 使用匹配的 texCoord/aoMap.channel 与 NoColorSpace，不能当 sRGB 彩色贴图。用真实加载器和实际合批后的几何检查 UV1 数量、有限性、范围、通道与字节保全，并分别验证贴图解码、GPU采样和同机位画面；CPU图像mock不计视觉通过。运动构件须排除或明确记录当次零命中；静态布局/姿态改变后显式重烘焙，有限范围环境遮蔽不得冒称完整 GI、实测光度或实时动态阴影。
- 只有运行者明确 paused、无活动镜头/转场且属于已审计支持范围的真实 AO 输入逐值完全相同时，才可复用最近成功生成的完整 16 AO＋16 降噪结果；颜色、透明玻璃与 Output 仍每帧实时绘制。相机/投影/裁剪、几何/实例/祖先变换、材质/可见性/排序、噪声/采样参数、尺寸、上下文及 GPU 资源等相关输入改变时必须失效；未知可编程变形、外部 GPU 可变输入与未覆盖回调拒绝缓存。首帧、失效、恢复帧完整重算，异常不能保留旧 valid 结果；非暂停实时状态不复用。保持原像素门槛，分别测静态 PNG、真实失效与真实 RAF 帧时；部分样本通过不等于所有视角/实体手机无频闪，不能无证据把残差归因于 AO。
- CAD近共面柱或构件只在有来源句柄、明确外包络与限定同族范围内做有界并集，保留全部来源身份/元数据、非目标位置/法线/UV/材质和可回滚原件；列出允许变拓扑的具体批次并独立解码核验。不能按全园坐标近似或统一阈值全局“清重复”，以免删掉真实相邻件、通道或实际重叠装配；目标样本零重复三角只证明所查范围，不能承诺全园零共面或所有运动帧零频闪。
- 人群实例化须按可复用几何及材质属性分组，保留各人物肘膝关节矩阵，颜色用实例属性；实例化之后仍验证抬脚/落脚和长时间回绕。车辆座椅按座舱净高缩放，不能所有车型使用同一绝对头枕高度。静态源码断言之外，应实例化真实几何做边界/有限矩阵单测，并提供街景近景入口供实拍验收。
- 建筑照片立面、实体墙和屋顶若几乎共面，旋转相机时会触发深度缓冲 z-fighting：外露侧墙的纹理面沿法向留明确间距，屋顶纹理面高于实体面，必要时用 `polygonOffset`；被相邻楼翼/门廊遮住的内部端面不要重复画照片面。验收须从东、西两端短侧墙和斜俯视分别实拍，暂停动态物体后比较同角度连续帧的大幅像素跳变；只看主立面截图不能证明无闪烁。
- 大车间或楼层按材质合成一个巨型 Mesh 会丢失局部视锥剔除。静态不透明几何应按实际米制空间块与材质分组，保留全部顶点、法线、UV、业务拾取身份和阴影；动态机构及楼层/剖切语义保持独立。用总览、近景和侧向机位比较可见三角形、绘制次数与帧时，不能只因 drawcall 减少就判定更快，也不能把分块当成减面或降低贴图质量。
- 透明/透射构件保留每个实体的排序边界与真实包围球，不跨整层按玻璃材质合并；缺少资产身份时逐构件保留。沿用原 PBR、深度写入、双面和透明度语义，不用统一 `renderOrder`、改不透明或单面掩盖排序问题；相交透明表面仍须单独检查。AO 法线/深度通道只采真实可遮挡实体，排除投影牌、透明玻璃及装饰背景；临时过滤用 `finally` 精确恢复原可见性、材质和 override，不能留下隐藏楼层或改变颜色通道的实际显示。
- 拖动拾取按完整 pointer 手势判断：记录按下、全过程最大位移、按键、pointer 身份及多指状态，只有同一次未拖动的正常抬起才执行点击。不能只比较按下与抬起位置，否则绕一圈回到起点会误选设备并触发镜头跳转；取消、失焦、页面隐藏和卸载时清除待定手势，并覆盖触摸与非主键路径。
- 室内手动镜头碰撞检查前后位置之间的完整扫掠与真实净空，不能只看终点或关闭碰撞换取平滑。碰撞时停在接触前的安全位置，并结算 OrbitControls 的残余阻尼，防止持续推进后弹回；静止镜头不重复全场景扫描。程序镜头和手动控制必须有唯一当前所有者，切换后旧阻尼或迟到回调不能再次改变新机位。
- 诊断 getter、统计与截图采样必须纯读取，不能通过读取修正面牌可见性、相机或业务状态。投影与避碰在每个实际渲染帧统一更新，不能依赖低频统计定时器；同一相机/时钟下，连续读取诊断、切换采样顺序或暂不读取诊断，实际画面与可见对象集合应一致。
- 流畅度验收使用真实连续旋转、滚轮/触摸缩放与镜头切换，固定设备/GPU、视口、DPR、画质、数据和模型候选，分别记录冷加载/预热、帧间隔分位、长帧、可见三角形和绘制次数。静止 FPS、CPU 合成剔除或电脑模拟手机视口不能代替实体手机 GPU 结论；移动中的 AO、MSAA、阴影与材质保持约定质量，不在输入期间暗中关闭。颜色 MSAA 与后处理轮廓/着色器高光的抗锯齿范围分别验证，不凭配置名承诺无频闪。

### 菜单页签缓存与子应用生命周期（强制）

支付配置/充值微服务的秘密只在页面内存、保存后清空，二维码本地生成；未知结果保留稳定原单查询。`afterhidden`/卸载停止轮询、撤销宿主遮罩，`aftershow`只恢复一套当前会话任务，迟到响应不覆盖新订单。原菜单与手机验收仍须先执行完整私有源码拉取、逐文件校验、三方合并和清单CAS，类型检查不能替代。

- 菜单微服务只有一个缓存所有者：Vue 路由宿主固定 `meta.keepAlive=false`，`<micro-app keep-alive>` 独占子应用状态。禁止把外层 Vue `KeepAlive` 打开，也禁止子应用通过随机实例名规避运行时缓存；双层缓存会产生旧宿主与当前路由竞争、无数据、永久骨架屏和白屏。
- 每个主框架 `fullPath` 使用稳定且不泄露查询参数/Token 的实例指纹。平台最多保留 5 个菜单运行时，超过后按 LRU 销毁最久未使用的隐藏实例；Tab 仍保留，再次进入允许冷启动。关闭当前/其它/全部 Tab、访问记录淘汰、退出登录、Token 重置、角色变化、同路由版本或入口变化时必须精确 `unmountApp(name,{destroy:true,clearData:true})`。
- 恢复隐藏实例时，宿主用 `forceSetData` 同步当前 Token、OsClient、权限、主题、路由和视口，再复核 `micro-app-body/#app` 的真实可见 DOM；失败只允许自动销毁重建一次。`hostCapabilities.lifecycle` 暴露 `cacheOwner=micro-app`、`cacheMode=runtime-keep-alive`、`maxCachedTabs=5` 和状态事件。
- 首次加载分别判断资源下载和脚本渲染：下载有 60 秒上限，`beforemount` 表示资源齐备后才开始 12 秒渲染期限；不能在资源仍正常下载时用渲染期限销毁实例。仍以真实可见 DOM 为成功证据，保持一次自愈、旧实例与隐藏页保护，并覆盖超过 12 秒下载、下载停滞及渲染停滞的回归。
- AI 创建或修改菜单微服务时必须生成 `appstate-change` 适配：`afterhidden` 幂等暂停轮询、WebSocket、观察器和昂贵任务；`aftershow` 重新读取宿主数据、幂等恢复任务并在下一帧重算图表/虚拟列表。隐藏时保留表单输入、筛选、滚动与内部路由，禁止清空业务状态；弹窗和表单嵌入不套用菜单页签保活。

```js
window.addEventListener('appstate-change', (event) => {
  if (event.detail?.appState === 'afterhidden') pauseBackgroundWork();
  if (event.detail?.appState === 'aftershow') {
    configureMicroiV8(getMicroiContext());
    resumeBackgroundWorkOnce();
    requestAnimationFrame(resizeChartsAndVirtualLists);
  }
});
```

微服务所有主题变量、reset、通用元素规则必须限定在 AppKey 唯一根容器（推荐
`[data-mci-ui-root="{AppKey}"]`）下，不能只用宿主也会命中的裸 `[data-mci-ui-root]`；禁止用
`:root/html/body/#app`、裸 `*`、裸 `button/input` 污染宿主。
背景网格、光晕等全屏装饰在微服务根节点内使用 `position:absolute`，禁止
`position:fixed; inset:0` 越界覆盖吾码 Logo 与主菜单。宿主使用 `contain: layout paint` 和
`isolation:isolate` 作为第二道边界，但不能代替子应用命名空间。验收需检查宿主 Logo/菜单样式、
内部导航不重挂微服务、内容区局部骨架屏，以及前进/后退恢复。

### 平台主题、明暗模式、界面密度与租户主色（强制）

管理、分析、监控和报表微服务先执行 [数据工作台密度规范](../ui-design/references/data-workspace-density.md)：100% 指宿主可用内容区，根画布不套固定 max-width 居中壳；断点与图表 resize 按自身容器宽度，保留宿主密度联动。逐路由量测根宽、padding、标题/KPI占高、字号及按钮真实命中，不能仅凭 CSS 主题变量或独立预览声称视觉合格。

所有新建或修改的 MicroService 都必须跟随宿主平台主题，不能交付只适配固定白底、固定深色或
单一品牌色的页面。宿主下发的 `themeMode`、`themeColor`、`themePalette`、`themeOnPrimary`、
`themePrimaryText`、`themeColorStrong` 与 `themeTokens` 是嵌入运行时的主题事实源；首次挂载、
`addDataListener` 收到 `host:theme`，以及 `appstate-change=aftershow` 时都要重新应用。嵌入态以
宿主值优先，独立预览才允许使用已保存偏好或 `prefers-color-scheme` 作为回退。

- 唯一根容器必须同时写入 `data-mci-ui-root="{AppKey}"`、`data-theme`、`data-mci-palette`，并把宿主字段映射为本应用的语义 Token；禁止把宿主页面的 `html/body` 当作子应用样式开关。
- `micro-app` 的 iframe 沙箱可将 `document.documentElement` 映射到宿主 `<html>`。微应用不得在该节点写入主题类名、`dataset`、内联 CSS 或变量，也不得通过 `document.body` 应用全局主题。优先用 Vue `:style` 和属性绑定更新 AppKey 根节点；Teleport 脱离继承范围时，把同一份当前快照单独绑定到该应用自己的弹层根节点。
- 菜单、弹窗与表单内嵌宿主统一订阅平台提交的外观快照。主题变化入口应使用平台配色、深浅模式、密度、材质与边角设置，禁止恢复通过观察宿主 `<html>` 变化向子应用回发主题的实现。MCP 脚手架 `microi_scaffold_vue_microservice` 默认生成局部主题绑定，主题更新保留内部路由。旧应用仍应修掉根节点写入，避免宿主样式被污染。
- 回归须同时断言旧子应用写宿主根节点不会触发第二次主题下发、合法平台设置仍即时同步、同一快照重复提交不重复发送、卸载解除订阅。覆盖菜单、弹窗与表单内嵌，并检查切主题后内部路由、未保存数据及宿主菜单继续可用。
- 主操作色优先使用 `--mci-color-primary` / `--el-color-primary` 或宿主 `themeColor`；表面、文字、边框分别使用 `themeTokens.surface/surfaceSoft/textPrimary/textSecondary/border`。成功、警告、错误色可以保持语义独立，但必须分别提供浅色与深色可读状态。
- 材质从 `themeTokens.material` 及固定语义值 `materialSurface/materialOverlay/materialControl/materialRowHover/materialText/materialTextSecondary/materialTextMuted/materialBorder/materialControlBorder/materialFocus` 接收，小范围主操作用 `materialPrimaryBg/materialPrimaryHover/materialPrimaryText` 配对；模糊/饱和度继续用既有材质值，不传CSS正文、壁纸URL或身份。大容器只铺一层低alpha表面，内层透明，文字/媒体不使用整容器opacity；静态细暗边与活动控件/键盘焦点分开，Solid清除旧值。原生选项菜单等无法采样玻璃的区域使用同调实色回退。真正跨文档iframe须显式消费快照；当前micro-app iframe沙箱把可见DOM投影到宿主lightDOM的micro-app-body时，宿主也只能在精确AppKey所属根及弹窗区域提供兼容样式，禁止据此读取父DOM或对其他应用强行注入通用样式。
- 表格、表单、弹窗、上传、骨架屏、空状态、错误态、禁用态、悬停和焦点环都必须覆盖浅色与深色；大面积背景不能直接写死 `#fff` 或某个深色，主题色不能只改按钮而其它视觉仍留在旧配色。
- 主题切换必须即时生效且不重挂应用、不丢失表单/筛选/内部路由；卸载时清理本应用创建的媒体查询、数据与生命周期监听器。
- 界面密度与主题属于同一必读契约。宿主 `uiDensity`（兼容 `themeTokens.uiDensity`）提供 `scale/factor/variables`；将 `variables` 映射到应用唯一根容器，写入 `data-mci-ui-density`，在首次挂载、主题消息和缓存实例再次显示时更新。嵌入态不得用自己的旧用户快照或 localStorage 覆盖宿主。iframe 不继承父页面 CSS，禁止声称父框架修改了变量就已适配微服务。
- 标题、导航、图标容器、表单、表格行、卡片留白及弹层头/内容/底部/按钮都必须使用 `--mci-ui-*`、`--mci-space-*`、`--mci-text-*` 几何 Token；不能只改字体或对整页使用 `zoom/transform:scale`。二维码、图片画布可保留业务尺寸；触屏按钮保留 `--mci-touch-target` 最小点击区域。关闭渐变、阴影和边角风格也按宿主 `themeTokens` 处理。
- 多页面共用一个微服务 bundle 时，页面 CSS 必须使用 Vue `scoped`、CSS Modules 或应用/页面命名空间。禁止把 `.hero-copy`、`.btn`、`.modal-header` 等通用裸选择器作为全局样式导入，防止切页后标题叠字、颜色冲突与布局串页。外置 CSS 也须使用 `<style scoped src="...">` 或等价隔离，不能仅把源码挪到独立文件。
- 自动化验收增加“紧凑/标准/大字 × 浅色/深色 × 非默认主色”，在同一已打开的宿主实例中切换并验证输入不丢失。计算标题、表单与弹层各区的实际宽高/间距，确认紧凑时确实缩小、文本无重叠、按钮可点击。默认采用一个常规桌面 CSS 视口（优先用户实际视口，否则 1920×1080）；涉及移动端或响应式改动时补充相关窄屏，只有用户明确要求或缺陷涉及超宽屏时才追加 4K。只搜索 CSS 中出现了 density 变量不算适配完成。
- 自动化验收至少覆盖“浅色 + 深色 + 一个非默认租户主题色”，同时断言根属性、计算后的主色/表面/文字、基本对比度和宿主 Logo/菜单未被污染，并各保留一张真实宿主截图。只测独立 Vite 预览、只检查 CSS 文本或只显示切换按钮均不算完成。

`closeTab` 与 TagsView 当前页签关闭语义一致，固定页签和最后一个页签拒绝关闭；顶部 Tab
右键刷新与 `reloadTab` 都应重载当前微服务。`OpenAppDialog` 页面不使用 Tab 动作，继续发送
`app-dialog:success/cancel/error` 关闭弹窗并回传结果。

`sys_microiservice_page` 是友好路由的页面事实源，`sys_menu` 只负责导航和角色权限。
无需出现在导航中的按钮页/详情页应在页面元数据设置 `InternalOnly=true`，不创建伪隐藏菜单。

宿主必须提供 `--micro-app-available-width`、`--micro-app-available-height`、
`--micro-app-safe-area-bottom`，并用 `ResizeObserver`/`visualViewport` 同步 `host:resize`。
子应用根容器使用 `min-height: var(--micro-app-available-height, 100vh)`；`100vh` 只能作为脱离
吾码宿主独立预览时的回退值。不得直接写死 `min-height: 100vh`、`calc(100vh - 100px)` 等
只适配浏览器视口或某个主站布局的高度，否则嵌入 TagsView、弹窗或移动端时会被裁剪或产生双滚动。

菜单型微服务必须只有一个纵向滚动所有者：宿主外层隐藏溢出，`<micro-app>` 边界提供默认
`overflow-y:auto` 兜底。普通长页面保持自然高度即可；子应用若需要 sticky 工具栏、虚拟列表等
内部滚动，则自己的滚动容器必须具有基于 `--micro-app-available-height` 的确定高度和
`overflow-y:auto`。真实子滚动容器会把内容约束在边界内，框架兜底条自动不出现；只给自动高度
根节点写 `overflow:auto` 不算自滚动容器。验收需分别覆盖框架兜底和子应用自滚动，断言任一时刻
只有一个 `scrollHeight > clientHeight` 的纵向滚动所有者。

相机扫描、收银称台、扫码、签到等高频工具页必须另设“一屏操作”断点：在宿主下发的可用高度内同时显示输入/取景、主操作、处理状态、核心结果和业务要求的最近记录入口，完成主流程不得依赖页面纵向滚动；竖屏优先上下紧凑分区，短横屏切换左右或多列分区。历史明细可在自己的卡片内滚动，但不能隐藏错误、当前结果、暂停/继续/恢复等关键动作。桌面应占满宿主可用宽度，通过有界预览容器和 `object-fit` 防止上传竖图把页面撑高。真实浏览器验收至少覆盖一个常见手机竖屏和一个短横屏，并断言根容器不溢出、取景区/结果区/关键历史入口同时在视口内、平台底部菜单与安全区不遮挡按钮；桌面断点必须回归，不能为移动端压缩破坏 PC 布局。

摄像头微服务必须把媒体异步生命周期当作竞态处理：每次打开、关闭和卸载都递增操作令牌或取消版本；`getUserMedia`、设置 `srcObject`、`video.play()` 每个异步边界返回后都要验证令牌仍有效。关闭时先同步切换 UI 状态并使旧操作失效，再停止全部轨道和清空 `srcObject`，防止旧 Promise 把已关闭状态反写为开启。条件渲染或点击后会移动的关闭按钮可在 `pointerdown` 捕获阶段完成停止，再短时去重后续 `click`。自动识别可以按画面指纹去重，但用户点击主识别按钮必须能强制处理当前帧；同一页面不要再放置语义重复且易被宿主底栏遮挡的第二个“再次识别当前画面”。

加载/协议/运行时异常只由宿主兜底显示；子应用业务错误标记 `handled=true` 后宿主不得重复提示。
加载失败页至少显示 AppKey、PageKey、路由、版本、入口、HTTP 状态、发布状态、资产来源、挂载状态和安全原因码，并提供重试、返回与复制诊断。

### 首次挂载、iframe 交互与接口契约

- `/micro-app/{OsClient}/{AppKey}/{RoutePath}` 与历史 `/micro-app/{AppKey}/{RoutePath}` 都是平台协议路由，不是租户菜单。显式租户必须与当前运行时、已登录 Token 的租户一致；不一致时拒绝加载，不能把错误租户当作 AppKey 或重新解释为历史路由。新生成地址只使用当前选定连接/可信宿主的 OsClient，Manifest、项目文件或 URL 自报租户不能切换会话；用户显式提供的历史菜单 URL 保留。两类路由必须在首轮 URL 解析前作为宿主固定路由注册，且宿主组件要进入首屏主包；不能等登录后的菜单请求或异步路由注入，否则直接打开、书签或浏览器刷新会先命中空 `RouterView`，网络抖动时就表现为“刷新一次才出现”。页面是否存在仍由 `MicroApp/Resolve(RequirePage=true)` 和登录守卫校验，固定注册路由不授予菜单或数据权限。
- `micro-app` 的 `mounted` 生命周期只表示容器和脚本执行流程完成，不能单独证明子框架已经在 `#app` 渲染出可见内容。宿主给每次解析和重挂载分别下发 `hostGeneration`、`hostMountAttempt`；子应用在 Vue/React 根节点挂载并完成 `nextTick + requestAnimationFrame` 后用 `forceDispatch` 回传 `micro-app:ready`。宿主只接受与当前解析世代、挂载尝试都一致的就绪事件，再复核 `micro-app-body`、`#app` 的非空内容、可见样式以及非零宽高；`micro-app-body` 尚未创建必须判为“仍未渲染”，绝不能当成未知但成功。超时只自动销毁重建一次，第二次失败显示稳定诊断，禁止让白屏永久停留在 `mounted` 状态。
- iframe 内的 pointer/click 不会冒泡到宿主 document。子应用应在捕获阶段发送 `micro-app:interaction`，宿主再广播统一的“关闭全局浮层”事件。`@micro-zoe/micro-app` EventCenter 会去重内容相同的普通 dispatch，连续交互事件必须使用 `forceDispatch`；否则只能收到第一次点击。宿主的 Select/Popover 等浮层若 teleport 到 `body`，收到通知后还要显式执行组件的 click-outside/close 路径并清理搜索值和焦点，不能只依赖 `blur`。
- 调接口时以真实 `DosResult.Data` DTO 为准，不能仅凭界面名称猜成数组。例如在线终端接口返回的是用户视图对象 `{ Terminals: [...] }`，前端应读取 `Data.Terminals`，只把 `Data` 直接数组作为旧版兼容；列表 key 优先使用 `ConnectionId`、`DeviceClientId` 等稳定标识。修复前先沿 Controller → Service → 序列化对象 → 子应用解析完整核对契约，避免为正确的后端响应另写一个平行接口。
- 发布前统一更新 `package.json`、`package-lock.json` 根包版本、`.microi-micro-app.json`、应用 `CurrentVersion/BuildVersion`、微服务与页面 `BuildVersion`。应用商城候选包可以先嵌入待发布源码和构建产物，但 `.resource-sync-base` 只能在官方远端发布完成、逐文件内容哈希回读一致后由资源同步器推进，禁止把本地候选提前写成共同基线。

## 验收

- 源码、构建文件、运行时、页面路由和菜单五层分别回读。
- 组合发布成功前，私有源码回读必须与本地源码在路径集合、文件数、字节数、逐文件 SHA-256 和规范化清单哈希上完全一致；任何缺失、多余或读取错误都要阻止运行版本切换。
- 直接刷新友好路由与多个菜单至少往返 8 轮不 404、白屏、永久骨架屏、串页或实例名冲突；缓存范围内输入/筛选/滚动/内部路由保持。
- 打开第 6 个菜单实例后确认 LRU 只淘汰最旧隐藏实例且重入可冷启动；关闭 Tab、关闭其它/全部与退出登录后确认对应运行时已销毁。
- Dialog/Drawer 成功、取消、错误和关闭协议正确。
- 表单 `DevComponentPath` 能匹配页面 `LegacyComponentPaths`，指定路由正常加载；Add/Edit/View/只读、字段值回写和自动高度均通过。
- 独立地址覆盖“已有 Token 自动进入”和“无 Token 显示帐号密码”；`EnableCaptcha` 开/关各验一次，验证码响应头和登录参数正确。
- 宿主 API 请求携带当前 Token/OsClient/`permissionContext`，普通用户用真实授权模块成功、未授权模块仍明确拒绝。
- 至少验证桌面和窄屏；上传、表格、滚动、弹窗底部操作不被截断。
- 长弹窗滚动到顶部/中部/底部后，错误提示和确认层仍位于当前视口中央；自动化监听到原生 JavaScript 对话框直接判失败。
- 本地构建、MCP 发布和真实浏览器验收分别说明，未执行的层不宣称通过。
