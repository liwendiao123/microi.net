# 📝 FormEngine 用法

> **前后端 V8 共享文档，均为 JavaScript 语法，用法基本一致，略有差别**

---

<div id="📌-前后端-v8-语法差异"></div>

## V8.FormEngine

前后端 V8 都可以调用表单引擎。以下是调用方式、事务与事件的主要差异。

| 端 | 说明 |
| :--: | ---- |
| 服务器端 | 单条操作使用 `(表名, 参数, V8.DbTrans)`，批量操作使用 `(行数组, V8.DbTrans)` 共享事务 |
| 服务器端 | 默认跳过客户端式提交事件。需要执行这些事件时传 `_InvokeType: 'Client'`。修改日志由后端按表单配置生成 |
| 前端 | `V8.FormEngine` 操作**会触发**表单属性事件 |
| 前端 | 直接调用 FormEngine 对应的接口地址也会触发服务器端 V8 事件 |

::: tip 提示
`V8.FormEngine` 下所有函数均为单表操作（除 Batch 批量操作外）。后端 V8 可用 `V8.ModuleEngine` 让模块关联配置生效，或使用参数化 SQL 完成受控 JOIN；当前标准前端 V8 没有公开挂载 `V8.ModuleEngine`。
:::
>* __<span class="mci-doc-danger">注意：从Microi.net.dll v3.0.2开始，在删除、修改数据时若数据库受影响行数为0，仍然返回Code=1成功，并且会额外返回DataCount值为实际受影响行数（之前版本是返回Code=1006）</span>__

<div id="🌐-http-直接调用-重要"></div>

## HTTP

> 移动端/外部系统不通过 V8 引擎调用 FormEngine 时，必须使用以下 RESTful 路由。**不要拼出 `/formengine/{表名}/gettabledata` 这种地址，那是错误写法，会得到 404。**

建议使用标准路由。部分单表操作还支持在 URL 中指定表名。

<div id="形式一-标准-controller-路由-推荐-formenginekey-放-body"></div>

### Controller routes

标准路由在请求体中传入 `FormEngineKey`，批量修改时每行单独指定目标表。

| Method | URL | Body |
| --- | --- | --- |
| POST | `/api/formengine/GetFormData`     | `{ "OsClient":"xxx", "FormEngineKey":"<表名>", "_Where":[...] }` |
| POST | `/api/formengine/GetTableData`    | `{ "OsClient":"xxx", "FormEngineKey":"<表名>", "_Where":[...], "_PageIndex":1, "_PageSize":20 }` |
| POST | `/api/formengine/AddFormData`     | `{ "OsClient":"xxx", "FormEngineKey":"<表名>", ...字段 }` |
| POST | `/api/formengine/UptFormData`     | `{ "OsClient":"xxx", "FormEngineKey":"<表名>", "Id":"...", ...字段 }` |
| POST | `/api/formengine/UptTableData` 或 `/api/formengine/UptFormDataBatch` | `[{ "FormEngineKey":"<表名>", "Id":"...", "Status":"Done" }]` |
| POST | `/api/formengine/UptFormDataByWhere` | `{ "OsClient":"xxx", "FormEngineKey":"<表名>", "_Where":[...], ...字段 }` |
| POST | `/api/formengine/DelFormData`     | `{ "OsClient":"xxx", "FormEngineKey":"<表名>", "Id":"..." }` 或 `{ "Ids":[...] }` |
| POST | `/api/formengine/DelFormDataByWhere` | `{ "OsClient":"xxx", "FormEngineKey":"<表名>", "_Where":[...] }` |

匿名访问需要先在目标表授权允许的操作。以下接口无需登录 Token。

| Method | URL | 用途 |
| --- | --- | --- |
| POST | `/api/formengine/GetFormDataAnonymous` | 匿名查询一条数据 |
| POST | `/api/formengine/GetTableDataAnonymous` | 匿名查询列表 |
| POST | `/api/DiyTable/AddDiyTableRowAnonymous` | 匿名新增一条数据 |

<div id="形式二-动态短路由别名-formenginekey-写在-url-里"></div>

### Dynamic routes

动态短路由将表名写在 URL 里。以下前缀分别对应标准路由中的操作。

```
POST /api/formengine/getformdata-{表名}        → GetFormData
POST /api/formengine/get-formdata-{表名}       → GetFormData
POST /api/formengine/gettabledata-{表名}       → GetTableData
POST /api/formengine/get-tabledata-{表名}      → GetTableData
POST /api/formengine/addformdata-{表名}        → AddFormData
POST /api/formengine/add-formdata-{表名}       → AddFormData
POST /api/formengine/uptformdata-{表名}        → UptFormData
POST /api/formengine/upt-formdata-{表名}       → UptFormData
POST /api/formengine/delformdata-{表名}        → DelFormData
POST /api/formengine/del-formdata-{表名}       → DelFormData
```

URL 中的表名建议小写。Body 仍可传 `FormEngineKey` 用于校验，多余时以 URL 为准。

<div id="必传-header"></div>

### Headers

调用表单接口时按下表设置请求头。

