---
name: microi-form-engine
description: Microi 表单引擎设计与控件配置指南。用于创建或修改 diy_table、diy_field、全部表单控件、关联选择回填、日期时间精度、字段属性、数据源、子表、关联表单、定制组件、布局和字段事件。
---

> **Microi吾码基础规范（强制）：** 任何 AI 模型与宿主每次新建或接续吾码任务，先完整读取 `../workspace-conventions/SKILL.md`，必须执行版本播报、`@microi.net/cli` 后台自动升级、Skills/MCP 同步和进度播报。安装与诊断读取 `../microi-codex-installer/SKILL.md`；更新失败延后重试，不阻断当前工作。

# Microi 表单引擎设计

后台业务先用表单引擎覆盖主要操作，组合字段、列表、事件、工作流和接口引擎。主从查询有特殊条件时，可在 PC 子表配置 `Config.TableChild.ListApiEngineKey`，用只读接口统一处理列表和横幅计数。按当前会话与 `_TableChildAuth` 校验父记录权限，从授权数据重新计算关联条件，并返回 `Code`、`Data`、`DataCount`。只有关键交互无法由原生页面完成时才转用前端微服务。

## 已有物理表加载

表单管理的 `PageBtns` 通过 `V8.OpenAppDialog` 打开平台微服务
`microi-platform-service /physical-table-import`，目录和加载统一调用受管接口
`platform-physical-tables`。`Action=Databases/Tables/Columns/Load`，数据库使用当前租户
`microi_database.Id`，空字符串代表主库；加载同时传精确 `ConfirmTableName`。
后端必须已包含 `V8.Method.ManagePhysicalTables`，缺失时明确升级要求，不能伪造空清单。

物理身份按 `DataBaseId + Name` 判断，主库兼容 null/空字符串；不同扩展库的同名表不得
互相标记为已加载。回读与后续表单操作优先使用表单 Id。目录保留已加载表和字段预览，
重复加载不覆盖设计。切库、选表和卸载均丢弃旧响应；响应未知先查目录，不盲重试。
加载复用提供商基础字段补齐能力，保留业务行；不能通过清空数据或改写已有主键解决失败。
验收分别记录真实数据库、同名表隔离、重复请求、权限拒绝及宿主弹窗，离线测试不冒充线上部署。

## 表单设计器生成表单代码

保留现有 `Diy` 动态渲染；需要每表独立页面时，在保存设计后使用【生成表单代码】。生成器产生 `src/pages/Form_表名.vue`，源码归当前租户 `microi-generated-forms` 微服务私有项目，AI 应用工作台可继续编辑。Vite 构建并发布运行产物后，模块菜单用 `CodeForm`，同时绑定原 `DiyTableId` 与对应微服务路由。生成页经前端 V8 SDK 传 `_SysMenuId` 调用 FormEngine，权限及后端事件继续由服务端校验。

基础控件生成独立表单；复杂控件、动态数据源、前端 V8 事件/模板和缺少选项的多选生成平台原表单入口，通过宿主 `openForm` 保留原控件与事件，监听 `micro-app:form-saved` 刷新列表。两种模式读取服务端 `DataAppend.FieldAccess`，隐藏字段不渲染、只读字段不写入；不要只依赖前端身份推断。

人工修改过的目标源码仍需停止覆盖并显示原因。设计器再次变更后重新生成草稿，在源码工作台审阅和合并，再构建发布。源码保存不等于微服务已构建、菜单已切换或目标租户已安装。必须验证实际源码保存回读、构建后页面及普通账号写入，不能只验证预览字符串。

表单引擎同时驱动数据模型、表单、列表、模块、接口配置和工作流配置。处理“新增字段”
不能只做物理 `ALTER TABLE`：必须让 `diy_table`、`diy_field`、物理列、组件
Config/Data、菜单查询列与缓存保持一致。

平台创建 DIY 表时会自动加入 `DiyCommon.FixedDiyField` 定义的 Id、创建/更新时间、
创建人、租户等固定字段。业务 Manifest 不重复声明这些字段；读取实时 Schema 或离线快照时也不能
因为 `_Fields` 只列出可配置字段，就误判物理表缺少固定字段。

## 必读参考

- 生成或修复任何字段前读取 [表单生成质量规则](references/form-generation-quality.md)：为全部字段确认业务语义、数据源、关联回填、日期精度、配置与验收；不得只建控件外观。相关字段配置用 `microi_get_form_component_catalog` 查询，旧宿主查 [控件配置源码索引](references/component-config-index.md)。
- 控件完整目录、推荐物理类型和选择规则：`references/component-catalog.md`
- 数据源、字段属性、事件与定制组件：`references/data-source-events.md`
- 表单分组与宽度：`../microi-form-layout/SKILL.md`
- 后端表单事件：`../v8-table-event/SKILL.md`
- 表单开启 `EnableDataLog` 后，后端根据实际更新列和数据库保存前后的值记录修改，无需配置日志事件或传 `_DataLog`。
  日志、评论、数据版本的四阶段事件均属于顶层 `diy_table`，共十二项。用标准事件目录及 Manifest `events[]`
  保存，名称与事务适用条件见上方表单事件 Skill。批量修改与日志性能见 `../v8-crud-api/SKILL.md`。
- 前端字段事件：`../v8-frontend-events/SKILL.md`

## 标准工作流

### 物理字段允许为空（强制）

除作为主键的 `Id` 外，通过 MCP、表单设计器、FormEngine、V8 或应用包新增、修改的普通字段，数据库列一律允许 `NULL`。`NotEmpty` 等业务必填要求只作用于表单/服务端校验，不能生成 `NOT NULL`。默认值和是否允许为空是两项独立属性；兼容旧列时只放宽可空约束，保留类型、有效默认值、字符集、排序规则、注释、索引和历史数据，不以补零/空串替代结构修复。

