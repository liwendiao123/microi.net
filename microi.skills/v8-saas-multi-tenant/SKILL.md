---
name: v8-saas-multi-tenant
description: Microi V8 SaaS 多租户指南。用于企业统一用户/组织/岗位与应用角色、七选十纳管、MCP目录查询、系统切换、租户隔离、推广中心、匿名试用空库及OsClient三参数配置。
---

> **Microi吾码基础规范（强制）：** 任何 AI 模型与宿主每次新建或接续吾码任务，先完整读取 `../workspace-conventions/SKILL.md`，必须执行版本播报、`@microi.net/cli` 后台自动升级、Skills/MCP 同步和进度播报。安装与诊断读取 `../microi-codex-installer/SKILL.md`；更新失败延后重试，不阻断当前工作。

# Microi V8 SaaS 多租户引擎

你正在为 Microi 吾码平台编写多租户（SaaS）相关代码。每个租户使用独立数据库账号；Redis、对象存储、RabbitMQ、MQTT 和搜索集群可以共享基础设施，但必须使用租户命名空间与独立服务凭据，**所有 V8 代码都在租户上下文中运行**。

## 企业统一目录与选择性纳管

- API v9.5.9、系统账号 v8.7.29、平台内置微服务 v2.0.62 起，`Bootstrap.DirectoryPaging=1` 时可按系统执行 `SyncDepartments`，从 `Page=1` 按 `HasMore` 继续。只为组织建立映射，跨页自动补父级，重跑补新增部门。已有人员关系由成员页独立管理。
- `Browse` 按 `Target`、`Section=members/jobs/changes`、`Page` 分页，成员可用 `Search`。选人用 `Read`、`Kind=User`、`Picker=true`，`Departments` 传含子级的组织 Id 数组。`AddMembers` 每批同一系统最多 50 个 `SourceUserIds`，传 `RoleIds` 和稳定 `RequestId`。逐项检查 `Status`，超时使用 `ReadAssignments` 只核对该批。禁止根据姓名自动认领账号或跨系统照搬角色。
- `PublicTrialRequestId` 是公开开通事务的唯一请求号，普通新增和编辑租户省略。官方空库导入要验证部门、角色和账号的 `diy_LeftJoinRightView` 叶菜单绑定，兼容缺行时保留自定义和软删除。

- 人员、组织、岗位在主租户原菜单维护，选择性同步到子系统本地副本；保留旧用户、
  组织、岗位和角色 Id。角色及菜单/按钮/组织/表/MCP权限仍属于目标系统。
- 企业统一管理由 `microi-platform-service` 的 `/enterprise-directory` 路由承载。用模块 `PageBtns` 和账号 `BatchSelectMoreBtns` 调用 `V8.OpenAppDialog`，通过 `Data.TableName` 和批量 `Data.SelectedRows` 传入上下文。应用页面更新走官方 MCP 与平台内置微服务应用发布。
- HTTP 或 IP 部署出现 `crypto.randomUUID is not a function` 时，更新 SaaS 引擎 `v8.8.46` 或更高版本并回读微服务版本至少为 `v2.0.51`。在非安全上下文验收目录加载、请求编号和角色保存哈希。
- 使用系统账号应用的 `platform-enterprise-directory`。常规纳管调用 `Adopt`，显式传入已选目标及稳定的 `RequestId`。
  已准备的接入根据当前纳管策略绑定的计划继续，尚未映射的存量保持本地。
  需要绑定或导入具体旧记录时才走 `Plan → Prepare → Activate`，同名与同账号仅供人工核实。
  系统账号应用 `v8.7.23` 起，准备态的历史未选绑定和缺少统一密码的存量绑定自动保留本地。
  原账号、权限和登录凭据继续由原系统维护，平台只归档尚未启用的绑定关系。
  目标结构、身份核对和其它登录条件仍需满足。未知结果先用 `Bootstrap` 和 `Plans` 回读，
  接入条件未满足时检查 `PendingCredentials`。
- 复用原账号、组织、岗位、角色、SaaS入口；不新增重复管理菜单。目录专用人员的
  `sys_user.EnterpriseDirectoryOnly=1` 不授予主租户后台会话。受管共享字段由主租户维护；
  子系统角色权限、未绑定帐号和本地组织岗位按原权限维护。`ReadForEdit` 回读实际编辑租户、
  行和服务端版本，主目录保存使用 `SaveSource`，子系统本地基础资料使用 `SaveLocal`。
  角色使用 `SaveRole` 和目标系统菜单树，账号启停、关系和权限沿原入口。
- 受管人员密码在当前主库校验，主库授权管理员重置、本人的正式改密入口都更新统一凭据。
  普通登录即时读取企业源，签发前复核身份及密码版本。子系统未绑定的本地帐号走独立密码。
  同一纳管系统可同时有受管副本和本地帐号。原帐号菜单维护本地资料，`SaveSource` 与持久工作器
  只同步活动映射；手动执行 `QueueSync` → `RunSync`，若存在本地漂移以 `ConflictPreview` →
  `RetryConflict` 确认覆盖受管字段。
- PC 表格从模块【页面更多按钮】配置的【企业统一管理】进入，系统帐号勾选多行后使用批量 V8 按钮
  【添加到系统】。成员弹窗可多选人员和目标，也可全选当前分区内已纳管的系统；
  角色逐系统选择。启用的具名主租户管理员可加入，须为每个目标显式指定应用角色。
  每套系统的内置 `admin` 是该租户的应急管理账号。跨系统日常管理使用具名账号和目标系统明确授予的权限。
  当前版按系统分批并逐人审计，旧版使用 `AddMember`。同一系统串行写入。
  已有成员保留原授权，未知结果先用 `Members` 回读。首屏只读取当前页和纳管摘要，
  组织、岗位及成员选项按实际操作延迟加载。
  `Read.Search` 对当前 `Target + Kind` 的全部有效记录做服务器分页搜索。系统纳管按登记系统搜索，
  【只看已纳管】以目录策略 `Mode=Managed` 为准。
- 主租户与目标系统需要匹配的后端/前端和系统账号应用。目标安装会话接口、成对密码状态
  后才可启用。`V8.Method.EnterpriseDirectoryAtom` 及
  `V8.Method.EnterpriseDirectorySessionAtom` 是固定Key专用原子，普通V8不得调用。
- 验收包括原Id与引用、七选十边界、源停用/删除、成员到期、岗位撤权、角色退役、
  首次改密/本人改密、旧Token拒绝、组织副本未同步时禁止旧权限登录、冲突/租约/恢复、
  移出成员、自动交接独立登录、退出后旧任务拒绝。只通过离线用例不能声称真实客户已纳管。
- 【系统成员 → 移出系统】调用 `RemoveMember`，当前子系统帐号停用，撤销会话并归档关系，
  原账号 ID 和业务记录保留。【系统纳管 → 退出纳管】先 `DetachPlan` 再 `Detach`，
  `Bootstrap.LifecycleVersion=2` 时使用 `AutoPrepare:true`，保持原 `ExpectedHash` 和
  `RequestId` 直到 `Completed=true`。系统成员可用 `StageIndependentCredential` 预设退出密码。
  纳管期间使用统一凭据，退出完成后优先使用预设密码，并保留目标首次改密要求。能安全移交且
  未预设的帐号保留现用统一密码。停用或无法移交的帐号需本地管理员按需重置。
  旧待执行任务转为 `Superseded`，旧会话与同步工作器不能恢复成员授权。