| Header | 说明 |
| --- | --- |
| `Content-Type` | `application/json`（推荐）或 `application/x-www-form-urlencoded` |
| `OsClient` | 当前租户标识；也可作为 querystring `?OsClient=xxx` 或 body 字段传入 |
| `Token` | 登录后获得的 Token；匿名接口可省略 |

<div id="http-授权边界"></div>

### Authorization

::: warning Token 不是数据授权
Token 只证明“当前请求是谁、属于哪个 `OsClient`”，不能据此读取或修改任意表。浏览器、移动端和其它外部客户端发起的 FormEngine 请求，服务端会继续校验表、菜单、角色、操作类型和数据范围；隐藏前端按钮不能代替服务端授权。

外部请求必须执行服务端表单提交前、提交后事件，客户端不能通过 `_RunV8Event: '0'` 或 `'false'` 关闭归属校验和业务约束。该开关仅供真实可信服务端调用控制事件递归。原生字段设计器的内部元数据插入使用独立的不可序列化标记避免重复建字段；这不会跳过管理员授权，也不适用于普通业务数据或字段修改、删除。
:::

平台按以下顺序执行客户端 FormEngine 授权：

1. **显式菜单严格校验**：请求传 `_SysMenuId`（推荐）或兼容的 `ModuleEngineKey` 时，服务端校验菜单确实绑定目标 `diy_table`，且当前用户的有效角色在 `sys_rolelimit` 中拥有该菜单及当前操作权限。列表、写入、导入、导出显式传错、伪造或借用其它表的菜单 Id 会直接失败。
2. **详情按表菜单授权**：单行详情只校验当前用户是否拥有至少一个直接绑定目标表的菜单（或精确表级 `Read` 权限），不应用菜单 `SqlWhere`、`SqlJoin`。旧版 PC/UniApp 未传菜单或保留已删除菜单 Id 时，只要当前授权快照中仍有同表菜单即可恢复。该规则不适用于列表枚举、导入和导出。
3. **历史无菜单调用安全推断**：为兼容存量项目中大量未传 `_SysMenuId` 的前端 V8，登录用户的无菜单请求由后端从“当前用户有效角色真正拥有的 `sys_menu`”中推断目标表和操作权限。候选菜单及权限来自后端授权快照，不相信客户端提交的角色、菜单列表或权限 JSON。集合查询的多个范围只有 Join 上下文一致时才可合并；无法合并时失败关闭。
4. **高级表权限兜底**：确实没有菜单入口的 SDK / 定制页面，可在角色管理的【高级表权限】中为普通业务表按最小权限授予 `Read`、`Add`、`Edit`、`Del`。对应数据使用 `sys_rolelimit.Type = 'Table'` 保存；`diy_table.BindRole` 只做候选角色过滤，不能单独代替具体操作权限。
5. **平台表分级保护**：后端 `PlatformResourceSecurity` 是唯一事实源。角色、权限、SaaS 配置、任务、数据源、密钥、基础设施和安全审计等管理员专用表仍对 `Level < 9999` 硬拒绝。表/字段元数据、工作流、微服务/应用商店、蓝图和微应用运行元数据按只读委托策略执行。`sys_apiengine`、`sys_user`、`mic_page`、`mic_print` 按真实菜单或高级表权限管理；接口引擎不再仅因非管理员被拒绝，读取、增删改、导入导出分别验证对应授权，用户管理另有层级与密码保护。三类平台表都禁止匿名 FormEngine 访问。
6. **导入/导出**：必须携带真实菜单上下文，并分别拥有 `Import`、`Export` 权限；高级表权限不能绕过。导出属于查询并继续应用菜单数据范围；导入属于写入，由 `Import` 权限和表单后端 V8 业务校验控制，不使用菜单查询 Join/Where 拒绝。

标准 PC 表单引擎的前端 FormEngine facade 会给“当前菜单绑定的当前表”自动注入真实 `_SysMenuId`；跨表 V8 调用故意保持无菜单，由后端按目标表授权推断，不能把当前主表菜单错误传播给其它表。菜单表单的详情、新增、修改、删除以及导入上传、进度查询、清理临时数据，应持续传递同一个菜单上下文。导入、导出等操作类型由服务端固定，不能相信客户端提交的操作名称。

旧版 PC/UniApp 的单表字段请求可在菜单缺失或过期时回退到当前用户另一个已授权且引用同表的菜单。调用 `GetDiyFieldByDiyTables` 时还可能一次提交“主表 + 多张关联表”：服务端按原顺序把第一张表视为主表授权锚点，主表无权时返回 `NoAuth`；主表有权时，后续关联表逐张校验并只返回有权表的字段，未授权表和当前操作仍要求超级管理员的平台表会被剔除而不会使整张业务表单失败。元数据兼容不会授予关联表的数据行访问权。

<div id="表单详情的关联记录"></div>

#### GetFormRelatedData

