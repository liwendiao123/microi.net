---
name: module-engine
description: Microi 模块引擎与 sys_menu 配置指南。用于创建或修改后台菜单、菜单统计角标、模块标题指标、复合列表列、移动端业务卡片、查询列、接口替换、跨端 ViewSchema、动态按钮、PageTabs、树形加表格布局和 MicroService 菜单。
---

官方系统目录（系统帐号、角色、岗位）的批量操作通过 `BatchSelectMoreBtns` 与 `platform-directory-batch-delete` 交付；不要让 AI 用通用 SQL 删除系统表或绕过可信目录接口。角色权限界面提供基础信息、MCP配置、表直连权限三个 Tab，切换必须保留未保存草稿。新应用登记界面只把名称、唯一应用 Id、版本、应用类型、分类、公开状态、预览图和介绍放在应用信息，运行状态与兼容字段放更多信息；制作应用与更新日志保留独立 Tab。微服务打开该标准表单时须继承冻结宿主菜单上下文，仍由后端校验目标表/记录权限，不能传 `_IsAdmin` 绕过。

> **Microi吾码基础规范（强制）：** 任何 AI 模型与宿主每次新建或接续吾码任务，先完整读取 `../workspace-conventions/SKILL.md`，必须执行版本播报、`@microi.net/cli` 后台自动升级、Skills/MCP 同步和进度播报。安装与诊断读取 `../microi-codex-installer/SKILL.md`；更新失败延后重试，不阻断当前工作。

# Microi 模块引擎

`V8.Method.ResolveModuleActions(menuId, moduleKey, buttonId)` 由受管接口 `platform-module-actions` 按当前会话调用，业务接口固定 `Action: 'Require'`，不可把模块或动作选择权交给客户端。

微服务菜单可以选配业务数据表。新建和升级旧页面默认核对 `permissionReview` 与实际接口。用 `microi_module_button_permissions` 预演角色的具体按钮，先核对拟变更清单，按实际授权增减并回读。勾选角色管理中的菜单读取和按钮，模块设计中保存业务显隐与数据权限。按 `v8-menu-buttons` 管理操作标识，按 `microi-microservice` 接入 SDK。使用 `microi_update_module` 增量合并时提交对应按钮数组的完整内容，回读 `DiyTableId`、`SqlWhere`、按钮 Id 与授权。禁止用固定角色、管理员等级或前端过滤承担授权。

模块引擎决定同一张表在某个菜单、角色和终端中“如何查询、展示和操作”。

列头统计直接复用已成功的列表请求和当前会话。先按当页数据展示，随后由表单引擎在同一授权范围内分组，按值稳定排序，每页 50 项并多取一条判断是否可翻页。选中值跨页保留，搜索防抖，切列及关闭时取消旧请求。自定义接口、报表、敏感字段、查询后处理或统计失败时保留当页筛选。验收时核对父子表条件、行列权限、空值与零、搜索和跨页勾选，禁止下载全表到浏览器统计。 普通 Text 控件可按权限统计 MySQL 的 TEXT、MEDIUMTEXT 等文本列。SaaS 域名列回归要覆盖 mediumtext、表头单行、重试和只支持当页的状态，密码、密钥和富文本继续禁止分组。
配置实体是 `sys_menu`，不是 `sys_module`；表结构与字段仍属于
`diy_table/diy_field`。

PC 框架读取 `SearchFieldIds` 时，缺失、空白的 `DisplayType` 和旧式纯字段 Id 都默认使用 `In`（更多搜索）；显式 `Out` 留在外部搜索区，`Hide: true` 的字段不显示。既有模块不用为此批量重写元数据。

导入、导出按钮显示条件分别使用 `sys_menu.ImportCodeShowV8`、`ExportCodeShowV8`，
与新增、编辑、删除条件一样用 `V8.Result=true/false`。通过模块设计“按钮”分组维护，
或使用 `microi_update_module`；旧后端需先升级模块引擎应用。它们只控制按钮显示，不能代替后端权限。
代码字段是否显示按钮由各字段 `Config.CodeEditor.DisplayMode` 决定，禁止按 `sys_menu` 表名强制覆盖；
未配置时默认 `Inline`，需要紧凑按钮的字段显式保存 `Dialog`。

标准后台手机列表的【模块设计 → 按钮】分别配置 `MobileRowEditPosition`、`MobileRowDeletePosition`。
选项 `Outside` 在卡片直接展示，`More` 或空值使用【更多】。`MoreBtns[].ShowRow` 同样控制自定义行按钮的位置。
更新模块引擎应用和后台前端后，通过 `microi_update_module` 保存并用 `microi_get_module` 回读。
验收覆盖角色权限、行级显隐、只读子表、编辑打开和删除确认，位置配置不能替代权限或状态校验。

管理员点击表头【保存列宽】时，按渲染优先级写回复合列 `ViewSchema` 宽度、旧查询列快照宽度或 `diy_field.TableWidth`。
模块列只改当前视图或当前查询列，采用原版本和原配置条件写入，并独立回读。表头多级分组或有关联别名时用实际点击的叶列宽度。

模块详情要由微服务接管时，配置真实入口模块的 `sys_menu.DetailPageV8`；隐藏子表模块也使用自己的该字段，不能只修改同表另一个可见菜单。`InFormV8` 在原生表单已打开后初始化字段，不能承担无闪窗的详情替换。迁移只移动 View 接管段，保留 Add/Edit 初始化、原按钮、事件、`ParentV8` 和数据权限；具体取消/异步边界见 `../v8-frontend-events/references/progressive-01-列表事件.md`。
列表与 full 入口均为“配置即替换”，`undefined/Code=1` 不继续原生；显式原生用既有 `V8.OpenForm(V8.Form, 'View')` 防递归，无 Hook 时保持原生。微服务接管后显式 `return false` 兼容旧 PC，不新增继续原生 flag。