- 同部署切换由 `platform-enterprise-session` 使用 `sys_osclients.DomainName` 登记的 PC 地址。
  HTTP、HTTPS 和同 IP 不同端口均可使用。明确登记的协议、端口和子路径随跳转保留，
  裸 IP 默认 HTTP，裸域名默认 HTTPS。源、目标站需使用相互独立且与登记匹配的访问来源。
  普通帐号和具名管理员采用相同的目标成员资格校验，进入后消费目标角色。不可用登记跳过，
  其余可用系统继续列出。当前系统自身和本地帐号按各自的独立入口使用。
- 目标浏览器使用 `crypto.getRandomValues` 和 PKCE S256，普通 HTTP 缺少 `crypto.subtle` 时由已有 SHA-256 库计算摘要。
  源站复核本人会话与授权，目标站一次性兑换 60 秒有效的授权码、再次复核成员资格并签发目标 DiyToken。
  DiyToken 通过接口响应传输。公网环境建议使用 HTTPS 加密会话和业务流量，
  不同部署的协议联邦按 `microi-sso` 配置。
  HTTP 兼容随着 API 和 PC 发布，原 `platform-enterprise-session` 接口可直接复用。
  PC入口在右上角用户名下拉菜单、【个人中心】下方，不额外占用顶栏。
- 系统账号应用交付七张协议空表，基础SaaS快照同步空结构；三个Managed接口只由系统账号
  应用唯一交付。不打包真实映射、成员、计划、任务或审计。
  复用 `microi_get_db_schema`、`microi_run_engine`、`microi_create_engine`、
  `microi_save_engine_code` 和标准应用导出/发布/安装工具，配置/写入后独立回读。

### 通过现有 MCP 发现、查询和核验

先 `profiles` 固定主租户连接，`microi_get_status` 核对三参数，`microi_get_db_schema`
确认责任应用结构。`microi_run_engine` 参数为
`{apiEngineKey,params,confirmExecution:apiEngineKey}`；confirmExecution不扩大后端权限。

| 固定Key | params | 结果用途 |
| --- | --- | --- |
| `platform-enterprise-directory` | `{Action:"Bootstrap"}` | Actor、可发现Tenants、Policies |
| 同上 | `{Action:"Read",Kind:"User",Target:"已核实系统",Page:1}` | 真实记录；Kind也可为Department/Job/Role，按页回读 |
| 同上 | `{Action:"Plans/Links/Members/Changes/JobGrants",Target:"已核实系统"}` | 每次Action只选一个，分别核对计划、映射、成员、同步和岗位授权 |
| 同上 | `{Action:"ReadForEdit",Target:"已核实系统",Kind:"User",Id:"原记录ID"}` | 回读实际保存租户、目录归属及服务端记录版本 |
| 同上 | `{Action:"DetachPlan",Target:"已核实系统"}` | 回读退出预览及恢复时使用的原请求标识 |
| `platform-enterprise-session` | `{Action:"Systems"}` | 本人已授权系统，空数组不是接口失败 |

这些动作为只读；Adopt、Plan、Prepare、Activate、ResumeWorker、授权和退出属于写动作，
不得在“查看现状”时顺手执行。写入后分别回读计划状态、原Id映射、成员、任务终态及目标业务记录；
结果未知先复用原RequestId核对，不新增维护引擎或直接写协议表。
离线七选十、SQLite事务、模拟Worker竞争、真实单库HTTP、真实十库和双节点必须分别记证据；
前三种通过不能称为后两种已实测。真实客户未接入时不得为测试自动纳管其系统。

### 主工作台子系统挂载

- 目标必须是当前部署同一 `OsClientType/OsClientNetwork` 分区内的唯一启用子租户，
  且企业目录策略为 `Managed`。选择性开启挂载，默认关闭。`DomainName` 继续供独立入口使用。
- 从【SaaS 引擎】目标租户行的【主工作台】进入，需 SaaS 引擎 `v8.8.59` 或以上与支持行入口的 PC。
  点击【加入主工作台】，
  首次启用先调用既有 `Adopt`，确认策略进入 `Managed` 后再按原版本保存挂载。
  菜单名称留空沿用 SaaS 登记名称。【访问成员】搜索可登录主站的具名用户，显式选择目标角色
  后调用 `AddMember` 并回读。角色能力及原菜单树仍从【配置角色与菜单 → 企业统一管理】
  维护；已有成员沿用原授权。【移出工作台】关闭主站入口，独立入口和成员授权继续有效。
- 有未完成的存量核对或退出纳管时，先按现有目录操作处理。纳管完成而入口保存失败时，
  刷新后根据已回读的状态继续，保留原目录结果。
- 通过 AI 配置前用 `microi_get_status` 核对主租户和分区，调用
  `microi_manage_saas_portal_mount({action:"Inspect"})`；只在 `Available=true` 时使用
  `Save`，传 `key`、`enabled`、`title`、`expectedRevision` 及
  `confirmExecution:"SAVE_PORTAL_MOUNT:<主租户>:<key>"`。初次配置的版本可能为空字符串。
  写后独立回读。超时先 Inspect，避免重放已完成的保存。没有对应工具时先更新 MCP，
  使用已注册的可信入口，不通过通用表工具、V8 直连或临时 SQL 修改挂载。
  为未纳管系统配置时，先经 `microi_run_engine` 对 `platform-enterprise-directory` 执行
  `Bootstrap`。用户授权后使用固定 `RequestId` 调用 `Adopt` 并回读 `Managed`，
  再 `Save`。`Read` 的 `Kind:"Role"` 返回目标角色，`AddMember` 和 `Members`
  分别授予和回读明确的 `SourceUserId`、`RoleIds`。内置 `admin` 不作为成员使用。
- 浏览器主站 `/#/systems/{key}` 保留主 DiyToken，目标页面以隔离 iframe 运行。
  `V8.SaasPortalSettingsPath` 是 PC 的挂载目录入口，`V8.SaasPortalRowSettingsPath`
  支持 `registration` 查询参数。行按钮传 `V8.Form.Id`，由当前分区登记回读核对。
  两个配置入口在挂载子页面内均为空。
  独立模式的原域名和会话继续有效。挂载短票据仅限 `/subsystem-api/{key}/`，
  由主站续期，不放 URL、Cookie、日志或外部服务配置。
- 网关逐请求确认主会话、选中的挂载版本、有效成员与目标账号。目标 `V8.OsClient` 和
  `V8.CurrentUser` 属于目标库，角色 ID、表单和文件命名空间也以目标库为准。
  详情、写入、导出分别按原权限和业务行级规则验收。主站的菜单显示不代替后端授权。
- 复测两个子系统并行、独立地址登录、同名菜单和表、分区错配、未纳管、未加入、
  停用再启用、主会话退出、导出和附件。工作流的标准 HTTP 动作继续使用目标接口；
  单独的长连接、第三方绝对地址以及原生浏览器存储需要各自验证。

## 官网自助生成 License 文件

