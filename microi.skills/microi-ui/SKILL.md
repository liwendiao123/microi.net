---
name: microi-ui
description: 用于构建或编写 Microi.UI / MCI-UI 文档，覆盖 Vue 3 网站、响应式站点、uni-app 移动端、主题色板、形态模式、高品质移动端界面、骨架屏、安全区、动效和 Microi 品牌前端组件。
---

> **Microi吾码基础规范（强制）：** 任何 AI 模型与宿主每次新建或接续吾码任务，先完整读取 `../workspace-conventions/SKILL.md`，必须执行版本播报、`@microi.net/cli` 后台自动升级、Skills/MCP 同步和进度播报。安装与诊断读取 `../microi-codex-installer/SKILL.md`；更新失败延后重试，不阻断当前工作。

# Microi.UI / MCI-UI

Microi.UI 是 Microi 产品共享前端设计系统。Vue 3 网站、响应式站点、H5 和 uni-app 移动端项目都应使用它。PC 后台页面仍可使用 Element Plus，但视觉变量、加载状态、空状态、动效和品牌色应与 `--mci-*` 变量保持一致。

当用户要求制作 Microi 移动端应用、H5、小程序、客户门户、员工端、会员中心、官网、产品站、活动页、仪表盘或报告页，且没有指定其它设计系统时，默认使用 Microi.UI。

这是自动规则。不要等用户明确说“遵循 `microi.skills/microi-ui/SKILL.md`”。只要仓库、需求、文件路径或项目上下文属于 Microi 生态，且工作涉及前端界面、网站界面、H5、uni-app、小程序、客户/员工/会员页面、报告、仪表盘或视觉打磨，就默认读取并应用本 skill。

<!-- microi-progressive:begin -->
<!-- microi-progressive:chunk id=microi-ui-000 sha256=153aacbe19b327fc4b6ee1f10ba8ad5f1da9b215db5b215a8569e32e63c5535d -->
## 核心承诺

Microi.UI 不只是组件集合，它是 AI 构建软件的视觉交付标准：

- 标准后台表单和高频数据区默认紧凑适度；定制微服务、移动产品、门户和内容页先确定自己的构图与视觉性格，不能把后台 token 的示例值当全产品上限。用户明确要求个性化时，主动形成有业务依据的排版、媒体、形状和空间关系；避免重复标题、同权统计卡与无意义装饰，也避免全站只有换色白卡。
- 清爽不等于大面积空白或固定白底；页面必须在信息密度与可扫读性之间取得平衡，核心任务和主要操作应在首屏内清楚可见。管理/分析/监控页先读取 [数据工作台密度规范](../ui-design/references/data-workspace-density.md)，按宿主可用内容区满宽、容器断点和实际字号/几何验收，不把移动 premium 或营销 Hero 作为后台默认。
- 新建或重设计数据看板时，按 [紧凑看板设计与渐进加载](../ui-design/references/compact-dashboard-design.md) 组合 `MciMetricCard`、`MciFilterBar`、`MciSkeleton` 与 `MciDataState`，统一卡片外壳和占位几何。已有数据的刷新、局部错误和快照过期需要独立状态，保留同一授权范围内可读的内容。
- 每个组件和页面都必须消费语义 token，适配任意租户主题色，并同时支持亮色、暗色模式；禁止把某一种主色、白色表面或深色背景写成唯一正确外观。
- 新增视觉验收至少覆盖一个浅色主题、一个暗色主题和一个非默认租户主题色，并检查文字、边界、状态色及焦点态的可读性。
- 每个首屏都必须有明确视觉锚点。
- 每个页面都必须使用有品牌意识的色彩和组件层级。
- 每个重要操作都必须明显、美观且容易触达。
- 每个列表、详情、表单都应基于可复用场景模式构建，而不是复制一次性 CSS。
- 每个移动端页面都必须处理安全区、加载状态、按下反馈和底部操作。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=microi-ui-001 sha256=881ad77d07f02a6887d3814d3489c88ec313765bc1f2be7beb0877febe18180d -->
## 内置设计模式