列表【更多功能】使用与【更多搜索】一致的次级按钮样式。模块物理字段
`sys_menu.HideMoreFunctions` 对应【隐藏更多功能】，只有明确 `1/true` 隐藏当前模块入口，
缺失/空/0 保持显示；嵌入页 `PropsHideMoreFunctions=true` 同样可隐藏当前实例。
通过 `microi_update_module` 的 module 对象维护同名字段，写后回读并发布模块引擎官方应用，
不得把新配置写入废弃 `DiyConfig`。开关不删除 MoreBtns/PageBtns/FormBtns，也不能替代后端权限。

模块【替换】中的 `[日志]/[评论]/[版本]文字替换` 对应物理字段
`sys_menu.DataLogTitle/DataCommentTitle/DataVersionTitle`（varchar100/Text，普通字段不设整行宽度）。
空白恢复当前语言默认“日志/评论/版本”，桌面页面、弹窗、抽屉及移动端使用同一标题，
不改变角标、内容或权限。通过 `microi_update_module` 同名字段维护并回读；先升级模块引擎应用，
同时同步所有共享 sys_menu 的官方包 PhysicalColumns，不写入废弃 DiyConfig 或默认租户标题种子。

多选搜索必须显示可读的选项 Label；折叠时至少保留首个标签，其余可用数量和浮层呈现。
不得仅因 DOM 有文字就判定回显成功，需验证窄搜索槽位中的真实宽度、90~110 密度、选项
Key/Label 映射、清除与查询条件一致；不能为修复显示改动实际查询 Key 或业务数据源。

操作列按当前页各行真实 DOM 布局取最大宽度，自动响应密度、语言、字体、角标及按钮显隐
变化；`TableActionFixedWidth` 只作为安全最小值。首帧或隐藏时的字符估算仅为兼容兜底，
不能用固定字符系数代替已渲染宽度。验收包含最长翻译、最多/最少按钮与刷新后边界。

PC 卡片优先选择当前终端 Card 视图，没有时复用 Mobile Card；关键字段通过模块
`Layout.Card.Fields` 或旧 `MobileListFields` 配置，不在平台组件中按业务表写死。
配置前核对真实字段、权限和查询返回值；标题/状态之外应保留 2~4 个有判断价值的可读字段，
相同字段跨区域去重、空区域隐藏。底部按钮保持原配置及显隐，【更多】显示当前语言文字
与展开图标，不能只剩三点；卡片高度由内容与密度决定，不用大段留白代替缺失字段。
普通与树形列表的显式查询列均须补齐视图依赖字段，未配置/星号全列查询不能被窄化；
空白与空多选在展示态隐藏，`0/false` 保留，行内编辑空字段继续可录入。
复合列 `TrailingFields` 同样隐藏无值、空字符串及仅空白的标签；不能渲染空 tag，`0/false`
是有效值。普通列单元格使用 `diy_field.TableAlign=auto/left/center/right`；空/auto 自动按
控件语义对齐，显式复合列 `Layout.List.Columns[].Align` 独立优先。字段说明模式归属
`diy_table.FieldDescriptionMode`，不新增同义模块属性，详见 `../microi-form-engine/SKILL.md`。
验收覆盖小/标准/大密度、长文本、多个行外按钮、明暗主题与桌面/移动布局。

## 必读参考

- 字段、打开方式、查询配置、ViewSchema 和接口替换：
  `references/module-config.md`
- 动态按钮 JSON 与后台任务：`../v8-menu-buttons/SKILL.md`
- 树形+表格：`../microi-left-right-layout/SKILL.md`
- 表单控件：`../microi-form-engine/SKILL.md`
- 表单平铺、CollapseGroup 与 Tabs 决策：`../microi-form-layout/SKILL.md`
- MicroService 菜单：`../microi-microservice/SKILL.md`

## 创建/修改标准流程

### 恢复软删除菜单身份（后端9.0.1）

原菜单被误退役时使用正式 `microi_restore_module`，不重建菜单、不用临时维护引擎或任意SQL。
仅真实当前租户平台管理员可调用，访问密钥和开发角色授权均不能替代。先传
`action:Inspect,moduleId:原Id`，必要时明确 `duplicateModuleId`；检查 `CanRestore`、引用、
`ExpectedHash` 和 `RetirePermissionIds`。再用 `action:Restore,expectedHash:原摘要,
retirePermissionIds:原返回数组,confirmExecution:RESTORE_MODULE:<原Id>:<摘要>`。
摘要是按序键canonical JSON的SHA256，绑定两菜单完整行、权限和引用检查；不能只重取新摘要来重放旧意图。