官网个人中心 `/profile.html#/license-files` 的独立菜单只依据
`official_account_licenses` 的 `Action:"Capabilities"` 返回 `CanGenerate:true` 显示。
服务端从当前租户主库核验本人活动账号和有效的 `Personal/Enterprise` 权益，
不接受客户端指定账号 Id、授权等级或缓存中的权益。签发复用官方
`/api/License/Apply` 的账号密码和实时验证码协议，输入 HID、公司、联系人、电话、
授权版本、两个到期时间及备注；个人版不能签发企业版，日期不能超出账号权益。
密码仅用于本次签发，完成或离开页面清除，不进入本地存储、代码和日志。

默认 `List` 保留本人 `ApplyUserId` 的分页摘要，每页20条，不返回签名正文。
`Action:"Download", RecordId` 从主库再次核验本人账号权益、记录归属、已签发、
未撤销及未过期，再按需返回 `microi.net.lic`。同一HID重新签发更新原记录和当前文件，
不承诺保存每一份旧签名文件；结果未知先刷新历史，不自动重复签发。

客户 `/#/license` 的上传入口在已授权和未授权状态都可用，文件不超过1MiB。
真正的官方签名、HID、期限和主租户管理员权限继续由
`/api/License/WriteLicenseFile` 验证；子租户只读，不用普通HDFS上传替代部署。
本机写入成功但恢复节点登记失败必须报告部分成功并刷新状态。SaaS引擎v8.8.40交付
接口，官网和PC需分别更新；商城发布不等于客户前端部署。既有读取/保存/执行引擎与
商城MCP工具已覆盖维护，无需新增通用签名器或专用MCP写通道。

## 核心概念

Microi 多租户 = **`OsClient` + `OsClientType` + `OsClientNetwork`** 三参数模型：

| 参数 | 说明 | 示例 |
|------|------|------|
| `OsClient` | 租户标识（系统Key） | `tenant_a`, `tenant_demo` |
| `OsClientType` | 租户类型 | `Normal` / `App` / `Wechat` |
| `OsClientNetwork` | 网络环境 | `Intranet`（内网）/`Outernet`（外网） |

主租户不是固定字符串 `master`，而是由当前部署的环境变量 `OsClient` 或 `AppSettings:OsClient` 决定。租户记录存放在受保护的 `sys_osclients` 表中；普通业务角色和普通 V8 不得直接查询、复制或修改该表。

标准 MCP 连接必须保持 API 与这三个租户坐标一致。`MICROI_OS_CLIENT_TYPE`、`MICROI_OS_CLIENT_NETWORK` 是 MCP 进程的可选连接配置，显式设置时必须绑定非空 `MICROI_OS_CLIENT`；它们随 Login 表单、Refresh 正文、所有 API Header 和流式 multipart 表单传输，普通 JSON 业务正文与 GET 查询不额外注入 Type/Network。省略可选项保持原协议。SSE 对应 `X-Microi-OsClient`、`X-Microi-OsClientType`、`X-Microi-OsClientNetwork`，每个连接独立绑定身份；单次请求与已配置坐标冲突、重复或含非法标识时发送前拒绝。

连接或恢复后先执行 `initialize`、`tools/list`、`microi_get_status`，按服务端实际 API、OsClient、Type、Network 核验目标分区，再读基线或写入。Token 文件的四段键不能证明 HTTP 已选中该分区；不匹配时修复连接传输，不修改 SaaS 租户网络记录、跨分区借用身份或更换原业务请求键。

API 必须指向目标分区的真实节点。三参数 Header 只声明连接目标，不能切换节点可信运行分区或发布门禁；Header 已正确而 status 仍不匹配时停止写入并修正节点地址，禁止修改 SaaS/gate、借其它分区任务或用请求头强迫节点切区。

## 上下文变量

```javascript
V8.OsClient            // 当前租户标识，如 'tenant_demo'
V8.OsClientType        // 'Normal' / 'App' / 'Wechat'
V8.OsClientNetwork     // 'Intranet' / 'Outernet'
V8.OsClientModel       // 当前租户 SaaS 配置的脱敏副本
V8.ClientModel         // OsClientModel 的兼容别名，同样是脱敏副本
V8.SysConfig           // 当前租户系统配置根对象；不存在 PublicSettings 属性
```

前端 V8 的 `V8.SysConfig` 是匿名 `GetSysConfig` 的独立脱敏 `sys_config` 副本；`mci_system_setting` 的任何记录都不会进入浏览器。后端接口引擎与后端 V8 事件的 `V8.SysConfig` 包含当前租户完整、独立的 `sys_config`，后端私密设置统一位于 `V8.SysConfig.ServerPrivateSettings`，其中 Secret 由可信后端解密。两端都不存在 `PublicSettings` 包装层。后端可使用 Secret，但严禁返回前端、写日志或写审计。子租户显式传其它 `OsClient` 仍会被强制改回当前租户。

### V8.OsClientModel 常用字段

```javascript
V8.OsClientModel.SysTitle              // 租户系统标题
V8.OsClientModel.DbType                // 非敏感数据库类型
V8.OsClientModel.HDFS                  // 'Aliyun' / 'MinIO' / 'S3'
V8.OsClientModel.AliOssPublicDomain    // 可公开的文件域名
// 当前租户自行扩展的业务字段只作存量兼容；新增公开配置使用 sys_config，后端私密参数使用 mci_system_setting

// 以下基础设施字段不会注入 V8：
// DbConn / DbReadConn / AuthSecret
// RedisHost / RedisPwd / MinIOSecretKey / AliOss*AccessKey*
// MQHost / MQUserName / MQPassword / MqttPwd / SearchEngineApiKey
```

## 平台级配置与主租户规则

### 管理员开通的租户访问地址

`sys_osclients.DomainName` 的显示名称为“租户访问地址/域名/Url”，支持域名、
IP:端口及 HTTP(S) URL。同一局域网 IP 的不同端口可登记不同租户。
创建页从可信宿主的当前浏览器 WebBase 生成默认值：域名用 OsClient 加注册域
（按公共后缀表处理 com.cn/co.uk），IP 用 `{ip}:手动指定端口号`；中文提示必须
改为 1–65535 的实际端口，用户手动填写后不得被 OsClient 联动覆盖。不回退固定官方域。

IP、端口和完整 URL 只登记入口，不提交官方 ESA 域名绑定。仍需配置客户 Web 网关；
登记成功不证明可访问。前端、Managed `admin_create_empty_saas_tenant` 和
`SaasPromotionSecurity.TryResolveProvisioningDomain` 必须同时兼容，单发微服务不能
绕过旧 API 的裸域校验。公开试用继续保持独立域名为空，不扩大匿名开通权限。

SaaS 引擎 v8.8.68 的 Managed `admin_create_empty_saas_tenant` 支持受信集成通过
`platform-background-task` 的 `RunApiEngine` 提交 `AdminPasswordHash`。使用
`pbkdf2-sha256$210000$<Base64 十六字节随机盐>$<Base64 三十二字节 HMAC-SHA256 派生摘要>`，
与原有 `AdminPassword` 二选一。任务仍校验主租户超级管理员和持久任务执行上下文。
调用方按稳定幂等键回读，提交结果未知时复用同一请求编号。任何另行交付的初始口令都应绑定
业务申请和已验证账号，避免进入任务参数、日志或 URL。

