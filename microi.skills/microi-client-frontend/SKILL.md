---
name: microi-client-frontend
description: Microi.Client 源码架构指南。用于修改 Microi.Client Vue 前端代码，尤其是本地 ApiBase/OsClient URL 切换、浏览器租户隔离、表单引擎、diy-table、diy-form-full、工作流面板、sys_menu 按钮、前端 V8 事件、路由、微服务宿主 keep-alive/TagsView 缓存/白屏恢复，以及页面、弹窗和抽屉行为。
---

> **Microi吾码基础规范（强制）：** 任何 AI 模型与宿主每次新建或接续吾码任务，先完整读取 `../workspace-conventions/SKILL.md`，必须执行版本播报、`@microi.net/cli` 后台自动升级、Skills/MCP 同步和进度播报。安装与诊断读取 `../microi-codex-installer/SKILL.md`；更新失败延后重试，不阻断当前工作。

# Microi.Client 前台源码架构说明

## 登录回跳与 iframe 地址编码

- 退出、强制退出与登录回跳必须使用路由对象 `{path:'/login',query:{redirect:fullPath}}`，不能把 `fullPath` 拼接到 query 字符串。iframe 地址中的内层 `?`、`&`、`%` 属于目标地址，不能变成登录页或宿主的参数。
- `src/utils/iframe-route.js` 统一规范 `/iframe/<encoded URL>`，已由 Vue Router 解码的 `params.Url` 不再二次解码。修复历史 raw iframe 链接时仍保存内层百分号语义，不修改目标业务参数；普通站内路由和外部跳转拒绝规则继续有效。
- 真实回归覆盖编码地址打开、退出重登、直接刷新、历史 raw 链接、内层编码的 `&`/`/`/非ASCII与非法转义；同时确认页签标题、iframe真实src和内容可见，不能仅断言URL字符串相同。

表单设计保存请求必须使用 `DiyCommon.GetOsClient()`，不能将导入表定义残留的 `OsClient`
作为传输租户；元数据来源与当前会话租户是不同概念。回归应覆盖从另一租户迁入的表定义，
验证表和字段保存成功且会话保持有效，不通过放宽后端租户鉴权修复。
右上角授权类型优先读取公开启动配置 `SysConfig.PlatformEdition`，兼容旧版会话查询；
`SysConfig.HideSystemLicenseVersion` 缺省关闭，标签可点击跳转 `/license`，不能因一次请求失败永久消失。

吾码前端框架与官网的动效不读取系统「减少动态效果」偏好。侧栏底部水纹在前台自动循环播放，文档隐藏时暂停，恢复可见时继续，不设置独立的播放控件。

<!-- microi-progressive:begin -->
<!-- microi-progressive:chunk id=microi-client-frontend-000 sha256=f17c34d746dde6a9d37774bc7a2d9ebfc68e48de299421b6be81b9dd396684fa -->
## 单行文本插槽按钮约定

- `diy-input.vue` 的插槽按钮行为存储在 `diy_field.Config.SlotButtonV8Code`。
- 点击事件通过 `CallbackRunV8Code` 进入 `diy-form.vue` 的统一前端 V8 上下文，事件名为 `FieldSlotButtonClick`。
- 禁止再新增或依赖 `OpenTableId` 一类硬编码目标；打开表格、表单、微服务或调用接口均由 V8 代码决定。
- 历史键 `ReadOnlyButton` 继续兼容，设计器显示为【禁用插槽按钮】。

> 适用于修改 `Microi.Client/` 前台源码。新 AI 对话在动 `Microi.Client/src/views/form-engine` 前，应先阅读本 Skill，避免把分散在 SFC、mixins、utils、路由和低代码配置里的逻辑误判成不存在。

### 手机列表、全屏表单与 AI 历史验收

- 手机列表使用单行搜索和紧凑指标摘要，触控按钮至少 44px；不要恢复大型装饰渐变 Banner 或搜索栏的多层边框。高级筛选、重置、紧凑卡片及原业务按钮继续可用。
- 手机原生 Dialog/Drawer 表单占满可视区域；Dialog 开启 fullscreen、关闭拖动并忽略桌面固定高度，内容独立滚动，底部主操作预留安全区。普通字段按内容增高，不能把桌面 `height:100%` 继承为每个字段的大空白；代码、富文本、地图、上传、子表保持各自布局。
- 手机列表的收口样式位于 `styles/diy-mobile-list.scss`，手机表单位于 `styles/diy-mobile-form.scss`；均由责任SFC的末尾独立scoped样式加载，限制在768px以下，避免桌面或设计器回归。列表外层透明、记录单层表面，摘要不展示IsDeleted等技术标记；时间保留一个优先项，行操作仍为44px。
- 内部手机后台保留独立卡片的主题表面、细边框和小圆角，记录间距4px，列表与搜索左右边距8px。标题与次级时间对齐，真实顶部字段默认带标签，显式`ShowLabel=false`及模板展示保持原配置，多标签不能被静默隐藏或重复显示。选择、更多、详情保留独立44px命中区；长名称和业务字段按内容增高，不缩放整页换密度。
- 列表页面级操作默认停靠摘要旁，菜单不遮挡正常浏览；原页面按钮、权限判断、批量逻辑和已保存的悬浮位置继续有效，拖动后仍可保存位置。验收点击新增/更多、无摘要、窄屏、已有位置及拖动；默认态不能出现盖住记录的蓝色悬浮块。
- 手机列表在摘要旁直接显示主新增／发起申请，继续复用原新增权限、父记录写模式、显隐和工作流管线；不能把唯一新增入口藏在操作菜单里。搜索右侧使用【更多】与【收缩／展开】文字说明，前者打开高级筛选，后者仅改变卡片次级字段展示。搜索框可用36px可见表面配合44px命中范围，不能为了紧凑裁掉输入、焦点或按钮。手机PageTabs使用小字号、独立选中表面和可滚动完整标签，保留角标、键盘和真实筛选；收缩必须连字段标签、值及生成分隔符一起隐藏，并保留原编辑状态。
- 手机表单同时清除`.field-form`继承的300px最小高度，短分组自然收缩；同一分组使用一层主题表面与轻分隔，不给每个字段套卡片。只改外层`min-height:0`不能解决内部空白，必须量测实际Tab、表单与末字段的几何。输入和说明保留44px，长控件独占整行。
- 手机表单分组横向单行可滚动，查看态由`diy-form--view-mode`区分，短字段按名称和值同行，长字段保持展开；普通字段说明通过可聚焦、可点击的提示按钮读取，布局组件自身说明保留。全屏须量测遮罩内层padding，而不能只断言Dialog的width=100%。
- 手机【我的 → 主题】以底部抽屉复用 `ThemeSelect` 和账号保存队列，密度滑杆放在显示模式之后。手机表单、列表正文和密度预览采用 `ui-density.scss` 的字号令牌，90/100/110 分别实测 14/15/16.5px，交互目标保持至少 44px。验收普通字段标签、查看值、编辑控件及保存回执。
- 全屏表单的容器和标题栏都使用直角，包括Dialog及Drawer，不能只清外壳圆角后残留标题栏的圆角或顶部装饰边。表单【更多】是任务入口，可按用户要求保留主题色圆形、轻阴影、入场／菜单动效，与列表停靠操作分别设计。底部AI入口只显示机器人图标，仍保留“打开AI助手”的可访问名称及原路由、开关和安全区。
- 完整 AI 助手在桌面默认显示历史摘要，标题右侧收起、主区域左上角展开，新建对话保留桌面侧栏；手机默认收起，打开时历史单独滚动，首页嵌入态继续按需加载。显示侧栏不能预取所有历史正文，既有本人、团队只读及租户授权边界保持不变。
- 修改后运行 `Microi.Client/tests/mobile-framework-layout.spec.mjs`、表单工具栏及密度回归，真实量测 390px 手机的搜索/按钮、全屏边界、字段高度和底栏遮挡，并回归桌面历史收起展开、明暗及租户主题。编译与静态测试不能代替真实截图。
- 目录、手机列表与表单共同改动时，还运行`mobile-workspace-polish.spec.mjs`，在原菜单检查筛选、选中/取消、查看/编辑切换、字段说明、分组与长内容；无写入意图的界面验收不保存真实业务记录。
- 同部署【切换系统】放在用户名下拉、【个人中心】之后，`EnterpriseSystemSwitcher`只负责弹层，不能把触发器放在下拉内部导致弹层随菜单关闭卸载。每次打开重新读取Systems并清空旧列表，失败保持原会话；运行`enterprise-system-switcher.spec.mjs`并真实点击菜单验收。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=microi-client-frontend-001 sha256=4e4302844979d8ccd3ee3dc8a1536c0dd233c998b99d2e0ba40073ad81d4518c -->
## 1. 技术栈和源码入口