原生事务只恢复原行IsDeleted，保留Id/URL/配置/原权限。可选重复菜单必须同构、无子项/JSON/
用户偏好等控制面引用，且仅关联明确的管理员Menu权限；只软退役该行及返回的权限链接，不改业务数据。
单表/控制面扫描最多20000行，未知偏好容器、路由冲突、摘要变化或读取不全均失败关闭。
范围是固定设计/导航控制面，含rpt_user_module_setting和rpt_user_setting；不会扫描或改写任意业务正文。
后端9.0.2先检查真实物理表。历史`rpt_user_setting`可为仅有元数据的个人设置虚拟投影：
仅当报告形状、两条旧接口的当前路由/启用状态和已审计源码摘要严格吻合时，才映射至已经完整扫描的
`sys_user`；报告完整定义和两接口事实同时绑定本次摘要。不执行报告/V8/外部数据源，不创建空表；
实体存在则正常扫描，未知形状、改向或缺失其它引用容器继续拒绝。返回的`VirtualReferenceMappings`
只显示虚拟名和物理背源。失败的`DiagnosticId`用于查询`MCP/ModuleRestoreFailed`安全阶段日志，
日志只含异常形状和关联号；入队不等于已持久化。不得改用SQL恢复以绕过拒绝。
丢响应先Inspect，保留同一原摘要和权限数组核对AlreadyApplied；已提交但缓存待失效时不再次改变删除位。
源码、CLI工具和后端部署分别验收；旧MCP进程没有新工具时正常更新并新建进程，不临时绕过。

1. `microi_get_db_schema` 读取真实 `diy_table`、字段、已有菜单和父菜单。
2. 绑定表的菜单使用 `microi_create_module`/Manifest，不直接写 `sys_menu`。
3. 明确 `openType`、父菜单、路由、PC/移动端显隐和角色范围。
4. 用字段名配置 `listFields/searchFields/sortFields/hiddenFields/mobileFields`；
   MCP 解析为字段 Id 和 `SelectFields/SearchFieldIds/...`。
5. 同一次创建配齐业务按钮、FormBtns、PageTabs 和批量按钮。
6. 写后回读模块，检查字段映射、按钮 JSON、路由和目标页面。

### 菜单图标必须可辨识（强制）

- 每个新建或修改的菜单都必须设置与业务相关的图标；根目录、分类及子菜单不能批量使用同一个默认图标。优先按名称和实际功能选择，例如客户用 `UserFilled`、日程用 `Calendar`、仓储用 `Box`、办公用 `OfficeBuilding`。
- 主后台侧栏读取 `sys_menu.IconClass`（CSS/组件图标），不是图片字段 `Icon`。优先填写当前前端已注册的 Element Plus 图标名；使用 FontAwesome/CSS 名称时先核对兼容映射，不能填入不存在的类名后让全部菜单回退为 `Document`。
- 先读当前运行前端实际注册的图标集合，并用真实兼容映射/组件解析验证候选。`fas fa-wand-magic-sparkles` 这类CSS语法合法但未映射的值可能全部回退成 `Document`；不能以数据库字符串不同当作图标不同。按名称、绑定页面与实际业务语义优先选择；只有没有贴切候选时，才按稳定菜单Id从未占用的真实图标集合确定性分配并保存，禁止每次渲染重新随机。
- 通过 `microi_create_module` / `microi_update_module` 或 Manifest 的模块配置写入，并把图标纳入应用包。只修改图片字段、只检查数据库字符串或只改本地 Manifest 不算完成；必须回读 `IconClass`，在真实侧栏检查图标可见且有区别。
- 创建菜单优先显式传 `iconClass`（Manifest 同名，保存为 `IconClass`）；`icon`/`Icon` 保留桌面图片地址语义。历史调用把CSS图标传入 `icon` 时仅作为兼容输入，不能因此漏写侧栏字段。未指定时生成器按业务语义或稳定名称哈希从实际注册图标中补齐，禁止统一退为 `Document`。
- 同一父菜单下图标必须可辨识且不重复：先归一旧CSS别名和实际解析组件，必要时比较最终SVG形状，避免两个不同类名实际是同一图标。空/0/零GUID等等价根节点按同一同级集合检查。优先保留已有正确且唯一的语义图标；重复时选同义替代，无贴切项才稳定分配未用图标，候选耗尽应停止报告，不能回收同一默认图标。不要求跨不同父菜单全系统唯一。
- 存量批量修复先冻结完整菜单Id/ParentId/Url/显隐/绑定和权限基线，仅通过正常 `microi_update_module({module:{Id,IconClass}})` 更改已批准的图标字段，保留独立图片 `Icon`、路由、菜单身份和角色/按钮权限。每条未知结果先按原Id回读，不换Id或盲重放；完成后独立全量回读与同级去重，最后从真实侧栏验收明暗/移动可辨识性。源码、SSR或数据库回读不能替代客户浏览器验收。

### 新模块表单打开方式（强制默认）

- AI 新建 `diy_table` / 业务模块时，`FormOpenType` 默认写 `Dialog`，`FormOpenWidth`
  默认写 `80%`；缺省值也必须按这组语义处理，不能再把所有模块统一生成为 Drawer。
- 只有表单确实非常庞大时才使用 `Drawer`：通常是 36 个以上业务字段、至少 2 个
  `TableChild`、28 个以上字段且含大型子表，或 7 个以上子表/富文本/代码编辑/上传/地图等
  重型控件。达到阈值仍应先用 `diy_table.Tabs` 与 CollapseGroup 整理信息架构。
- 用户显式指定 `Dialog/Drawer/Page` 或宽度时以用户配置为准。Drawer 是贴边直角容器；
  Dialog 使用当前宿主统一壳、可拖动、居中弹层，圆角遵循 ui-design 的紧凑适度默认，遮罩服从正向开关 `sys_config.FormMaskBlur`，缺失或 `0/false` 默认关闭毛玻璃。