创建成功页优先将已校验、归一化的填写地址作为主入口，保留 HTTP(S)、IP、端口与
子路径；宿主生成的安全启动地址作为单独备用入口。未做访问探测只能说明“访问未验证”，
不能因状态未知就改成“待配置”或隐藏正确的填写地址。`Upgrade.Before/Target/After`
如 `7.6.17.0` 是数据库迁移游标，应收在升级详情中，不能标作 API/PC 产品版本。
API 版本仅展示可信健康结果实际回读的 `BackendVersion`，Web 版本未知时不推测。

### 推广中心与匿名空库开通

- 主租户现有 `V8.FormEngine` 允许显式指定子租户；子租户被 `V8TenantContext.EnforceOsClient`
  强制限制到自身。主租户业务员的业务范围须由接口引擎再次授权，不能仅凭主租户上下文放行全部租户。
- SaaS 官方应用唯一拥有三个 Managed Key：`platform-saas-promotion`、`platform-saas-public-trial`、
  `platform-saas-public-trial-worker`。内置微服务的 `/saas-promotion` 归系统引擎，公开 `/saas-trial`
  仅固定主租户、固定应用可匿名解析，禁止用 src/appKey/routePath 查询参数扩大匿名宿主范围。
- `V8.Method.AuthorizeSaasPromotion()` 仅绑定推广接口，重新读取有效账号、角色、菜单与管理角色。
  默认业务员范围为 `ReferralUserId=当前sys_user.Id`；管理角色可读全局，平台管理员才可配置。
  `V8.Method.ReadSaasTenantUsage({TenantIds,Refresh})` 只绑定同一接口，最多20个已授权子租户，无任意SQL或连接参数。
- 统计使用目标库主库固定聚合，缓存60秒、刷新至少15秒、并行最多4库。缺失或失败显示未知，
  近7/30天登录用户与日期分布来自 `LastLoginTime`，不能声称获得历史登录次数。旧租户归属和期限为空
  时保持未分配/未登记；试用结束不代替许可证，也不自动停库。
- `V8.Method.CreateSaasReferralCapability(linkId)` 只为授权推荐人或管理者签发绑定主租户与分区的链接票据。
- `V8.Method.ResumeSaasPublicTrialTask(taskId)` 仅供同一推广接口的原推荐人或授权管理者恢复失败申请。
  保留原幂等键和加密数据库检查点，最多执行三次；不得重新分配已有数据库账号密码。
  公开空库使用主租户提供的启动地址，`DomainName` 保持未绑定，不能把含下划线的租户标识拼成独立域名。
- 公开接口通过 `V8.Method.SaasPublicTrialAtom` 校验主配置、签名链接、推荐人、验证码和额度，冻结单向密码哈希
  与受认证加密的限开通票据。Worker 设置 `StopHttp=1`，`V8.Method.ProvisionPublicSaasTrial` 验证固定Key、
  持久任务身份与 fencing token，不接受伪造管理员。相同UUID和相同输入复用任务，不同输入拒绝。
  DDL 前持久化加密账号检查点；强杀后恢复同一任务，已有账号必须使用检查点原凭据通过验证，禁止覆盖密码。
  进度只用独立短期票据和安全结果投影，不能暴露连接、密码、任务正文或票据密钥。
- 公开开关与额度字段 `SaasPublicTrial*`、管理角色 `SaasPromotionManagerRoleIds` 仅当前主租户分区有效；
  推荐Id、请求Id、完成检查点、试用期限、联系与跟进字段不得从主租户复制给子租户。
- `platform-saas-promotion-hook` 为 CreateIfMissing，仅 `BeforeCreateLink/Assign/UpdateFollowup` 脱敏事件。
  不直接修改 Managed 接口保存个性化代码。更新 SaaS 应用和基础空库包两条链，并验证真实业务员、
  管理员、匿名开库、同UUID重复提交、暂停后恢复及子租户越权，不以离线测试代替。
- 复用标准 MCP `microi_get_db_schema`、`microi_add_field`、`microi_create_table_index`、`microi_create_engine`、
  `microi_save_engine_code`、`microi_create_module`、`microi_run_engine` 及应用源码/流式发布工具；
  先完整回读、计划和dryRun，再按已授权范围写入。已有推广Hook采用CreateIfMissing，不覆盖。

#### 通过 AI + MCP 为指定用户开通推广链接

用户说“为某个业务员创建推广链接”时，使用现有接口完成配置和签发，不创建一次性维护引擎，也不直接改推广表。先通过 `profiles` 选择用户自己的主租户连接，执行 `microi_get_status` 核对节点、主租户及 Type/Network；普通用户的主租户不固定为官方 iTdos。

1. 用 `microi_get_engine_code` 完整读取 `platform-saas-promotion` 和 `platform-saas-public-trial`，有分页时拼齐并核对完整 SHA-256。再通过 `microi_run_engine` 执行 `{Action:'Bootstrap'}`，读取 `Actor/Users/Settings/Roles`，确认当前会话有创建权限。按准确 Account 或 Id 解析活跃推荐人；姓名重名时先澄清，禁止猜测用户 Id。管理员可以为活跃用户创建，业务员默认只为自己创建。
2. 执行 `{Action:'Links'}`，先查该推荐人的活动。已有符合请求且启用、未过期的链接可复用，保留其他活动与业务数据。只有平台管理员的 `Actor.CanConfigure=true` 才能配置公开开通。配置缺失且用户已授权启用时，通过 `SaveSettings` 写入真实主租户前端 HTTPS 地址；不要把 API 域名、临时测试端口或别人的平台地址当成 WebBase。仅创建链接不隐含修改已经设定的开通策略。

   ```javascript
   // microi_run_engine：apiEngineKey='platform-saas-promotion'
   // params 为下列对象；confirmExecution 使用同一 ApiEngineKey。
   { Action:'SaveSettings', Enabled:true, WebBase:'https://<主租户前端域名>',
     TrialDays:14, DailyLimit:20, LinkLimit:50, ManagerRoleIds:[] }
   ```

   上例为未配置时的默认值。已有试用天数、每日额度、单链接额度和管理角色应从 Bootstrap 回读并保留，除非用户明确要求调整；`ManagerRoleIds` 使用真实角色 Id 数组。保存后再次 Bootstrap 核对本分区配置。
3. 无合适活动时执行下列请求。`ReferralUserId` 必须来自第 1 步的权威用户目录；业务员额度和试用天数不能超过主租户设定值。

   ```javascript
   { Action:'CreateLink', Title:'<推广活动名称>', ReferralUserId:'<sys_user.Id>',
     TrialDays:14, MaxTenants:50, ValidDays:30, Remark:'<可选活动说明>' }
   ```

   创建超时先按推荐人、活动名称和时间回读 Links，确认是否已创建；禁止盲目重试导致重复活动。取得 `Data.Id` 后执行 `{Action:'ShareLink', Id:'<活动Id>'}`，返回 `Data.Url` 才是可分享地址。不要手拼 `ref=<用户Id>` 或将活动 Id 代替 `LinkToken`；票据绑定推荐人、活动、运行分区、到期时间和版本。切换链接启停状态会撤销旧地址，之后需重新签发。
4. 回读 Links 核对归属、启用状态、期限、试用天数和额度。在全新、未登录的浏览器 context 打开 `Data.Url`，核对匿名 `platform-saas-public-trial` 的 Bootstrap 成功、表单与图形验证码可用。验收链接不需要实际创建客户租户；只有明确授权开库后才提交真实申请，并按同一 RequestId 回读任务、租户归属和登录地址，保留幂等及精确清理证据。