### 详情评论、日志与版本的按需读取

- 评论用 `/api/FormEngine/AddFormComment`，只传 `ParentFormEngineKey/ParentTableRowId/_SysMenuId/Content/ParentCommentId/RequestId`。服务端固定作者、父表及回复上下文；同一提交重试必须复用 RequestId，兼容 GUID 与平台 `DiyCommon.NewGuid()` 实际生成的 ULID。
- 评论归属为 `diy_comment.ParentTableId + TableRowId`，新表字段与复合索引通过表单引擎应用交付，主库回读保证写后可见。已有 TableId 绑定兼容，空归属历史评论禁止仅按记录 Id 自动猜测或后台回填。
- `/api/FormEngine/GetFormRelatedData` 的日志和版本列表只含元信息。`HistoryContentMode=OnDemand` 的日志进入可见区域后自动按 `LogId` 读取，最多并行两条，失败时行内重试。版本只在预览、查看差异或加载时传 `VersionId`。历史正文必须校验 `Authorized` 和当前记录归属，日志还需校验返回 Id。隐藏页签和 `MetadataOnly` 记录不预取正文。
- 历史正文单独复核当前主库有效管理员、父菜单/表/记录，普通用户与 AccessKey 会话不能仅凭当前行可读获得历史原文。代码继续使用代码字段白名单，普通数据使用当前元数据和正常 Client 读取前后未改变的字段交集；字段被任意 DataFilter、文件/模块权限隐藏、删除或改写时，不开放其历史值。密码控件、加密列、嵌套凭据及连接等敏感配置继续排除；SaaS 配置历史只允许明确安全字段白名单。
- 历史读取观察既有父记录管线，不重新执行历史 V8，不新读业务原行、不触发业务写入。局部版本比较/加载只涉及可读快照字段，保存继续走正常表单鉴权和事件。
- 表、记录、菜单、ApiBase/OsClient 或表单代次变化时同步清空列表、计数、评论/回复与历史弹窗，并作废旧响应。头像解析和按需正文 Promise 恢复后再次核归属；同一记录重新打开也要生成新代次，不能用列表非空代替当前记录已加载。
- 不得为了修复右栏恢复调度器通用 FormEngine 状态写回、启动历史回填或无变化版本写入。必须同时运行评论归属/去重、按需读取以及 ScheduleRuntimeTimeWriter、V8CodeVersionService 的性能回归。

- Vue 3 + Options API + mixins，构建工具是 Vite。
- UI 主要使用 Element Plus、FontAwesome、项目内 `dynamic-icon`。
- 状态入口：`src/pinia`，常用 `useDiyStore()` 读取 `GetCurrentUser`、`OsClient`、终端类型等。
- 低代码主入口集中在 `src/views/form-engine/`，不要只看一个 `.vue` 文件就下结论。

常见入口：

| 场景 | 关键文件 |
|------|----------|
| 列表页 | `diy-table.vue` + `mixins/diy-table-*.mixin.js` |
| 表单容器 | `diy-form-full.vue` + `mixins/diy-form-full-*.mixin.js` |
| 表单字段渲染 | `diy-form.vue` + `mixins/diy-form-*.mixin.js` |
| 字段组件 | `diy-field-component/*.vue` |
| 工作流右侧面板 | `form-right-panel.vue`、`workflow/wf-work-handler.vue` |
| 表单设计器 | `diy-design.vue`、`diy-components/*` |
| 通用 V8/低代码工具 | `src/utils/diy.common.js`、`src/utils/v8-*.js` |

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=microi-client-frontend-002 sha256=ced68ae819935be0a8b6a0c2c9d004e105205be1e78d6e50c51843f60c40a99c -->
## 2. 表单引擎三层结构

### 模块级跨端视图

