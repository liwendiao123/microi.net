# 📦 模块引擎

> **包含模块配置、数据源配置、接口替换、动态按钮等配置**

![module-engine](https://file.microi.net/upload/img/csdn/a1501c7cf43c402eb961952ec2619f43.png#pic_center)
## 模块配置

### 微服务按钮和数据权限

例如给项目经理开放“结项”，在原菜单绑定项目表，在【按钮】页签的【行】更多按钮登记操作标识 `project.finish`。角色管理勾选菜单读取和结项，业务显示条件只判断项目状态。列表可见范围在【数据权限】设置。详见[管理员操作、旧页接入与验收](./micro-app.md#让管理员配置按钮和列表范围)。

### 框架手机端列表

手机浏览器中的标准数据列表使用单行搜索栏，右侧【更多】打开高级筛选，
【收缩／展开】切换卡片次级字段。搜索的可见表面紧凑，输入和按钮仍保留44px触控范围。
顶部PageTabs采用紧凑文字和独立选中表面，超出宽度时可以横向滚动，保留完整标签和统计角标。
列表只保留一层记录表面，摘要采用紧凑的名称与数值同行布局，不把删除标记等技术字段
当作业务指标。记录没有正文时不保留空分隔行；底部优先显示一条有效时间，选择、更多和
详情仍保留至少44px的点击范围。亮暗主题沿用当前系统配色，无需逐个业务菜单重配。
搜索支持回车提交，输入关键词后显示重置按钮，高级条件仍在筛选面板操作。下方摘要使用紧凑的主题表面，
保留真实筛选条数和当前页指标，标签中的“本页”表示当前已加载数据口径。

新版本 PC 运行时会根据当前界面语言显示表格和表单 Banner 的自动统计标签。旧模块保存的列标签与原始字段标签相同时，表头使用当前语言的字段标签。模块显式配置的自定义列标题仍由模块控制。产品、物料名称等行数据可由项目的品名词典提供译名。
搜索与按钮的触控区域至少为 44px，浅色、深色及租户主色均继承框架主题。
该呈现随 `Microi.Client` 更新生效，无需重建模块或重新配置 `sys_menu`。

手机管理后台保留独立卡片的表面、细边框和小圆角，以4px间距区分记录；
搜索和列表左右边距8px、摘要高度28px起，卡片内容保持紧凑，业务字段较多时自然增高。
选择序号、更多及详情箭头保持44px命中区，底部主导航使用平直紧凑栏；主色和明暗继承当前主题。
该布局用于高频后台操作，独立消费小程序仍按自己的产品设计。

卡片标题旁的普通字段在手机端默认显示字段名和实际值，显式设置 `ShowLabel=false`
时保留隐藏标签的配置；多个顶部字段各自展示，不把零值当作空值。记录名称和时间沿同一
内容线对齐。【新增】或工作流【发起申请】在摘要旁直接显示，继续遵循原权限和父记录写模式。
页面【操作】默认停靠在列表摘要旁，原有页面／批量按钮仍按权限显示；
已保存悬浮位置及拖动能力继续保留。

### 恢复原菜单身份（后端9.0.1）

菜单被误软删除后，应恢复原 `sys_menu.Id`，保留书签、角色权限、按钮、页面与微服务绑定。
正式 MCP 工具 `microi_restore_module` 仅允许当前租户的真实平台管理员，拒绝访问密钥和委托开发角色。
它不接受任意SQL、表名或字段补丁，也不需要创建临时维护接口。

```json
{"action":"Inspect","moduleId":"原菜单Id","duplicateModuleId":"明确的重复菜单Id"}
```

核对 `CanRestore`、原菜单投影、重复引用、`ExpectedHash` 与 `RetirePermissionIds` 后，传
`action:"Restore"`、同一 `moduleId/duplicateModuleId`、`expectedHash` 和 `retirePermissionIds`，
确认值为 `RESTORE_MODULE:<原菜单Id>:<原摘要>`。没有重复菜单时省略duplicateModuleId，权限数组使用空数组。

摘要按canonical JSON（属性名ordinal排序）计算SHA256，绑定两个完整菜单、相关权限及引用检查。
事务中锁定重读后，只恢复原菜单删除位；可选重复菜单须配置同构、无控制面引用且仅关联管理员Menu权限，
才可连同明确权限链接软退役。不会删除业务记录、重建原权限或覆盖其它配置。
检查覆盖菜单子项/按钮JSON、系统设置、用户首页/模块偏好、角色、SaaS与表单元数据、微服务和蓝图。
单个控制面超过20000行、未知偏好容器、路由冲突、摘要变化、引用存在或读取不完整均拒绝恢复。

写入响应丢失时先Inspect，保留原摘要和权限数组确认是否AlreadyApplied，不能换摘要自动重放。
提交后清理菜单和授权缓存，不清登录会话；缓存失效未完成会显式返回Persisted=true，不能因此重新退役菜单。
工具源码存在不等于已发布，旧MCP进程需通过正常CLI更新后由新进程接管；正式后端最低9.0.1。

从后端9.0.2起，恢复检查先核对引用容器的真实物理表。历史`rpt_user_setting`可能只是个人设置
报告投影：仅在报告定义、两条旧接口当前路由/启用状态和已审计正文摘要严格匹配时，映射至已经
完整扫描的`sys_user`。报告完整定义与两接口事实进入同一恢复摘要；不会执行旧V8、外部数据源或
创建空表。实体存在时正常扫描，未知形状和其它缺失引用表仍拒绝。

检查失败会返回`DiagnosticId`，管理员据此查询`MCP / ModuleRestoreFailed`安全阶段日志。
日志只保留阶段、异常类型/提供商错误码和CLR方法名，不返回SQL、配置或异常消息正文。
诊断入队与日志实际可查询是两层证据，拒绝恢复时应排查原因，不能改用任意SQL绕过。

### 用 DetailPageV8 替换详情

希望点击详情直接进入微服务页面时，应在实际打开记录的模块配置 `sys_menu.DetailPageV8`，通过 `V8.OpenAppDialog` 打开已发布应用。子表使用隐藏模块时，也必须配置这个隐藏模块，不能仅修改同表的主列表菜单。可通过 `microi_update_module` 维护该物理字段并回读。

`diy_table.InFormV8` 是原生表单已打开后的初始化阶段，适合设置字段、选项、显隐和默认值；在其中再次打开微服务会先出现原生窗口。修复已有配置时，只迁移 `View` 的详情接管段，保留 Add/Edit 初始化和其它事件，不能把整段 `FormIn` 提前执行。

配置 `DetailPageV8` 即接管默认详情，两个入口都不会因返回 `undefined/Code=1` 自动再开原生。需要原生详情时，脚本显式调用既有 `V8.OpenForm(V8.Form, 'View')`，平台会避免递归替换；未配置详情脚本时保持普通原生打开。微服务接管后建议显式 `return false`，兼容旧版 PC。

详情接管仍保留真实菜单、`ParentV8`、子表上下文和后端记录权限。调用方传入的记录 Id、TaskId 或前端事件不能替代服务端授权。异步取消与兼容行为见[前端 V8 详情事件](/doc/v8-engine/v8-client#详情替换与表单初始化的边界)。

### 审批工作流打开方式

模块【打开方式】选择 `WorkFlow` 时，【关联流程引擎】保存的是
`sys_menu.FlowDesignId`，必须指向已启用的 `wf_flowdesign.Id`；模块
`DiyTableId` 与流程 `TableId` 必须是同一张业务表。通过 MCP 的完整 Manifest
创建新流程与模块时，模块可设置 `openType:"WorkFlow"` 和
`flowName:"同包流程名称"`，生成器会回填当前租户的流程 Id。
关联已有流程时使用精确 `flowDesignId`，不能填流程名称或跨租户 Id。

交付时回读 `OpenType/FlowDesignId/DiyTableId`，从模块打开表单发起真实
记录，并检查审批人的待办、流程图和历史。节点坐标与人员绑定规则见
[工作流引擎](/doc/system-engine/wf-engine)。

### 可读业务编号与真实追溯

业务列表默认优先“名称 + 业务编号”，例如组织名称配 `ZZ001`。内部 Id、外键和 Guid 用于
真实关联，历史外部编码保留来源与映射；不能仅因字段叫 Code 就隐藏正常业务编号，
也不能仅因名称含 Code 就认定长串值适合作为主要编号。已有明确展示配置时保持其业务选择。

配置后回读查询列、隐藏列和 ViewSchema，并在实际列表、卡片、详情、编号搜索及适用的导出中
检查同一编号。编号规则见[自动编号](/doc/form-engine/all-form-component#自动编号-autonumber)。

来源或去向需绑定当前租户真实菜单、记录 Id 或受权关联列表。蓝色文字不等于可点击追溯；
必须实际打开正确上游和多个下游，并验证无权限、已删除及历史来源缺失的状态。
没有关联证据时标注缺失，不制造空链接，也不按相同名称猜测关系。

### 菜单图标

侧栏的 CSS/组件图标配置在 `sys_menu.IconClass`，图片字段 `Icon` 不能代替它。优先选择已注册的 Element Plus 图标名，如客户用 `UserFilled`、日程用 `Calendar`、仓储用 `Box`、办公用 `OfficeBuilding`；FontAwesome 名称必须在当前前端兼容映射内，否则会显示默认文档图标。

为每个菜单选择符合业务的图标。没有相关图标时，从可用图标集合随机选择并保存，避免全部菜单相同，也避免每次刷新改变。MCP 使用 `microi_update_module` 的 `module.IconClass` 更新，回读字段后还需在实际侧栏检查；发布应用时一并打包，保证安装后保留。

新建菜单使用 `microi_create_module` 的 `iconClass`，Manifest 使用 `modules[].iconClass`。
省略时按业务名称选择已注册图标，未知名称按稳定哈希分散；图片仍独立传 `icon`。
旧版把类名写入 `icon` 的请求继续兼容。新版 MCP 会回读 `IconClass`，必要时经现有模块
更新接口补齐，因此也兼容尚未支持创建图标参数的旧后端。重复创建保留已有非空图标；
要修改它时显式调用 `microi_update_module`，不能靠重复创建覆盖。图标字段不接受 URL、HTML 或脚本。

### 列头筛选与整表统计

点击表头，先按当前页列出可选值和出现次数。升序、降序、冻结、隐藏及管理员的保存列宽操作横向排列。普通列表会在后台取得整表统计，完成后标题切换为“整表筛选条件”。整表范围沿用当前账号有权查看的记录、菜单条件、父子表关联和当前搜索。

每页显示最多 50 个不同值，括号中是这个值在查询范围内的记录数。输入关键词可搜索列值，切换统计页会保留已选项。“全选本页”只选择当前显示的一页。点击“筛选”后，列表从第一页重新查询。

SaaS 引擎的域名列等单行文本控件，即使 MySQL 使用 `MEDIUMTEXT` 存储，也可以按权限统计。自定义数据接口、报表、依赖服务端逐行处理的表及不可安全分组的字段保留当页筛选。临时查询失败时可以重试。高频查询的大表建议按固定条件和分组字段核对索引及执行计划。

### 统计列的字段映射

通过 MCP Manifest 配置金额或数量统计时，按字段名填写 `statFields: ['Amount', 'Quantity']`
（也支持 `statisticsFieldNames`），由 MCP 转换为当前租户的字段 Id。
原生 `StatisticsFields` 则保存 `[{"Id":"真实字段Id","Type":"Sum"}]`，不能直接写
`["Amount"]`，否则列表可能有数据而汇总为空。配置后应检查真实列表的
`DataAppend.StatisticsFields` 和页面汇总，并验证撤销权限后统计也受数据范围限制。

### 导入与导出按钮显示条件

更新“模块引擎”应用后，在模块设计的【按钮】分组配置 `ImportCodeShowV8`、`ExportCodeShowV8`。
例如 `V8.Result = false;` 隐藏对应按钮，`V8.Result = V8.CurrentUser.Account === 'admin';`
按当前用户控制显示。角色原有导入、导出权限仍然生效，显示条件不能赋予后端权限。
代码字段可在表单设计器中选 `DisplayMode=Inline/Dialog`；默认内联，按钮文案支持
`ButtonText="当前{{charCount}}字代码、{{lineCount}}行代码"`。

### 详情与删除按钮显示条件

模块的 `DetailCodeShowV8`、`DelCodeShowV8` 分别控制平台内置【详情】与【删除】行按钮。例如定制微服务已承担查看入口时，可设 `DetailCodeShowV8` 为 `V8.Result = false;`，再在 `MoreBtns` 添加【打开普通表单】按钮，用 `V8.OpenAnyForm({ TableName: '表名', Id: V8.Form.Id, FormMode: 'View', DialogType: 'Dialog' })` 保留原生表单入口。删除按钮可按业务状态设 `V8.Result = ['Draft', 'Rejected'].includes(String(V8.Form.ApprovalStatus || 'Draft'));`。前端显隐不能代替服务端删除权限和状态校验。

### 手机列表卡片的按钮位置

在标准后台手机列表中，【行更多按钮】配置的 `ShowRow=1/true` 会把 V8 按钮直接放在卡片上，`0/false` 会放入【更多】。同一个按钮只出现一次，沿用原来的角色按钮权限、`V8CodeShow` 和点击动作。

更新模块引擎应用和后台前端后，在【模块设计 → 按钮】中分别选择【移动列表编辑按钮位置】和【移动列表删除按钮位置】。选【外部】直接显示在卡片上，选【更多】则放入菜单。两项默认【更多】，可独立设置。原编辑、删除权限和删除确认继续生效。

MCP 可通过 `microi_update_module` 设置 `MobileRowEditPosition` 和 `MobileRowDeletePosition`，值为 `Outside` 或 `More`，并用 `microi_get_module` 回读。

### 操作列自适应宽度

升级 PC 前端后，DiyTable 按当前页每行实际渲染的操作按钮测量宽度，并采用其中最大值作为统一操作列宽。按钮文字、图标、角标、内边距及间距均参与测量，适用于动态按钮数量和翻译后长度不同的文案。

切换界面密度、语言、字体、主题或行按钮显隐后会自动重新测量，无需为英语、越南语、缅甸语等语言逐一配置宽度。模块的【表格操作列固定宽度】`TableActionFixedWidth` 继续作为最小宽度，内容更宽时自动扩展；首帧或表格隐藏时使用兼容估算，显示后再以实际布局校准。

验收时应选择按钮最多与最少的记录，检查小、标准、大密度，以及长文本翻译和角标出现后的实际边界。只检查列宽数值或按钮文字存在不够，还要确认按钮没有被相邻固定列、滚动区域或表格边缘遮挡。

### 表格网格与拖动列宽

桌面 DiyTable 保留 Element Plus 的横纵单元格分隔线，亮暗主题使用同一语义边框色。
把鼠标移到表头右边界约 8px 内，出现列宽调整光标后拖动；表头中的更多按钮仍用于列设置。

管理员拖动后点击表头【列设置 → 保存列宽】。存在复合列宽度时，保存当前视图的 `MinWidth`；旧模块在查询列快照中单独设置过宽度时，保存该模块列的宽度；普通列保存字段的 `TableWidth`。保存提示以回读结果为准，末列仍可随可用空间伸展。
分隔线只提供视觉提示，不拦截鼠标事件；固定列、分组表头和用户已保存的列宽继续使用原生逻辑。
此项由 PC 前端升级生效，无需修改租户字段或安装新的菜单资源。

### 表单右侧标签文字

模块设计的【替换】页签可以配置 `[日志]文字替换`、`[评论]文字替换`、`[版本]文字替换`，
分别保存到 `sys_menu.DataLogTitle`、`DataCommentTitle`、`DataVersionTitle`。留空恢复当前语言的
“日志／评论／版本”，最多100字符；只改变当前模块的标签和侧栏标题，角标数量、业务内容及权限不变。
桌面页面、弹窗、抽屉和移动端使用同一配置。通过 MCP 使用 `microi_update_module` 的同名字段，
写后回读；已有租户先更新模块引擎应用及 PC 前端。

### 更多功能与多选搜索

在「模块设计 → 数据源 → 可搜索字段」中，显示区域留空时，PC 框架默认将字段放入「内部」（更多搜索）。显式选择「外部」时放在列表外部搜索区，开启「隐藏」时不显示该字段。

桌面外部搜索区按【主题设置 → 界面密度】调整控件尺寸和间距，可用宽度不足时自动换行。原生数据表格和列表加载骨架统一采用直角边框。

数据列表的【更多功能】采用与【更多搜索】一致的简约次级按钮样式，主操作仍保持原有语义。模块设计中开启【隐藏更多功能】时，`sys_menu.HideMoreFunctions=1` 隐藏当前模块的这个入口；缺少字段、空值或 `0` 保留显示。嵌入列表还可通过 `PropsHideMoreFunctions=true` 仅隐藏当前实例，两个条件任一开启即隐藏。

通过 MCP 的 `microi_update_module` 更新模块对象中的 `HideMoreFunctions`，写后回读同一模块并检查真实页面。此开关不删除 `MoreBtns`、`PageBtns`、`FormBtns` 等业务按钮，也不能代替角色权限；已有租户需更新模块引擎官方应用及 PC 前端。

多选下拉搜索保留至少一个已选项的可读文字，多余选择可折叠为数量并用浮层查看完整标签。文字标签、内部 Key、清除操作和最终筛选条件保持一致，不能把空白标签或只有删除叉号视为已正确回显；应在窄搜索栏以及 90%–110% 密度下分别验证选择、清除和查询。

### 用户级登录后首页

每个系统账号都可在 PC 右上角头像菜单的【个人设置】中选择“登录后首页”。设置保存在 `sys_user.DefaultIndexUrl`，而系统级默认首页仍保存在 `sys_config.DefaultIndexUrl`。

登录跳转优先级固定为：当前用户 `sys_user.DefaultIndexUrl` → 系统 `sys_config.DefaultIndexUrl` → 登录接口返回的菜单首页 → 当前用户第一个可访问模块。个人值支持 `/route`、`#/route`、`/#/route`，保存时统一规范为站内路由；外部网址、登录页和访问密钥兑换页不能保存。客户端会用当前动态菜单再次校验权限，菜单被撤权或删除时自动回退，不会停在 404 或空白页。

管理员也可在【系统账号】表单的“个人设置”页签维护该字段。MCP 维护账号数据时使用同名字段 `DefaultIndexUrl`；留空表示继承系统默认值。

个人设置还支持 `sys_user.ThemeColor`、`ThemeMode`、`ThemeMaterial`、`CornerStyle`、`NavigationLayout`、`MenuChildExpandMode`、`UiDensityScale`、`DisableGradient`、`DisableShadow`、`DisableButtonIcon` 和 `LoginStyle`。右上角主题设置与平台个人中心统一调用官方 Managed 接口引擎 `platform-user-update-preferences` 保存：

- `ThemeColor` 留空时继承 `sys_config.ThemeColor`；
- `ThemeMode` 使用 `light / dark`；
- `ThemeMaterial` 使用 `System / Solid / Glass / Frosted / Liquid`，独立于明暗和颜色；`System` 或空值继承全局，完整说明见[系统设置的玻璃材质](../more/sys-config#玻璃材质)；
- `CornerStyle` 使用 `round / square`，默认圆角；
- `NavigationLayout` 使用 `System / Side / Top / TopSide`，其中 `System` 继承系统设置；
- `MenuChildExpandMode` 使用 `System / Down / Right`，其中 `System` 继承系统设置；
- `UiDensityScale` 使用 `90 / 95 / 100 / 105 / 110`，个人 `null` 继承系统密度；
- 三个 `Disable*` 字段的个人 `null` 继承系统，`0/1` 显式覆盖；`LoginStyle` 使用 `System / Original / Minimal / Split / Console`；
- 已安装这些字段时以账号值为准，换设备登录也会恢复；旧租户未安装字段时仅保留浏览器本地兼容行为。

右上角【主题设置 → 边角风格】可在“圆角／直角”之间切换。直角模式即时覆盖框架按钮、输入框、弹窗、页面容器、卡片和 Tab 的边角。安装新版系统账号应用后，选择保存在当前账号并在其它设备恢复；旧租户暂存在当前浏览器。顶栏的通知、搜索、主题、AI、蓝牙及全屏入口使用统一的 40px 触控区域和 20px 图标；主题入口为齿轮，AI 入口为圆圈内的 AI 字母轮廓。【界面密度】在主题面板内调整。升级 `Microi.Client` 后生效。

主题面板【恢复默认】清除个人覆盖并恢复租户全局配置；全局为空才采用平台默认值。全局字段、密度生效范围、三项装饰开关、登录模板以及顶栏 `HideFrameworkFunctions` 的完整说明见[系统设置](../more/sys-config#全局主题与个人设置)。

`NavigationLayout=TopSide` 使用一级顶部、二级侧栏的布局，仍从当前用户授权路由读取菜单。
单个子菜单也保留在侧栏；当前一级没有可见子菜单时隐藏侧栏并释放内容宽度。
二级及更深层继续使用原侧栏的角标、外链、收起和向下/向右展开行为。移动端保持底部导航。

接口引擎只从当前 DiyToken 读取用户 Id 和租户，不接受调用方指定目标用户/租户，也不写账号、手机号、部门、角色、Level、状态、密码、认证因子或登录审计字段。管理员表单中的“个人设置”Tab 应继续用 CollapseGroup 将语言与首页、主题与菜单、桌面外观分组。

### 系统账号官方应用与个性化 Hook

系统账号相关的可变业务编排由独立官方应用 `app.microi.sys_user` 交付：

| 接口引擎 | 职责 |
| --- | --- |
| `platform-user-update-preferences` | 保存当前用户首页、主题、菜单和桌面白名单偏好 |
| `platform-user-update-profile` | 保存当前用户昵称、邮箱、语言和经可信原子校验的头像路径 |
| `platform-user-custom-hook` | 租户自行维护的 CreateIfMissing 个性化扩展 |

个人中心上传头像时，资料字段保存 HDFS 回执中的 `Path`、`FilePathName` 等持久对象路径，不能保存 `Url`、签名地址或预览地址。私有头像另取临时授权 URL 显示；若上传只返回临时地址，页面保留原头像并提示重新选择。该修复由平台内置微服务 v2.0.47 及携带相同运行产物的官方应用包交付，后端仍校验当前租户的头像目录。

前两个接口是 Managed 官方代码，安装、更新或重新安装“系统账号”会恢复官方源码，不能直接追加租户逻辑。个性化逻辑只写入 `platform-user-custom-hook`；它首次安装时默认直接返回 `{ Code: 1 }`，之后官方升级不覆盖。Hook 只接收阶段、当前用户 Id 和变更字段名等安全最小投影，不接收密码、Token、角色、组织或 Secret。

旧 `/api/SysUser/UpdateMyDefaultIndexUrl` 与 `/api/SysUser/UpdateCurrentProfile` 仅作为旧客户端兼容桥，固定转发上述 Managed 接口。密码哈希/重置、DiyToken、管理员查看历史密码、访问密钥和认证因子仍是可信 C# 边界，不能为了“全 V8”把密钥或通用改密能力暴露给接口引擎。

删除账号时如果提示「密码准备只能由系统账号的正式服务器提交前事件调用」，请更新【系统账号】应用至 `v8.7.22` 或更新版本。新版 `sys_user` 提交前事件仅在新增或编辑时处理密码，删除仍由原表单权限和事务校验执行。

## 左侧菜单统计角标

对库存预警、待审批、未读消息、待回款等需要用户持续关注的菜单，可在模块引擎配置：

| 物理字段 | 说明 |
| --- | --- |
| `MenuBadgeEnabled` | 是否在左侧菜单右侧显示统计角标；默认关闭。 |
| `MenuBadgeApiEngineKey` | 统计接口引擎 Key；开启角标时必填。 |
| `MenuBadgeTooltip` | 鼠标移入数字角标时显示的业务说明；建议明确统计对象、用户范围以及“待办/未读/总数”等口径。 |

前端按菜单调用一次接口引擎，并携带 `_SysMenuId`、`SysMenuId`、`OsClient`。接口使用统一返回协议：

```js
// MenuBadgeApiEngineKey = inventory_warning_badge
var countResult = V8.FormEngine.GetTableDataCount('diy_product', {
  _Where: [['Stock', '<', 10]]
});
return {
  Code: 1,
  Data: { Value: Number(countResult.Data || 0) }
};
```

`Data.Value=0` 时默认不显示，超过 99 显示 `99+`；统计失败只隐藏角标，不阻断菜单导航。客户端对同一用户、菜单和接口结果做短缓存并定时刷新。接口引擎必须继续执行当前租户和当前用户的数据权限，不能为了统计总数改成匿名接口或绕开模块权限。

官方基础菜单的说明口径如下：接口引擎为“当前租户接口引擎总数”，我的工作为“当前登录用户的待办任务数与未读抄送数之和”，系统账号为“当前租户系统账号总数”。自定义角标也应使用同样具体的说明，不能只写“数量”或“统计值”。未配置 `MenuBadgeTooltip` 的历史菜单继续显示原有的“菜单名：原始数字”标题，不影响兼容。

以下菜单通常应主动考虑角标：待办/待审批、库存或余额预警、未读消息、逾期合同、待付款/待回款、失败任务。普通资料维护、低频设置、无明确行动含义的总数不建议配置，以免侧栏充满噪声。

## 跨端统一视图

跨端视图属于模块引擎，因为同一张表可能被多个 `sys_menu` 以不同角色、业务场景和卡片样式复用。配置保存在 `sys_menu` 的专用物理字段中，不放在 SaaS 引擎、`diy_table` 或 `DiyConfig`：

| 物理字段 | 说明 |
| --- | --- |
| `EnableViewSchema` | `1` 启用 Detail/Edit 自定义表单视图；不控制 List/Card 展示配置。 |
| `ViewSchemaVersion` | 可选的协议语义版本；为空时默认 `1.0`。 |
| `ViewConfigVersion` | 可选的配置递增版本；为空时默认 `1`，后续变更自动递增。 |
| `ViewSchema` | Detail、Edit、List、Card 的版本化 JSON。 |

所有顶层 PC 数据模块默认使用紧凑的新列表外观，即使 `EnableViewSchema=0`，也会显示以模块名称为标题的模块头部；子表、关联表和嵌入表不会重复显示。模块头部在**页面多 Tab（PageTabs）上方**渲染，固定信息层级为“模块标题/副标题/动态指标 → 页面多 Tab → 查询与表格”。无指标时头部高度为 `44px`，含指标时为 `58px`，连同区块间距的总纵向占用约为 `50px / 64px`，不能为了视觉效果挤占低分辨率电脑的表格首屏。`Scene=List/Card` 的标题与统计、PC 复合列和移动端卡片只要存在有效配置就直接生效；`EnableViewSchema` 仅控制 `Scene=Detail/Edit` 的自定义表单视图。移动端继续由固定导航栏显示模块名，只有配置了动态指标时才追加指标区，避免重复标题和空白占位。

模块头部只允许一次性入场和一次性轻量光效，不得使用持续循环的位移、呼吸、渐变或阴影动画。所有动效必须支持 `prefers-reduced-motion: reduce`：命中时关闭动画与过渡，保证低性能终端、无障碍用户和长时间停留页面不会卡顿。

模块引擎表单的“跨端视图”页签提供“模块展示设计器”，可视化配置标题与指标、PC 复合列和移动卡片，并提供独立的“自定义表单视图 JSON”编辑 Detail/Edit。高级 JSON 保留完整协议、角色优先级和未知扩展字段。设计器保存时会同步 `EnableViewSchema`、`ViewSchemaVersion`、`ViewConfigVersion` 和 `ViewSchema`；两个版本字段允许为空，读取时使用上述默认值。

`diy_table.DiyConfig`、`diy_field.DiyConfig`、`sys_menu.DiyConfig` 均已废弃。旧字段只保留历史读取兼容，新功能必须增加专用物理列，并通过 `diy_field` 元数据提供设计控件。

### 移动端详情的人员电话组合

在模块引擎的【跨端视图 → 模块展示设计器 → 移动端详情】中添加“人员电话组合”，选择人员字段、对应电话字段，以及显示号码、拨号图标、隐藏独立电话行等开关。配置保存在当前模块 `ViewSchema.MobileDetail.PhoneBindings`，不需要开启 `EnableViewSchema`，也不会修改既有 Detail/Edit/List/Card 视图。

```json
{
  "Views": [],
  "MobileDetail": {
    "PhoneBindings": [
      {"PersonField":"AgentName","PhoneField":"AgentPhone","Enabled":true,"ShowNumber":true,"EnableDial":true,"HidePhoneRow":true}
    ]
  }
}
```

更新已有模块时保留原 `Views` 和所有其它扩展，递增 `ViewConfigVersion`；通过 MCP 使用 `microi_update_module` 增量保存并回读。不要把示例的空 `Views` 覆盖到已有模块。

该配置由新版 UniApp `pages/business/detail` 消费：在同一个可见分组内，将电话和拨号图标放在人员值右侧，空间不足时自然换行；新增、编辑、PC、列表及未配置模块仍按原配置展示。只使用原权限链已允许显示且查询实际返回的字段，不额外查询电话原文。空号码不提供拨号，掩码和非法号码仅展示；缺字段、隐藏字段或重复/交叉绑定时保留原独立行。界面配置入口需更新 PC 前端，移动展示需重新编译对应 UniApp 客户端；仅保存菜单不能代替客户端升级。

### 视图结构

```json
{
  "Views": [
    {
      "Key": "customer-detail",
      "Scene": "Detail",
      "Device": "All",
      "RoleIds": [],
      "Priority": 10,
      "Layout": {
        "Hero": {
          "TitleField": "KehuMC",
          "ImageField": "Logo",
          "StatusField": "KehuHZ",
          "MetaField": "KehuLX",
          "Metrics": [
            { "Label": "设备", "Field": "ShebeiSL", "Suffix": "台" }
          ]
        },
        "Actions": [
          {
            "Key": "orders",
            "Label": "合同订单",
            "ActionType": "OpenList",
            "ModuleEngineKey": "orders",
            "ParamMap": { "KehuID": "$form.Id" }
          }
        ],
        "Blocks": [
          {
            "Key": "basic",
            "Type": "ResponsiveSection",
            "Title": "客户信息",
            "Columns": 3,
            "DefaultExpanded": true,
            "Fields": ["KehuMC", "KehuLX", "LianxiDH"]
          }
        ]
      }
    }
  ]
}
```

- `Scene`：`Detail`、`Edit`、`List`、`Card`。
- `Device`：`PC`、`Mobile`、`All`。
- `RoleIds`：空数组表示所有已获模块权限的角色；配置角色后优先选择角色专属视图。
- `Priority`：同场景、同终端命中多个视图时选择优先级更高者。
- 没有新视图、配置损坏或客户端暂不支持某个区块时，必须回退到现有 `sys_menu + diy_table + diy_field` 渲染，不能白屏。

### 列表页模块标题与动态指标

`Scene=List` 的 `Layout.Hero` 可以配置模块眉题、标题、说明和最多 6 个动态指标。指标来源有三类：`Source="DataCount"` 读取当前筛选条件下的总记录数，`Source="PageCount"` 读取本页已加载记录数，配置 `Field` 时读取列表返回的 `StatisticsFields`，配置 `ApiEngineKey + ValuePath` 时调用接口引擎。`DataCount/PageCount` 是前端已有列表结果，不产生额外统计请求：

```json
{
  "Key": "purchase-list",
  "Scene": "List",
  "Device": "PC",
  "Priority": 10,
  "Layout": {
    "Hero": {
      "Eyebrow": "PURCHASE CONTRACT",
      "Title": "采购合同",
      "Description": "统一查看合同金额、付款与入库状态",
      "Metrics": [
        {
          "Key": "totalCount",
          "Label": "总记录数",
          "Source": "DataCount",
          "Suffix": "条",
          "Tone": "primary"
        },
        {
          "Key": "contractCount",
          "Label": "数量",
          "ApiEngineKey": "purchase_contract_stats",
          "ValuePath": "Data.ContractCount",
          "Tone": "primary",
          "DefaultValue": 0,
          "RefreshSeconds": 60
        },
        {
          "Key": "unpaidAmount",
          "Label": "未付款",
          "ApiEngineKey": "purchase_contract_stats",
          "ValuePath": "Data.UnpaidAmount",
          "Prefix": "¥",
          "Tone": "danger"
        }
      ]
    }
  }
}
```

相同 `ApiEngineKey` 的指标会合并为一次请求；接口收到 `MetricKeys` 和当前模块、表、租户及筛选上下文，应该一次返回全部值：

```js
return {
  Code: 1,
  Data: {
    ContractCount: 176,
    UnpaidAmount: 13971000
  }
};
```

列表首次加载、筛选、翻页和刷新后会同步刷新指标；配置 `RefreshSeconds` 时还会按最短周期刷新。禁止每个指标或每一行各查一次数据库；同一模块的指标应由一个聚合接口批量计算。模块 Hero 始终位于 PageTabs 上方；是否配置 PageTabs 都不能改变该顺序或重复渲染标题。

### PC 复合列：多行值与右侧状态

`Scene=List` 的 `Layout.List.Columns` 可把一个查询列声明为复合列。`Field` 是主字段，`Lines` 在下方显示多个附加字段，`TrailingFields` 在右侧显示图标、状态或预警：

```json
{
  "List": {
    "Density": "Comfortable",
    "Columns": [
      {
        "Field": "ContractName",
        "MinWidth": 260,
        "Lines": [
          { "Name": "Signer", "Label": "签约", "ShowLabel": true, "Tone": "info" },
          { "Name": "CustomerName", "Icon": "fas fa-building", "Color": "#64748b" }
        ],
        "TrailingFields": [
          { "Name": "StockWarning", "Icon": "fas fa-triangle-exclamation", "Tone": "danger" }
        ]
      }
    ]
  }
}
```

字段声明支持 `Label`、`ShowLabel`、`Icon`、`Tone`、`Color`、`Prefix`、`Suffix`、`FontWeight` 和 `AsName`。若该 `diy_field` 配置了【表格 V8 模板引擎】，主值、附加行和右侧字段都会复用净化后的模板结果。运行时会把引用字段并入 `_SelectFields`；自定义查询接口仍必须识别该参数并返回这些字段。

### 移动端业务卡片

`Scene=Card, Device=Mobile` 的 `Layout.Card` 支持头像、顶部标签、标题、副标题、右侧金额/状态、正文、元信息和底部标签：

```json
{
  "Key": "sales-contract-mobile",
  "Scene": "Card",
  "Device": "Mobile",
  "Layout": {
    "Card": {
      "Preset": "Business",
      "AvatarTextField": "CustomerName",
      "TitleField": "ContractName",
      "TopFields": [
        { "Name": "DeliveryStatus", "DisplayStyle": "Tag", "Tone": "warning" },
        { "Name": "Category", "DisplayStyle": "Tag", "Tone": "success" }
      ],
      "SubtitleFields": ["CustomerName", "OwnerName"],
      "RightFields": [
        { "Name": "Amount", "Prefix": "¥", "Tone": "primary", "FontWeight": "700" },
        { "Name": "UnpaidAmount", "Prefix": "未 ¥", "Tone": "danger" }
      ],
      "Fields": ["SignDate"],
      "MetaFields": ["ContractNo", "CreateUserName"],
      "BottomFields": [
        { "Name": "AttachmentCount", "Icon": "fas fa-paperclip", "ShowLabel": true }
      ],
      "HideIndex": true,
      "ShowCreateTime": true
    }
  }
}
```

未配置 Card 视图时继续兼容 `MobileListFields`、`CardTitleTagFields`、`CardBottomTagFields`。移动端卡片会保留至少 40 至 44px 的触控目标、清晰的选择状态和底部批量操作条；不要通过业务定制 CSS 写死表名、菜单名或字段名。

#### 桌面卡片与核心字段

PC 切换为卡片模式时，优先采用当前终端的 Card 视图；未配置 PC Card 时复用已有的 Mobile Card。因此在【模块展示设计器 → 移动端卡片】配置的核心信息也能用于桌面卡片，无需另建一套字段。标题、状态、副标题、正文、Meta 和底部区域按字段身份去重，空值区域隐藏。

卡片应突出 2 至 4 个用于识别和判断记录的关键字段，通过 `Fields` 与 `ShowLabel=true` 配置可读标签；副标题也支持标签和图标，`ShowLabel=false` 明确隐藏标签。普通列表与树形列表都会补入视图依赖字段，自定义查询接口仍须返回它们。字段未显示时，先核对模块配置、字段权限和实际返回值；不要只保留标题和创建时间，也不要把密码、密钥或内部 Id 当作正文。

空白文本与空多选内容不占据展示行，数值 `0` 和布尔 `false` 仍保留；行内编辑的空字段继续显示输入控件，便于补录。不要靠增加空白高度补偿缺失内容。

底部操作区沿用模块按钮配置和显隐权限，常用操作保持清晰可辨，【更多】显示当前语言文字及展开图标；长按钮文字允许合理换行。已有行外 V8 按钮不能为了卡片美观而被隐藏或移入其它位置。升级 PC 前端后，在小、标准、大密度及亮暗主题下检查标题、字段和操作区，确认长文本不撑破卡片、按钮文字完整且移动端触控区域足够。

#### 移动端标签与小程序兼容

卡片字段引用配置 `ShowLabel=true` 时，移动端会优先使用字段对象显式配置的 `Label`；未显式配置时，从当前模块已授权加载的 `diy_field.Label` 自动补充。`ShowLabel=false` 明确隐藏标签，未配置 `ShowLabel` 时继续兼容历史显式 `Label` 行为。

小程序列表卡片内容区按实际配置字段展示，不再固定截取前四行；空值和与标题、状态、顶部标签重复的字段仍按客户端去重规则隐藏。

仅使用旧式 `MobileListFields`、`CardTitleTagFields`、`CardBottomTagFields` 时，小程序以这三组配置作为卡片字段顺序的事实源：优先采用配置项自身的 `Label`，并将三组字段全部并入列表查询，避免底部字段因不在普通列表列中而缺失。此时旧的跨端 ViewSchema 不再覆盖卡片标题、正文和标签区域；底部字段无值时仍不渲染，并回退显示创建/更新时间。

### 按钮统计角标

`PageTabs`、`MoreBtns`、`PageBtns`、`BatchSelectMoreBtns`、`ExportMoreBtns`、`FormBtns` 的对象都可增加：

```json
{
  "Id": "01K...",
  "Name": "附件",
  "ShowRow": true,
  "BadgeEnabled": true,
  "BadgeApiEngineKey": "contract_button_counts",
  "BadgeValuePath": "Data.Rows.{RowId}.01K...",
  "BadgeTone": "primary",
  "BadgeMax": 99,
  "BadgeShowZero": false
}
```

前端按当前页的 `Ids`、`ButtonKeys` 和 `SysMenuId`，以“每个不同接口引擎一次请求”的方式批量取数。若不配置 `BadgeValuePath`，推荐返回：

```js
return {
  Code: 1,
  Data: {
    Buttons: { '01K...': 12 },
    Rows: {
      'row-id-1': { '01K...': 2 },
      'row-id-2': { '01K...': 0 }
    }
  }
};
```

`Buttons` 用于 PageTabs 和页面级按钮，Key 优先使用稳定 `Id`；`Rows` 用于行按钮。行按钮配置 `BadgeField` 时直接读取当前行已查询字段；PageTabs/页面按钮配置 `BadgeField` 时读取模块 `StatisticsFields` 的页面汇总值，因此还要把该字段加入模块“统计列”。这两种字段模式都不调用接口引擎。严禁在每一行渲染时单独调用统计接口；附件、日志、子表等数量应一次批量聚合。接口失败时只隐藏角标，不阻断页签切换、按钮点击或列表加载。

### 标准视图区块

数据控件继续由 `diy-field-component` 负责，例如 Text、Select、ImgUpload、Map、RichText。以下区块不代表数据库字段，独立存放在 `form-view-blocks`：

| 区块 | 用途 |
| --- | --- |
| `EntityHero` | 背景、图片、标题、副标题、状态徽标与关键指标。 |
| `MetricStrip` | 字段值、关联数量、聚合结果或接口引擎指标。 |
| `ActionGrid` | 图标化快捷入口和业务动作。 |
| `ResponsiveSection` | PC 1 至 4 列、移动端单列的详情分组与折叠。 |

详情模式使用只读详情渲染器，不把所有字段伪装成禁用输入框；编辑模式继续复用完整表单控件、校验、数据源和后端表单事件。未被视图区块显式引用的 PC 字段必须进入兜底分组，保证字段完整度不低于原表单。

### 跨端动作

小程序不会下载或执行 `V8Code`。跨端按钮使用声明式动作：

- `ActionType`：`ApiEngine`、`OpenDetail`、`OpenList`、`OpenForm`、`Navigate`、`Dial`、`Scan`、`Map`、`Refresh`、`Back`、`Copy`。
- `ParamMap`：支持 `$form.Field`、`$user.Field`、`$menu.Field` 白名单绑定。
- `VisibleWhen`：字段、操作符和值组成的声明式显隐条件，不使用 `eval`。
- `Confirm`、`SuccessMessage`、`SuccessActions`：确认、成功提示和后续刷新/跳转。
- 涉及校验、事务、跨表写入和数据权限的逻辑必须放到接口引擎或 `SubmitBeforeServerV8` / `SubmitAfterServerV8`。

PC 可继续兼容历史按钮 V8，但跨端视图只向小程序输出规范化后的安全动作。客户端调用时携带当前授权模块的真实 `_SysMenuId`；接口引擎仍在服务端可信执行链中运行。

UniApp 通用模块列表将 `MoreBtns[].ActionSchema` 放入行卡片的“更多”；详情合并 `FormBtns`、`MoreBtns` 与视图 `Layout.Actions`，按动作 `Key` 去重。详情常用动作与编辑并排放在底部固定操作栏，其他动作收进“更多”，不再占用表单 Tab 上方空间。按钮只有 PC `V8CodeShow` 时，必须同时配置声明式 `VisibleWhen` 才能显示在移动端；写入权限仍由后端验证。此行为需要更新 UniApp 客户端源码并重新编译。

详情头部使用 `Layout.Hero.TitleField`、`FallbackTitleField`、`MetaField`、`StatusField`、`Icon`、`Background` 和 `Metrics` 配置，客户名称等辅助文字使用 `MetaField`，不要使用未支持的 `SubtitleField`。无业务图标的通用列表统计使用居中条数卡片，不展示平台占位图标。

UniApp 详情中的 JSON 历史记录可用字段 `Config.ReadonlyView` 声明时间线，例如：

```json
{"ReadonlyView":{"Type":"Timeline","TitleField":"Result","TimeField":"At","Fields":[{"Name":"Name","Label":"人员"},{"Name":"Reason","Label":"说明"}],"ToneMap":{"成功":"success","失败":"danger"},"EmptyText":"暂无记录"}}
```

数据仍保存为 JSON 数组；只读组件按时间倒序显示声明的文字字段，不输出未映射的内部 ID 或嵌套对象。通用模块详情自动将时间线排为整行，默认显示最近三条，更多记录逐批展开；旧数据解析失败显示友好提示，不退回原始 JSON。此能力需要更新 UniApp 客户端；不改变 PC 编辑控件和服务端写入权限。

## 打开方式
### **Diy**
>* 以表单引擎渲染，打开是一个表格

### **CodeForm**

由表单设计器生成独立 Vue 3 页面，在已构建并发布的 MicroService 中运行。菜单仍绑定原 `DiyTableId`，同时填写 `MicroServiceId`、`MicroServicePageId`、`MicroServiceKey` 和 `MicroServiceRoutePath`；宿主将真实 `sysMenuId` 传给页面，生成页以 `_SysMenuId` 调用 FormEngine。不能用未发布的源码或无权限的直链替代菜单入口。

```json
{
  "OpenType": "CodeForm",
  "DiyTableId": "原表 Id",
  "MicroServiceKey": "microi-generated-forms",
  "MicroServiceRoutePath": "/forms/biz_order"
}
```

MCP Manifest 可通过 `microServiceKey + microServiceRoutePath` 解析当前租户的两个微服务 Id；使用 `microi_create_module` 时需传入已回读的 `microServiceId` 和 `microServicePageId`。升级模块引擎官方应用后才会出现该选项。设计器保存 Vue 源码后，还需构建、发布微服务，再切换菜单；已有人工作码时需手工合并，设计器不会覆盖。

### **Component**
>* 以定制vue组件打开，需要填写定制组件路径

### **Iframe**
>* 以iframe模式打开

菜单 URL 可填写 `/iframe/` 加原始页面地址；框架会把整个嵌入地址编码为一个路由片段。
从外部构造深链接时使用 `'/iframe/' + encodeURIComponent(pageUrl)`，避免嵌入页面的
`?OsClient=...`、`&` 和 `#` 被解析成框架参数。登录回跳保留原深链接与菜单标题，
不会再次解码嵌入页面内部的 `%26`、`%2F` 等参数；旧版未编码地址会自动规范化。

```
//如要打开百度，则需要设置url地址为：/iframe/https://baidu.com
//可以在地址中跟上系统当前登录用户的token值，如：/iframe/https://baidu.com?token=$V8.CurrentToken$
```
#### 地址接口引擎
>* 当打开方式选择为**Iframe**时，可选择动态返回地址的接口引擎，以实现第三方系统的单点登录
::: details 展开查看 JavaScript 代码（22 行）
```js
//先取缓存
var cacheTokenKey = `Microi:${V8.OsClient}:IotToken-meslogin-jwlrd`;
var cacheToken = V8.Cache.Get(cacheTokenKey);
if(cacheToken){
  return { Code : 1, Data : 'https://第三方系统apibase/mg-ui/#/auto-login?token=' + cacheToken }
}
var result = V8.Http.Post({
  Url : 'https://第三方系统apibase/api/third/findAccessToken',
  PostParam : {
    userName : '账号',
    password : '密码',
  },
  // ParamType : 'json',
})
var resultObj = JSON.parse(result);
if(resultObj.code == 0 && resultObj.data && resultObj.data.token)//表示成功
{
  //缓存token
  V8.Cache.Set(cacheTokenKey, resultObj.data.token, '3.00:00:00');//缓存3天
  return { Code : 1, Data : 'https://第三方系统apibase/mg-ui/#/auto-login?token=' + resultObj.data.token};
}
return { Code : 0, Data : resultObj, Msg : result };
```
:::

### **SecondMenu**
>* 含子菜单的上级菜单

后台侧栏会自动给有可见子菜单的父级图标加一层轻微的圆形背景（`50%` 圆角）；叶子菜单图标保持无背景。该效果随当前侧栏文字色适配租户主题色及浅色／深色模式，无需增加菜单字段或单独配置。使用新版 `Microi.Client` 前端即可看到，单独安装或更新应用商城资源不会替换旧版前端样式。

### **Report**
>* 虚拟报表

## 树形+表格（左右结构）

适用于“左侧按项目、分类或组织导航，右侧显示关联数据列表/表单”的业务页面。目标菜单使用组件模式：

```json
{
  "ComponentName": "树形+表格",
  "ComponentPath": "/diy/left-right/LeftTreeJoinRightForm"
}
```

页面配置保存在 `diy_LeftJoinRightView`。同一菜单应只有一条有效配置，保存前按【关联菜单】回读并复用，避免重复配置造成命中不确定。

官方【表单引擎】应用从 `v7.7.8` 起，在【表单引擎字段】页面使用此配置：左侧分页显示 `diy_table` 的“表名 · 表说明”，支持按表名或说明搜索；选表后按 `diy_table.Id = diy_field.TableId` 显示该表全部字段，点击【全部】恢复完整字段列表。初始化查询的 `_SelectFields` 必须显式包含 `Id`，不能只取名称和说明，否则树节点显示正常但无法关联右侧字段。应用包同时携带该菜单、左右结构配置表定义及唯一配置行，无需新增页面源码。

### 核心配置

| 配置项 | 说明 |
| --- | --- |
| `GuanlianCD`（关联菜单） | 当前右侧业务菜单链，末级为当前菜单 `sys_menu.Id`。 |
| `ShuxingGLCD`（树形关联菜单） | 左侧主数据菜单链。 |
| `GuanlianBD`（关联表单） | 左侧主表，例如 `xiangmuguanli`。 |
| `FubiaoGLZD`（父表关联字段） | 左表关联键，通常为 `Id`。 |
| `ZibiaoGLZD`（子表关联字段） | 右表外键，例如 `XiangmuID`、`ProjectId`；必须以实时表结构为准。 |
| `GuanlianPPLJ`（关联匹配逻辑） | 普通主外键使用 `=`。 |
| `ZuobianZSZJ` / `YoubianZSZJ` | 左侧通常为 `树形控件`；右侧可选 `表格`、`表单`、`表单/表格`。 |
| `ShuxianSZDM`（树显示字段名） | 必须和初始化 V8 返回对象的属性名一致。 |
| `ChushiHDM`（初始化代码） | 读取 `V8.Form._PageIndex/_PageSize/inputText` 获取左树当前页，最终返回 `Data` 和 `DataCount`。 |
| `ZuoyouXSZB`（左右显示占比） | 24 栅格比例，例如 `6/18`，`/` 是必要分隔符。 |
| `ShubiaoT` | 左侧标题。 |
| `ShumoHSS`、`ShuxiaLSS`、`ShusouSAN`、`ShushuaX` | 模糊搜索、搜索字段下拉、搜索按钮、刷新按钮。 |
| `ShudingJXZ`、`ShuxinZ`、`ShubianJ`、`ShushanC` | 顶级新增、节点新增、编辑、删除；仅在业务允许时开启。 |
| `ShujieDDJSJ`、`JiedianANXSSJ` | 节点点击事件、节点按钮显示事件 V8。 |
| `YincangBSF` | 节点值命中时隐藏右侧区域。 |
| `TanchuangLX`、`TanchuangDX` | 树节点维护弹窗类型与大小。 |
| `LanjiaZ`、`LanjiaZDM` | 大数据树懒加载开关与代码。 |

左树也必须分页。组件默认每页 20 条，允许切换 10/20/50/100 条；搜索会回到第一页。初始化代码示例：

```js
var form = V8.Form || {};
var pageIndex = Math.max(1, parseInt(form._PageIndex || 1, 10));
var pageSize = Math.min(100, Math.max(1, parseInt(form._PageSize || 20, 10)));
var keyword = String(form.inputText || '').trim();
var query = {
    _SelectFields: ['Id', 'Code', 'Name'],
    _OrderBy: 'CreateTime',
    _OrderByType: 'DESC',
    _PageIndex: pageIndex,
    _PageSize: pageSize
};

if (keyword) {
    query._Where = [
        ['Code', 'Like', keyword],
        ['OR', 'Name', 'Like', keyword]
    ];
}

var result = await V8.FormEngine.GetTableData('xiangmuguanli', query);

if (result.Code !== 1) {
    V8.Result = result;
    return;
}

V8.Result = {
    Code: 1,
    Data: (result.Data || []).map(function (item) {
        return {
            Id: item.Id,
            TreeTitle: [item.Code, item.Name].filter(Boolean).join(' '),
            Code: item.Code,
            Name: item.Name
        };
    }),
    DataCount: Number(result.DataCount || 0),
    PageIndex: pageIndex,
    PageSize: pageSize
};
```

此时配置 `ShuxianSZDM=TreeTitle`、`FubiaoGLZD=Id`。右侧表格根据 `ZibiaoGLZD = 当前节点.Id` 查询；点击【全部】时清除关联条件。

需要“主部门或兼职部门”等复合关系时，可在节点点击事件 `ShujieDDJSJ` 中返回结构化筛选：

```js
var id = String(V8.Form.Id || '');
V8.Result = { PropsWhere: [
    { Name: 'DeptId', Type: '=', Value: id, GroupStart: true },
    { AndOr: 'OR', Name: 'DeptIds', Type: 'Like', Value: '"' + id + '"', GroupEnd: true }
] };
```

字段名和 Id 的存储格式应先回读确认。组件深复制 `PropsWhere` 数组；明确空数组会清除节点筛选，
缺少该结果或类型不正确时继续原单外键规则。异步事件只接受当前节点结果，快速切换不会被旧响应覆盖。
这里使用结构化条件，不接收 SQL；后端菜单权限、表权限和数据范围保持生效。
系统账号、角色管理和部门管理的组织树共用个人宽度与收起偏好。桌面端默认宽 240px，可拖动右边缘调整。收缩按钮与刷新按钮在同一工具栏排列。

加载期间组件显示“正在加载项目...”，不会先显示“暂无数据”；并发搜索/翻页只接受最后一次请求结果，避免旧页覆盖新页。禁止用大 `_PageSize` 一次拉取完整项目表。

### 移动端与验收

- 手机端不把左树堆在数据列表顶部。右侧列表占满页面，顶部“项目目录”按钮从左侧打开宽度 `88%`、高度 100% 的树形抽屉。
- 抽屉带遮罩、关闭按钮并支持点击遮罩或 Esc 关闭；选择节点后自动关闭，同时保留筛选结果。
- 左树在抽屉内独立滚动，搜索、分页、每页条数切换均可操作。
- 禁止用固定高度或祖先 `overflow:hidden` 截断卡片、分页、底部按钮。
- 至少验证桌面 1440x900 与手机 390x844：20 条分页、切换每页条数、搜索、节点筛选、全部、刷新、抽屉打开/关闭、右侧新增自动写入外键，以及树和列表都能滚动到底。

## 数据源配置
>* **关联表**：join哪些表，设置表的别名

>* **查询列**：select哪些字段

### 关联字典按当前语言取值

产品名称等已有译文的业务字段，可以通过 `SqlJoin` 关联多语言字典，并在「查询列」中选取关联表的显示字段。例如，字典按料号和语言代码保存名称时，可以使用下列关联条件。

```sql
LEFT JOIN product_language B
  ON B.ProductNo = A.ProductNo AND B.Locale = '$Query.Lang$'
```

`$Query.Lang$` 只在查询的关联条件中展开，优先取本次请求的语言，并统一为 `zh_cn`、`vi_vn` 等格式。请求语言缺失或格式无效时，先使用登录会话语言，再回退到 `zh_cn`。请按字典的实际列名和语言代码配置关联，并将该占位符用于名称、规格等展示值。用户、角色和行权限继续使用可信身份与原有的 `$CurrentUser.*$`。

「Join 关联 SQL」保存表关联，「最终数据权限条件」保存 `WHERE` 的行过滤条件。仅配置展示关联且未设置行过滤时，后者可以为空。旧配置将完全相同的关联 SQL 同时写入两处时，查询只使用 `SqlJoin` 中的关联。

### 计算条件筛选

PC 普通列表可在模块 `ViewSchema` 顶层配置 `ListQueryOption`，把数据库计算结果作为「更多搜索」的一项单选条件。它使用独立查询接口，适合由现有字段实时推导的分类。

```json
{
  "ListQueryOption": {
    "Label": "处理时效",
    "Placeholder": "全部时效",
    "ApiEngineKey": "task-timeliness-query",
    "ExportApiEngineKey": "task-timeliness-query",
    "Options": [
      { "Value": "overdue", "Label": "超时" },
      { "Value": "onTime", "Label": "未超时" }
    ]
  }
}
```

合并配置时保留既有 `Views`。浏览器选中选项后向当前租户的接口发送 `ListQueryOption`、`_SysMenuId` 和已有筛选、排序、分页参数。接口按白名单解析选项，在当前登录用户的菜单和数据范围内先筛选再分页，返回 `Code`、`Data` 和 `DataCount`。清除选项后使用模块原查询。

可选的 `ExportApiEngineKey` 指定计算条件生效时的 Excel 导出接口，允许与查询接口共用。标准导出按钮同时发送 `ListQueryDownload: true`、当前选项及全部已生效筛选条件。导出接口须校验该菜单的导出权限，复用列表的条件和行级范围，返回所有命中记录的工作簿。未配置导出接口时，先清除计算条件再使用原模块的导出入口。

>* **多级表头**：`sys_menu.TableHeaders` 填写 JSON 数组；每组 `Label` 为合并表头标题，`Fields` 为当前可见且连续的查询列字段名。例如：

```json
[
  { "Label": "人数（人）", "Fields": ["Total", "Male", "Female"] },
  { "Label": "学历（人）", "Fields": ["Master", "Bachelor"] }
]
```

分组内可再使用 `Children` 建立更深层表头。未配置或 JSON 错误、字段重复、列不连续时保留普通单层表头，防止数据列错位。排序、筛选、行操作仍使用原字段。需要模块引擎官方应用 v8.4.3 和支持 `ModuleMultiHeaderV1` 的新版客户端；AI 可在 Manifest 的 `modules[].tableHeaders` 中填写同样的数组。

如需三级表头，可用 `[{"Label":"人员","Children":[{"Label":"人数（人）","Fields":["Total","Male","Female"]},{"Label":"学历（人）","Fields":["Master","Bachelor"]}]}]`。`Children` 中每个子组仍需 `Label` 和 `Fields`（或继续嵌套 `Children`），所有底层字段在实际表格中必须连续。

模块引擎【更多配置】新增两个独立开关：`HideTableBanner` 对应“关闭表格顶部 Banner 区域”，`HideFormBanner` 对应“关闭表单顶部 Banner 区域”。默认均为关闭，即两个 Banner 正常显示。开启后对应 Banner 不渲染，其专属统计接口也不会执行；按钮角标等其它功能接口保持正常。AI 可在 Manifest 模块中传 `hideTableBanner: 1` 或 `hideFormBanner: 1`。这些开关仅控制当前模块，不修改 `diy_table.FormPresentation` 的共享配置。

### 表单工具栏显隐

在【模块设计 → 更多配置】中为当前模块设置以下开关。

| 开关 | `sys_menu` 字段 | Manifest 属性 | 开启后的效果 |
| --- | --- | --- | --- |
| 隐藏表单字段搜索 | `HideFormFieldSearch` | `hideFormFieldSearch` | 隐藏表单的字段定位框 |
| 隐藏表单数据搜索切换 | `HideFormRecordSearch` | `hideFormRecordSearch` | 隐藏记录搜索、切换和条数 |
| 隐藏表单数据总数统计 | `HideFormRecordCount` | `hideFormRecordCount` | 只隐藏工具栏中的「共 N 条」，保留记录搜索和切换 |

`1` 隐藏，`0` 或空值沿用默认显示规则。列表的搜索、分页和工作台记录列表照常使用。
存量环境可升级模块引擎官方应用，并使用支持该设置的 PC 前端。

可以对吾码 AI 说「把个人薪资模块的表单总数隐藏，保留字段搜索和记录切换」。AI 根据菜单名和路由确认目标模块，用 `microi_update_module` 更新 `HideFormRecordCount` 并回读。

>* **不显示列**：有些id字段select后不需要显示在表格上

### 字段权限

在【数据源 → 字段权限】开启控制后，可以按角色、人员、部门、岗位建立权限组，并逐列设置“可见”和“可编辑”。岗位选择平台 `diy_job` 的 `JobName`，根据用户 `sys_user.Jobs` 中的岗位 Id 匹配，独立于角色 `RoleIds`；部门同时匹配用户主部门和关联部门。同一组中选择多个对象表示任一对象匹配；选择“所有用户”表示普通用户均匹配。

默认权限作用于未被权限组覆盖的字段；多个匹配组对同一字段的限制取交集，因此任一组禁止查看或编辑，该字段就会被隐藏或只读。隐藏字段同时禁止编辑。平台超级管理员保留管理权限，普通角色、人员、部门和岗位按配置执行。

字段权限作用于表格、卡片、表单和表内编辑，也由 FormEngine 在查询、筛选、排序、统计、导出、写入和导入时校验。隐藏字段不会出现在返回数据中；利用隐藏字段筛选或排序、写入只读字段会被拒绝。客户端不传菜单时，后端仍按该表已启用的模块字段限制校验。匿名读取仍须满足表单原有匿名策略，并按主库中的字段限制执行；匿名请求不会继承已登录管理员的字段权限。可信服务端业务引擎保留其原有权限边界。

配置存储在 `sys_menu.FieldPermissions`，协议为 `Version:1`。规则包含 `Everyone`、`Roles`、`Users`、`Departments`、`Jobs` 和 `Fields`；授权对象数组保存 Id，字段项为 `{ "Name": "Salary", "Visible": true, "Editable": false }`。默认使用可视化设计器配置，避免遗漏字段或写入错误 JSON。查询返回的 `DataAppend.FieldAccess` 仅包含当前用户的最终字段能力，不暴露权限组名单。需要模块引擎官方应用 v8.4.4 及对应新版平台。

### 拖动排序（树形、普通列表与子表）

在【数据源 → 更多】开启【拖动排序】，选择一个可编辑的数值型【拖动排序字段】，例如 `Sort`，并将其设为默认升序。当前用户还需有编辑权限。拖动行前的六点手柄到目标行上半部或下半部，表示移到目标之前或之后；也可聚焦手柄后使用 `Alt + ↑/↓` 调整顺序。树形表另外支持放到目标行中部成为其子级，以及拖到顶部根级区域移为根节点。

内置接口引擎 `mci-tree-drag-sort` 负责业务排序。每次移动会把受影响的旧父级、新父级下全部同级记录重排为 `10、20、30…`，同时维护父级、祖先链和有无子级标记。不能把节点移入自身或后代；界面过期、目标消失或任一受影响记录无编辑权限时，整次移动回滚并提示刷新。排序不受当前页或筛选结果的截断影响。

普通列表只调整行顺序；嵌套子表携带完整 `TableChildAuth` 父记录授权链，只重排当前父记录下的明细，不能跨父记录移动。父记录须已保存，查看模式、只读子表和虚拟统计报表不开放排序。自定义查询接口、扩展数据库，以及没有明确子表父记录且带 SQL Where/Join 的普通模块暂不支持此入口。更新仍执行原表单事件，任一行失败整批回滚。

模块引擎 v8.4.7 的快照读取不再取得写锁或等待排序接口的全局分布式锁；保存时保留数据库锁和快照冲突检查，并只更新实际变化的行。图标和普通列表入口需要配套新版 PC 前端，单独安装应用包不会替换前端文件。

配置继续存储在 `sys_menu.TreeDragSortEnabled` 和 `TreeDragSortField`。Manifest 对应 `treeDragSortEnabled`、`treeDragSortField`，MCP 可通过 `microi_update_module` 增量配置并回读。表、字段和父级结构只能从服务端模块配置解析，接口不能指定任意表名或排序列。

>* **可排序列**：哪些字段可以排序

>* **默认排序列**：默认多字段排序

>* **可搜索列**：哪些字段可以被搜索

>* **统计列**：哪些字段需要统计

>* **开启表内编辑**：开启表内编辑后，还需设置可编辑列

>* **Join关联**：自由编写关联表的条件

>* **Where条件**：自由编写where条件，实现权限控制
示例[每个人只能查看自己的数据，或者上级可以查看同部门下级的数据]：

(A.UserId = '$CurrentUser.Id$' OR (B.Level > $CurrentUser.Level$ AND B.DeptCode LIKE '$CurrentUser.DeptCode$%'))

注意：默认选择的DIY表已经占用了表别名A。

可使用的变量名：$CurrentUser.Id$、$CurrentUser.Level$、$CurrentUser.DeptId$、$CurrentUser.DeptCode$、$yyyy$、$yyyy-MM$（日期格式依次类推）

>* **导入模板**：提前做好导入模板让用户下载

通用【导入】弹层默认宽度为页面的 80%，支持 `.xls`、`.xlsx` 和 `.csv`；CSV 会自动识别 UTF-8/GBK 编码及常见分隔符。选择文件后先自动识别工作表、单行/多级表头、数据起止行和字段映射，再按每页 15 条预览；用户确认后才正式上传导入。即使一个字段也未匹配，数据预览仍展示识别范围内的全部源列、源行，未匹配列头以红色提示；若识别可信度低，可人工指定表头/数据行范围并逐列映射。

【列映射】之后的【原始工作簿】页签直接渲染完整源文件，用于核对所有工作表、复杂/合并表头、图片、说明文字、样式及原始数据，不受当前表字段是否匹配影响。CSV 会以识别后的编码和分隔符转换为只读表格后完整预览。模板发布前仍应使用真实文件验收。

部分 OpenPyXL 或第三方工具生成的 `.xlsx` 会用等价的 DrawingML 默认命名空间保存图片。前端只对预览副本做命名空间兼容规范化，以保证锚定图片可渲染；用户确认后上传和服务端复核的始终是未经改写的原始文件。

>* **表格分页序号递增**：非第一页序号继承页码

## 接口替换
>* **查询接口替换**
>* 所有的接口替换地址均支持$ApiBase$、$CsClient$变量，自动从系统设置中获取

>* **[新增]模式**
>支持**弹窗**和**表内**

>* **导入接口替换**
::: details 展开查看 JavaScript 代码（53 行）
```js
//可以使用接口引擎实现导入接口，一旦替换了导入接口，那么导入进度（redis）也一定要设置
if(!V8.Param.TableId){
    return { Code : 0, Message : '必须指定一个TableId，以标记正在导入哪张表！' }
}
//判断当前表是否正在导入中，防止重复导入
var isImportingKey = `Microi:${V8.OsClient}:ImportTableDataStart:${V8.Param.TableId}`;
var importStepKey = `Microi:${V8.OsClient}:ImportTableDataStep:${V8.Param.TableId}`;
var importStepList = [];
if(V8.Cache.Get(isImportingKey) == '1'){
    return { Code : 0, Message : '注意：有数据正在导入！请导入结束后再操作。若进度异常，请联系系统管理员！' }
}
V8.Cache.Set(isImportingKey, '1');//标记正在导入

//写进度
importStepList.push(DateNow('yyyy-MM-dd HH:mm:ss') + '：正在读取文件数据...');
V8.Cache.Set(importStepKey, JSON.stringify(importStepList));

// 获取弹层确认后的解析范围，并在服务端按原文件重新解析
var filesByteBase64 = V8.FilesByteBase64;
var base64String = Object.values(filesByteBase64)[0];
var importMeta = JSON.parse(V8.Param._ImportMetaJson || '{}');
var errorPolicy = V8.Param._ImportErrorPolicy || importMeta.ErrorPolicy || 'RollbackAll';
if (errorPolicy !== 'RollbackAll' && errorPolicy !== 'ContinueOnError') {
  V8.Cache.Set(isImportingKey, '0');
  return { Code: 0, Msg: '不支持的导入错误处理策略' };
}
var dataList = V8.Office.ExcelToList({
  FileByteBase64: base64String,
  FileType: importMeta.FileType || V8.Param._ImportFileType,
  FileName: V8.Param._ImportFileName,
  SheetIndex: importMeta.SheetIndex == null ? 0 : importMeta.SheetIndex,
  HeaderStartRow: importMeta.HeaderStartRow,
  HeaderEndRow: importMeta.HeaderEndRow,
  DataStartRow: importMeta.DataStartRow,
  DataEndRow: importMeta.DataEndRow,
  Columns: importMeta.Columns || []
});
if (dataList.Code !== 1) return dataList;
// CSV 由服务端独立识别编码和分隔符；可与浏览器元数据交叉复核
if (importMeta.FileType === 'csv' && dataList.DataAppend) {
  if (importMeta.Encoding && importMeta.Encoding !== dataList.DataAppend.Encoding) {
    return { Code: 0, Msg: 'CSV 编码复核不一致，请重新上传后确认预览。' };
  }
  if (importMeta.Delimiter && importMeta.Delimiter.replace('\t', '\\t') !== dataList.DataAppend.Delimiter) {
    return { Code: 0, Msg: 'CSV 分隔符复核不一致，请重新上传后确认预览。' };
  }
}
dataList.Data.forEach(item => {
  item.AAA = 111;
});

//写进度
importStepList.push(DateNow('yyyy-MM-dd HH:mm:ss') + "：已读取【" + dataList.Data.length + "】条数据！");
importStepList.push(DateNow('yyyy-MM-dd HH:mm:ss') + `：已导入【0】条数据...`);
V8.Cache.Set(importStepKey, JSON.stringify(importStepList));

var errorList = [];
var successCount = 0;
for (var index = 0; index < dataList.Data.length; index++) {
  var item = dataList.Data[index];
  try {
    // 示例只演示策略控制。正式接口必须先从 diy_field 权威配置重算唯一规则：
    // 每个 Alone 字段各自判断，全部 All 字段共同判断；命中同一 Id 修改，否则新增。
    var writeResult = V8.FormEngine.AddFormData('tableName', item, V8.DbTrans);
    if (!writeResult || writeResult.Code != 1) {
      throw new Error((writeResult && writeResult.Msg) || '导入失败');
    }
    successCount++;
  } catch (error) {
    var rowError = { ExcelRow: item._ExcelRow || index + 1, Msg: error.message || String(error) };
    errorList.push(rowError);
    importStepList.push(DateNow('yyyy-MM-dd HH:mm:ss') + `：第【${rowError.ExcelRow}】行失败：${rowError.Msg}`);
    if (errorPolicy === 'RollbackAll') {
      V8.Cache.Set(isImportingKey, '0');
      V8.Cache.Set(importStepKey, JSON.stringify(importStepList));
      return { Code: 0, Msg: rowError.Msg, Data: { Added: 0, Updated: 0, Failed: 1, Errors: errorList } };
    }
  }
  //写进度（覆盖进度行）
  importStepList[2] = DateNow('yyyy-MM-dd HH:mm:ss') + `：已处理【${index + 1}】条，成功【${successCount}】条，失败【${errorList.length}】条...`;
  V8.Cache.Set(importStepKey, JSON.stringify(importStepList));
}
//写进度
importStepList.push(DateNow('yyyy-MM-dd HH:mm:ss') + `：导入结束，成功【${successCount}】条，失败【${errorList.length}】条。`);
V8.Cache.Set(importStepKey, JSON.stringify(importStepList));
V8.Cache.Set(isImportingKey, '0');//取消标记正在导入
return { Code: 1, Data: { Added: successCount, Updated: 0, Failed: errorList.length, Errors: errorList } };
```
:::

上例中的 `AddFormData` 仅用于展示错误策略，不是完整 Upsert。正式自定义导入必须读取当前 `diy_table/diy_field` 权威配置：每个 `Unique=1 + Config.Unique.Type=Alone` 字段是一条独立规则，全部 `Type=All` 字段组成一条组合规则；任一完整规则命中同一 Id 后按 Id 调用 `UptFormData`，均未命中才 `AddFormData`。不同规则命中不同 Id、或一条规则命中多条数据时必须按行报错。弹层传入的 `_ImportUniqueRulesJson` 只用于用户提示和诊断，不能替代服务端重算。

`RollbackAll` 返回 `Code:0` 由平台整体回滚；`ContinueOnError` 捕获行错误后最终返回 `Code:1` 让成功行提交。接口引擎中禁止手动 `Commit/Rollback`。如果底层数据库异常已使事务失效，必须先做整批预校验或使用独立幂等行操作，不能伪报继续成功。

>* **导入进度接口替换**
```js
if(!V8.Param.TableId){
    return { Code : 0, Message : '必须指定一个TableId，以标记要获取哪张表的导入进度！' }
}
//获取进度
var importStepStr = V8.Cache.Get(`Microi:${V8.OsClient}:ImportTableDataStep:${V8.Param.TableId}`);
return { Code ：1, Data : JSON.parse(importStepStr) };
```

>* **导出接口替换**：见相关文章：
>[Microi吾码-自定义导出Excel](https://microi.blog.csdn.net/article/details/143619083)
>[micori吾码-使用接口引擎实现自定义导出excel](https://microi.blog.csdn.net/article/details/143849425)

## 动态按钮

角色维护通过菜单授权中的稳定按钮 Id 决定谁可用按钮。`V8CodeShow` 继续检查记录状态、表单模式等业务条件。授权成功但按钮仍隐藏时，检查当前用户是否包含被授权角色、目标菜单和按钮 Id 是否匹配、对应业务条件是否返回 `false`。微服务内部自行渲染的按钮由该微服务读取权限并控制显示，菜单授权保存成功后还需验证微服务实际执行的条件。新增角色时，业务脚本应读取动态授权，避免写死角色名或角色 Id。
>* **表单更多按钮**

>* **行更多按钮**

>* **更多导出按钮**

>* **批量选择更多按钮**
添加至少一个批量选择更多按钮后，数据列表会自动打开批量勾选功能
```js
//批量删除数据
var selectData = V8.SelectedData;
if(selectData.length == 0){
  V8.Tips('请选择要删除的数据！', false);
  return;
}
V8.ConfirmTips(`确认批量删除选中的[${selectData.length}]条数据？`, async function(){
  var ids = selectData.map(item => { return item.Id });
  var result = await V8.FormEngine.DelFormData('diy_order', {
    Ids : ids
  });
  if(result.Code != 1){
    V8.Tips('删除失败：' + result.Msg, false);
    return;
  }
  V8.Tips('删除成功！');
  V8.RefreshTable({ _PageIndex : 1 })
});
```

>* **页面更多按钮**

>* **页面多Tab**

页面多 Tab 支持以下模式：

桌面列表从上到下显示模块 Banner、操作与搜索条件、页面多 Tab、数据列表。页面多 Tab 紧贴数据列表上方，切换当前数据分类。关闭 Banner、没有可见页签或未配置外部搜索条件时，对应区域自然收起。

在【模块设计 → 按钮 → 页面多Tab】拖动行并保存即可调整显示顺序。列表按保存的 `PageTabs` 数组顺序显示，默认打开第一项有权限查看的页签。链接中的 `Tab` 参数仍可打开指定的可见页签。

数据列表的选中页签使用跟随主题色的独立浅底。页签超过可用宽度时，桌面端可通过两侧箭头查看其余页签，手机端可横向滑动。

- 仅筛选当前模块：在 `PageTabs` 项中配置 `FilterWhere`，例如 `[["Status", "=", "待处理"]]`。`[]` 表示显示当前账号有权查看的全部记录。条件值可用 `$CurrentUser.Id$` 引用当前用户。页签沿用当前模块的读取权限，`V8CodeShow` 仍控制显隐。
- 执行脚本：在当前模块执行 `V8Code`。旧版 PC 可继续使用这一字段作为筛选页签的兼容写法。
- 配置【关联模块】：保存目标 `sys_menu.Id` 到 `TargetSysMenuId`。点击后在当前 `diy-table` 实例内重新加载目标模块的 `sys_menu / diy_table / diy_field`，入口路由、面包屑、顶部访问标签和模块 Hero 保持不变，URL 只替换 `Tab` 查询参数。目标菜单可以设置 `Display=0、AppDisplay=0` 隐藏导航入口，但仍需给当前角色分配菜单权限；未授权目标不会因页签关联而绕过菜单和表权限。

在【模块设计 → 按钮 → 页面多Tab】中，【关联模块】列使用可搜索的菜单树展示模块名称并保存目标 Id。跨表页签的隐藏目标菜单应统一挂在入口菜单下面，设置 `ParentId=入口菜单Id、Display=0、AppDisplay=0、HasChild=0、PageTabs=[]`；入口菜单保持 `HasChild=0`，因此仍可直接点击打开，不会被隐藏子项变成只能展开的目录。

每个 PageTab 还可配置 `BadgeEnabled` 和 `BadgeApiEngineKey` 显示数字角标；`BadgeValuePath` 可直接指定返回路径，例如 `Data.Buttons.pending-tab`。同一接口引擎会按页签合并调用，并收到 `ButtonKeys`、当前筛选条件和模块上下文，适合“待办 12 / 已完成 86 / 异常 3”这类可行动统计。若使用 `BadgeField`，它读取模块“统计列”的页面汇总值；不要在 Tab 的 `V8Code` 中再次单独请求数量。

关联模块适合一个业务入口下不同页签分别使用不同 `diy_table`、字段、列表模板、查询接口替换或按钮配置的场景。PageTabs 只需由入口模块维护一组；目标模块负责各自的表、字段、查询和按钮配置，不得重复复制同一组 PageTabs。运行时会保留入口 PageTabs 的显隐、角标与 Hero，并用请求版本号丢弃快速切换产生的旧响应；不要在前端 mixin 中按菜单名或表名写死数据源。

顶层列表加载或进行跨模块切换时按配置展示骨架。已配置 PageTabs 时，骨架按工具栏、页签、列表排列。已隐藏的 Banner 跳过标题和指标骨架。

```json
[
  {
    "Id": "01K...",
    "Name": "本地记录",
    "TargetSysMenuId": "目标sys_menu.Id",
    "IsVisible": true,
    "BadgeEnabled": true,
    "BadgeApiEngineKey": "module_tab_counts",
    "BadgeValuePath": "Data.Buttons.01K...",
    "BadgeTone": "danger",
    "BadgeRefreshSeconds": 60
  }
]
```

## 平台支持的URL参数
>* ShowClassicTop：若设置为0，则不显示经典顶部内容。默认值为1
>* ShowClassicLeft：若设置为0，则不显示经典左侧菜单。默认值为1
>* FormDataId：数据列表默认打开哪一条数据
```js
https://os.itdos.com/#/notice?ShowClassicTop=0&ShowClassicLeft=0&FormDataId=b8348d26-b395-4313-b97d-6e41f9ff5270
```