最终交付可点击的分享地址、推荐人、试用天数、链接到期时间及额度，并区分“链接已可访问”和“客户租户已实际开通”。若接口不存在或平台版本不足，走官方 SaaS 应用与内置微服务更新，不通过临时 SQL 绕过鉴权。

制作空数据库时，角色、账号绑定和权限快照必须作为同一初始模板处理。只保留明确声明的初始角色，按权威角色重建保留账号的 `RoleIds` 与等级；删除业务角色及孤立菜单权限，清空包含源业务菜单的角色权限快照。初始角色缺失、删除或等级不符时停止制作，不得根据账号现有角色列表、角色名称或高等级推测哪些角色应保留。

组织数据属于同一空库模板边界：只保留明确声明的初始组织和部门，将保留账号的部门绑定与名称同步归一，并清理旧版账号关系表。保护这些平台表的物理结构，初始组织缺失或已删除时停止制作；验收必须在新租户查看真实组织树，不能只检查角色数量。清理只能作用于制作过程的隔离副本。

安装历史只有能对应保留平台应用的稳定身份才可继承：非空 `StoreId` 优先，旧记录没有该字段时再核对非空应用身份；不能凭名称或前缀保留孤立记录。SQL 预览、临时副本执行、公开空库文件更新与新租户登录验收是不同证据层；源主库和既有测试租户都不能作为清理执行目标。

主库 `sys_osclients` 保存租户数据库/Redis/存储路由及影响整个 API 进程的平台级配置；目标租户建立上下文后，`sys_config` 和 `mci_system_setting` 从该租户自己的数据库读取。平台级配置必须遵守“主租户为准、子租户只能降额隔离”的规则：

- 所有可变业务逻辑默认必须由接口引擎编排，包括但不限于租户开通、开库、初始化、归属修复、官网个人中心、付费额度等 SaaS 业务流程。C# 后端只暴露原子 V8 能力，例如建库、导入空库模板、复制 `sys_config`、刷新 SaaS 缓存、补偿回滚、字段兜底等；不要把可变业务分支写死到 Controller 或 `TenantProvisioningService` 这类后端定制代码里。接口引擎缺少能力时，优先扩展 `V8.Method`/V8 引擎原子函数，再由接口引擎调用。
- 官方租户开通固定由 SaaS 包的 `platform-create-tenant` 编排：`platform-runtime-custom-hook` 的 Before 阶段可以阻断，`AuthorizeCurrentUserTenantProvisioning` / `ProvisionCurrentUserTenant` 只从可信主租户 DiyToken 派生所有者与密码材料；创建完成后的 Hook/审计失败只能返回 Warning，不能诱导重复创建。系统账号偏好/资料与租户系统设置分别由 `app.microi.sys_user`、`app.microi.sys-config` 单一拥有，SaaS/Store 不得复制这些 Managed ApiEngineKey。
- 租户开库失败时，先核对编排 `OsClientDbConn` 的真实账号与权限。业务库账号通常不能开库、创建用户或授权；应使用已有正确授权的管理账号更新编排，不通过 SQL/MCP 手工修复业务数据库。管理员页面必须同时显示中文原因、失败阶段、可执行的处理方法，以及可展开且已脱敏的原始异常链；区分密码/来源认证失败与数据库权限不足，不能只显示笼统失败或隐藏驱动原始错误。
- 旧版 UniApp 的 `microi-init` 是 SaaS 包继续托管的 Managed 兼容门面。匿名阶段只组合 `platform-os-client-by-domain` 与 `platform-sys-config` 的公开投影；原始 DiyToken 必须由 `GetCurrentToken` 和 `RefreshLoginUser(..., rawToken)` 在后端重新验证且绑定当前租户，菜单再由只允许该固定 Key 调用的 `GetLegacyInitMenuTree(rawToken, osClient?)` 复用 `SysMenuLogic` 权威角色过滤。禁止在匿名 V8 中直接通过 FormEngine 读取 `sys_menu`；域名解析到其它租户时返回目标 `OsClient` 并要求重试，禁止匿名跨租户读取配置或菜单。
- 主租户由运行环境决定：优先读取环境变量 `OsClient`，其次读取 `appsettings.json` 的 `AppSettings:OsClient`。只有这条主租户 `sys_osclients` 数据中的平台级字段会作为全局配置生效。
- 同一个主租户可以同时运行在 `Product/Internal`、`Product/Internet` 等多个分区；租户目录、后台任务领取、通知和批量平台应用维护都必须按当前节点的 `OsClientType + OsClientNetwork` 隔离。一次全量维护只证明当前分区，事故恢复必须先盘点所有活跃分区，再从各分区对应节点分别执行并等待 `SucceededCount=ExpectedCount、FailedCount=0`，随后各自以新幂等键做零安装／零更新复跑。禁止临时改租户网络字段、跨分区借用任务或并发维护可能指向同一物理库的重复租户记录。
- 大范围启动事故只允许受信后台编排器使用 `MaintenanceScope=StartupDependencies`，精确闭包固定为 `app.microi.store + app.microi.saas-engine`，并可显式启用 `StartupDependencyBootstrapOnly=true`。编排器必须先用权威当前分区目录校验 `TargetOsClients`，再在子任务仍为 `Pending` 时原子写入并强回读两应用范围与只自举标志；失败即取消，禁止退化为完整安装。工作器只从官方不可变包补齐 `platform-sys-menu` 和六项 SaaS 启动门面，七项物理契约强回读通过后终止，不写安装版本。该模式只恢复可登录性，不代表 API 进程的完整运行时已经就绪；新版后端接收流量前还必须从九个内置官方基础应用包补齐并回读全部接口引擎，后续完整应用更新仍走普通商城任务。未带标志的任务行为不得改变。
- API 启动配置只有十项白名单：`OsClient`、`OsClientType`、`OsClientNetwork`、`OsClientDbType`、`OsClientDbConn`、`OsClientRedisHost`、`OsClientRedisPort`、`OsClientRedisPwd`、`OsClientRedisDataBase`、`OsClientDbMongoConn`。除这十项外，既有部署/节点级运行参数与基础设施秘密从主控 `sys_osclients` 读取；允许各租户维护的业务配置按内容敏感性归属：开关、公开 HTTP(S) 服务地址、公开 ClientId/回调、RP/Origin/Issuer/Scope 使用该租户 `sys_config` 实体字段与普通系统设置，Secret/Token/密码/私钥、含认证信息的 URL 及确需隐藏的内部拓扑使用 `mci_system_setting`。不能仅因第三方或后端使用而私密化；公开配置仍需管理员写入权限、租户隔离、字段/地址白名单和既有 SSRF 校验。未配置时使用代码安全默认值，不因此自动迁移旧字段。官方 License 恢复次数/间隔与固定私钥挂载 `/app/microi_private.pem` 是信任链例外。禁止再增加 `MICROI_*`、`DOS_ORM_*`、自定义 `AppSettings` 节点或动态名称的环境变量读取。节点身份由平台自动生成。
- 存量畅捷通/微信 OAuth C# 协议网关有一组已发布到 SaaS 引擎的兼容字段：`OAuthReturnUrlOrigins`、`ChanjetOAuthState`、`ChanjetAesKey`、`ChanjetAppKey`、`WeChatTemplateAppId`、`WeChatTemplateAppSecret`、`WeChatTemplateId`、`WeChatMiniProgramAppId`。只能通过 Core 的租户绑定协议设置原子按请求权威 `OsClient` 读取，禁止使用主租户 `ConfigHelper` RuntimeConfigurationReader；整组字段不得复制给新租户，其中 OAuthState/AES Key/AppKey/AppSecret 不得进入 `V8.OsClientModel` 或前端投影且必须在审计中掩码。新集成不得继续扩展该兼容集合，由 Managed ApiEngine 编排，并按内容敏感性分别使用当前租户 `sys_config` 实体字段或 `mci_system_setting`；不批量迁移这些存量字段。
- `ASPNETCORE_*`、`DOTNET_*` 仅用于 .NET 宿主；构建、安装、测试、MCP、发布脚本可使用自身进程变量，但 API 生产代码不得把它们当业务配置。新增 SaaS 运行字段必须配套独立或既有 Tab、幂等升级、缓存刷新、敏感字段脱敏、子租户不继承和源码扫描测试。
- 文件上传的租户业务开关与额度按“当前租户 `sys_osclients` → 代码默认值”解析；现行负向字段 `DisableFileUpload` 默认关闭/空值即允许上传，只有 `1/true` 才禁止。旧 `FileUploadEnabled` 只在新物理字段尚不存在的滚动升级节点回退读取，并须在新版 SaaS 表单隐藏。平台固定灾难保护、HTTP/Multipart/Form 和反向代理上限不可由租户覆盖，也不要求安装者维护额外上传环境变量。
- 类似 MQTT 端口、PressureGuard、V8Limits、OrmLimits、StartupLimits、SecurityGuard 这类影响整进程资源的配置，不能让每个子租户各自抬高全局上限。子租户同名隔离字段只能降低自己的并发、等待时间或资源额度，用于隔离弱租户、试用租户或异常租户。
- 修改 `sys_osclients` 的表、字段、数据源或配置值后，必须刷新 SaaS 引擎运行缓存，并回读验证字段 `Component`、`Data`、`Config`、实际数据值和前端真实消费结果。不要只看 MCP 写入成功。
- SaaS 配置只在启动、管理员保存 `sys_osclients` 或显式租户刷新时发布到共享 Redis。初始化数据库会话、创建 `V8.Dbs` 运行态对象、普通 FormEngine 请求和表单设计器保存不得冒充配置变更反复发布。
- JWT Key 由可信后端生成并持久化；SaaS 表单只读显示配置状态，不允许普通表单或 V8 写入 `AuthSecret`。手动接入旧库的 NULL/空白值必须支持原子写回，多节点竞争后回读持久胜者；重复刷新不能轮换有效 Key。只读状态查询不得初始化目标租户数据库。验收只记录是否已配置、是否稳定，不输出密钥原文。
- 扩展库缓存必须区分“尚未加载”和“已加载但为 0 条”；后者是有效结果。没有配置 `microi_database` 的租户不能在每次 V8 执行时重复查询、调用 `AddOrUptClient` 或打印“缓存 OsClient 配置到 Redis”。
- 多节点的缓存失效订阅只做本节点失效与数据库回源，禁止收到消息后再次发布形成回声。进程内初始化标记仅是可丢失优化，真正租户配置仍以共享数据库/Redis 为准。
- 新增平台级字段时，字段名建议保持英文稳定，例如 `PressureGlobalMaxConcurrentRequests`、`PressureV8MaxConcurrentExecutions`、`PressureOrmMaxConcurrentConnectionOpens`；字段标签和说明必须中文，说明中写清楚“主租户有效/子租户仅可降低”。
- 新租户记录不得复制主租户的数据库、鉴权、Redis/对象存储密钥或 MQ/MQTT/Search 凭据。共享基础设施地址与管理密钥只在服务端运行时解析，不持久化到子租户记录，也不进入 V8 投影。
- RabbitMQ 子租户必须使用独立 user/vhost/ACL，MQTT 必须使用独立账号密码，Search 必须使用限制到 `{osClient}_*` 的 API Key/用户。外部资源尚未真实创建时保持空凭据并失败关闭，禁止把主租户管理员凭据复制过去冒充完成。
- `V8.Cache`、`V8.HDFS`、RabbitMQ、MQTT、Search 分别强制 `Microi:{OsClient}:*`、`/{osClient}/...`、`microi.{osClient}.*`、`tenant/{osClient}/...`、`{osClient}_*` 命名空间。body/query 中的 `OsClient` 不能覆盖登录 Token 或 V8 上下文。