原生详情通过 `POST /api/FormEngine/GetFormRelatedData` 读取日志、评论和版本记录。
请求固定携带 `ParentFormEngineKey`、`ParentTableRowId`、`_SysMenuId`，
`RelatedType` 只接受 `Counts`、`DataLog`、`DataComment`、`DataVersion`。
租户和身份以当前 DiyToken 为准。

后端先校验父表菜单，再执行真实父记录读取及 `ServerDataV8`。
父记录不存在或数据过滤拒绝时，关联读取也拒绝；有父菜单权限不能代替父行授权。
通过后才按固定辅助表和“父表 Id + 父记录 Id”条件查询，普通角色不会因此获得辅助表直读权限。

| 返回能力 | 当前边界 |
| --- | --- |
| 日志 | 列表返回操作类型、时间和日志 Id，按权限附带操作人信息。按 `LogId` 请求一条日志的字段变更 |
| 版本 | 列表只返回版本号、动作、时间和记录 Id。按 `VersionId` 请求一条版本的快照 |
| 评论 | 必须通过 `ParentTableId` 或已有的 `TableId` 绑定父表，单独的 `TableRowId` 无法确定归属 |

`DataAppend.HistoryContentMode` 为 `MetadataOnly` 时只显示历史元信息。
为 `OnDemand` 时，有权查看正文的管理员可按上述 Id 单独请求详情。服务端复核身份、父记录归属和字段权限，
仅在返回 `Authorized` 时显示获准读取的内容。详见[记录评论与历史内容](../form-engine/form-engine-info.md#记录评论与历史内容)。

表单启用数据日志后，有权查看历史正文且符合日志角色配置的管理员可在 `DataLog` 列表中读取
`UserId` 和操作时记录的 `UserName`。同一企业的人员资料仍可用时，`OperatorProfile` 提供当前姓名
`Name`、帐号 `Account`、部门 `DeptName` 和角色名称数组 `RoleNames`。`Avatar` 是当前头像的私有文件引用，
显示时还需按 `UserId` 取得临时访问地址。人员改名后，历史姓名保持原值。
普通用户与访问密钥会话仅返回 `Id`、`Type` 和 `CreateTime`。角标和按 `LogId` 读取正文时不查询人员资料。

评论缺少父表绑定时，`Counts` 仍返回可用的日志和版本计数，但 `DataComment = null`，
并以 `DataAppend.DataCommentUnavailableReason/Message` 说明原因；评论详情返回明确失败。
界面显示“暂不可用”，不能显示成“0 条”。

这项兼容修复需要对应前后端版本。安全评论写入及旧评论归属处理是独立能力，
当前不能仅更新应用包便宣称已开放，也不会自动补猜或迁移旧评论。

<div id="数据范围和子表委托"></div>

#### TableChild

查询数据范围、主表写入权限与子表委托分开校验。

- 菜单 `SqlWhere`、`SqlJoin` / `JoinTables` 只进入真实列表、计数和导出 SQL，不能只在界面或查询后过滤；单行详情不应用这些模块列表过滤配置，它们也不是行级写权限。
- 模块设计器在桌面端采用“左侧图形配置、右侧实时 SQL”的布局，可见范围右侧的最终 `SqlWhere` 始终可以手动编辑；左侧图形配置变化时会按最新配置重新生成右侧正文，关联关系右侧继续展示自动生成的 `SqlJoin`；窄屏自动改为上下布局。自动生成的 `SqlWhere` 会在每个权限语义块前使用 `-- 【权限说明】` 中文行注释，解释租户隔离、AND/OR、角色/部门/本人范围及括号作用。图形回显状态使用紧凑、明文可读的 `-- MICROI_DATA_PERMISSION_CONFIG:{...}` 首行保存，默认值和关联关系不重复写入；旧 `-- MICROI_DATA_PERMISSION_V1:...` Base64 标记仅作读取兼容，不再新生成。服务端执行查询前会移除这些平台专用注释、兼容的历史 `-- 【吾码权限说明】` 以及旧版设计器块注释，数据库最终只接收可执行条件；用户手写 SQL 注释保持原样。
- 标准表单提交会对真正的 `CodeEditor` 字段使用显式 UTF-8 Base64URL 传输信封，以避免代理或 JSON 链路改写源码；FormEngine 控制器在进入新增、修改和批量业务逻辑前统一解码并移除信封，数据库中始终保存明文。未携带信封的历史请求保持兼容，非法或不完整信封会整体失败，不会写入半解码内容。
- 主表新增、修改、删除分别校验菜单或高级表权限中的 `Add`、`Edit`、`Del`，不把菜单查询条件追加到写入 SQL，也不因查询包含跨表 Join 而拒绝。需要“仅可修改本人数据”等业务规则时，在 `SubmitBeforeServerV8` 或专用接口引擎中以服务端可信代码校验。
- 导入校验菜单 `Import` 权限；导出校验 `Export` 并继续应用查询范围。
- `TableChild` 隐藏子菜单不要求存量角色逐个补权限。后端会验证父菜单、父表的 TableChild 字段配置、子菜单绑定、父记录数据范围、父键唯一性及子表外键，再把外键条件强制写入查询/写入。伪造 `_TableChildAuth`、跨父记录或脱离父表直接访问都会失败。
- PC 表单可用字段的 `Config.TableChild.ListApiEngineKey` 为当前关系指定只读接口引擎。子表列表与横幅关联计数使用同一入口，传入 `_TableChildAuth` 和分页参数。接口应复用当前会话的父记录读取权限，依据已授权记录重算关联键，并返回 `Code`、`Data`、`DataCount`。

<div id="原生-sql-身份占位符"></div>

#### SQL placeholders

原生查询的 `$CurrentUser.Id$`、`$CurrentUser.RoleIds$`、`$CurrentUser.Level$`
使用本次后端授权快照中的用户 Id、有效角色 Id 与有效级别。即使旧 Token 仍含已撤销角色，
只要标准权限变更已使快照失效，列表、Count、SUM 和导出的 SQL 就不会再按旧角色放行。
字段选项 SQL 同样遵循此规则；角色集合可继续用于 `IN ($CurrentUser.RoleIds$)`。

该替换只创建 SQL 局部副本，部门等其它兼容字段保留原语义，不修改 `V8.CurrentUser`。
浏览器不能提交授权快照或可信服务端标记；快照用户与当前身份不一致、用户已禁用时拒绝查询。
这需要更新后端二进制，单独更新菜单或应用包不能让旧后端获得此保护。

用户访问密钥继续使用其绑定的有效账号身份，并叠加原有 scope、路由与表范围限制。
它不是独立服务账号；所属账号不存在或停用时，不能借密钥中残留的角色或级别继续查询。

这项修复不改变查询数据源：只读副本延迟、父事务已有旧快照，以及 SQL 联查的业务授权表，
仍需分别验证其一致性。Count 和 SUM 早于数据过滤事件执行，不能只靠逐行脱敏保护统计范围。

<div id="按表选择主库读取"></div>

#### ReadPrimary

安全关系等不能接受副本延迟的数据表，可在表单设计器“表单信息”中启用“主库读取”，
或通过 `microi_update_table` 设置 `readPrimary: 1`。这是可信 `diy_table.ReadPrimary`
元数据，普通查询请求中的同名参数、`TableModel` 或 `DataBaseId` 不能覆盖它。

V8 和应用包导入中的 JavaScript 数值 `0/1` 可在 .NET 边界表现为浮点类型，后端按数值精确匹配处理；小数、NaN、Infinity、布尔值仍不合法，不会通过取整或舍入转成有效配置。

| 配置 | 原生查询行为 |
| --- | --- |
| `NULL`、`0` 或旧库缺少配置 | 保留原有只读连接选择 |
| `1`，没有显式事务 | 单条、列表行、Count/CountBatch、SUM、树计数和导出使用该表所属数据库的主库 |
| 已传 `DbTrans` | 继续读取原事务，包括本事务尚未提交的数据，不改变隔离级别 |
| 非法值或所需主库不可用 | 返回失败，不静默回退到副本 |

扩展库表选择它自身的主库，不会跳回租户基础库。`V8.DbRead` 的显式调用保持原义。
SQL 联查的授权关系如果位于父事务已有的 RR 快照中，仍可能读取旧关系；此配置只能解决
独立原生查询的副本延迟，不能代替当前身份复核、菜单范围或即时撤权设计。

部署顺序为支持 `FormEngineReadPrimaryV1` 的后端、包含该字段的正式表单引擎应用，
再配置需要的表。表单引擎 `v7.7.4` 候选提供可空物理列及设计器字段；包不会替换后端
二进制。MCP 应逐项回读 `ReadPrimary`，不能把保存 `Code=1` 代替落库验收。完整验收还应
覆盖普通身份的列表、计数、汇总、导出和撤权旧会话，并区分真实数据库测试与离线连接选择测试。

<div id="服务端可信调用与缓存"></div>

#### Server calls

后端接口引擎、后端表单 V8 和平台内部调用由服务端创建不可由 HTTP JSON 伪造的可信上下文，调用 `V8.FormEngine` 时不要求 `_SysMenuId`。`_InvokeType:'Server'` 只是事件语义，不是客户端授权开关。`sys_apiengine` 的标准管理菜单允许管理员显式委托可信开发角色，不要求提升到 9999；只读授权不包含代码修改，写接口权限意味着执行可信服务端代码的能力，应谨慎授予。其它控制面门禁、接口运行权限及 MCP 专用开发授权仍独立执行，菜单授权不能替代它们。

浏览器发起 `AddFormData` 时，服务端会先验证用户拥有目标菜单和 `Add` 权限，再进入 `SubmitBeforeServerV8` / `SubmitAfterServerV8`。事件内部的 `V8.FormEngine`、`V8.Db` 与接口引擎一样属于服务器可信执行，可在当前租户内实现复杂 SQL 和跨表事务，不会被外层浏览器菜单权限二次拦截。

授权校验使用按 `OsClient` 隔离的 Redis `epoch`、用户授权快照、短 TTL L1 与共享 L2 缓存，不会每次请求都重新查询所有权限表。用户、角色、菜单、数据范围和角色授权变化后提升共享 `epoch`，所有 API/Worker 节点自然丢弃旧快照，无需逐节点重启或清空 Redis；共享缓存不可用时按平台策略回源主库。

<div id="兼容迁移"></div>

#### Migration

- 标准后台菜单继续继承菜单权限，不需要维护“角色 × 所有业务表”的巨大矩阵；【高级表权限】只用于没有菜单入口的 SDK、定制页面。
- 新页面应携带真实菜单上下文；历史前端 V8 无菜单请求继续由后端安全推断，不应为兼容而加全局表白名单。
- 匿名读取/新增仍须由 `diy_table` 明确开启；包括 `mic_page`、`mic_print` 和只读委托表在内的全部平台表都不会因匿名开关而放行。
- 完整安全模型、CORS/SSRF、登录会话和文件权限见 [平台安全与兼容基线](../more/security)。

<div id="常见错误对照"></div>

### Errors

| 错误现象 | 原因 |
| --- | --- |
| 404 Not Found | URL 写成 `/formengine/{表名}/gettabledata`、缺少 `/api/` 前缀、或表名与动作之间写成 `/` 而非 `-` |
| `Code:1001 登录身份已过期` | 未带 Token、Token 过期、或 Redis 缓存被清空 |
| `Code:1002 身份验证失败` | OsClient 与 Token 不匹配 |
| `Code:0 无权限` | 当前角色没有目标表菜单/操作权限、列表范围无法安全合并、写入使用错误菜单、向只读委托表写入，或普通帐号访问管理员专用表 |
| `Code:0 表不存在` | `FormEngineKey` 大小写或拼写错误（实际不区分大小写，但表必须存在于 `diy_table`） |

<div id="移动端-uni-app-调用示例"></div>

### uni-app

移动端可以用 `uni.request` 调用表单引擎。以下示例通过动态短路由查询列表。

```javascript
const BASE = 'https://api.microi.net';
const OS_CLIENT = runtimeConfig.osClient;
function formEngineGet(table, where = {}) {
  return new Promise((resolve, reject) => {
    uni.request({
      url: `${BASE}/api/formengine/gettabledata-${table}`,
      method: 'POST',
      header: {
        'Content-Type': 'application/json',
        'OsClient': OS_CLIENT,
        'Token': uni.getStorageSync('token') || ''
      },
      data: { OsClient: OS_CLIENT, FormEngineKey: table, ...where },
      success: (res) => resolve(res.data),
      fail: reject
    });
  });
}
// 使用
const r = await formEngineGet('mall_product', {
  _Where: [['Status','=','OnSale']],
  _OrderBy: 'SoldCount',
  _OrderByType: 'DESC',
  _PageSize: 20
});
```

---

<div id="前端v8异步、同步用法"></div>

## Client V8

前端调用返回 Promise，可以用 `await` 等待结果，也可以传入回调函数。

```javascript
// 等待查询结果
var result = await V8.FormEngine.GetTableData('表名或表Id，不区分大小写', {
    _Where : []
});
if(result.Code != 1){
	V8.Tips(`获取数据出现错误：${result.Msg}`, false); return;
}
var dataList = result.Data;

//前端异步执行：
V8.FormEngine.GetTableData('表名或表Id，不区分大小写', {
    _Where : []
}, function(result){//异步回调函数
	if(result.Code != 1){
		V8.Tips(`获取数据出现错误：${result.Msg}`, false); return;
	}
    var dataList = result.Data;
});
```

<div id="后端v8异步、同步用法"></div>

## Server V8

后端支持同步和异步调用。以下两种写法都将查询加入当前事务。

```javascript
// 同步查询
var result = V8.FormEngine.GetTableData('表名或表Id，不区分大小写', {
    _Where : [],
}, V8.DbTrans);

// 异步查询
var asyncResult = await V8.FormEngine.GetTableDataAsync('表名或表Id，不区分大小写', {
    _Where : [],
}, V8.DbTrans);
```

<div id="后端-net二次开发c-用法"></div>

## C#

在 .NET 后端通过表单引擎查询数据，使用 `await` 获取异步结果。

```csharp
var result = await MicroiEngine.FormEngine.GetTableDataAsync("Diy_Contact", new {
    _Where = new List<DiyWhere> {
        new DiyWhere { Name = "Xingming", Value = "张三", Type = "Like" }
    }
});
var dataList = result.Data;
```

<div id="where条件"></div>

## _Where

指定查询或按条件修改、删除数据的筛选范围，详见 [Where 条件](./where.md)。

<div id="获取一条数据-getformdata"></div>

## GetFormData

获取一条数据。通过 `Id` 或 `_Where` 定位记录，用 `_SelectFields` 指定需要返回的字段。

```javascript
//必须传入Id或_Where
var result = await V8.FormEngine.GetFormData('表名或表Id，不区分大小写', {
    Id : 'a',//可选，与_Where必选其一，等同于_Where : [['Id', '=', 'a']]
    _Where : [
        [ 'Id', '=', 'a' ]
    ],//可选，与Id必选其一
    _SelectFields : ['Id', 'Name'],//可选，指定查询哪些字段
});
//当查询到的数据不存在时，返回的result为： { Code : 2, Data : null, Msg : '不存在的数据！' }
if(result.Code != 1){
	//错误信息：result.Msg
    return result;
}
var data = result.Data;//格式：{}
```

<div id="获取数据列表-gettabledata"></div>

## GetTableData

获取数据列表。通过 `_Where` 筛选，按 `_PageIndex` 和 `_PageSize` 分页。结果中的 `DataCount` 是符合条件的总条数。

::: details 展开查看 JavaScript 代码（22 行）
```javascript
var result = V8.FormEngine.GetTableData('表名或表Id，不区分大小写', {
    Ids : [1, 2, 3],//可选，等同于：_Where : [['Id', 'In', JSON.stringify([1,2,3])]]
    _Where : [
        ['Age', '>', '10']
    ],
    _PageSize : 15,//每页多少条数据。可选，默认最大值1000
    _PageIndex: 1,//第几页数据，从1开始索引。
    _OrderBy : 'Name',//可选。传入排序字段名称。默认值CrateTime、Id
    _OrderByType : 'ASC',//可选。值：DESC、ASC（不区分大小写）。默认值ASC
    _OrderBys: { //或者使用多字段排序 order by Account asc, Phone desc
		'Account' : 'asc', 
		'Phone' : 'desc' 
	},
    _SelectFields : ['Id', 'Name'],//可选，指定查询哪些字段
});
//返回 { Code : 1/0, Data : [], DataCount : 数量总数用于计算分页, Msg : '错误信息' }
//当查询到的数据不存在时，返回的result为： { Code : 1, Data : [] }
if(result.Code != 1){
	//错误信息：result.Msg
    return result;
}
var data = result.Data;//格式：[]
```
:::

<div id="匿名获取数据列表-gettabledataanonymous"></div>

### GetTableDataAnonymous

匿名获取数据列表。先在表单属性中开启【允许匿名读取】，再通过 `POST /api/formengine/GetTableDataAnonymous` 调用。查询参数与 [GetTableData](#gettabledata) 相同。

<div id="仅获取数据条数-gettabledatacount"></div>

### GetTableDataCount

仅获取符合条件的数据条数。后端 V8 从结果的 `DataCount` 读取总数。

```js
var result = V8.FormEngine.GetTableDataCount('Diy_Order', {
    _Where: [['Status', '=', 'Pending']]
});
if (result.Code !== 1) return result;
var dataCount = result.DataCount;
```

<div id="获取树形数据列表-gettabledatatree"></div>

### GetTableDataTree

获取树形数据列表。先在表单属性中开启【树形结构】。后端 V8 调用 `GetTableDataTree`，前端 V8 调用 `GetTableTree`。

<div id="新增一条数据-addformdata"></div>

## AddFormData

新增一条数据。省略 `Id` 时，服务器会生成主键。下面在后端 V8 中同时启用表单提交事件。

```javascript
var result = V8.FormEngine.AddFormData('表名或表Id，不区分大小写', {
    Sex : '男',
    Age : 18,
    _InvokeType: 'Client'
});

//返回 { Code : 1/0, Data : {新增后的数据对象，包含Id、CreateTime、UserId等默认字段}, Msg : '错误信息！' }
//当表单属性中开启【允许匿名新增数据】时，未登录客户端可调用
//POST /api/DiyTable/AddDiyTableRowAnonymous，并传入 OsClient。
//当前后端 V8.FormEngine 不公开匿名新增方法，V8 内部代码仍使用 AddFormData 并遵守当前执行身份。
```

<div id="批量新增数据-addtabledata"></div>

## AddTableData

批量新增数据。后端 V8 可传入多行组成的数组，每行用 `FormEngineKey` 指定目标表。前端 V8 调用 `AddFormDataBatch`。

```javascript
//自带事务，也可第二个参数传入V8.DbTrans事务对象。
//每条数据支持不同的表FormEngineKey
var addList = [];
addList.push({
    FormEngineKey : '表名或表Id，不区分大小写',
    Id : '',//可选
    Age : 18,
    Sex : '女'
});
var addResult = V8.FormEngine.AddTableData(addList);
```

<div id="修改一条数据-uptformdata"></div>

## UptFormData

按 `Id` 修改一条数据。只提交要修改的字段。多条记录分别赋值用 [UptTableData](#upttabledata)，
符合相同条件的记录统一赋值用 [UptFormDataByWhere](#uptformdatabywhere)。

例如，在后端接口引擎中把一条工单的生产单元从空值改为「装配一组」。
如果该表单已启用数据日志，保存后日志会显示「生产单元：空 → 装配一组」。再次提交相同值时，该字段不会重复记入日志。

```javascript
return V8.FormEngine.UptFormData('Diy_WorkOrder', {
    Id: V8.Param.Id,
    ProductionUnit: '装配一组'
}, V8.DbTrans);
```

**修改日志如何生成**

在表单属性中打开【启用数据日志】（`EnableDataLog`）即可，无需配置日志事件。
后端在同一事务中复用修改前已读取的原记录，按本次实际更新的字段比对旧值和数据库保存后的值。
日志只记录有实际差异的字段及其前后值。被 `_NotSaveField` 排除的字段不会出现在修改日志中。
页面保存、外部 HTTP 和接口引擎通过表单引擎修改时都适用。后端忽略调用方传入的 `_DataLog`。

**为什么表单修改有额外开销**

直接执行 SQL `UPDATE` 可以只发送一条更新语句。表单引擎还要读取表单配置、校验字段，并按需读取旧值、
执行事件和写入日志。即使关闭日志，表单校验和事件仍可能需要原记录。开启日志后，读取保存结果、
比对字段和写入变更都会增加耗时。后端复用已有旧值，避免为了日志重复查询修改前的记录。
调用方也无需为了生成日志提前执行 `GetFormData`。

直接用 `V8.Db.FromSql(...).ExecuteNonQuery()` 更新业务表会绕过表单引擎的事件与修改日志。
需要追溯字段变更时请使用表单引擎。查看记录和权限规则见[表单历史内容](../form-engine/form-engine-info.md#记录评论与历史内容)。

| 可选参数 | 用途 |
| --- | --- |
| `_NotSaveField` | 指定本次忽略的字段名数组，例如 `['Remark']` |
| `_NoLineForAdd` | 默认关闭。明确需要在更新未命中时尝试新增，且当前权限允许时，设置为 `true` |
| `_ForceUpt` | 需要修改自动编号字段时设置为 `true` |

<div id="根据where条件批量修改数据-uptformdatabywhere"></div>

## UptFormDataByWhere

根据 `_Where` 条件批量修改数据，为符合条件的记录统一赋值。必须提供有效条件。
开启日志后，每行都要按自己的旧值判断是否发生变化。例如，同一批次中已有目标值的行会跳过该字段的日志。
条件命中范围越大，需要比对的记录越多。可用有索引的业务条件缩小范围。

例如，将 300 张工单的生产单元统一改为「装配一组」，其中一张原本就在装配一组。
如果其余 299 张都成功变更，就有 299 条可按工单查询的日志。每张工单保留自己的原值。
同一条批量插入语句可以复用相同的参数值，避免逐张提交日志。参数数量或正文大小超过单批预算时会拆分语句。

表单引擎应用从 `v7.8.11` 起为 `microi_datalog` 提供普通组合索引
`(TableId, DataId, IsDeleted, CreateTime)`。查看单据历史时，前三列用于精确筛选，最后一列用于时间排序。
存量系统请更新表单引擎应用后在索引管理中核对。索引会占用存储空间，写入时也需要维护。

```javascript
return V8.FormEngine.UptFormDataByWhere('Diy_WorkOrder', {
    _Where: [['BatchNo', '=', 'WO-2026-001']],
    ProductionUnit: '装配一组'
}, V8.DbTrans);
```

<div id="批量修改数据-upttabledata"></div>

## UptTableData

批量修改数据。每行指定 `FormEngineKey`、`Id` 和该行要修改的字段，适用于多条记录分别赋值。
后端 V8 使用 `UptTableData`，前端 V8 使用 `await V8.FormEngine.UptFormDataBatch(rows)`。
HTTP 可向 `/api/formengine/UptTableData` 或 `/api/formengine/UptFormDataBatch` 直接提交同样的 JSON 数组。

```javascript
var rows = [
    { FormEngineKey: 'Diy_WorkOrder', Id: 'WO-001', ProductionUnit: '装配一组' },
    { FormEngineKey: 'Diy_WorkOrder', Id: 'WO-002', ProductionUnit: '装配二组' }
];
return V8.FormEngine.UptTableData(rows, V8.DbTrans);
```

批量提交可减少客户端的请求往返。后端按每行所属表单的日志开关处理，分别记录各行的实际变更。
未配置日志事件时，后端把日志分块写入，减少数据库往返。配置了日志事件时，后端逐行处理有变更的记录，
让事件在对应记录的上下文中执行。耗时会随记录数、变更字段数、日志内容大小和事件工作量增加。
大批量任务可按业务允许的事务范围分批提交，避免在循环中逐条预查旧值。

<div id="删除一条数据-delformdata"></div>

## DelFormData

通过 `Id` 删除一条数据，或通过 `Ids` 删除指定的多条记录。按条件删除请使用 [DelFormDataByWhere](#delformdatabywhere)。

```javascript
return V8.FormEngine.DelFormData('Diy_WorkOrder', { Id: V8.Param.Id }, V8.DbTrans);
```

<div id="批量删除数据-deltabledata"></div>

## DelTableData

批量删除数据。每行指定目标表与记录 Id，前端 V8 调用 `DelFormDataBatch`。

```javascript
//也可第二个参数传入V8.DbTrans事务对象。
//每条数据支持不同的表FormEngineKey
var delList = [];
delList.push({
    FormEngineKey : '',
    Id : '',//必传
});
var delResult = V8.FormEngine.DelTableData(delList);
```

<div id="根据where条件批量删除数据-delformdatabywhere"></div>

## DelFormDataByWhere

根据 `_Where` 条件批量删除数据。必须提供有效条件，执行前请确认筛选范围。

```javascript
//谨慎操作。如果未传入条件，则返回错误
//对应sql：DELETE FROM diy_content WHERE ContentKey LIKE '%test%'
var result = V8.FormEngine.DelFormDataByWhere('表名或表Id，不区分大小写', {
    _Where : [
        ['ContentKey', 'Like', 'test']
    ],
});
```

<div id="多表联合查询"></div>

## JOIN

多表联合查询可以复用模块的关联表配置，也可以在后端执行参数化 SQL。
后端 V8 的 `V8.ModuleEngine.GetTableData` 接收包含 `ModuleEngineKey` 的查询对象，
使该模块的关联表配置生效。前端需要多表数据时应调用受控接口引擎或数据源引擎。

```js
// 方式一：后端 V8 使用已经配置好关联字段的模块
var moduleResult = V8.ModuleEngine.GetTableData({
    ModuleEngineKey: 'customer-order-module',
    _PageIndex: 1,
    _PageSize: 20
});

// 方式二：后端 V8 使用参数化 JOIN；所有动态值都必须绑定参数
var sql = `SELECT A.*, B.Id AS BID, B.Name AS BName
           FROM tableA A
           LEFT JOIN tableB B ON A.BID = B.ID
           WHERE A.ClassType = @p0`;
var rows = V8.Db.FromSql(sql)
    .AddInParameter('@p0', V8.Param.ClassType)
    .ToArray();
```

<div id="新增一个字段-addfield"></div>

## AddField

在后端 V8 中为目标表新增一个字段。

```javascript
var addField = V8.FormEngine.AddField({
    TableName : 'Diy_Test',//表名
    Name : 'Age',//字段名
    Type : 'int',//字段类型
    Label : '年龄',//字段显示名称,
    Component : 'NumberText',//控件类型
    TableWidth : '100',//表格宽度
    Visible : 1 //是否显示
});
```
<div id="新增一张表-addtable"></div>

## AddTable

在后端 V8 中新增一张表。

<div id="表单设计器批量保存字段"></div>

## UptDiyFieldList

PC 表单设计器通过 `/api/DiyField/UptDiyFieldList` 批量保存字段定义。此接口限平台管理员使用。

- 入口要求 `Level >= 9999`，并在批次开始时完成一次管理员身份与目标表校验。
- 每个字段必须属于请求中的同一 `TableId`；混入其它表字段会整体回滚。
- 字段元数据在同一数据库事务中批量更新，物理列只有在名称或类型确实变化时才执行变更。
- 批次完成后只执行一次字段缓存、授权快照和 V8 代码版本刷新，不会按字段数量重复刷新 SaaS 配置。
- 该内部元数据批处理不逐条触发 `diy_field` 的通用 FormEngine V8/数据日志管线。业务数据需要逐行事件时应继续使用 `V8.FormEngine.UptTableData` 或受控接口引擎。


<div id="获取某个字段配置的数据源-getfielddata"></div>

## GetFieldData

获取某个字段配置的数据源。后端 V8 通过 `_FieldId` 指定字段 Id。

<div id="在事务中执行增删改查、调用其它接口引擎"></div>

## V8.DbTrans

在同一事务中执行增删改查和调用其它接口引擎。向每次调用传入 `V8.DbTrans`，遇到失败立即返回。

::: details 展开查看 JavaScript 代码
```js
//业务逻辑1：查询数据
var selectResult = V8.FormEngine.GetTableData('tableName', {
    _Where: [
        ['Id', 'In', [1, 2, 3]]
    ]
}, V8.DbTrans);
if(selectResult.Code != 1){
    return selectResult;//平台会自动回滚事务，无需手动执行V8.DbTrans.Rollback();
}
//业务逻辑2：修改数据
var uptResult = V8.FormEngine.UptFormData('tableName', {
    Id : 1,
    Name : '修改后的值',
    Sex : '女'
}, V8.DbTrans);
if(uptResult.Code != 1){
    return uptResult;//平台会自动回滚事务，无需手动执行V8.DbTrans.Rollback();
}
//业务逻辑3：删除数据
var delResult = V8.FormEngine.DelFormData('tableName', {
    Id : 1,
}, V8.DbTrans);
if(delResult.Code != 1){
    return delResult;//平台会自动回滚事务，无需手动执行V8.DbTrans.Rollback();
}
//业务逻辑4：调用其它接口引擎
var apiEngineResult = V8.ApiEngine.Run('apiEngineKey', {
    Id : 1,
}, V8.DbTrans);
// 本例要求被调用的接口引擎返回标准结果。
if (!apiEngineResult || apiEngineResult.Code !== 1) {
    return { Code: 0, Msg: apiEngineResult?.Msg || '接口未返回成功结果' };
}
// 使用标准结果对象时，平台仅在 Code=1 时提交，其余情况回滚。
return { Code : 1, Msg : '操作成功！' };
```
:::