支付页面遵守[产品流程配方](../ui-design/references/product-flow-recipes.md#结算与支付)：未知结果保留原单核实；秘密只在内存输入、不回填，二维码本地生成；宿主隐藏和卸载停止轮询。

当需求只说“主流、高级、好看”时，先为页面确定一种主模式，再开始选组件和写样式：

| 主模式 | 首要目标 | 推荐组合 |
| --- | --- | --- |
| 品牌叙事 | 用单一观点和章节节奏建立记忆 | `MciPage + MciSection + MciButton` |
| 真实产品流程 | 让登录、创建、支付、权限、设置等任务完整可恢复 | `MciFormField + MciButton + MciDataState` |
| 趋势构图 | 用编辑式留白、字号和不对称栅格建立视觉张力 | `MciSection + MciCard + 项目级 mci-*` |
| 沉浸互动 | 用产品对象、Canvas/WebGL 或空间层次辅助理解 | `MciPage + MciHeroPanel + 静态降级资源` |
| 动态首屏 | 用 0—1200ms 时间线组织标题、说明和主操作 | `MciHeroPanel + MciButton + reduced-motion` |
| 数据工作台 | 优先异常、趋势、明细和筛选回显 | `MciMetricCard + MciFilterBar + MciDataState` |

- 一页只能有一个主模式，辅助能力最多两项；禁止把六种风格堆成拼盘。
- 整站或显著重设计先读取 [项目设计签名与场景配方](../ui-design/references/design-pattern-library.md#项目设计签名与场景配方)。主模式只决定任务优先级，不要求所有页面套同一骨架；首页、资产、目录、表单与 PC 工作台共享语义 token，同时各自组织主要对象和动作。
- 先完成默认、加载、空、错误、禁用、权限、成功状态，再增加装饰和动效。
- 涉及完整产品设计时，读取 [设计模式库](../ui-design/references/design-pattern-library.md)；涉及登录、订阅、支付、权限、搜索和设置时读取 [产品流程配方](../ui-design/references/product-flow-recipes.md)；涉及动效、Canvas/WebGL、图片或视频时读取 [动效与媒体规范](../ui-design/references/motion-and-media.md)。
- 整站或长期维护项目必须在项目根目录维护 `MCI-DESIGN.md`，按 [设计契约规范](../ui-design/references/mci-design-contract.md) 描述 token、组件状态、动效、响应式和降级策略；可复制 [契约模板](../ui-design/assets/templates/MCI-DESIGN.md)。
- 设计契约必须同时包含“精确值”和“设计理由”：机器块保存语义 token、`{路径}` 引用与组件状态，说明章节保存用户任务、主情绪、具体视觉隐喻、选择理由和明确禁区。实现前先读理由，不能只读取色值。
- 契约固定核心章节顺序，检查重复/近似章节、错误类型、缺失/循环引用、主色与对比度、孤立 token、透明表面底色、状态覆盖和有意省略；契约差异与页面差异必须一起评审。
- [原创模式案例](../ui-design/assets/pattern-showcase/index.html) 只用于理解结构、状态和视觉差异，业务项目应替换为自己的信息架构和合法资产。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=microi-ui-002 sha256=37946ecc4b9c4cdca0be4279d6538070cbc9126d9d17305aaaddb0f0806d2fdc -->
## 源码结构

- `Microi.UI/src/theme/tokens.css`：设计变量、色板、圆角、阴影、动效、移动端场景变量。
- `Microi.UI/src/theme/index.css`：基础类、页面壳、移动端高品质基础能力、骨架屏、动效、底部导航、富内容卡片、面板、表单选项。
- `Microi.UI/src/theme/runtime.js`：`initMciDesign`、`applyMciDesign`、`getMciDesign`、`toggleMciTheme`、`setMciTheme`、`setMciPalette`、`setMciShape`、`setMciMotion`。
- `Microi.UI/src/web`：Vue 3 Web 组件。
- `Microi.UI/src/uniapp`：uni-app Vue 3 组件。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=microi-ui-003 sha256=102a394c92631d141e4d3eebcaa1994fc6afca07f7f8d5fb65e59fb2c4ccd63c -->
## 默认要求

- **禁止弧形包边**：Tab、卡片、导航、提示条不使用随容器圆角弯曲的强调色侧边框。默认无侧框；需要选中侧标时使用独立的直竖线，与上下边缘留白，不能沿圆角包住上下边缘。中性容器边框与直线端点小圆角不受影响；完整规则见 `../ui-design/SKILL.md`。
- 圆角项上的彩色单侧 `inset box-shadow` 也属于禁止的包边，不能作为 `border-left` 的替代。纵向导航侧标用独立短直线；移动端改为横向导航时隐藏侧标。验收须放大查看侧栏与提示条的上下角，并回归菜单切换，具体 CSS 反例与验收见 `../ui-design/SKILL.md`。
- Web `MciModal` 默认将焦点移入弹窗、约束 Tab、支持 Esc、关闭恢复原焦点并隔离背后页面；多层弹窗只允许最上层交互。桌面标题栏默认可拖动且不能拖出视口，使用 `draggable=false` 可关闭；`closeOnEscape=false` 只用于确需保持的受控状态，必须保留明确关闭路径。
- 表单提交按钮使用 `MciButton type="submit"`（可配原生 `form` 属性）；`MciFormField required` 必须真实触发原生必填验证。自定义 `select`/控件插槽需提供与可见标签一致的 `aria-label` 或 `aria-labelledby`，不能将全部选项文字混入控件名称。
- 链接、描边按钮和强调文字使用 `--mci-text-link`；品牌填充使用 `--mci-color-primary` 与 `--mci-text-on-primary`。暗色卡片必须使用暗色语义渐变，逐配色核对背景与文字的组合；普通文字和按钮文字对比度至少 4.5:1。

- 应用启动时调用 `initMciDesign()`，或提供等效的项目级主题服务。
- 支持 `theme: light | dark`、`palette: black | white | red | orange | yellow | green | cyan | blue | purple`、`shape: rounded | flat`、`motion: full | reduced`。
- Microi.UI 页面或嵌入式界面区域使用 `.mci-page` 或 `[data-mci-ui-root]` 包裹。
- 使用 `MciPage` 或满足同一主题/宿主契约的项目级页面壳。移动端客户/员工/会员页面只有适合其任务或用户明确选择时才使用 `premium`，名称不代表默认大字、大圆角或大间距；PC 数据工作台使用紧凑操作模式，不继承 premium 的大标题、装饰和留白。
- 业务页面不要硬编码颜色、阴影、圆角、渐变或安全区间距。使用 `--mci-*` 变量或 `mci-*` 类。
- 只允许使用 `mci-` 前缀的公开共享类。不要引入外部 UI 库名称、复制来的类名，或 `.card`、`.list`、`button {}` 这类泛化全局选择器。
- 如果某个界面模式出现在两个及以上页面中，要抽取成 Microi.UI 组件或项目级 `mci-*` 封装。
- 动态页面首次加载必须显示骨架屏，不能只有 spinner，也不能过早显示空状态。
- 醒目按钮必须使用图标加文字，flex 居中，固定高度，具备加载态和按下反馈。
- `open-type="getPhoneNumber"` 这类小程序原生按钮必须样式化为 Microi 主按钮，并移除默认边框。
- API 请求头必须把 `OsClient` 作为单一运行期值传递，例如 `demo`，不得出现 `demo, demo` 这类重复值。
- `MciPage` 必须统一注入运行时安全区变量。微信小程序不能只使用 CSS `env()`；自定义导航页还必须读取胶囊矩形并为 `.mci-topbar` 预留右侧空间。
- 页面安全区验收以 `pages.json` 全路由为清单，至少覆盖 iPhone、Android 和微信开发者工具；首页、详情、表单、底部弹层及 fixed 操作栏必须全部通过。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=microi-ui-004 sha256=92500b7710eb613a684278b64b78aed40bca612e1308668ef3b7dac14d7da83a -->
## 组件选择

- `MciPage`：页面壳、安全区与模式边界；数据工作台保留满宽和紧凑密度，移动展示模式按任务启用背景/动效。
- `MciHeroPanel`：带品牌感的首屏/状态面板。
- `MciBottomNav`：自定义底部导航，支持图标、角标、激活态和可选凸起中间项。
- `MciButton`：主按钮、朴素按钮、金色按钮、冷色按钮、幽灵按钮。
- `MciCard`：通用内容容器。
- `MciCell`：设置、菜单、列表行。
- `MciSection`：主要分区。
- `MciTabs`：分段导航和内容切换。
- `MciMetricCard` / `MciAssetCard`：数字、资产、汇总。
- `MciOrderCard`：订单、工单、任务、维修申请。
- `MciActionBar`：安全区底部操作。
- `MciAvatar`：会员、客户、员工身份。
- `MciProductCard`：商品/内容网格。
- `MciFormField`：表单和数据录入。
- `MciFilterBar`：列表搜索/筛选区域。
- `MciModal`：弹窗和确认。
- `MciUploader`：图片/文件上传。
- `MciTimeline`：服务记录、维修进度、审批记录。
- `MciSteps`：流程和状态阶段。
- `MciSkeleton`：加载占位。
- `MciDataState`：空、错、成功状态。
- `MciRichText`：报告、文章、说明。

### 后台数据卡片

- 卡片模式按“身份 → 标题/状态 → 关键字段 → 时间/标签 → 操作”组织；无真实图片时使用 40—44px 紧凑标记，不使用大面积装饰字母占位。
- 手机办公和管理页先读取 `../ui-design/references/data-workspace-density.md` 的移动办公列表规则：保留用户要求的独立紧凑卡片，让真实关键值可解释、内容起点对齐，页面级操作不遮挡记录。选择、详情与更多保持独立44px命中区；长内容、权限和业务动作不能为视觉效果省略。消费小程序仍按其产品目的设计。
- 办公列表的主新增保持可见，筛选及收缩用可理解的文字说明；可见表面紧凑与触控范围分开处理。全屏表单同时清除外壳和标题栏圆角；表单主题色圆形操作入口可保留有限动效，不与列表停靠入口机械统一。具体尺寸与验收仍由上述密度参考维护。
- 无显式列数时桌面默认四列，显式业务列数优先；平板降为两至三列，移动单列。标题最多两行，数据卡不做营销海报式大图和多重炫光。
- 操作区只突出一个主动作，一至两个次动作，其余进入“更多”；危险动作降权，移动触控高度不小于 44px。
- 可点击整卡必须有 hover/focus/pressed、键盘 Enter/Space、可见焦点与内部控件事件隔离；骨架屏和最终卡片结构等高。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=microi-ui-005 sha256=c1deb31ae6e9e5d71b61f0273290df452c1195f0e7c7432a42a8c7597b843e6e -->
## 高品质移动端视觉标准

移动端应用必须像经过打磨的产品，而不是把后台表单硬塞进手机视口。

整站设计、重设计及用户反馈复测前，必读 [移动产品设计语言与可执行视觉门禁](../ui-design/references/mobile-product-language.md)。先把参考中的排版、主体比例、色块用途和任务顺序转译为当前产品的原创设计签名，再确定共享组件和动效；“默认紧凑”不能否定用户明确要求的表现性方向。Tab、图标与排序控件须量测真实中心线、间距和触控框，桌面独立与原菜单的手机预览必须同视口对比；无报错或几何正确不代表视觉已经出众。原创可交互场景见 [模式实验室](../ui-design/assets/pattern-showcase/index.html#expressive)。

写页面局部 CSS 前，优先使用这些基础能力：

- `.mci-page--mobile-premium`
- `.mci-mobile-hero`
- `.mci-mobile-panel`
- `.mci-mobile-bubble-grid`
- `.mci-mobile-stat-grid`
- `.mci-mobile-titlebar`
- `.mci-mobile-chip-row`
- `.mci-mobile-bottom-nav`
- `.mci-mobile-rich-card`
- `.mci-mobile-meta-grid`
- `.mci-mobile-option-grid`
- `.mci-mobile-photo-grid`
- `.mci-mobile-sheet`
- `.mci-mobile-chart-card`
- `.mci-mobile-kpi-strip`
- `.mci-mobile-empty-result`

### 首屏规则

首屏必须展示以下任一视觉锚点：

- 带品牌感的首屏面板和 CTA
- 身份/会员头部
- 工作台状态卡
- 报告/状态总览
- 搜索加分类面板
- 图片主导的内容首屏
- KPI 仪表盘摘要

消费展示类页面按任务建立视觉锚点；高频办公或管理列表可以直接用紧凑标题、筛选和真实记录，
不为满足视觉模板强加 Hero、图片或无业务价值的指标。

### 层次规则

内容型或消费型移动页面可按任务选择以下层次；办公和管理页优先把可操作数据放进首屏：

1. 氛围背景或首屏
2. 悬浮快捷操作或统计面板
3. 带操作的标题栏
4. 富业务卡片
5. 底部导航或固定操作栏

避免无信息差别的装饰卡；同类业务记录允许以统一卡片几何对齐，保证连续扫读。

### 图标规则

底部导航、首页快捷操作、个人中心快捷项、九宫格操作、悬浮操作、空状态操作、设置/信息行、主题选项和主按钮必须使用可识别图标。`租`、`版`、`客`、`我` 这类单个汉字是占位，不是图标。

彩色圆形、胶囊或浮动快捷入口必须把“圆底色”和“图标色”作为一组主题 token 处理。红、绿、蓝、灰等深色底必须使用白色或高对比浅色图标；黄色、白色、浅灰底必须使用深色图标。主题覆盖不能只改背景不改 `color`，尤其要覆盖 `.mci-bubble:nth-child(n)`、`.entry:nth-child(n)` 这类更高优先级规则。

主题图标色覆盖必须有足够 CSS 优先级，并检查构建产物。若压缩器把同值 `color` 合并/移除，导致旧主题色胜出，可以对图标对比度兜底规则使用 `!important`，但不要把它扩散到普通布局样式。

### 动效规则

使用克制动效：页面入场、卡片错落出现、点击反馈、骨架屏流光、可选首屏闲置动效/高光。动效不能导致布局位移、文字裁切或操作干扰。尊重 `motion: reduced`。

<!-- /microi-progressive:chunk -->
## 详细参考路由（渐进披露）

仅在当前任务涉及对应主题时读取；下列文件合计保留了原 SKILL.md 的全部详细知识。

- [references/progressive-01-移动端场景蓝图.md](references/progressive-01-移动端场景蓝图.md)：移动端场景蓝图；网站/PC 站标准；后台菜单配套；AI 实施清单；禁止输出
<!-- microi-progressive:end -->

## 媒体比例与手机交付门禁（强制）

含图片、图集、视频海报或鼠标跟随的页面，必须读取 [媒体比例、响应式与指针效果门禁](../ui-design/references/media-geometry-and-pointer.md)。图片只能等比缩放；图集的 `300% 100%` 不能充当任意宽高窗口的裁切方案。逐媒体检查人物/圆形主体与实际绘制比例，覆盖手机、平板和桌面；无横向溢出或构建通过不能替代视觉验收。鼠标跟随仅对精细指针按需运行，减少动效、隐藏、静止与卸载必须停止调度。

按钮文字、主题/图标/持续动效或作品播放器有声交互涉及重设计时，另读取 [交互控件、动效与有声媒体](../ui-design/references/controls-and-motion-research.md)。悬停静音预览与用户点击后的有声播放分别实现；按钮可读性不能依赖悬停或动画。

## MciButton 内容与状态（9.0.5）

Web内容层inline-flex双向居中、gap8/min-width0，default slot保持，装饰图标可用独立icon槽位继承前景且aria-hidden。loading原生禁用、aria-busy=true、spinner aria-hidden，不用新图标包或持续动画修可读性。默认/九色/明暗/五变体应检查default、hover、focus-visible、active的最差渐变文字≥4.5；disabled按inactive语义独立检查，不冒称全状态均达4.5。SSR/CSS计算与浏览器computed/1440+390截图分别记录，源修改不代表客户部署。