## 接口调用区分租户的三种方式

### 方式 1：Token 自动识别（最常用）

请求头携带 `Token`，平台自动识别用户所属租户。

```bash
GET /apiengine/get-products
Token: xxx-token-xxx
```

### 方式 2：URL 参数

```bash
GET /apiengine/get-products?OsClient=tenant_demo
```

### 方式 3：特殊 URL 格式（无 Token、无参数）

```bash
GET /apiengine/get-products--OsClient--tenant_demo--
GET /apiengine/get-products--OsClient--tenant_demo--OsClientType--App--
```

> 适用于第三方回调（无法添加 Header）、支付/微信回调等场景。

## 跨租户操作（仅可信控制面）

普通 V8 的 `FormEngine`、`DataSourceEngine`、`TranslateEngine`、`WFEngine`、`Cache`、`HDFS`、MQ/MQTT、Search 和 `Dbs` 都必须绑定当前 Token/V8 上下文中的 `OsClient`。请求 body/query 里传入其它租户不能切换连接，也不能读取其它租户凭据。

定时任务及嵌套 V8 调用省略 `OsClient` 时，接口引擎和表单记录操作先使用已绑定的执行租户。显式指定另一租户时继续执行隔离检查。登录身份仍按实际选定的租户复验，真实跨租户告警保留。排查重复隔离告警时，按引擎和时间窗核对调用是否省略了租户，并覆盖真实显式跨租户请求。

租户开通、迁移、备份或平台管理员代维只能走明确的控制面服务/接口引擎：

- 调用者必须是 `Level >= 9999`，并再次校验目标租户白名单和操作类型；
- 使用专用原子能力，不通过通用 FormEngine 读取完整 `sys_osclients` 记录；
- 不把数据库、认证、Redis、存储、MQ/MQTT、搜索等连接与密钥投影进 V8；
- 每次操作写安全审计、幂等键和补偿状态，并对目标租户回读验收；
- 多节点部署使用共享租约和业务幂等，不能依赖进程静态锁。

### SaaS 数据库 ZIP 开库的进度与租约

通过 SaaS 引擎上传数据库 ZIP 创建租户时，必须把上传和还原建模为两个独立阶段：