MySQL 的 `ALTER COLUMN DROP DEFAULT` 会让可空列也在省略字段时报 1364；移除普通标量列的旧默认值应使用 `SET DEFAULT NULL`。`IS_NULLABLE=YES` 和 `COLUMN_DEFAULT=NULL` 不足以证明可省略字段，需要通过 `SELECT DEFAULT(列) FROM 表 LIMIT 0` 验证。TEXT/BLOB 的缺失默认标志应保留完整列定义执行 `MODIFY COLUMN` 修复，不能对它们使用 `ALTER COLUMN SET DEFAULT NULL`。

1. 先通过 `microi_get_db_schema` 读取目标租户的真实表、字段和菜单。
2. 从当前源码
   `Microi.Client/src/views/form-engine/diy-field-component/diy-component-list.json`
   核对控件名；官网页面可能含历史控件。
3. 新表用 `microi_create_table`；字段用 `microi_add_field`，不得直接写
   `diy_field` 或执行临时 DDL。
4. 选项控件同时设置 `data/config`；关联控件明确保存字段、显示字段和其它关联列的逐字段回填映射。当前表已有负责人、电话、岗位、组织等列时主动核对来源与联动；选择名称不会自动回填。使用字段 V8/`OpenTable.SubmitV8`，或者 MCP `autoFill` 单选构建器；合并既有事件，覆盖改选、清空与迟到响应。重要归属由后端重算校验。
5. 字段多时设置 `diy_table.Tabs` 与字段 `Tab`；只有整行控件设置
   `FormWidth=24`，普通字段省略。`CollapseGroup` 属于整行控件，必须显式保存
   `FormWidth=24`，且 `Config.CollapseGroup.ShowFieldCount` 默认补为 `true`。
6. 绑定菜单后补齐/允许平台推断列表列、搜索列、隐藏列、排序列、移动端列和默认排序。
7. 回读 `diy_field`、刷新 schema 缓存，再在真实新增/编辑/查看表单中验收。

## 原生查询主库策略

- 对不能接受副本延迟的权限关系等表，显式配置 `diy_table.ReadPrimary=1`；普通表保持
  `NULL/0`。只能从可信表元数据选择连接，禁止让查询请求的 `ReadPrimary`、`TableModel`
  或 `DataBaseId` 控制主库/副本。此配置不扩大菜单、表、记录或字段权限。
- 原生 Get、List、Count/CountBatch、SUM 批量与回退、Tree 子计数和 Export 必须共用
  目标表所属数据库的 writer 选择；扩展库不得误回租户基础库。主库不可用或配置非法必须
  失败，不能以副本或0计数伪装成功。直接调用 `V8.DbRead` 的语义不变。
- V8 的 JavaScript Number 经 .NET 互操作可能成为浮点类型；配置解析接受数值精确等于
  `0/1` 的表示，仍拒绝小数、NaN、Infinity、布尔值及其它非法值，禁止通过截断或舍入放宽值域。
- 显式 `DbTrans` 保留，不为主库策略跳出事务；父事务旧 RR 快照仍可能看见旧授权关系，
  不能声称仅开启本字段就实现与撤权原子串行。需要实时授权时采用独立受控主库身份读取。
- 标准 `microi_create_table`、`microi_update_table` 和 Manifest `tables[].readPrimary`
  支持 `null/0/1`，省略保持已有配置，显式 `null` 清回缺省。先升级后端并安装正式表单
  引擎字段，再配置；不通过定制 `.NET` 启动迁移或原始 SQL 补字段。
- 元数据冷回源使用主库，写后清表缓存并回读。验收分别证明字段定义、可空物理列、配置值、
  普通身份真实 Rows/Count/SUM/Tree/Export 与撤权边界；离线会话选择测试不能冒充复制延迟
  或七种数据库实机测试。所有新普通表字段保持可空，不把已有表批量设为主库。

## 列对齐与字段说明模式

- 表格单元格对齐持久化为顶层 `diy_field.TableAlign`，值为 `auto/left/center/right`。
  省略不改已有值，`null/''/auto` 采用类型感知默认：文本、日期、Select、部门及 AutoNumber
  左对齐，NumberText 右对齐，布尔/视觉控件居中；未知控件再参考真实物理数值/布尔类型。
  显式配置优先；模块复合列 `ViewSchema.Layout.List.Columns[].Align` 保持独立优先，不混写 Config。
- 普通字段说明由顶层 `diy_table.FieldDescriptionMode` 统一配置：`inline`（空/null 的兼容默认）
  直接显示灰字；`tooltip` 在 Label 旁显示可聚焦的感叹号图标，支持悬停、键盘焦点及窄屏点击。
  不改变 CollapseGroup/Tabs 等布局控件自身的说明，也不改变任何校验和权限。