- Detail/Edit/List/Card 视图属于 `sys_menu`，使用物理字段 `EnableViewSchema`、`ViewSchemaVersion`、`ViewConfigVersion`、`ViewSchema`。其中 `EnableViewSchema` 只控制 Detail/Edit 自定义表单视图，List/Card 有有效配置时始终生效；两个版本字段可空，默认按 `1.0/1` 处理。
- 顶层 PC `diy-table` 即使没有 List ViewSchema，也默认显示约 40 至 52px 的紧凑模块标题。`selectModuleView()` 只能对 List/Card 绕过 `EnableViewSchema`；Detail/Edit 必须继续显式启用，不能被列表 fallback 误接管。
- 存量模块没有 Hero 配置时，PC/移动端从真实 `StatisticsFields`、`DataCount/PageCount`、当前页数值求和或当前页真实状态分布生成兜底指标；当前页口径必须写进标签，严禁随机值或伪造全表汇总。
- `Layout.List.Columns[].MinWidth` 优先于普通 `diy_field.TableWidth` 和末列自适应；缺少持久宽度时按标题/地址、日期/编码、数值、状态等字段语义稳定推断。
- `diy_table.DiyConfig`、`diy_field.DiyConfig`、`sys_menu.DiyConfig` 均为废弃兼容字段；禁止向其中写入任何新功能配置。
- Text、Select、ImgUpload、Map 等数据控件继续放在 `diy-field-component`。
- EntityHero、MetricStrip、ActionGrid、ResponsiveSection 是独立展示区块，放在 `form-view-blocks`，禁止用虚拟字段或 DevComponent 模拟。
- PC 详情使用只读视图渲染器，编辑继续复用完整 `DiyForm`。未被视图区块引用的字段必须有兜底分组，不能因移动端视图精简而丢失 PC 字段。
- 小程序只执行白名单 ActionSchema，不执行任意前端 V8。复杂业务统一调用接口引擎，重要提交校验放在后端表单事件。
- 新视图缺失、禁用或解析失败时必须回退到现有模块/表单，禁止白屏。

### `diy-table.vue`

列表页/模块页容器，负责：

- 读取 `sys_menu` 得到 `SysMenuModel`。
- 读取 `diy_table` / `diy_field` 得到表结构和字段列表。
- 渲染搜索、表格、卡片、行按钮、批量按钮、页面按钮、PageTabs。
- 打开表单：通过 `refDiyTable_DiyFormDialog.Init({...})` 调用 `diy-form-full.vue`。
- 权限：`SysMenuId`、`GetCurrentUser._RoleLimits`、`Permission` 控制增删改查和动态按钮。

定制页嵌入标准列表时，优先复用 `diy-table` 的运行时 props，不要复制表格实现：

- `PropsSelectApi`、`PropsRequestParams`：覆盖列表接口并追加业务参数；禁止透传 Token/Authorization。
- `PropsVirtualFields`、`PropsSelectFields`、`PropsSearchFields`：补充接口虚拟字段并精确控制列和搜索项。
- `PropsMenuModelPatch`：仅在当前实例覆盖 `MoreBtns`、`BatchSelectMoreBtns`、`PageTabs`、显隐代码等，不写回 `sys_menu`。
- `PropsHideImportExport`、`PropsHideMoreFunctions`、`PropsHideAdminDesign`：嵌入页需要保持原业务工具边界时隐藏标准辅助工具。
- 业务动作仍由 `ParentV8` 暴露给按钮/模板 V8；`diy-table` 只负责通用渲染、权限和分页。

### `diy-form-full.vue`