7. 为管理员/目标角色分配菜单权限，并以真实登录用户验收。
   读取目标用户实际 `RoleIds` 并传精确角色 Id。不同业务角色可能具有相同的 `Level`。
   保存后用目标身份回读 `GetSysMenuStep`，核实父菜单及各子菜单都存在。

## AI 开发菜单先行与占位切换（强制）

完整系统需求分析和现状盘点结束后，先规划业务、老板经营、领导管理及统计报表的完整菜单树，
用只含父菜单、可见占位叶菜单和必要权限的独立 Manifest 执行 `plan/dryRun`，
在指定开发租户授权内先落地；不预绑定不存在的表、页面或微服务，最终资源随后分阶段生成。
详细流程与验收读取
[菜单先行与经营报表增补要求](../microi-system-delivery/references/progressive-01-标准工作流.md#菜单先行与经营报表增补要求强制)。
局部修改只处理范围内新菜单；只读任务不写入。已有已完成功能不能改回占位页。

- 父菜单为 `SecondMenu`；仅用户可见的新增业务/报表叶菜单保存独立稳定的 `Url`，使用
  `OpenType=Component`、`ComponentPath=/ai-engine/developing`、`IsMicroiService=0` 复用共享页面。
  隐藏 `TableChild` 等数据/授权载体仍使用原 `Diy`、真实表绑定及 `Display=0/AppDisplay=0`。
  当前菜单 `route.meta.Id/title` 提供页面身份与标题。不能把全部菜单的业务 URL 都设为
  共享组件路径，否则访问标签、缓存和菜单身份会混淆；不要复制一份占位 Vue 给每个菜单。
- 目标框架前端必须实际包含该组件，旧版本先按授权升级；依赖未满足时先交付菜单规划，
  记录版本限制并保留可用页面，不写不存在的组件路径，不擅自升级客户容器。占位页填满
  可用内容区，持续动画表达等待，支持明暗主题、
  窄屏及减少动态效果；没有真实任务状态时禁止伪造开发百分比、倒计时或完成量。
- 页面可运行后立即回读资源 Id，在同一 sys_menu.Id 绑定真实页面，供用户从原菜单预览；保留 Id/ParentId/Url/Sort、角色/按钮权限和关联。刷新菜单与旧占位缓存，从原入口边开发边验收，不能只开放候选 URL 而原菜单仍显示开发中。MicroService 先发布并验证运行产物，绑定仍遵守四字段完整性。
- 蓝图区分可预览/待验收与验收通过。局部缺陷继续修复；白屏、资源不可达或越权时优先恢复最近可运行且授权正确的绑定，确无可运行版本才恢复占位，不将预览可见当成交付完成。
- 用 `microi_get_module` 回读，再用真实用户逐菜单点击、切换、刷新检查标题、访问标签、
  权限与缓存；开发中或失败菜单列为未完成，不以占位页、隐藏菜单或修改状态文案冒充交付。

## 绑定表菜单不能只写两个字段

除 `Name` 和 `DiyTableId` 外，至少配置或允许平台推断：

- `TableDiyFieldIds`
- `SelectFields`
- `SearchFieldIds`
- `SortFieldIds`
- `NotShowFields`
- `StatisticsFields`
- `MobileListFields`
- `CardTitleTagFields`
- `CardBottomTagFields`
- `DefaultOrderBy`

普通状态、开关等低基数字段不能机械创建单列索引。只有真实查询、关联、唯一约束
或扫描需要的索引才进入 Manifest 并通过 MCP 创建、回读。

Manifest 中按字段名声明统计列，使用 `statFields` 或 `statisticsFieldNames`，例如
`statFields: ['Amount', 'Quantity']`；MCP 会解析目标租户的字段 Id。
`statisticsFields` / `StatisticsFields` 表示已经转换好的原生 JSON，元素为
`{ Id: '真实 diy_field.Id', Type: 'Sum' }`，不能填字段名称字符串。发布前用有记录的
实际列表检查 `DataAppend.StatisticsFields` 及页面汇总，再以无权限账号检查汇总范围；
HTTP 成功或菜单字段非空不足以证明统计有效。

## AI 模块视觉交付门禁（强制）

涉及编号、长串编码或来源/去向时，读取
[业务编号与追溯契约](../microi-form-engine/references/business-numbering.md)。
默认采用业务名称配业务编号，正常 Code 不按字段名隐藏；外部/历史编码保持来源映射，
真实追溯核对目标菜单、记录和权限，不能只给文字加蓝色。显式布局与隐藏配置先回读再合并。

对每个 `Display=1` 或 `AppDisplay=1` 且绑定业务表的 Diy 模块，AI 不能只依赖 CRUD
默认页，也不能只写 `Name/DiyTableId` 后结束。至少完成以下设计和回读：

1. 每个列表字段都给出符合内容长度的 `TableWidth`；标题/名称/地址较宽，日期/编码居中，
   金额/数量/状态较紧凑。PC 复合列必须另给合理的 `MinWidth`，不得让末列自适应覆盖它。
2. 每个模块都配置紧凑 Hero 的业务标题、简短副标题和 2~4 个动态指标。优先统计待处理、
   逾期、金额、容量、风险、完成率等当前表真正有意义的业务数据，不能全部退化为总记录数。
3. 指标只能来自 `StatisticsFields`、当前列表 `DataCount/PageCount` 或一个批量聚合接口。
   禁止随机数、伪统计、静态演示数字和没有口径的“看起来好看”数值。无法推断时允许用
   `DataCount + PageCount` 做诚实最低兜底，并在后续由业务人员补充口径。
4. 左侧菜单角标只给少量有行动含义的重要菜单，例如待办、未读、逾期、低库存；禁止每个
   菜单都加。`PageTabs` 的状态数量、`MoreBtns/PageBtns/FormBtns/BatchSelectMoreBtns/
   ExportMoreBtns` 的有用数量也应设计角标，但同页统计必须批量返回，禁止 N+1。
5. PC 至少设计一个 `Field + Lines + TrailingFields` 复合主列。已放入次要行或右侧图标/
   状态的字段必须从普通独立列去重；主字段、次要行、右侧字段及其 `RequiredFields` 都要
   进入查询结果，宽度必须足以容纳多行和尾随标签。一般情况下每个复合列最多两行，即
   一个主字段加一个 `Lines` 次要字段；可以配置多个各自两行的复合列，但不要在同一列放
   两个 `Lines` 形成三行高表格。确有特殊层级价值时才允许三行，并必须完成桌面视觉验收。
6. 移动端卡片按真实字段规划图片/头像、标题、副标题、顶部标签、状态、右侧金额、正文、
   Meta、底部区域；同一字段不得在多个区域机械重复，空区域应隐藏而不是留下占位。
7. `EnableViewSchema` 只控制 Detail/Edit 自定义表单。Hero、指标、列表密度、PC 复合列、
   移动端卡片只要有配置就始终生效；设计器必须提供独立的“自定义表单”Tab。

平台自动生成的 List/Card 配置只是防止空白界面的最低值，不能替代 AI 对业务状态、金额、
时效和操作路径的分析。显式配置优先于自动值；写后用 `microi_get_module` 回读 ViewSchema、
列宽、统计列、卡片区域和角标配置。

## 打开方式

| OpenType | 用途 |
|---|---|
| `Diy` | 标准表单引擎列表/表单 |
| `Component` | 主前端已注册 Vue 组件 |
| `Iframe` | 受控外部页面 |
| `SecondMenu` | 仅作为父菜单 |
| `Report` | 虚拟报表 |
| `MicroService` | 已发布前端微服务页面 |
| `CodeForm` | 表单设计器生成并在已发布微服务中运行的独立 Vue 3 页面；必须绑定 `DiyTableId` |
| `WorkFlow` | 审批工作流模块；必须绑定 `DiyTableId` 和已启用流程的 `FlowDesignId` |

`WorkFlow` 模块的 `DiyTableId` 必须等于 `wf_flowdesign.TableId`。完整 Manifest
可填写 `flowName` 引用同一份 `workflows` 定义，生成器保存流程后回填
`sys_menu.FlowDesignId`；引用已存在流程时填真实 `flowDesignId`。
使用 `microi_get_module` 回读 `OpenType/FlowDesignId/DiyTableId`，再从模块
实际发起并检查审批待办。流程节点人员、坐标和拓扑详见 `v8-workflow`。

`CodeForm` 复用 MicroService 宿主与菜单权限上下文。先在表单设计器生成源码，保存至 `microi-generated-forms`，构建并发布微服务；再配置 `MicroServiceKey + MicroServiceRoutePath`（以及当前租户真实的 `MicroServiceId + MicroServicePageId`），保留原表的 `DiyTableId`。Manifest 生成器可解析可移植的 Key/RoutePath；`microi_create_module` 必须传实际 Id。不能把只保存私有源码当作已发布运行产物。

Iframe 不把长期 Token、密码或连接串放 URL。第三方单点登录使用短期、一次性、
可撤销的服务端交换票据，限制 redirect/scope，并在落地后清理地址栏。

## 数据与业务逻辑

- 单表 CRUD 已由绑定表菜单提供，不额外创建重复接口引擎。
- 后端 V8 可用 `V8.ModuleEngine.GetTableData({...})`，通过
  `ModuleEngineKey` 应用模块的关联表查询配置；标准前端 V8 不挂载
  `V8.ModuleEngine`。
- 查询接口替换、导入/导出替换和跨表动作属于复杂逻辑时，使用接口引擎。
- 前端按钮只做确认、收集少量参数、调用接口和刷新；事务与最终校验在后端。
- 预计超过 2 分钟、500 条、1000 个扇出或 100 次外部调用时使用真实后台任务。
- 不复制官网旧“Redis 文本进度 + 长事务循环”导入示例作为新实现；必须有稳定
  幂等键、业务任务状态、真实 Current/Total、失败恢复和必要的 checkpoint 分片。

### 原生 SQL 身份占位符与统计安全

- 模块 SqlWhere/SqlJoin 及字段选项 SQL 中的 `$CurrentUser.Id$`、
  `$CurrentUser.RoleIds$`、`$CurrentUser.Level$` 必须使用本次可信后端授权快照。
  角色集合只包含当前有效 RoleId，不能按旧 Token、角色名称或请求中的同名属性授予权限。
  `IN ($CurrentUser.RoleIds$)` 继续支持；角色撤销后即使仍拥有同表菜单，也须验证计数与汇总不越权。
- SQL 替换使用局部克隆；部门等其它扩展保留兼容语义，不覆盖 `V8.CurrentUser`。
  HTTP JSON 不能注入授权快照或可信调用标记，父用户与当前身份不符、用户禁用均失败关闭。
- 业务品名等已有多语言字典时，通过 `SqlJoin` 关联真实字典列。使用 `'$Query.Lang$'` 选择本次请求的语言，规范成 `zh_cn`、`vi_vn` 等；请求为空或不合法时回退登录会话语言和 `zh_cn`。此占位符供展示关联使用，行范围、身份和角色继续使用可信授权快照。
  「Join 关联 SQL」对应 `SqlJoin`；「最终数据权限条件」对应 `SqlWhere`。仅存在展示关联时可留空 `SqlWhere`。复测同一料号往返切换，核对数据库原译文与列表结果。
- 用户访问密钥仍绑定有效 sys_user，沿“账号有效角色 + 密钥 scope/路由/表范围收窄”授权；
  不把访问密钥伪装成无所属账号的独立角色身份，账号不存在或停用时拒绝查询。
- Count、SUM 在逐行数据过滤之前执行，列表/计数/导出必须共享真正的查询范围；
  不能以 DataFilter 已拒绝详情为由宣称统计安全。验收包含旧 Token 撤角、角色删除、
  管理员降级但仍有菜单、不同父身份和用户对象未被修改。
- 本能力依赖对应后端二进制；应用包无需复制用户角色数据。它不改变 DbRead 或父事务的隔离语义，
  联查授权表的副本延迟与旧 RR 快照需要独立验证，不将 SQL 生成通过称为真实数据库验收。

### 菜单启动查询与字段元数据兼容

- 菜单树是登录后的启动控制面。读取 `sys_menu` 时，不能把浏览器传入的
  `_SelectFields` 直接交给依赖 `diy_field` 的通用查询投影：旧库、空库或升级后缓存
  未同步时，物理列仍存在但元数据可能不完整，查询结果会退化成只含固定字段 `Id`。
- 服务端应先在已完成登录、租户与角色菜单范围校验的可信边界读取物理菜单行，再在内存中
  按请求字段投影；构建树所需的 `Id/ParentId/Sort` 必须保留。可信标记不得由浏览器 JSON
  绑定，不能借此绕过菜单、角色或数据权限。
- 底层菜单查询失败必须原样返回失败，禁止把失败结果转换成 `Code=1` 的空菜单。回归测试至少
  覆盖“不向表单引擎下传显式投影”“字段名大小写兼容”“投影仍保留树字段”“未指定字段时
  保留物理行”。

## 跨端 ViewSchema

移动卡片人员电话组合使用独立的 `ViewSchema.MobileCard.PhoneBindings[]`，在【移动卡片】页签配置；复用详情绑定的字段和开关，不自动继承 `MobileDetail`。人员须已在卡片正文显示，电话须通过当前菜单字段权限且由当前查询实际返回；客户端按授权元数据补齐查询字段，组合成功才隐藏独立电话行。缺列、隐藏、损坏或冲突绑定回退原展示；格式化/脱敏号码优先，空值和非法号码不得拨号。通用模块列表、业务列表和售后任务专用卡片共用组合器，专用卡片只映射已有人员行。更新时保留原 ViewSchema、递增 ViewConfigVersion，PC/UniApp 源码与中文文档同步；现有 MCP 增量更新能力足够，无需新增后端接口或数据库物理列。

移动端业务详情的人员电话组合使用 `ViewSchema.MobileDetail.PhoneBindings[]`，在模块展示设计器【移动端详情】中配置 `PersonField/PhoneField/Enabled/ShowNumber/EnableDial/HidePhoneRow`。这是标准详情的显式局部展示扩展，不依赖或修改 `EnableViewSchema`，不改变已有 Detail/Edit/List/Card。通过 `microi_update_module` 合并原 JSON、递增 `ViewConfigVersion` 并回读；不得覆盖其它视图或写入废弃 DiyConfig。只有同一可见分组的两个字段都存在、电话字段在当前查询中确实返回时才合并，缺失/隐藏/重复/交叉绑定回退原行；空值和脱敏值不得拨号，也不得另取电话原文。此功能需同时更新 PC 设计器和 UniApp `pages/business/detail`，保存菜单不等于客户端已更新。

顶层 PC 数据列表默认使用紧凑的新模块标题样式；即使未启用自定义表单视图，也不能退回无标题的旧外观。无指标头部固定 `44px`、含指标头部固定 `62px`，连同间距总纵向占用约 `50px / 68px`。子表、关联表、嵌入表不重复显示，移动端由固定导航栏承载标题。`Scene=List/Card` 的个性化标题、指标、复合列和卡片配置存在时必须直接生效；`EnableViewSchema` 只控制 Detail/Edit 自定义表单视图。

标准 PC 列表依次展示模块 Banner、操作与搜索、PageTabs、数据列表。通过【模块设计 → 按钮 → 页面多Tab】拖动行并保存 `PageTabs` 数组顺序，默认打开第一项可见页签。头部只使用一次性入场和一次性轻量光效，禁止持续循环动画；`prefers-reduced-motion: reduce` 必须关闭动画和过渡。

PageTabs 通过 `TargetSysMenuId` 切换不同模块/表时，入口模块必须作为稳定宿主：客户端在同一个 `diy-table` 实例内加载目标模块的菜单、表、字段与列表数据，只更新当前 URL 的 `Tab` 查询参数，不替换路由、面包屑、顶部访问标签或宿主 Hero。入口模块只配置一组 PageTabs；目标菜单可隐藏导航，但只需保留目标表格设计和角色权限，不得复制同一组 PageTabs。隐藏目标菜单统一设置 `ParentId=入口菜单Id、Display=0、AppDisplay=0、HasChild=0、PageTabs=[]`，入口菜单保持 `HasChild=0` 以继续作为可点击业务入口。模块设计器必须用可搜索菜单树显示 `TargetSysMenuId` 的模块名称，不能只在运行时 JSON 中保存不可见 Id。切换时必须中止旧请求并以模块上下文版本丢弃迟到响应，失败时回滚原模块。

模块首屏或跨模块切换按可用配置展示 Banner、工具栏、PageTabs 和列表骨架。关闭 Banner 时跳过标题与指标骨架。外部搜索和页签仅在存在可见内容时占位。骨架屏遵守 `prefers-reduced-motion: reduce`。

`ViewSchema` 是模块级视图，不写入已废弃的通用 `DiyConfig`。优先通过 sys_menu“跨端视图”的 `DiyModulePresentationDesigner` 配置；Detail/Edit 使用独立的“自定义表单视图 JSON”，需要完整协议、角色优先级或未知扩展字段时再使用高级 JSON。启用自定义表单视图后仍须：

- 配置 `EnableViewSchema=1`；`ViewSchemaVersion/ViewConfigVersion` 可为空，分别按 `1.0/1` 处理并在后续变更时递增配置版本。
- 按 Scene、Device、RoleIds、Priority 选择视图。
- 配置损坏或客户端不支持时回退标准 `sys_menu + diy_table + diy_field`，不能白屏。
- 小程序只消费声明式动作，不执行 PC 的任意 `V8Code`。
- 声明式动作中的 ParamMap/VisibleWhen 只允许白名单字段，不使用 `eval`。

### 重要模块的统计与信息层级

- 待办、库存预警、未读、逾期、待收/待付等有行动含义的菜单，主动询问并配置
  `MenuBadgeEnabled=1`、`MenuBadgeApiEngineKey` 与说明统计口径的 `MenuBadgeTooltip`。接口统一返回
  `{ Code:1, Data:{ Value: number } }`，并按当前用户权限统计。
- `Scene=List` 的 `Layout.Hero` 用 `Eyebrow/Title/Description/Metrics` 建立模块标题与
  指标条。相同 `ApiEngineKey` 的指标必须由一个聚合接口批量返回，使用 `ValuePath`
  取值；禁止一个指标一次请求。
- PC Hero 有指标时采用“左侧标题说明约 25%~30% + 右侧指标区弹性占满”的信息层级，
  中间只允许一条弱化渐变分隔；指标条容器和单个指标不得叠加多层描边。无指标时标题说明
  自动占满整行，不保留空指标区。每个指标必须显式配置 `Icon`，并通过不同的 `Tone` 或
  `Color` 形成可辨识的图标色块与轻背景；同一 Hero 内不得让全部指标使用相同图标和颜色。
- Hero 指标可用 `Source=DataCount` 读取当前筛选总记录数、用 `Source=PageCount` 读取本页
  已加载记录数；两者复用列表结果，不调用额外接口。字段汇总继续用 `Field`，跨表或复合
  统计才用 `ApiEngineKey + ValuePath`。
- `Layout.List.Columns[]` 用 `Field + Lines + TrailingFields` 配置复合列和右侧图标状态；
  默认按 `Field + 1 个 Lines` 形成双行，多个信息组应拆成多个双行复合列，避免单列三行
  抬高整张表。声明支持 `Tone/Color/Icon/ShowLabel/Prefix/Suffix`，引用字段必须进入查询列。
- `Scene=Card, Device=Mobile` 用 `Layout.Card` 配置 `AvatarTextField/TitleField/TopFields/
  SubtitleFields/RightFields/Fields/MetaFields/BottomFields`。未配置时继续兼容
  `MobileListFields/CardTitleTagFields/CardBottomTagFields`。
- `PageTabs/MoreBtns/PageBtns/BatchSelectMoreBtns/ExportMoreBtns/FormBtns` 需要数量时配置
  `BadgeEnabled/BadgeApiEngineKey`；一个接口接收当前页 `Ids + ButtonKeys` 并一次返回
  `Data.Buttons` 与 `Data.Rows`，禁止逐行调用。
- 能直接用字段表达的信息优先配置复合列/卡片字段；只有确需 HTML 样式或组合逻辑时
  才使用字段的 `V8TmpEngineTable`，且仍需遵守 DOMPurify 和查询字段范围。
- 存量菜单没有 Hero.Metrics 时，客户端只允许根据真实后端汇总、当前筛选总数、本页加载数
  和本页真实状态分布生成兜底指标；不得用随机值装饰页面。字段聚合缺少全量口径时必须明确
  标注“本页”，不能把当前页求和冒充全表汇总。

### 表单布局协同

- `<=6` 个核心可见字段优先平铺；`7~29` 个字段按基础、业务、状态、附件等信息域使用
  `CollapseGroup`；`30+` 个字段，或存在多个大型子表、扫码/代码编辑等强任务域时使用
  表级 `diy_table.Tabs`。最终还要按有效表单行校正，避免产生只有少量字段的空洞 Tab。
- 新增 `Tabs/CollapseGroup/Divider/Alert` 等布局节点必须走明确的“仅元数据”专用路径。
  普通新增字段接口可能同步对业务表执行物理 DDL，不能把向 `diy_field` 新增一行误认为
  仅保存布局配置；写入后要同时回读元数据并核对业务表结构未新增实体列。

## 验收

- `Display/AppDisplay` 除明确隐藏外为 1，父子菜单层级正确。
- 路由刷新、直接访问、切换菜单均不 404/白屏。
- 列表字段、筛选、排序、统计、移动端卡片与预期一致。
- 权限用户可访问，未授权用户不能靠 URL、`_SysMenuId` 或前端字段绕过。
- MoreBtns/FormBtns/PageTabs/BatchSelectMoreBtns 显隐、调用和刷新正确；PageTabs 数字角标使用稳定 Tab Id 取 `Data.Buttons`。
- 菜单角标、模块指标和按钮角标按真实权限返回，零值/超限/接口失败降级正确且无 N+1。
- Hero 在有指标、无指标、长标题和 3~5 个指标时均层级清晰；指标无多层线框，同一组图标与
  语义色可区分，并在浅色/深色主题下保持可读。
- PC 复合列和 Mobile Card 引用的附加字段均在查询结果中；长文本、空值、模板值不破版。
- PC 和移动端分别验证；MicroService 还要验证运行时、页面路由和宿主上下文。
### 多级表头与顶部 Banner

- UniApp 通用模块行按钮使用 `MoreBtns[].ActionSchema` 进入列表“更多”；详情合并 `FormBtns`、`MoreBtns` 与视图 `Layout.Actions`，按 `Key` 去重，常用动作与编辑并排放到底部固定栏，其余进入“更多”。仅 PC `V8CodeShow` 不构成移动端显隐条件，必须另给 `VisibleWhen`；接口继续鉴权。该渲染行为需重新编译 UniApp 客户端，不能把菜单保存当作客户端已更新。
- `Layout.Hero` 辅助文字使用 `MetaField`，不使用未支持的 `SubtitleField`；图片、背景、设备/客户字段由模块元数据提供，禁止写死到通用页面。无业务图标的统计卡只居中展示条数，不显示平台占位图标。

- 字段权限使用模块 `FieldPermissions`（Manifest `fieldPermissions`），Version=1；按 Everyone/Roles/Users/Departments/Jobs 与 Fields 配置 Visible/Editable，授权对象数组保存 Id。多个匹配组限制取交集，隐藏同时不可编辑；普通用户按最终能力执行，超级管理员按原管理边界。岗位来自 `diy_job`（显示 `JobName`），匹配权威 `sys_user.Jobs` 中的岗位 Id；岗位与角色 `RoleIds` 分开，不得相互替代。
- 不能只做前端隐藏：FormEngine 查询、隐藏字段条件/排序/统计、导出、写入和导入均须校验。生成代码使用服务端 `DataAppend.FieldAccess`；未传菜单的客户端不能绕过该表已启用的模块限制。验收应覆盖普通账号、直接请求、角色/人员/部门/岗位匹配与只读写入失败。
- 树模块拖动排序配置 `TreeDragSortEnabled`、`TreeDragSortField`（Manifest 同名小驼峰），排序字段必须为已注册数值字段。业务由 Managed、非匿名接口引擎 `mci-tree-drag-sort` 执行，可信原子仅负责固定引擎的模块解析、权限和白名单写入。
- 拖动前取全树快照，移动时核验快照；旧、新父级的所有同级记录按间隔 10 重排，同时维护父级、祖先链、HasChild。不得仅更新被拖动记录，也不得按当前分页重排；跨级、循环、过期快照、任一兄弟无权编辑或写入失败必须整次回滚。

- 数据源【多级表头】使用现有 `sys_menu.TableHeaders`，填写 `[{"Label":"人数（人）","Fields":["Total","Male","Female"]}]`；`Fields` 必须引用可见、连续的查询列字段名。嵌套分组可使用 `Children`。缺省、非法 JSON、重复或不连续字段时客户端回退普通表头。
- Manifest `modules[].tableHeaders` 接受同一数组，MCP 写入 `sys_menu.TableHeaders`；更新已有菜单可通过 `microi_update_module` 传同名字段并回读，不能把合并表头放入已废弃的 `DiyConfig`。
- 模块的 `HideTableBanner`、`HideFormBanner` 分别关闭表格与表单顶部 Banner。未配置或 `0` 均显示；设为 `1` 后对应专属统计接口不执行，按钮角标接口不受影响。Manifest 使用 `hideTableBanner`、`hideFormBanner`。
- 【模块设计 → 更多配置】中的 `HideFormFieldSearch` 隐藏表单字段定位，`HideFormRecordSearch` 隐藏记录搜索、切换及条数，`HideFormRecordCount`（隐藏表单数据总数统计）仅隐藏工具栏「共 N 条」。三项均为可空 `int`，`1` 隐藏，`0` 或空值使用默认显示规则，列表分页继续使用原总数。Manifest 使用同名小驼峰属性。
- 处理「隐藏某模块表单总数」「隐藏字段搜索」「关闭表单记录搜索切换」等意图时，先 `microi_get_module` 核对目标名称、路由和 Id。对子表弹窗使用实际目标模块，通过 `microi_update_module` 仅提交 `Id` 和用户要求的开关，写后回读。验收覆盖独立隐藏总数、隐藏搜索、恢复默认和弹窗、抽屉、整页工具栏。
- 旧后端的模块更新入口可能丢弃这些字段。遇到回读不一致，先确认实际保存值和模块引擎应用是否已安装。具备平台管理员权限时，可用 `microi_admin_table_data` 对目标 `sys_menu` 行写入已确认的开关，并指定 `readbackFields` 回读。普通模块写权限使用已升级的 `microi_update_module`。
- 上述配置由模块引擎官方应用交付，验收应分别核对物理列、字段可见性、商城包哈希，以及普通表头、合并表头和两种 Banner 开关的真实页面与请求。