- 折叠分组、字段页签和表级页签的副标题支持独立的说明模式，具体设计器入口和 MCP 写入路径见
  [分组和页签的说明显示方式](../microi-form-layout/SKILL.md#分组和页签的说明显示方式)。
  `FormPresentation.HideDescriptionIconByDefault` 作用于当前表的普通字段和布局图标提示，桌面进入对应区域后显示。
- 标准 MCP `microi_add_field/microi_update_field/microi_update_field_list` 使用 `tableAlign`，
  `microi_create_table/microi_update_table` 使用 `fieldDescriptionMode`；Manifest 分别写
  `tables[].fields[].tableAlign` 与 `tables[].fieldDescriptionMode`。未知枚举写前拒绝。
  `microi_get_form_component_catalog` 同时返回 `metadataProperties`，它们是顶层元数据而非控件 Config。
- 先配套升级前后端与表单引擎官方应用，再回读真实配置、刷新缓存，验证列表/分组表头/行内编辑
  及 Add/Edit/View、多列 Label、键盘与移动端。MCP 成功或配置回读不等于旧客户端已支持。

## PC 原生表单样式

- 【表单属性 → 工作台与分组 → 表单样式】读取可空物理列 `diy_table.FormStyle`。
  `Table` 为表格式，空值或缺失也使用 `Table`；`Card` 保留卡片式。两个选项共享字段、分组及权限。
- 选项元数据归表单引擎官方应用。选择器存 `Table` / `Card` 两个固定 Key，默认显示表格式。
  配置指定表时优先通过设计器保存，或在有授权时用 `microi_admin_table_data` 精确更新该行，
  用 `microi_refresh_schema_cache` 及同表回读验证。用到该设置的 PC 要包含样式实现。
- 表格式使用连续的标签和值网格，字段占宽沿用表单配置，窄容器减少每行列数。
  弹窗和抽屉保留主题色标题栏，分组导航和业务摘要紧凑呈现。字号、行高、单元格间距继承
  【主题设置 → 界面密度】，个人与系统都未设置时使用 90% 紧凑档。
- 两种样式在查看态展示值，编辑态复用原字段控件。验收涵盖两种样式、编辑切换、
  90%/100%/110% 真实行高和字号、整行字段、窄屏触控与 Banner 圆角。

## 表单分组导航数量显隐

用户需要隐藏分组名称下方“几项”或右侧圆形数字时，在【表单设计 → 表单属性 → 工作台与分组】内【分组导航显示】
分别开启【隐藏分组项数说明】、【隐藏分组数字角标】。按 `diy_table` 保存并作用于该表单全部分组，
共用该表单的模块同步生效；不要当成关联记录数量、模块菜单角标或折叠控件的 ShowFieldCount。

- 项数说明开关隐藏名称下方整行副标题，包含自定义副标题；数字角标独立控制。
- 复用现有 `diy_table.FormPresentation` JSON 的 `Navigation.HideCount/HideBadge` 两个 boolean。
  默认 false/缺省显示，不新增物理列、不修改 C# 模型、不为此升级表单引擎元数据或创建虚拟字段。
  只对这两个扩展开关使用现有 JSON；其它已有语义化物理属性的优先级保持原样，不写废弃 DiyConfig。
- 新版 `microi_update_table` 参数为 `formHideNavigationCount`、`formHideNavigationBadge`：
  `true` 隐藏、`false/null` 恢复显示、省略保留。例：
  `microi_update_table({name:'Biz_Customer',formHideNavigationCount:true,formHideNavigationBadge:true})`。
  工具先按当前租户回读目标表，再合并到已有 JSON；无权限、目标不唯一或旧 JSON 损坏时停止写入。
  按用户范围更新并回读 FormPresentation，刷新/重新打开表单验收；不能用整个新 JSON 覆盖其它配置。
- 仅影响现代表单分组导航的四向布局；保留内容区顶部项数/必填项、分组总数、折叠组内部计数、
  关联业务数据和权限。数字默认为参与统计的字段/控件数，配置接口统计时可显示业务指标。
- 仅需支持该配置的新版 PC；AI 参数还需对应 MCP，后端已有 FormPresentation 字段即可。
  开关由设计器原生面板提供；旧设计器看不到时更新 PC，不把缺少 diy_field 元数据误判为需新增后端列。
- 进入表单 V8 可合并 `V8.TableModel.FormPresentation.Navigation`，最后赋回当前 TableModel，临时控制本次打开；
  字符串先 JSON.parse，不写 V8.Form 业务数据、不改全局 DOM/CSS。持久化优先设计器或 MCP。
  管理员专用接口引擎也可按固定目标表，通过 V8.FormEngine.GetFormData/UptFormData 合并现有字段，
  禁止匿名并限制管理员角色；保留其它 JSON，写后刷新元数据缓存、回读与页面验收。示例维护在
  `microi.doc/docs/doc/form-engine/form-engine-info.md`，不创建 SQL 维护引擎或新增 C# 接口。
- 回归覆盖两个开关四种组合、0/NULL/缺失兼容、按表隔离、保存回读、内容区统计不变与实际界面。
  源码、PC/MCP 分发与目标运行验收分别记录，不能把本地源码测试当作用户页面已生效。

## 上传字段配置（AI 生成时强制）

- `Config.FileUpload.MediaType` 明确指定 `file/image/video`，缺省为 `file`。设计器【媒体类型】
  控制 PC 的媒体筛选及 UniApp 的普通文件/图片/视频选择与回显；小程序视频走相册/拍摄，
  不得退回聊天文件。`ImgUpload` 仍固定为图片，不按业务字段名推断媒体类型。首次启用先更新
  PC 和小程序源码/产物；旧客户端不识别该配置。保留原权限、上传上下文、大小、数量和存储格式。
  复用 `microi_get_field_list` + `microi_update_field` 合并完整 Config 并回读；
  `microi_build_field_config(sourceType:"FileUpload")` 校验媒体枚举。前端筛选不替代后端安全校验。
- `ImgUpload`、`FileUpload` 的物理字段与 `diy_field.Type` 必须使用 `mediumtext`，已有 `longtext`
  保持原类型。单图、单文件也保存附件描述 JSON，文件名、路径、大小与权限信息可能超过
  `varchar(255)`，不能按数量推断短字段长度。遇到 `Data too long for column`，先回读真实列、
  控件元数据和索引，通过 `microi_update_field` 扩容，再导出/回读物理列；禁止截断 JSON、
  只改元数据或缩小已有大文本列。报表/虚拟字段没有物理表时保留其边界，不为修长度重建旧表。
  官方字段同时同步责任应用和基础空库包的字段、PhysicalColumns 与建表 DDL，保留租户值。

- 需要逐附件角色权限时，在 `Config.FileUpload` 设置 `EnableRolePermission:true` 和 `Limit:true`；
  `HideUnauthorizedFiles`（隐藏无权行）、`ShowUnauthorizedFileName`（显示无权名称）、
  `DisableRoleInheritance`（关闭角色继承）均为 boolean，默认 false。未启用的旧字段保持兼容。
- 每个文件的 `VisibleRoleIds` 是真实角色 Id 数组；空数组跟随表单权限。标签名称及 `_FileAccess`
  由后端投影，不能作为客户端授权事实。默认真实持有角色的 Level 严格更高即可继承，
  同级不同角色不继承；多选任一角色命中即可，仍须有菜单/表单/记录访问与编辑权限。
- `Config.FileUpload.ConfigurableRoleIds` 是“可配置角色列表”，使用真实角色 Id 数组，默认 `[]` 表示全部。
  非空时，角色目录和后端新增附件授权都只允许该范围；缩小范围保留旧附件已有角色，可移除但不可再添加。
  此范围只限制可选授权角色，不改变 Level 继承规则。先用 `microi_list_roles` 读取当前租户角色，禁止复制其它租户的 Id。
- 无权限附件默认只显示锁定占位、不显示名称；开启隐藏只改变展示，保存时服务端保留原附件，
  篡改无权元数据、复制他人路径及删除含无权附件的整条记录均应失败。条件批量写附件/删除应改为逐条。
- 新附件必须通过当前记录/字段的私有上传取得短期 `_UploadProof`，保存后由服务端移除。
  不能手工拼接他人路径；历史公有文件设置角色前重新私有上传。先部署前后端，再启用字段配置。
- MCP 可复用 `microi_get_field_list`、`microi_update_field`、`microi_refresh_schema_cache`、
  `microi_list_roles` 和 `microi_save_role`，先完整回读并合并 Config，禁止覆盖原上传大小、数量和 V8。
  新版 `microi_build_field_config` 支持 `sourceType:"FileUpload"`，自动强制私有存储并校验布尔值；
  旧 MCP 直接传同等 Config JSON 即可，无需另建业务接口。回归必须使用高/中/低角色和直接 HTTP 篡改，
  同时覆盖名称开关、隐藏开关、继承开关、单文件、列表、私有/版本预览和保存后重开。

- 图片使用 `Config.ImgUpload`，至少明确 `Limit`、`Multiple`、`MaxCount`、`Preview`、
  `MaxSize` 和 `Crop`；文件使用 `Config.FileUpload`，至少明确 `Limit`、`Multiple`、
  `MaxCount`、`MaxSize`。完整键和值域读取 `references/component-catalog.md`。
- `ImgUpload.Preview` 未配置时默认开启压缩；普通业务图片优先保持开启。裁剪前的原图无论
  展示图配置为公有或私有、是否压缩，都必须保存在 HDFS 私有桶，业务字段不得保存原图路径。
- `ImgUpload.Crop.Enabled` 只控制表单打开时是否默认选中裁剪。运行时的裁剪开关、存储范围、
  单/多图数量、压缩状态和最大体积统一显示在紧凑上传面板中；不得把 `Enabled=false` 误解为
  禁止用户裁剪。`Mode` 只允许 `free/fixed/select`。
- 图片和文件的拖放区都使用同一紧凑配置面板。`Multiple=true` 时必须设置业务合理的
  `MaxCount`；`MaxSize` 单位为 MB，字段限制只能收紧租户/平台上限，不能放大。
- 富文本使用 `Config.RichText`：必须明确 `Limit`，并按需配置
  `Image.Enabled/MaxSize/MaxCount/Preview/CompressMaxSize/CompressMaxWidth`、
  `Video.Enabled/MaxSize/MaxCount`、`File.Enabled/MaxSize/MaxCount/Accept`。公开公告、商品详情
  等匿名正文显式使用 `Limit=false`；内部正文使用 `true`。旧字段缺失配置时安全默认为私有桶，
  图片默认压缩到约 500 KB、最长边 1920 px。
- 私有富文本只能持久化稳定对象标识，禁止把 HDFS 签名 URL、审计代理 Ticket 或 DiyToken 写入
  HTML。每次查看/编辑按当前菜单、表、记录和字段权限换取新短效地址；外部匿名页面没有此权限
  上下文，因此不能把私有 RichText 当作公开正文。普通用户通过当前表单新增/编辑授权后，后端
  必须回读 `diy_field.Config.RichText.Limit` 决定公私桶；只改请求 `Limit=false` 不能绕过字段配置。
- 图片、文件和富文本上传必须携带 `FormEngineKey + FieldId + SysMenuId`，编辑记录再带
  `FormDataId`，TableChild 再带父子授权上下文。后端不得按用户等级统一覆盖字段的“禁止匿名访问”；
  无法回查字段与动作权限的普通上传才安全降级为私有桶。

新建表/模块时，除非用户显式指定或表单达到极重阈值（约 36+ 业务字段、2+ 子表或同等
重型控件密度），默认保存 `diy_table.FormOpenType=Dialog` 与 `FormOpenWidth=80%`。
Drawer 只服务超长复杂表单，不能作为所有 CRUD 模块的模板默认值。
`diy_table.FormOpenHeight` 配置【弹窗高度】，仅对 Dialog 生效。MCP
`microi_create_table` / `microi_update_table` 与 Manifest 使用 `formOpenHeight`；省略保留，
`null`/空串恢复自动。支持无单位数字（px）、`600px`、`75%`、`80dvh`、`40rem` 等安全单一长度，
不传样式片段、`url`、`var` 或表达式。非法旧值自动回退。运行态在弹窗首帧前取得完整字段元数据，
按最多有效字段的全局 Tab（含公共字段、重型控件与布局）估算并固定本次高度；切换Tab不重新撑高，
内容在内部滚动。3–4个字段保持小窗，几十字段使用较大高度并受视口上限限制；Drawer保持全高。

### 主子表同次保存与预上传

用户需要父表与子表同时填写、一次保存时，使用原生 `TableChild` 加子模块
`SaveType=Submit`、`AddBtnType=InTable`、`InTableEdit=1`，并明确配置
`InTableEditFields`、`SelectFields` 与可见列表列，覆盖所有必填录入字段；从`NotShowFields`移除这些录入字段。
复合列和模板不能吞掉编辑控件：编辑时对应原生输入优先，辅助编辑字段仍保留单独列。保留既有`ViewSchema`和无关业务Hooks。
前端保留子行草稿，父表保存时走现有 `SaveBatch.OperationList`，父操作在前、子操作在后，
每行保持Client身份及完整 `_SysMenuId/_TableChildAuth`；服务端重读父字段、表、菜单和外键，
任一校验或后端V8失败整批回滚，不把客户端关系提示当授权，不设置可信Server标志。
该顺序事务只涵盖当前租户主库；扩展库和自定义替换接口必须显式共享事务编排，不能假装原子成功。
失败/网络未知保留输入，不自动重试。成功须有父记录Id及完整回执后才清理待提交状态。

旧SaveBatch只按AddList后UptList执行，只有与OperationList顺序完全相同时才兼容；
父Update后子Add必须升级后端。禁止用`window`全局WeakMap、定时器、对子表FormIn强制保存父表、
`FormSubmitInside`递归重入或手写父子权限上下文代替原生暂存/事务能力。遇旧租户桥接V8，
先全量读取、保留无关业务逻辑并验证真实录入闭环，不能机械删除保护。

新增主表及子表均可预分配Id，附件上传不能用“FormDataId非空”推断编辑；后端必须到当前租户
对应写库核实记录存在性后走原Add/Edit授权。预上传仍携带表、字段、菜单、预分配Id和完整父链，
不能为修上传失败关闭字段权限、公私桶规则或将所有管理员上传放行。
   若设计器显示而运行态不显示，先检查 `InFormV8`/字段 V8 是否调用
   `V8.FieldSet(..., 'Visible', false)`、`hideField` 或传入 `HideFields`，再判断前端源码。

## 表单 Banner（所有新业务表必做）

标准表单 Banner 默认显示，以当前主题色约 50% 混合强度叠加深蓝灰渐变，并适配浅色、
深色与移动端。视觉应有层次但保持清爽，标题始终维持安全对比度；统计卡片使用半透明背景
和柔和阴影分层，避免堆叠边框。它属于表单语义，配置
必须写入 `diy_table` 的 `FormBannerEnabled`、`FormBannerTitleField`、
`FormBannerSubtitleField`、`FormBannerImageField`、`FormBannerIcon`、
`FormBannerBackgroundField`、`FormBannerTagFields`、`FormBannerMetrics`，禁止写进
`sys_menu`、`DiyConfig` 或项目定制组件。

- 标题优先业务自动编号/单号/编码，再选名称或标题；副标题优先客户、项目、公司、分类、
  日期等可读字段。
- 左侧图片使用 `ImgUpload`。单图、多图取首图，继续遵循吾码公有/私有文件路径与授权
  规则；图片为空时必须有语义合适的 Font Awesome 图标回退。
- 右侧标签优先 `Select/Radio/Switch/Checkbox/SelectTree/Department` 等选项字段，最多
  选择 3 个有业务意义的状态、类型或等级。显式 `[]` 表示不要自动标签。
- 自动统计最多 3 项，只选择真实金额、合计、数量、成本、余额、评分、比率、进度等具有
  明确业务口径的数值字段；必须排除 Id、排序、启用、状态、版本、分页和本页加载量。
  存在 `TableChild` 时，默认统计必须携带完整父表/父字段/父记录授权上下文，在服务端对全部
  关联子表数据计算行数或业务数值合计，不能只统计当前页。跨表自定义口径使用 `ApiEngineKey +
  ValuePath + ParamMap + RefreshSeconds`，相同接口批量返回，禁止 N+1、随机数和固定演示数；
  没有可靠指标时隐藏统计区。显式 `[]` 表示不要自动统计。
- 兼容旧模块 Hero 时仅迁移视觉、`Source=Field` 或显式记录作用域指标；列表总数、分类数量和
  未引用当前 `Form/RecordId` 的全局接口统计不得进入单记录 Banner，缺省时回到当前记录和
  授权 `TableChild` 的语义统计。
- 未配置的存量表由运行时按字段类型智能推断，不能因为物理字段为空而隐藏或展示空壳。
  只有 `FormBannerEnabled=0` 才隐藏。
- 字段绑定须区分省略/`NULL` 与显式空字符串：`titleField/subtitleField/imageField/backgroundField`
  省略或 `NULL` 表示未选择，允许兼容推断；显式 `""` 表示不绑定该字段，不能被推断值或旧别名
  覆盖。取消标题/图片字段后仍保留表单名称/默认图标回退。完整验收须同时使用包含该语义的 MCP
  与平台前端，逐项回读空字符串并验证实际表单；不能只看到写入 `Code=1` 就宣称生效。
- 完整系统 Manifest 使用 `tables[].formBanner`；未提供时 `microi_generate_system` 仍须写入
  类型感知的默认值。逐步创建字段后调用 `microi_configure_form_banner` 并回读验证。
- `microi_generate_system` 的最终验收与 `microi_validate_system` 必须逐表回读 Banner 语义字段；
  写入返回成功、结构验收 `Code=1` 都不能代替已持久化配置，`Data.Passed=false` 仍视为失败。
  旧库缺少 Banner 物理列时先完成平台正式升级，再配置和重新验收，不直接执行 SQL 补列。
- 表单设计器验收必须覆盖有/无图片、有/无统计、子表完整聚合、接口失败回退、浅色、深色、
  PC 和窄屏，并检查文字对比度以及不存在技术字段伪统计。

## 物理类型底线

MCP 建模只使用：

- `varchar(N)`
- `mediumtext` / `longtext`
- `int` / `bigint`
- `decimal(18,N)`

日期时间单值通常用 `varchar(25)`，组件用 `DateTime`，按实际精度配置 `DateTimeType`：
`date/datetime/datetime_HHmm/HH:mm/HH:mm:ss/month/year/MM-dd` 等；`MM-dd` 表示无年份的月日，
不是文本框。多选日期使用足够长的 varchar/mediumtext 保存数组，具体格式见质量规则。
开关用 `int`。不得生成 `datetime/date/timestamp/float/double/boolean/bool/string/text/nvarchar`。
前端设计器 JSON 中的历史默认类型不能覆盖服务器建模规则。

可空 `Switch` 默认仍将空值按关闭显示；仅当后端明确定义“空值视为启用”时，
给该字段设置 `Config.Switch.NullValue=1`。此时编辑控件与列表/卡片将空值显示为开启，
但未触碰控件的表单模型保留原始 `NULL`，显式切换才提交 `0/1`；不要为了视觉状态
设置 `DefaultValue=1` 或在表单加载时回写旧记录。其它 `Switch` 保持原行为。

## 自动编号规则与只读预估

建模、编号修复或列表显示长串机器编码时，先读 [业务编号与追溯契约](references/business-numbering.md)。
区分内部 Id、可读业务编号和历史外部编码；在蓝图中确定规则、唯一范围、展示和追溯验收，
不因使用了 AutoNumber 就省略业务设计，也不为美化展示重写主键或历史正式编码。

- 业务单号使用独立、可读的编号字段。保留内部 `Id`、GUID 或 ULID 用于关联，禁止用它们或其截短值代替自动流水。
- `Config.AutoNumberFixed` 支持固定前缀和日期变量，例如 `ORD-$yyyyMMdd$-`。`Config.AutoNumberLength` 是流水的最少位数，设计器支持 `1–20`，不足补零，超出位数保留完整数字。
- `Config.AutoNumberFields` 可选同表多个字段，按实际保存值的组合独立计算流水。配置形状、日期边界、唯一约束和 MCP 完整示例见[业务编号与追溯契约](references/business-numbering.md#原生自动编号配置)。
- `AutoNumber` 的数据规则与生成规则使用 Radio：`DataRule='' / NoDeleted`，`CreateRule='' / MaxValueAdd1`。分别表示全部/排除已删除匹配数据，以及匹配记录数加 1 / 最大编号数字部分加 1；不因呈现方式改变保存值域。
- `POST /api/FormEngine/PreviewAutoNumbers` 使用当前菜单/表的新增权限和服务器真实Config，只读计算预计值。请求传 `FormEngineKey`、`_SysMenuId`、真实 `FieldIds` 和只含关联列当前值的 `_FormData`；子表保留当前 `_TableChildAuth`。不接受客户端Config覆盖权威规则。
- 仅展示返回的 `Data.Values[fieldId]` 且必须明确 `IsEstimate=true / Reserved=false`。预计不占号、不保留编号、不写表单，不触发字段V8；保存时重新分配，不能保证预估等于最终值。关联值改变、API/租户上下文变化或卸载后丢弃旧预估；旧版/失败时显示保存时自动生成，不本地猜编号。
- 含非空前缀或补零位数大于1时，数值列无法原样保存，设计器、预览与保存均应拒绝并说明改为兼容的 `varchar`。先核对现有物理类型、容量、数据和索引，再经表单设计/MCP调整；保留历史编号，不自行SQL或前端转换。只有无前缀且位数为1的纯数值编号可保留数值列。
- 配置UI和预估实现为 `diy-field-component/diy-autonumber.vue`、`auto-number-preview.js`；回归 `auto-number-preview.spec.mjs` 覆盖只发依赖字段、零占号、数值配置拒绝及真实Vue迟到/卸载边界。源码/单元通过与实际接口、MCP配置回读及保存结果分开记录。
- 自动编号新旧分配协议不支持混合写节点。升级前暂停相关表的编号写入，排空并停止所有旧 API 节点，确认旧连接的未提交事务已提交或回滚，再启动新节点并验证预估、实际保存与并发分配；客户端升级和旧缓存过期不构成安全证据，不宣称无缝滚动兼容。客户部署另行验证该前置，不自动代客户升级。
- 同一物理租户/表/列共享未完成事务预留，不按规则、前缀或关联组拆分，防止配置改变或数据库 collation 将大小写值视为同组时重号。不同组并发可能暂时跳号；事务完成后按各组已提交因子计算，不承诺连续无缺口。不能为了消除跳号回收未知结果或仍活跃事务的预留。

## 选项字段

`Select`、`MultipleSelect`、`Radio`、`Checkbox` 没有数据源时会显示空选项：

```text
1|启用,0|禁用
```

推荐保存稳定 Key、显示可翻译 Label。修改 `Data/Config/KeyValue` 后必须
`microi_get_field_list` 回读，并执行 `microi_refresh_schema_cache`。

## `JoinForm` 与 `TableChild` 硬性判定

这两个控件都能在表单内显示另一张表，但数据关系和运行组件完全不同，生成表/字段前
必须先确定基数，不得因为名称里出现“关联”就默认使用 `JoinForm`。

| 判断项 | `JoinForm`（关联表单） | `TableChild`（子表） |
|---|---|---|
| 关系 | 当前记录关联**一个**独立目标记录，通常为 N:1 或 1:1 | 一条主表记录拥有 0..N 条明细，标准 1:N |
| 关系存储 | 主表字段保存目标记录 `Id` | **子表物理外键**保存主表 `Id`/指定主键值 |
| 界面 | 嵌入一张 `diy-form`，只展示/编辑一条目标记录 | 嵌入一张 `diy-table`，提供明细列表、分页及行级增删改 |
| 核心配置 | `Config.JoinForm.{TableId,TableName,JoinFieldName,FormMode,Id,_SearchEqual}` | `Config` 根节点的子表/菜单/外键 Id，加 `Config.TableChild` 运行选项 |
| 目标限制 | 目标表必须与当前表不同；相同则组件拒绝渲染 | 子表应是独立明细表，并通过外键限定到当前父记录 |

### 决策规则（强制）

- 需求出现“子表、明细、清单、条目、行项目、多个、若干条、记录列表”，且没有明确说明
  “只关联一条已有记录”时，默认建模为 `TableChild`。
- 只要一条父记录可能有 0..N 条目标记录，或需要在父表单内列表、分页、新增、编辑、删除
  多行，就必须用 `TableChild`。
- 只有主表保存一个目标记录 Id、并需要把该独立记录的完整表单嵌入当前表单时，才用
  `JoinForm`。选择一条记录但无需嵌入完整表单时，优先 `OpenTable`/`Select`。
- 语义仍不明确时必须在任何 MCP 写入前询问基数；禁止静默退化为 `JoinForm`。
- 禁止把“明细”设计为主表 `XxxId + JoinForm`；禁止让 `JoinForm.TableId/TableName`
  指向当前表；禁止把 1:N 外键放在主表。
- 完整系统 Manifest 中，`JoinForm` / `TableChild` 字段必须声明 `relation.cardinality`；
  `microi_plan_system` 与 `microi_generate_system` 会在任何写入前执行本节门禁。直接调用
  `microi_add_field` / `microi_update_field` 时，后端仍会校验目标表、主/子外键、隐藏菜单
  和子表索引，不能靠绕过 Manifest 写入未初始化配置。

示例：

- “订单包含多个商品明细” → `order_detail.OrderId` + `TableChild`。
- “访客单包含多件携带物品” → `fk_carry_item.VisitId` + `TableChild`，不能用
  `GuestId + JoinForm`，也不能把 `JoinForm` 指回 `fk_carry_item` 自己。
- “工单关联一个客户，并在工单内展开客户档案” → 主表 `CustomerId` + `JoinForm`。

### MCP 创建 `TableChild` 的两阶段流程

1. 创建主表和独立子表；在子表创建真实外键（如 `VisitId varchar(50)`）。
2. 在子表为回查创建与物理隔离方式一致的索引：表有 `OsClient` 时通常为
   `(OsClient, VisitId)`，独立租户表没有该列时为 `(VisitId)`。索引写入 Manifest
   `tables[].indexes`，并以 `microi_get_table_indexes` 回读；物理字段回读失败时停止配置。
3. 为子表创建绑定其 `diyTableId` 的隐藏 CRUD 菜单：`Display=0`、`AppDisplay=0`、
   `HasChild=0`。
4. 在完整系统 Manifest 的主表字段声明：

   ```json
   {
     "name": "Items",
     "label": "明细",
     "component": "TableChild",
     "formWidth": 24,
     "relation": {
       "cardinality": "1:N",
       "targetTable": "Biz_OrderItem",
       "childForeignKey": "OrderId",
       "childModule": "订单明细（隐藏）",
       "primaryTableFieldName": "Id"
     }
   }
   ```

   `microi_generate_system` 会先创建全部表与普通字段，再创建隐藏菜单，最后回读并写入
   当前租户真实的 `diy_table.Id` / `sys_menu.Id`。禁止在 Manifest 中编造这些 Id，禁止
   因依赖尚未创建而退化成 `JoinForm`。
5. `TableChild` 控件字段通常只是表单配置位，关系事实存放在子表外键。至少保存：

```json
{
  "TableChildTableId": "<子表 diy_table.Id>",
  "TableChildSysMenuId": "<子表 sys_menu.Id>",
  "TableChildSysMenuName": "携带物品明细",
  "TableChildFkFieldName": "VisitId",
  "TableChild": {
    "PrimaryTableFieldName": "Id",
    "Data": [],
    "SearchAppend": {},
    "ImportAutoFillFk": true,
    "FieldRelations": [],
    "LastTableId": "",
    "LastSysMenuId": "",
    "LastSysMenuName": "",
    "DisablePagination": false,
    "NoneDefaultHeight": false
  }
}
```

`FieldRelations` 使用紧凑格式 `[["父表字段","子表字段",true?], ...]`。全部关系用于新增回写和导入回填；第三位 `true` 仅标记参与导入反查父表的关系。后端兼容旧三项配置，新版前端会合并去重并在字段下次保存时清除旧键。

- `TableChild` 的父关联键为空、`null` 或仅空白时必须失败关闭：不得发起子表列表请求，服务端
  收到空关联键也必须返回空集合，不能把空筛选忽略后退化成全表查询。旧客户端无法在请求层保证时，
  应让控件在关联键有效前保持不挂载；`DisablePagination` 必须为 `false`，只作为第二道限流保护。
- `InFormV8`、字段进入事件和抽屉打开回调不得为预生成的父 `Id` 持久化默认子记录；用户取消
  新增不会提交父表，会留下无法回滚的孤儿数据。默认行应保留在前端状态，或在父表保存成功后通过
  幂等的后端事件创建；不需要真实明细时保持 0 行。

`OpenTable` 用于弹出列表选择数据，固定授权范围用 `V8.OpenTableSetWhere`；`JoinTable`
用于展示关联集合，不能用前端拼接代替数据权限。

一对一关联需要保留已占用候选以便区分时，使用 `Config.OpenTable.SelectionDisabledField`
指定单个占用字段，或用 `SelectionDisabledFields` 配置多个字段。任一字段为非空且非 `0/false`
时置灰禁选，小程序显示 `SelectionDisabledText`。所有字段都显式返回空值时可选。投影缺列时禁选并提示关联状态不可用；
读取有权限的占用字段，即使它们无需展示。新配置兼容单字段客户端时保留 `SelectionDisabledField`。先更新 PC 与小程序客户端，
再通过 `microi_get_field_list` / `microi_update_field` 合并 Config 并回读；不把禁选条件改成
查询过滤而隐藏记录。覆盖单选、行点击、卡片、全选、刷新后占用及缺字段；服务端仍必须在
事务中保证一对一、权限和并发占用，前端禁选不能代替后端约束。

### 子表验收与复盘

- 已保存父记录的 `View` 允许新增、编辑、按记录 Id 删除子表明细和上传附件。完整透传 `_TableChildAuth`
  与嵌套 `Parent`，父表查看态无需切换。服务端仍检查父模块 `Edit`、关系只读、真实父记录
  与子行归属。PC 详情中的子表单独保存。父子表共同提交的 `SaveType=Submit` 流程在父表
  新增或编辑时使用。回归同时覆盖有权限角色、父表只读角色、只读关系与跨父记录请求。
- 验收删除时，核对列表、卡片、详情的删除权限和行按钮条件。通过【更多 → 删除】操作测试明细，
  回读同一父记录下的剩余行。子表委托拒绝无 Id 删除、按条件删除以及混入其它父记录明细的请求。
- 回读主表字段、子表字段、隐藏子菜单和索引，确认配置中的表 Id、菜单 Id、外键名均真实存在。
- 用父记录 A 新增/编辑/删除多条子记录；打开父记录 B，确认 A 的数据不可见且不可越权操作。
- 新增主表尚无真实 Id 时，不得产生孤儿子记录；保存后重新打开仍能正确回显。
- 若曾误选组件，复盘必须记录：触发用语、误判基数、正确关系、应增加的生成前断言；通用结论
  回写本节，不能只修一张业务表。

## 自定义组件边界

优先使用现有 44 类标准控件。只有标准控件无法表达交互、且该交互会长期复用时，
才使用 `DevComponent`：

- 多租户共用且与主框架强耦合的 Vue 组件，路径必须稳定并纳入 `Microi.Client` 源码/构建。
- 支持 Add/Edit/View、只读、必填、清空、校验、移动端和暗色主题。
- 不在组件内绕过 FormEngine 权限直接访问任意表。
- 复杂但租户独有、需要固定嵌入表单的区域，优先使用 `DevComponent` + MicroService 路由；临时打开的复杂页面使用 `V8.OpenAppDialog`，都避免把客户逻辑打进主前端。
- MicroService 表单嵌入使用 `microi.routes.json` 页面级 `LegacyComponentPaths` 作为稳定别名，字段 `Config.DevComponentPath` 与其匹配。主前端存在同路径 Vue 文件时本地优先；不存在时平台自动加载对应 `sys_microiservice_page.RoutePath`。新别名不得与 `/src/views` 真实文件冲突。
- 组件宿主下发 `componentMode=true`、可序列化 `componentData` 与 `permissionContext`；子应用用 `dev-component:resize` 同步高度，用 `dev-component:event` 回传 `update:modelValue`、`CallbackFormValueChange`、`FormSet` 或 `ParentFormSet`。不传 Vue 实例、函数、循环引用或 `ParentV8`，不直接操作父页面 DOM。
- 表单嵌入验收必须覆盖 Add/Edit/View/只读、初始值与回写、自动高度、窄屏、暗色主题，以及当前菜单 `ModuleEngineKey` 下的有权/无权账号。
- `DevComponent` 配置了非空字段标题时必须正常渲染 Label；只有标题本身为空时才允许隐藏，
  不能按组件类型全局吞掉业务标题。`el-form--label-top` 下的字段级 `Button` 仍保留与其它
  控件等高的不可见 Label 占位，使按钮对齐控件区而不是对齐标题行。
- 字段显式配置 `FormLabelPosition=left/right/top` 时优先于子表、代码编辑器等特殊组件的默认
  `top` 布局；移动端仍可统一回落到 `top`。验收时必须在真实设计器保存后回读该字段配置。
- 同一标签行同时显示 `Label` 与 `Description` 时，业务 Label 不允许收缩或省略；说明文字使用
  剩余宽度并以省略号截断，完整说明通过 Element Plus tooltip 提供。自定义组件内部不得再次
  输出与宿主字段相同的标题；需要补充的是说明或安全提示。
- 权限树勾选子菜单时必须补齐全部祖先菜单的 `Read` 权限，祖先不得被动继承子菜单的增删改查；
  这样既保证路由可见，又避免扩大业务操作权限。

## 固定审计字段

- 核心协议迁移也必须遵守普通物理列允许 NULL。流式发布的 SaaS 开关、协议版本、栅栏、门禁代次和审计字段不能在旧迁移补跑时重新设为 NOT NULL；默认值、状态机、身份校验和完整审计由可信程序保证，只有主键 Id 保持数据库非空约束。

- `Id`、`CreateTime`、`UpdateTime`、`UserId`、`UserName`、`IsDeleted` 是 DIY 表的正常固定字段。物理列存在时必须有对应 `diy_field` 元数据，不能长期出现在“异常字段修复”列表；`diy_table.DisplayDefaultField` 只控制设计器默认是否显示这些字段，不等于删除元数据。
- SQL Server 的 `IsDeleted` 存量物理列支持 `bit` 和 `int`。设计器保存表定义和字段时将布尔值转为 `0` / `1`，FormEngine 请求绑定及表、字段元数据反序列化也接受 `false` / `true`。若旧版报 `Error reading integer`，核对 Web 和 API 是否包含此兼容修复，保留原列类型。
- 统一通过平台修复接口或 MCP `microi_repair_audit_fields` 补齐/恢复元数据。修复必须按 `OsClient` 使用共享租约锁，可重复执行，只处理已存在的固定物理列，不借机执行 DDL，并在成功后清理字段缓存。
- 表格里的创建人、创建时间、修改时间等审计列应与普通字段共用列头高级搜索、权限和格式化逻辑。
- `mci_drafts` 的创建人使用固定审计字段 `UserId`，不能以不存在的 `CreateUser` 查询。草稿箱必须同时限定当前 `SourceTableId`、`Status=Draft` 和当前用户 `UserId`；创建人由后端写入，禁止删除归属条件或由前端冒充。排错先读不含 `Data` 正文的最小元数据，恢复测试仅使用当前用户的草稿，并覆盖 `false`、`0`、空字符串和数组。
- 「我的工作」发起和办理共用草稿箱。`Remark` 的 `wf:start:` 与 `wf:work:` 分别限定流程设计和节点、具体实例与待办，普通表单隔离这些版本。加载只应用当前可编辑字段与意见，保留本次记录编号并重新核验权限。

## 验收

- 物理列与 `diy_field` 一致，字段缓存已刷新。
- 新增、编辑、查看、列表、搜索、导入/导出至少覆盖适用场景。
- 选项显示 Label、保存 Key，回显和筛选一致。
- 子表新增/编辑/删除与父表外键正确，不能跨父记录串数据。
- PC 与移动端字段顺序、Tabs、整行控件无截断。
- 前端校验只改善体验；绕过前端直接 HTTP 提交时后端事件仍能阻止非法数据。