- 原生表单通过可空 `diy_table.FormStyle` 使用 `Table`（默认）或 `Card`。表格式复用 `DiyForm` 的字段、权限、Tab 和缓存，只使用单套字段 DOM。查看态用只读值，复杂附件、子表和模板继续使用专用展示。保存表单属性后，作废当前会话中同表所有菜单的元数据，避免重新打开仍显示旧样式。
- 表格式在 `diy-form-table.scss` 复用平台密度字号、标签高度和表格单元格内边距。直接子表采用整行标题栏，工具栏与分页使用各自的紧凑留白。横向分组导航与 `Navigation.Mode=Tabs` 共用选中页签底色。渐变 Banner 统计采用单行布局，摘要配置决定是否占位，量测列表快照、详情和统计回填时的高度。对话框和抽屉标题栏沿用对应的弹层表面。默认 Banner 标题复用弹层记录名称，显式标题字段优先。用真实 90%/100%/110% 核对查看和编辑尺寸。
- 顶部保存/工作流主操作优先于业务按钮和 `workspace-actions` 插槽；记录选择、数量、字段搜索及按钮共用 `--mci-form-toolbar-height`。Page/Dialog/Drawer 与手机分支一起验收，不移动或删除业务 V8 保存链路。
- 标题和记录选择复用 `field-display-value.js` 的可读标题解析：配置优先后按可见字段顺序兜底，跳过媒体、数值和 Id/GUID/ULID；下拉只用真实显示值，不借用未解析保存键。无合理业务值显示友好序号，禁止截取记录 Id。
- `form-field-search.js` 提供模糊建议与定位：只展开目标 Tab/分组，先计算未访问 Tab 的运行态归属，再滚动/聚焦当前表单内字段。不得通过搜索恢复权限/V8隐藏字段；切记录、关闭后的旧定位响应作废，不修改业务值。
- 仅90/95启用额外紧凑留白，覆盖 Banner、FORM SECTION、字段间距、子表标题、折叠和 Tab；其余档位沿常规密度缩放，手机目标仍至少44px。修改运行 `form-workspace-tools.spec.mjs`、`field-display-value.spec.mjs`、`ui-density-presentation.spec.mjs`，再做真实几何与主题验收；静态回归不等于截图通过。
- TableChild 详情的菜单元数据和关联数据请求都要携带完整 `_TableChildAuth`，嵌套子表保留 `Parent` 链；后端 `FormRelatedDataService` 的父记录授权参数也必须转交。不能以隐藏子菜单普遍授予 Read 代替父模块权限、父行范围、配置绑定和子行归属校验。
- 同次打开按服务器、租户、菜单、表、完整授权上下文和打开代次合并菜单请求；初始化失败后的记录回调不重复请求/提示，但主动重试、重开和切记录仍可重试。关闭或切记录后旧响应不得覆盖新状态。
- 标准列表及已有记录的子表列表成功渲染后，`form-metadata-cache.js` 预热运行态表、完整字段和菜单。三笔子表请求均携带完整 `_TableChildAuth`。按 API、租户、会话、身份范围、语言、表、菜单和父记录授权链隔离，2 分钟、16 项和约 4 MiB 序列化文本预算共同限制容量。同一目标合并在途请求，后台最多一批三笔读取和八个等待目标，普通菜单仅保留最近一个等待目标。设计态、未保存父表、投影字段和元数据替换走原授权读取。离开列表时移除排队任务并取消无人使用的在途预热。
- 列表「查看子表」走 `OpenTableChildCell → OpenAnyTable`。Dialog/Drawer 子表弹出列表显式启用相同预热，按目标模块已有授权读取；首帧仅使用本弹出列表已显示且表单授权的安全值。普通弹窗选记录仍沿用选表流程。通过「部门信息 → 查看子表」类真实入口验收，避免仅从主表内嵌 `TableChild` 验证。
- 原生列表 `v-mci-loading:table` 复用 Element Plus 表头高度、实际列宽及现有行高。冷加载尚未生成表头或数据行时，沿用界面密度的表头、控件和单元格间距。加载结束及卸载时断开几何监听，回归应在相同视口和密度下比较骨架与真实表格。
- Dialog 定尺寸、Drawer 与从列表进入的 Page 共用本次元数据。`DiyForm` 挂载时由缓存准备正式横幅、分组、字段网格及右侧面板，详情回填复用同一套布局。`form-list-preview.js` 投影安全的普通字段值，按字段 Id、原名和可用的表标识核对唯一 `SelectFields.AsName` 后还原列表别名。子表和存在 `InFormV8` 的表单取实际展示的列表字段与表单权限的交集。编辑器、业务模板、私有文件、统计和 V8 在权威数据就绪后初始化或读取。
- 列表首屏补取搜索字段时，跳过已成功读取的表，仍补取真正缺少的跨表字段。翻页、筛选和卸载通过 `AbortSignal` 结束旧列表读取，响应提交前核对模块、父记录和请求版本。静态行按钮沿用权限判断，配置了显隐脚本的按钮继续按行提供 V8 上下文。复合列按列解析字段定义，各行复用，按行判断显示值和模板。
- 预热保存组件模块与有界元数据。弹窗和抽屉关闭时销毁表单内容、取消仍在途的详情读取。外壳随菜单保活，监听可见状态统一清理记录、字段和菜单引用，释放列表引用时保留父表格的数据。迟到的关闭或读取回调只能处理原打开代次。运行 `form-metadata-prefetch.spec.mjs`、`form-content-load.spec.mjs`、`tablechild-detail-context.spec.mjs`、`workflow-field-permissions.spec.mjs`，再在真实列表暂停详情，核对等待和回填时的 Banner、分组、字段位置与关联面板，并复测关闭、切换记录和取消。
- 关联 Counts 等真实表元数据与记录回调完成再调度；日志、评论、代码版本全部关闭时跳过。相同上下文在途读取可合并，菜单与 Counts 的错误提示按各自分支判断。修改时运行 `tests/tablechild-detail-context.spec.mjs`，并用只有父模块 Read 的真实账号验证正常详情、嵌套、重开、重试及伪造/跨父记录拒绝。
- 横幅的子表统计读取沿用当前表单的取消信号。统计元数据最多保留三份，随表单关闭或切换记录释放，缓存归属包含完整父授权链。

表单外壳，不直接渲染字段。它负责：

- Page/Dialog/Drawer 三种打开方式。
- 顶部保存、编辑、关闭、删除、`sys_menu.FormBtns` 动态按钮。
- 移动端 FAB 菜单。
- 右侧数据日志、评论、工作流面板。
- 调用内部 `DiyForm` 并接收 `CallbackSetFormData`、`CallbackSetDiyTableModel`。
- 自身根据 `SysMenuId` 拉取 `sys_menu`，再执行 `HandlerBtns/HandlerBtnsAsync` 计算 `FormBtns` 显隐。

注意：`diy-form-full.vue` 的方法大量来自 mixins：

| mixin | 职责 |
|-------|------|
| `diy-form-full-state.mixin.js` | data/computed、路由 Page 模式、mounted/activated/deactivated |
| `diy-form-full-dialog.mixin.js` | OpenDetail、Dialog/Drawer/Page 初始化、关闭和重载 |
| `diy-form-full-data.mixin.js` | 保存、删除、刷新表单/子表等数据操作 |
| `diy-form-full-workflow.mixin.js` | StartWork/SendWork 与表单提交整合 |
| `diy-form-full-mobile.mixin.js` | 移动端 FAB、手势返回、位置保存 |
| `diy-form-full-permission.mixin.js` | 权限判断 |
| `diy-form-full-cleanup.mixin.js` | 清理 watcher、全局事件、引用 |

### `diy-form.vue`

真正的字段表单，负责：

- 根据 `diy_field` 分组/Tab/布局渲染字段组件。
- 执行字段前端 V8、表单前端 V8、模板 V8。
- 维护 `FormDiyTableModel`、`OldForm`、`DiyFieldList`。
- 对外 emit `CallbackSetFormData` 和 `CallbackSetDiyTableModel` 给 `diy-form-full.vue`。

### 草稿箱的归属与异步上下文

草稿名和“查看”打开只读快照。“查看差异”可选未保存的当前表单或本人同表另一份草稿。比较双方都检查归属和会话上下文，只显示有权限的业务字段，保留零值与布尔值。预览不挂载可执行事件的业务表单，只有“加载”调用 ApplyVersionData。回归执行 Microi.Client/tests/draft-box.spec.mjs。

`diy-form-full-data.mixin.js` 负责保存、列表和加载草稿，字段快照与恢复复用 `diy-form.vue` 的 `GetDraftData/ApplyVersionData`。列表保留 `SourceTableId`、`Status=Draft`、当前用户固定审计字段 `UserId` 三项过滤；后端填写创建人，前端不传任意用户归属。应用前再次核对归属，不能仅信任列表来源。

请求代次使用可访问、有限的数值状态，不依赖未初始化的下划线属性自增。响应必须同时匹配最新请求与 API、租户、用户、表单、记录、菜单及打开代次；迟到的保存/列表响应不能写入新上下文。失败、异常和拒绝的 Promise 都应结束当前请求的 loading。测试使用真实 Vue 实例和实际子表单快照/恢复方法，覆盖缺少身份、跨上下文迟到响应及 `false/0/空字符串/数组`，不能只把 `data()` 复制到普通对象掩盖代理行为。