- 上传使用分片会话并显示真实字节进度；暂停或网络中断后复用同一文件指纹续传，不能把上传百分比冒充数据库导入进度。
- 上传完成后提交平台持久后台任务。租户开通进度总数使用后端共享契约的固定 13 步，接口引擎、可信宿主原子和前端不得各自维护不同分母。
- 第 2 步是数据库 ZIP 校验与还原。该阶段应按真实 SQL 读取量推进总百分比，并显示已读取/总字节、SQL 百分比、已执行语句数、当前批次与语句类型、平均吞吐和动态预计剩余时间；不能长时间只显示静态的 `2 / 13`。
- 进度状态仅在距上次更新约 2 秒或新增约 16MB 数据时刷新；执行日志只记录阶段里程碑和 SQL 每跨过约 5% 的进度，前端只渲染最近 200 条。禁止按 SQL 行或每条语句推送日志，避免几十万条数据把共享任务表、SignalR 或浏览器 DOM 拖垮。
- 页面同时显示服务端心跳。单个百分比短时不变不等于卡死，应综合心跳、字节、语句数、批次和消息判断；失败、取消或中断必须保留最后真实进度和错误原因，只有成功终态才算开库完成。

租户开库使用平台可信后台上下文中的可续租共享锁：`Timeout` 是单次 Redis 租期，当前开库最长保护边界为 12 小时。普通 HTTP/V8 请求传入 `_BackgroundTaskId`、`_TrustedServerInvocation` 或伪造用户对象不能开启续租。持有者令牌不匹配、锁过期、Redis 所有权/续租确认失败或达到最长租约都必须失败关闭并停止推进；不能为了避免报错而把真实锁丢失降级成成功或 Warning。

自动续租只解决“正常长任务不因短 TTL 自然过期”，不能代替业务幂等、检查点、补偿状态和 fencing token。大库导入完成但域名绑定未完成时，应保留已经成功创建的租户和数据库，进入明确的域名补偿状态；不能因数据面域名失败重新导入整个数据库。接口引擎的通用锁配置读取 `../v8-api-config/SKILL.md`，长任务按钮和检查点读取 `../v8-menu-buttons/references/progressive-02-8-模式-f-后台任务按钮-长任务.md`。

## 缓存按租户隔离

```javascript
// 推荐传逻辑 Key；服务端自动添加当前租户前缀
var key = 'Product:' + V8.Param.id;
V8.Cache.Set(key, value, 600);

// 完整当前租户 Key 继续兼容
var fullKey = 'Microi:' + V8.OsClient + ':Product:' + V8.Param.id;

// 其它租户的 Microi: 前缀会被服务端拒绝
```

## 接口引擎中针对不同租户走不同逻辑

```javascript
// 租户差异应来自当前租户的非敏感业务配置，不要硬编码某个“主租户”字符串
if (V8.OsClientModel.OrderApprovalMode === 'Direct') {
  V8.FormEngine.UptFormData('Order', { Id: id, Status: 'Approved' });
} else {
  await V8.WFEngine.StartWork({ FlowDesignId: 'order-flow', TableRowId: id });
}

// App 端 vs PC 端不同返回
if (V8.OsClientType === 'App') {
  return { Code: 1, Data: simplifiedList };
}
return { Code: 1, Data: fullList };

// 内网外网走不同 ERP 网关
var erpUrl = (V8.OsClientNetwork === 'Intranet')
  ? 'http://192.168.1.10/erp/api'
  : 'https://erp.public.com/api';
```

## 第三方密钥放租户动态设置（不要硬编码）

```javascript
// ❌ 危险：密钥写在代码里，所有租户共用，无法独立轮换
var ak = 'AKIDxxxxxxxx';

// ✅ 浏览器需要判断的开关：使用 sys_config 实体字段
var giteeEnabled = V8.SysConfig.GiteeLoginEnabled === 1;

// ✅ 后端 V8 可读取当前租户 Secret 并直接调用供应商
var privateSettings = V8.SysConfig.ServerPrivateSettings || {};
var secret = privateSettings['Login.Gitee.ClientSecret'];
// 禁止 return secret、console.log(secret) 或写入前端可读字段。
```

> `mci_system_setting` 位于每个租户自己的数据库，保存 Secret 与确需保密的配置；仅由后端使用不是保密理由。此表普通私密值与 Secret 都不会下发浏览器；Secret 保存认证密文，只在后端 V8 的当前租户 `ServerPrivateSettings` 中解密使用。能力开关、入口显示及可公开服务地址等建成 `sys_config` 实体字段，在普通系统设置按授权维护，不能通过 `IsPublic` 或运行时勾选把旧私密记录公开。新旧配置迁移只处理明确范围，完整分类与回退规则见 `../v8-security/SKILL.md`。前端 V8、普通 FormEngine HTTP、匿名/访问密钥会话不能读取私密设置，后端 V8 也不能获得通用解密器。`sys_osclients` 自定义业务字段只保留存量兼容；共享基础设施字段由服务端强制移除，不能用自定义同义字段绕过安全代理。

## 用户扩展字段访问（同理）

平台 `sys_user` 也由表单引擎驱动。如给 `sys_user` 添加 `Wife` 字段：

```javascript
// V8 代码中可访问
V8.CurrentUser.Wife;

// SQL 数据源中可访问
SELECT * FROM Contact WHERE OwnerId = $CurrentUser.Id$ AND Spouse = $CurrentUser.Wife$
```

## 常见错误

- 旧库升级的内置应用包包含定时任务时，升级内核按“资源独立提交 → 幂等保存并回读 Quartz/任务元数据 → 确认安装版本”执行。仅程序集白名单包及不可伪造的宿主授权可进入该兼容流程；普通应用安装仍必须使用持久后台任务分片。任一阶段失败不推进 ServerVersion，修复后从原升级入口重试，不手动抬高版本或伪造任务信封。

❌ 绕开 `V8.Cache` 使用底层 Redis → 租户数据串号（V8 已不再暴露底层句柄）
❌ MongoDB DbName 不带 OsClient → 数据混淆  
❌ 把 OsClientModel 字段直接返回给前端 → 密钥泄漏  
❌ 查询 `mci_system_setting.SecretCipher` 或给 V8 暴露通用解密器 → 密钥边界失效  
❌ 在前端硬编码 OsClient → 一改全改，应通过 token/URL 自动识别  
❌ 跨租户操作不验证当前用户权限 → 越权风险  
❌ 子租户缺少 MQ/MQTT/Search 独立凭据时回退主账号 → 全平台越权

## 检查清单

- SaaS 引擎 `v8.8.73` 起，主租户任一分区的配置表单隐藏「租户授权」页签。保存前从请求中移除 `LicenseProductType` 和 `LicenseExpirationDate`，避免完整表单回传触发后端授权拦截。主租户 License 通过「授权管理」部署。复用 `microi_get_event_code` 回读 `sys_osclients` 的 `InFormV8`、`SubmitFormV8`，并从原表单验证普通配置保存和子租户授权编辑。
- 子租户授权使用官方 SaaS 应用的 `sys_osclients.LicenseProductType` 与 `LicenseExpirationDate`（UTC）字段。配套平台 API 对空版本实时继承主租户有效的版本和期限，存量单独残留的日期不参与计算。需要独立限制时显式保存 `OpenSource`，或由主租户超级管理员设置付费试用版本和期限。后端以已验签主授权限制最高版本和最晚到期时间，显式试用到期后按开源版运行。
- 恢复继承时同时清空版本和到期时间。配套 SaaS 应用会在清空版本或选择开源版时联动清空期限。保留两项配置的租户隔离，继承在运行时计算。排查授权页、右上角版本、在线 AI 状态不一致时，先确认目标 API 版本，再核对服务器授权及当前分区子租户的覆盖项。复用现有授权状态接口、`microi_get_field_list` 与商城回读工具。
- 授权到期文案和提前天数在消息通知页设置。官方与主租户策略分别触发，不能因官方已触发或未触发而跳过主租户检查。签发帐号 `sys_user.LicenseExpirationDate` 未设置表示永久有效，但可签发版本及请求日期仍需校验。