### 前端 V8 上下文不是固定 DTO

原生 `FormSet` 的异步上下文绑定、加载代次与回归要求见 [运行时规则](references/progressive-02-8-运行时高频坑复盘.md#原生-formset-的异步上下文绑定)。Select 在子表行或 V8 `FormSet` 后只显示保存 Id 时，先查 [已选值显示补查](references/progressive-02-8-运行时高频坑复盘.md#select-动态赋值与子表回显)，不能把 Id 改存 Label。替换原生详情使用模块 `sys_menu.DetailPageV8`；`InFormV8` 是已打开表单的初始化，不是详情打开前拦截点。

`DiyCommon.SetV8DefaultValue()` 只创建基础能力，`diy-table.vue`、`diy-form.vue`、`diy-form-full.vue` 和各 mixin 会按事件再挂载动态属性。新增 API 或修正文档时必须同时核对这些入口，不能只看一个 `V8` 对象字面量。

常见上下文差异：

| 场景 | 可靠上下文 |
|------|------------|
| 表单字段值变化 | `V8.Form`、`V8.ThisValue`、`V8.EventName='FieldValueChange'` |
| 普通 `diy-form` 字段变化 | 不保证存在 `V8.OldValue`；需要旧值时应由业务代码自己保存 |
| 列表行内编辑 | `V8.Row`、`V8.RowIndex`、`V8.ThisValue`、`V8.OldValue` |
| 表单字段键盘事件 | `V8.EventName='FieldOnKeyup'`、`V8.KeyCode` |
| 列表字段键盘事件 | `V8.EventName='TableFieldOnKeyup'`、`V8.KeyCode` |
| 字段插槽按钮 | `V8.EventName='FieldSlotButtonClick'`、`V8.Event` |
| 列表按钮/批量按钮 | `V8.Row` 或 `V8.Rows`、`V8.TableRowSelected`、`V8.SysMenuId` |

`V8.FormSet()` 在普通 `diy-form` 中可能继续触发目标字段 V8；在 `diy-table` 行/模板上下文中通常只更新当前行或模板数据。需要静默赋值时直接修改当前上下文模型，并防止字段事件递归。

标准前端 V8 会挂载 `FormEngine`、`ApiEngine`、`DataSourceEngine`、`Http`、`Base64` 等能力；虽然 `DiyCommon.ModuleEngine` 有底层实现，标准全局 V8 当前并未挂载 `V8.ModuleEngine`，文档和编辑器提示不得把它当作可用 API。

`V8.SysConfig` 是面向浏览器的脱敏公开配置投影，不得依赖其中出现数据库连接串、对象存储密钥、短信/邮件密码或其它 SaaS 私密字段。

### 框架来源标识与水印（强制）

- 微服务和定制组件的来源标识必须由 Microi.Client 宿主统一渲染，子应用不得各自实现。微服务来源入口只向当前登录用户 `Level >= 9999` 展示，普通用户、未知或非法等级、受限访问密钥会话不显示标签、关闭按钮及源码详情；不从账号名称、`_IsAdmin` 或子应用元数据推断权限。定制组件的原有来源展示保持兼容，不新增 `RenderSourceBadgeMode`、自动收起或全局关闭配置。
- `V8.OpenAppDialog` / Drawer 等标准弹层的来源标识放在标题文字之后。菜单/整页微服务在 `TagsView` 的页签标题后显示主题色图标，右键「微服务详情」使用同一图标并按所选页签读取来源。当前用户等级降低后立即隐藏入口并关闭已展开详情；业务菜单、关闭 Tab、弹层和后端源码/MCP 鉴权继续走原契约。修改时运行 `tests/microservice-source-badge-permission.spec.mjs` 与既有来源及宿主契约回归。
- 来源标识使用可点击的 `button` 语义，普通按钮为 `cursor:pointer`，可拖动菜单胶囊使用 `grab/grabbing`；拖动阈值、边界和 Tab 右键详情遵守 `microi-microservice`。点击后用可拖动、居中、亮/暗色适配的宿主 Element Plus 弹层展示（圆角遵循 ui-design，不强制大圆角） AppKey、PageKey、应用内/框架路由、版本、源码定位、运行入口、发布/挂载状态和租户坐标，并生成可复制的 MCP 修改指令；公开详情不得包含 DiyToken、访问密钥、私有配置或用户敏感字段。
- 框架水印覆盖 `100vw × 100vh` 且固定 `pointer-events:none`。开启后内容空值默认 `$SysTitle$ - $UserName$`（用户名为空回退账号）、方向默认 `DiagonalUp`、密度默认 `Comfortable`、字号空值/0 默认 14，透明度空值/0 默认 30。验收亮色、深色、弹层和键盘操作。

### 用户级界面偏好（强制）

- 启动屏 `#microi_loading` 是独立不透明遮挡层，使用 `--mci-startup-surface`，不能继承玻璃画布的透明 `--mci-bg-base`。进度未到100%、到100%但业务仍等待、明确失败时都不能透出登录或壁纸；只有真实租户、首路由与当前场景壁纸选择/预载完成后发送 `microi:app-ready`，先显示完整100%帧再退出。保留等待文案、失败原因和重试，不把这条启动边界扩散为业务骨架不透明。
- 壁纸统一复用 `utils/wallpaper-runtime.js`。登录的 `sys_config.LoginBgImgRandom` 开启时，历史 `LoginWallpaper` 不能锁死刷新随机；桌面按个人 `RandomDesktopBg` 明确0/1优先，`null/undefined/空字符串` 才继承 `sys_config.DesktopBgImgRandom`，固定图片字段与随机开关分别解析。同一document、API/租户/场景/账号/策略共用目录请求、一次随机选择及预载Promise，玻璃与WebOS不能各自重抽；刷新重新选择，手选可覆盖本document，不把临时随机结果写回个人偏好。账号/租户变化后的迟到结果失效，图片/目录失败有界回退。
- `login-branding.js` 只将无凭据、特殊端口、query及hash的 `https://static.itdos.com` 公开图片映射至同路径 `https://file.microi.net`；文件对象和JSON先解包再解析。不能全局替换任意客户HTTP地址、签名URL或相似域名，也不能把目录读取成功当作图片已可加载。
- `ImgUpload` 的主上传卡片就是原生文件选择入口，不再复制一个独立“选择图片”按钮；点击、Enter、Space保留原生filechooser，多选仍按字段配置。移动布局主卡片同样可选图库，拍照保留单独入口与后置摄像头capture；裁剪开关不得冒泡触发选图。隐藏/查看模式不残留可操作文件input，数量、公私桶、权限、裁剪和上传前后事件不变。
- WebOS 新窗口的初始高度为已扣除工具栏/Dock后的可用桌面高度88%，再走原边界限制；不是持续强制高度，也不能重置已打开窗口的拖动、缩放或最大化。Toolbar图标、时间、搜索/主题和账号共用配对的 `--webos-toolbar-text`，浅色玻璃深字、深色玻璃浅字；去除影响辨识的文字阴影和hover降透明，经典界面与非玻璃样式保持独立。
- 回归检查真实启动CSS/脚本与背景组件、随机/固定/继承/预载/迟到响应，运行 `startup-wallpaper.browser.mjs`、`wallpaper-runtime.spec.mjs` 和既有主题/登录兼容测试；上传用真实SFC与ElUpload的鼠标/键盘filechooser，WebOS覆盖两种桌面风格、亮暗玻璃及初始/还原/最大化。窄屏相机模拟不是原生硬件验收，源码测试、实际页面与渠道发布分别报告。

- 界面材质是独立维度：`ThemeMaterial=Solid/Glass/Frosted/Liquid` 分别为实色、普通玻璃、磨砂玻璃、液态玻璃，不增加第三种 `ThemeMode` 或把玻璃写成 `ThemeColor`。全局保存 `sys_config.ThemeMaterial`，个人保存同名 `sys_user` 字段；个人 `System`/空值/null 继承，系统缺省/未知为 Solid。主题设置和个人中心共用 `platform-user-update-preferences` 当前用户白名单及保存队列；登录前纯外观缓存可含材质但不含身份/权限/凭据，匿名选择只预览。恢复默认写 System，不能固化当前全局材质。
- 玻璃运行标识为根 `data-mci-material=solid/glass/frosted/liquid`，`theme-material.js` 统一解析，`theme-material.scss` 消费语义表面和前景；模糊限于壳层、导航、面板及弹层，不能每个表格单元格独立滤镜或持续液体变形。背景复用当前租户已校验壁纸目录，个人只保存目录Id；API/租户切换使旧目录响应失效。无 backdrop-filter、`prefers-reduced-transparency` 或 forced-colors 时降级实色；关闭渐变/阴影仍有效，菜单文字、表格内容、输入及焦点保持可读。iframe 通过既有主题快照接收材质，不读取父DOM或自行重建个人偏好。
- 修改全框架玻璃、浮层或加载态前，必须读取 [玻璃材质采样与清晰度](references/progressive-02-8-运行时高频坑复盘.md#玻璃材质采样与清晰度)：沿用统一采样所有者、轻内层控件与清晰前景，保留固定列、iframe 隔离、加载草稿及迟到响应边界，并完成真实背景与嵌套浮层验收。
- AI 配置材质先 `microi_get_field_list` 回读 sys_config/sys_user 实际枚举；个人使用 `microi_run_engine` 调用 `platform-user-update-preferences`，`params:{ThemeMaterial:'Frosted'}`、`confirmExecution:'platform-user-update-preferences'`，不能传目标账号/租户、CSS、透明度或URL。字段/PC版本缺失时更新责任官方应用与PC；MCP通用读字段/执行引擎已覆盖，不新增专用写设置通道。
- 菜单前景独立于按钮前景与页面显示模式。主题设置在自定义颜色旁提供 `MenuTextColor=Auto/Light/Dark`（跟随主题／浅色／深色），默认按实际菜单背景选择。普通、选中、悬停、顶部与侧边弹出菜单必须使用同一前景契约；模式切换和主题重应用保留显式选择。沿当前账号偏好队列保存到 `sys_user.MenuTextColor`，个人中心同步回显；空值继承 `sys_config.MenuTextColor`，全局缺省 Auto。重置清空个人值。旧租户仅使用身份隔离的设备回退，禁止新增全局 localStorage 偏好。密度仅保留现有“小／标准／大”滑杆，不再增加同步的预设按钮组。修改时执行 `menu-text-color.spec.mjs`、偏好接口白名单与真实浏览器刷新恢复回归。

右上角主题设置的边角风格默认圆角；已安装 `sys_user.CornerStyle` 时从账号偏好恢复，旧租户才使用浏览器本地兼容值。根元素 `data-mci-corner-style` 控制全局角半径，覆盖动态挂载的 Element Plus 弹层。顶栏入口统一使用 40px 触控区域和 20px 图标，AI 入口使用图标组件，不使用图片。模块 `HideTableBanner`、`HideFormBanner` 只在值明确为 `1/true` 时隐藏对应 Banner，并跳过其专属统计请求；未安装开关字段的旧菜单继续显示。

- 边角风格先读取当前用户 `CornerStyle`：`round/square` 显式覆盖；空值或 `System` 继承租户 `sys_config.CornerStyle`，租户空值默认为圆角。不得把空个人值提前归一为 `round`，否则会阻断租户直角设置。
- 桌面经典布局使用 `NavigationLayout=Side/Top/TopSide`，个人空值或 `System` 继承租户，租户空值为 TopSide；`MenuChildExpandMode` 全局空值为 Right。`TopSide` 将一级放顶部，当前一级的二级及更深菜单复用原侧栏；仅此模式按已授权路由递归过滤隐藏项，可访问叶子为0或1时整块隐藏侧栏并释放内容宽度，切换到多于1项时恢复；单目录有多个可达叶子仍保留侧栏，自动显隐不改个人折叠偏好。侧栏仍支持收起及 `MenuChildExpandMode=System/Down/Right`，收起后的叶菜单使用既有向右弹出面板显示真实名称，保留多级分支、键盘焦点与Escape，不重复叠加Tooltip。顶部导航复用当前权限路由、角标与外链，空间不足收纳到更多菜单；移动端仍采用底部导航。当前路由与一级归属由 `hybrid-navigation.js` 统一投影，禁止修改共享权限树。
- 侧栏与账号、角色、部门的组织树共用 `MciResizablePane`：右边缘拖拽、可访问分隔条、方向键/Shift/Home/End 和收起按钮必须同样可用。`sys_user.SidebarWidth/RoleTreeWidth` 为 nullable 整数像素（160–600），`SidebarCollapsed/RoleTreeCollapsed` 为 nullable 0/1；使用当前账号的 Managed 偏好白名单保存。拖拽中仅预览，松开提交，取消或卸载释放指针。视口夹紧保留主内容宽度，不能把夹紧值覆盖长期偏好；窄屏禁拖，旧租户仅用账号/租户/API 隔离的设备回退。侧栏空宽度沿用 `sys_config.MenuWidth` 后回退240px，组织树默认240px。
- 顶部主导航与工作区 Tabs 是不同层级：`Top/TopSide` 的当前一级使用独立短底线，hover/focus 前景显式跟随可读主题，禁止继承 Element 的低对比品牌色。长弹出菜单使用独立主题表面、无异色顶边和内部滚动，嵌套层仍 Teleport；顶部菜单标题与品牌不显示 title/alt/Tooltip 类提示浮层，保留完整 aria-label 无障碍名称；顶栏整条背景色带须贴合视口或所属壳层左右边界，不能把内部 padding 当成全宽验收，内容区留白独立处理。窄视口“更多”菜单也遵守同一契约。
- 顶部导航整行（含功能图标和账号姓名）使用主题运行时的 `--sidebar-*` 可读表面与前景；主题面板和业务弹层保留自身语义表面。主题入口为齿轮，界面密度在同一主题面板调整，已安装 `sys_user.UiDensityScale` 时保存当前账号、个人空值继承 `sys_config.UiDensityScale`，旧租户才使用按租户/账号隔离的设备回退；AI 入口使用圆圈内 AI 字母 SVG，不能回退魔法棒或图片。
- 头像菜单【修改密码】使用标准 `DiyCustomDialog + MicroAppDialog` 打开现有平台服务 `/personal-settings`，仅传 `Data.Action=ChangePassword` 选择密码展示模式；不能用宿主输入决定目标账号/租户，不新建密码旁路。当前密码校验、Passkey/TOTP/严格人脸一次性票据与提交继续复用个人中心，成功或卸载清除密码输入。定向回归使用 `hybrid-navigation.spec.mjs`、`password-dialog.spec.mjs` 和个人偏好资源测试。
- 桌面壳层使用视口高度与可收缩的 flex 内容区，只有路由内容滚动，导航和 Tab 不随页面滚动；移动端仍保留文档滚动。用户入口含头像与姓名，不能使用纯图标的固定 flex 宽度；异步图表须在真实 DOM 挂载后观察尺寸变化，避免侧边/顶部导航切换后撑破卡片。
- 主题色、浅色/深色、菜单子级展开方式等需要“换设备仍生效”的选择必须保存到当前 DiyToken 用户的 `sys_user` 白名单字段；`localStorage` 只作为未安装新字段租户和匿名启动阶段的兼容回退，不能作为跨设备事实源。
- 已安装用户偏好字段时优先级固定为“当前用户显式值 → 租户 `sys_config` → 平台安全默认”；个人菜单值 `System` 表示继承租户配置。不得让上一位用户的浏览器本地主题覆盖下一位已登录用户。
- 登录页与登录后共用主题设置组件；登录页使用居中弹层且禁止调用个人保存队列。壁纸使用当前租户目录缩略图，登录后仅保存 `sys_user.LoginWallpaper` 中的目录 Id，不能持久化任意外部 URL；空值恢复默认行为，字段由系统账号及 SaaS 基础包交付。
- 登录前可展示当前设备最后一次成功登录用户的纯外观缓存，按规范化 API 地址与租户隔离，并按“缓存中的显式外观项 → 当前全局配置 → 平台默认”逐项合并；只在真实登录成功或当前用户偏好确认后更新。缓存白名单不得包含 Token、账号资料、角色和权限；损坏、未知项及跨租户缓存忽略，不新增匿名按账号查询个人设置的接口。登录页预览不改这份已确认缓存；登录成功后以当前用户服务器偏好为准，不能把旧缓存写入另一账号。
- 主题面板的主题色、亮暗模式、边角、导航、菜单展开、密度、三个装饰开关及登录风格均有同名系统全局默认，不新建重复字段。`framework-appearance.js` 统一应用运行状态；渲染继承值不能写成个人选择。`UiDensityScale` 安全范围为 90~110、步长 5，覆盖表单标签/普通控件、系统设置表单、侧栏、表格、Tab 与 Teleport 弹层；富文本、代码、地图和子表保持内容高度，触屏最小目标仍为 44px。
- 密度覆盖不能只改字号和单元格 padding：父菜单底圈、图标、菜单行间距、普通表格 `.cell` 的历史38/40px行高、模块/表单 Banner、表单顶部工具栏与折叠分组标头都必须采用同一密度 token，同步缩放字号、图标、padding和最小高度。90/95小档桌面顶栏及侧栏/固定头/主内容偏移共用 `--mci-ui-topbar-height:44px`，标准/大档保持50px；表单标题与Banner压缩重复留白，保留保存/更多/搜索并按内容容器自然换行，移动触控目标仍至少44px。多行内容保持自然高度，不能设置固定行高裁切。直角样式需按真实选择器优先级覆盖 `.el-message-box.mci-unified-message-box` 等双class的 important 壳，并验退出确认 Teleport 首帧。表格列宽拖动热区与可见分隔线分开，不能叠加两条边框造成2px视觉；验证拖拽保存仍可用。
- 【恢复默认】沿原保存队列把 `ThemeMode/ThemeColor/LoginWallpaper` 清空、`ThemeMaterial/CornerStyle/NavigationLayout/MenuChildExpandMode/LoginStyle` 写 `System`、`UiDensityScale/DisableGradient/DisableShadow/DisableButtonIcon` 写 `null`，只作用当前用户。同时清旧设备回退与本身份缓存；不能修改 `sys_config` 或把平台默认值写成个人覆盖。开关 `0` 与 `null` 语义不同：`0` 可覆盖全局 `1`，`null` 继承全局。
- `DisableGradient/DisableShadow/DisableButtonIcon` 同时支持个人与租户默认，根标识分别为 `data-mci-disable-gradient/shadow/button-icon`。去装饰仍保留按钮/输入边界、键盘焦点、加载指示与纯图标操作；登录方式图标、说明文字与按钮前景按所在真实表面配对，不能被全局渐变关闭规则改为白底白字。登录样式 `LoginStyle=Original/Minimal/Split/Console` 复用一套业务 mixin 与表单，不复制验证码、SSO、强认证、协议及回跳逻辑；匿名阶段只使用已确认的纯外观缓存、当前租户默认或当前匿名预览，不发起个人设置读取/写入。
- `sys_config.HideFrameworkFunctions` 只控制顶栏入口，固定 Key 为 `Chat/BackgroundTasks/Search/Language/Theme/AI/Bluetooth/SystemStyle/FullScreen`，账号头像姓名始终保留。它与控制移动端等范围的原 AI 禁用开关独立，也不能代替功能权限。所有入口提供 `data-framework-function` 便于验收，未知 Key 忽略。
- 新增全局开关 CSS 必须检查编译后选择器；scoped 中 `:global(html[attr]) .child` 会丢失后代范围，禁止用它隐藏装饰。使用独立非 scoped 且有完整登录/框架作用域的样式，或将完整选择器放进 `:global(...)`；必须断言开启全部开关时根 html、body、框架与弹层仍可见。
- 自助保存优先使用官方 `Managed` 接口引擎，由 `V8.CurrentUser.Id` 与 `V8.OsClient` 推导用户和租户，并在服务端构造固定白名单更新对象；接口参数禁止决定目标 Id/OsClient，也禁止写入 Account、Phone、Tenant、Dept、Role、Level、State、Pwd、认证因子和登录审计字段。只有缺少可复用可信原子能力时才新增 C# DTO/端点。保存成功后调用 `V8.Method.RefreshLoginUser` 刷新登录缓存，并让微服务宿主重新同步 `CurrentUser`。
- 右上角即时切换可以乐观应用并短防抖保存；远端保存失败时保留当前设备效果并明确提示。个人中心和右上角必须调用同一个应用包交付的白名单接口引擎（当前为 `platform-user-update-preferences`），不能分别形成两套字段、枚举或优先级。
- 导航切入或退出 `TopSide` 会重建顶栏组件；卸载前必须发送尚未保存的偏好，在途请求与后续选择共用按 store、API 地址、租户、账号和登录会话隔离的运行时队列。新顶栏继承失败状态和重试数据，旧响应不能覆盖更新的选择或跨账号合并队列；标准续签保留 `MicroiSessionId` 时也保留最终待保存选择，计算属性显式依赖 Pinia.Token。JWT 解码仅用于本地队列归属，服务端仍通过标准 DiyToken 验证授权；不得将会话凭据写入偏好存储、日志或响应。使用真实 Vue computed 和组件生命周期回归 `theme-select-autosave-lifecycle.spec.mjs` 验证卸载、在途合并、失败重试、续签及账号/租户/会话切换。
- 主题回归同时执行 `framework-appearance.spec.mjs`、`ui-density-runtime.spec.mjs` 与 `theme-select-autosave-lifecycle.spec.mjs`；真实浏览器默认使用一个常规桌面 CSS 视口（优先用户实际视口，否则 1920×1080），验证系统设置与左菜单在 90/110 两档的尺寸变化、全局/个人继承与恢复、全部顶栏隐藏后账号仍在，以及装饰关闭后的亮暗和焦点可见性。只有用户明确要求或缺陷涉及超宽屏时才追加 4K，不把截图文件像素尺寸当作浏览器 CSS 视口。
- 个人和全局 `UiDensityScale` 都缺省/空值时使用小档90，显式100继续保持标准，不能为改默认覆盖已有用户/租户值。主题面板的系统设置导航只向已登录 `Level>=9999` 显示，点击时再次检查且不代替系统设置后端鉴权。表头压缩只减少文字/图标保留区，不改列宽或拖动热区；行操作hover不得上移到单元格裁剪边界之外。回归运行 `framework-ui-settings-entry.spec.mjs` 和 `framework-ui-followups.e2e.spec.mjs`，玻璃Loading需同时检查指令、微服务、模块祖先与真实截图透底，Solid搜索要验实际 `.el-select__input` 的成对前景。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=microi-client-frontend-003 sha256=301f766dc1ab1c6b021aa861a76b44844905d432393ab407472f58f00d6283cd -->
## 4. 工作流与表单提交

工作流相关文件：

| 文件 | 说明 |
|------|------|
| `form-right-panel.vue` | 右侧 Tab 容器，展示日志/评论/工作流 |
| `workflow/wf-work-handler.vue` | StartWork/SendWork UI 与提交参数构建 |
| `mixins/diy-form-full-workflow.mixin.js` | 把工作流提交接到 `diy-form-full` 的保存链路 |
| `diy-components/diy-workflow-line-condition.vue` | 条件路线图形配置与 V8 marker 生成 |

关键规则：

- 首次发起流程时，前端可能已经生成 `Id`，但业务表还没有行；必须走 `Add` 或传 `_NoLineForAdd=true`。
- `StartWorkWithForm` 用于“保存表单 + 发起流程”原子化提交。
- 工作流路线标题是拓扑关系 `{起点节点} 到 {终点节点}`，条件名称不能覆盖 `wf_line.LineName`。
- 条件 V8 推荐设置 `V8.NextNodeId`，兼容 `V8.LineValue`。

---

<!-- /microi-progressive:chunk -->

## 详细参考路由（渐进披露）

仅在当前任务涉及对应主题时读取；下列文件合计保留了原 SKILL.md 的全部详细知识。

- [references/progressive-01-3-动态按钮系统.md](references/progressive-01-3-动态按钮系统.md)：3. 动态按钮系统；5. 路由与打开方式；6. 修改前必查清单
- [references/progressive-02-8-运行时高频坑复盘.md](references/progressive-02-8-运行时高频坑复盘.md)：8. 运行时高频坑复盘；7.1 登录验证码与 Sys_Config；Microi 前端 SDK 约束
- [references/progressive-03-vue3-前端微服务宿主规则.md](references/progressive-03-vue3-前端微服务宿主规则.md)：Vue3 前端微服务宿主规则；在线 AI 应用与微服务页面协作；浏览器访问密钥路由
- [references/progressive-04-前端接口与缓存恢复.md](references/progressive-04-前端接口与缓存恢复.md)：运行目标、菜单微服务缓存与恢复
<!-- microi-progressive:end -->