- [ ] 缓存只通过 `V8.Cache` 使用逻辑 Key 或当前租户完整 Key
- [ ] 所有 MongoDB DbName 都包含 `V8.OsClient`
- [ ] 新增租户业务集成 Secret 使用 `mci_system_setting`，不再扩展 `V8.OsClientModel` 存量兼容字段；共享 Redis/存储/MQ/MQTT/Search 凭据只能由服务端托管
- [ ] 跨租户操作前校验权限
- [ ] 不向前端返回 `V8.OsClientModel`
- [ ] 子租户数据库账号只授权本租户库，MQ/MQTT/Search 独立凭据已真实创建
- [ ] 文件、队列、Topic、索引均由服务端规范为当前租户命名空间
- [ ] 无扩展库租户重复执行 V8 时不会重复刷新 SaaS 配置；真实 `sys_osclients` 保存后各节点能按租户失效并回源
- [ ] ZIP 开库区分上传与还原进度，使用固定 13 步、低频明细、服务端心跳和有界日志
- [ ] 开库锁只由可信持久后台任务自动续租；真实租约丢失失败关闭，所有副作用仍具备幂等、检查点和 fencing token

## Microi.AI 中转站租户凭据

- 标准空库开通在可信初始化边界调用固定官方 `platform-ai-trial-apply` 领取新凭据，
  后端 9.1.11 或后续兼容版本返回安全 `AiTrial` 配置状态。每个可信服务器出口 IP
  按上海自然日最多一次、每次 100000 Token；受限不能宣称已发放，也不能把同一密钥
  复制给不同客户。自定义业务库与已有非空中转配置保持原值。
- 请求号绑定稳定安装身份和目标租户，超时只恢复原号。HTTP 与异步边界均不得输出
  凭据；新库 `mic_ai` 写入及真实官方鉴权通过后才可报告可用。赠额不是产品 License，
  旧节点缺少可信 IP/试用密钥协议时失败关闭，不能信任传入 IP 或申请参数中的额度。
- `mic_ai` 的 `Microi.AI中转站.ApiKey` 是租户调用吾码官方中转站的用户凭据。运行时不得因为该字段为空而静默创建、回退到当前用户字段或绕过校验，否则管理员无法判断真实配置来源。
- 老租户由用户在吾码官网个人中心复制 ApiKey 后填写到本租户的 `mic_ai` 中转站记录；空值应返回明确配置错误。
- 官网创建新 SaaS 租户时，必须先取得当前官网账号的 ApiKey，再由租户初始化服务写入新库 `mic_ai` 的 `Microi.AI中转站` 记录。该自动写入只发生在受控开库流程，不得散落到普通 AI 对话请求中。
- 开库入口把 ApiKey 传给后台 worker 后，worker 还必须继续显式传入最终的原子初始化方法；不能只在父接口或中间参数中“带过”。每个异步/后台边界都应对空值立即失败，避免租户创建成功但 `mic_ai.ApiKey` 静默为空。
- 自动化验收必须通过新租户 `admin` 登录回读 `mic_ai`，只输出“非空、长度、与官网账号 ApiKey 是否一致”等布尔结果，不得把真实 ApiKey 写入日志、截图或测试报告。
- 中转模型公开目录只返回模型 Id、显示名、厂商等非敏感字段，可匿名读取；严禁把官方上游模型的 ApiKey、Endpoint 私密配置随模型列表返回前端。

### 旧结构空库制作验收

业务根清理必须兼容空 ParentId 与全零 GUID，固定识别 AI 应用、OA 办公系统等明确业务树，并收集后代菜单的 DiyTableName 或经 DiyTableId 解析的真实表名；统一扣除平台公共表及保留平台包拥有的表后，才生成元数据与物理表清理 SQL。只清根菜单会留下子菜单和孤立表，不能作为成功。执行范围始终为隔离副本；验证旧版失败、新版通过及线上菜单、表单、字段、物理表零残留。

没有直接菜单入口的业务表和选项接口也要登记到所属应用的 `SelectTable`、`SelectApiEngine`，并纳入脱敏计划的回读。删除业务菜单时以完整菜单 Id 清理 `diy_lang` 中的名称与按钮词条，删除业务应用时以 `StoreId` 清理商城更新日志。验收从公开 ZIP 核对上述归属资源，兼容没有商城日志表的历史库。

平台结构与平台种子数据分开处理：定义、字典及可移植模板采用明确保留清单，其余运行表默认清空。所有历史清理完成后，再清理孤立菜单以及 `diy_field.TableId` 为空或无所属表的字段；外键关联运行表须成组清空并恢复约束。不能只依赖制作任务已有的残留计数，必须下载最终 ZIP，在隔离数据库独立检查元数据、运行记录和平台源码保留情况。

空库脱敏生成器应只读实际物理列；组织机构旧表缺少可选父级名称列时，只写已有父级 Id，不为制作模板修改主库结构。物理字段发现失败应在输出清理 SQL 前失败关闭。验收同时覆盖有该列、缺少该列及读取失败，最终检查隔离副本和官方空库下载包。

官方商城由已校验 `app.microi.store` 包的 `DatabaseOnly` 运行时交付。空库生成器先将当前副本的商城服务、页面版本和数据库内联资产对齐，再清除源租户发布指针。复制 `StorageMode=file` 的在线运行记录后直接清指针会使空库启动失败。只在隔离副本执行投影，MySQL 和 SQL Server 成品分别校验物理列、商城绑定、入口字节与 SHA-256。以目标库实际还原、后端冷启动、首次登录及商城页面运行记录作为端到端证据。

应用文件与版本清理不得在 MySQL 5.7 的 DELETE 外连接中用 `Id = AppId OR AppKey = AppId`。先在隔离副本内物化带主键的 Id/AppKey 保留集合，分别覆盖当前商城 Id、历史 AppKey、业务应用、孤立记录与 NULL；验证新旧结果一致，源主库只读。真实 SQL 耗时与 Node 生成器测试需分别记录。

## 子租户应用发布门禁的权威来源

正常子租户管理员使用自己的 MCP 发布，不需要主租户账号。服务端以启动主租户数据库为 SaaS 登记的唯一来源，以当前认证 OsClient 与可信节点 Type/Network 精确查询启用、未删除的登记行；不能查询子租户业务库的同名表，也不能用缓存或父租户自己的门禁行代替。发布提交持有主控门禁行锁，业务事务仍属于子租户；门禁转换与审计在主控库内原子执行，审计幂等键按租户和分区隔离。

新租户登记由开通流程写入主控库；业务库无需复制登记行。新登记使用门禁列的既有默认值 `LegacyOpen / 2 / 0`，禁止复制父租户的模式、最低协议或 Epoch；存量登记不重置。门禁强读不依赖缓存刷新生效。`Actual=0`、重复行、禁用、软删除、坐标不符和配置源不可用继续拒绝发布，并明确返回平台诊断。AI 保持用户指定子租户连接，不把“补运行登记”运维接口的主租户权限要求当成业务发布前提。
