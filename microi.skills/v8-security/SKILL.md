---
name: v8-security
description: Microi 登录配置与 V8 安全指南。用于 AI/MCP 配置账号密码、短信、Passkey、Authenticator、Microi/Gitee/微信/企业微信/GitHub/钉钉/飞书登录，审查 DiyToken、步进验证、业务秘密、接口权限、SQL、文件与租户隔离；企业 OIDC/SAML2/CAS 转 microi-sso。
---

> **Microi吾码基础规范（强制）：** 任何 AI 模型与宿主每次新建或接续吾码任务，先完整读取 `../workspace-conventions/SKILL.md`，必须执行版本播报、`@microi.net/cli` 后台自动升级、Skills/MCP 同步和进度播报。安装与诊断读取 `../microi-codex-installer/SKILL.md`；更新失败延后重试，不阻断当前工作。

# Microi V8 安全最佳实践

影视桥、受管导演模型目录、平台管理资格与受控文件流必须读取[网页影视可信协议](references/progressive-01-2-权限校验.md#网页影视可信协议)，当前项目的SaaS单一配置事实源以用户AGENTS为准。模型目录为配套候选时须明确发行与运行验收边界。

支付接入先读[原生支付与业务事务边界](references/payment-gateway.md)：9.0.2专用原始协议、元数据MCP与秘密入口分离，不向V8传商户材料。

配置任何登录方式先读[统一登录配置](references/login-configuration.md)，用 `microi_get_login_configuration` 盘点。用户要求开通钉钉时，接续 `microi_configure_dingtalk_login` 的 Plan、Enable 和 Verify，完成回调核对、受保护凭据就绪检查、开关启用与本人绑定回读。固定 Provider `DingTalk` 和 `Feishu` 的公开应用标识、私密 Secret 和本人绑定见[钉钉与飞书登录](references/login-configuration.md#钉钉与飞书登录)。

登录与安全开关只能读取已启用且未删除的 `sys_config`；开关写入后须回读匿名能力和实际登录界面，避免历史停用/软删除行造成数据库与运行状态不一致。

访问密钥由 `microi_list_my_access_keys`、`microi_create_my_access_key`、`microi_revoke_my_access_key` 管理，只允许当前用户、限期、最小 scope，明文仅创建时返回一次。外部身份回调固定为 `/api/ExternalLogin/Callback`，服务端校验租户、Provider、state、redirect 和回调域名，验证成功后仍签发 DiyToken。

外部登录回调优先按当前有效 `sys_config.ApiBase` 的公网 HTTPS 地址与路径前缀生成，不能从前端参数或未受信 `X-Forwarded-*` Header 获取。反向代理终止 TLS 时，容器的 HTTP Scheme 不能代替该地址；供应商控制台登记值须与真实 Begin 返回的 `CallbackUrl` 一致。配置不允许账号密码、查询参数或片段；未配置时仅兼容直接 HTTPS 或本机 HTTP，无效配置失败关闭。协议验收必须覆盖外部 HTTPS、内部 HTTP 与公网路径前缀，不能只测试本机请求。

Microi 官方账号登录属于固定外部 Provider `Microi`，复用个人中心外部账号绑定与本租户 DiyToken。
先核对 `sys_config.MicroiLoginEnabled`（默认 `0`）和 `DisableLoginMicroi`（缺失/空值/`0` 显示，显式 `1` 隐藏），
再读取当前已发布入口兼容的 `Login.Microi.ClientId` 配置。该公开客户端标识历史上保存在私密 Key 中，不代表 ClientId 本身是秘密；新配置归属按下节的内容敏感性规则判断，不因修订 Skill 自动迁移已有登录配置。每个部署在官方身份服务登记独立公共客户端，
`ClientAuthMethod=none`、PKCE S256、nonce、精确回调；不生成、配置或分发共享 ClientSecret。
`Login.Microi.Scope` 默认 `openid profile email`，Name/Description 可配置；当前兼容的四项模板默认停用且由后端读取。
端点固定为 `https://api.microi.net/sso/iTdos/authorize`、`/token`、`/userinfo`，
不能从租户参数替换为任意主机。此入口使用 OAuth 2.0 授权码、PKCE S256 与官方 UserInfo，不读取或信任 `id_token`；
官方校验客户端、精确回调、授权码期限和 verifier，本地校验一次性 state、Bearer 类型及非空稳定 UserInfo `sub`，
按 `Microi + sub` 精确绑定当前租户既有本地用户，不按邮箱/昵称认领、不自动授予角色。
官方普通账号不能因此读取本地租户业务数据；未绑定、解绑、用户停用均拒绝登录。
官方公共客户端每次明确确认授权，即使已有 Provider Session；调用方删改 prompt 不能绕过。
`prompt=none` 返回 `interaction_required` 与已校验的 redirect/state；`Preview=true` 只读授权卡片、不消费请求、不签发 code，确认时才原子消费。
Preview 和确认均重验当前客户端、回调及 Scope；账号变化通过 `ExpectedUserId` 拒绝，授权身份始终来自当前 DiyToken。完整边界与回归见 `../microi-sso/references/outbound.md`。
应用包交付 `sys_config` 字段、私有空模板与 Managed 绑定白名单，不包含官方客户端实例或用户绑定；
先升级前后端和系统设置/SaaS 应用，再登记客户端并真实验证绑定、登录、解绑及隐藏入口。
通用 MCP Schema、字段、私密配置、接口引擎与商城工具足够完成配置，无需新增 Microi 专用管理工具。

外部账号的列表与解绑同样必须先验证本人 DiyToken，再由可信宿主以精确租户和 Managed Key
调用 `RunTrustedProtocolAsync`；绑定业务在进入租户 Hook 前消费 `RequireManagedProtocolContext`。
不能仅因已有 `CurrentUser` 就放开 StopHttp，也不能把尚未消费的协议授权交给可编辑 Hook。
列表/解绑提示“此接口已禁止http调用”时，配套检查后端不低于 8.5.10、SaaS引擎不低于 v8.4.23，
保持内部绑定接口 `StopHttp=1`，并验收匿名、伪造可信参数、跨用户解绑及 Hook 重入均被拒绝。

微信网站扫码登录先读取当前租户能力、`WeChatLoginEnabled` 和私密设置元信息，
再核对开放平台已审核网站应用的微信登录权限与授权回调域名。
`Login.WeChat.ClientId` 保存 AppID，`Login.WeChat.ClientSecret` 通过专用密钥工具保存，
两项必须启用；Scope 使用 `snsapi_login`。微信 `qrconnect` 的应用标识参数必须为
`appid`，不能套用 Gitee/GitHub 的 `client_id`；Secret 不进入浏览器授权 URL。
先由已登录的本人账号在个人中心绑定微信，再验证退出后的扫码登录；不得把昵称或邮箱
匹配成管理员、伪造绑定或自动注册高权限账号。本地前端可指向公网 API 联调，
本地后端生成的 `localhost` 回调不能替代登记的公网域名。其它租户只接收能力和空配置模板，
不能发布源租户 AppID/AppSecret 或用户绑定。自动化协议测试通过与真实微信扫码成功应分开报告。

企业微信固定 Provider `WeCom` 必须读取[企业微信 OAuth](references/wecom-oauth.md)。
CorpId/AgentId 在 `sys_config`，仅 `Login.WeCom.ClientSecret` 走密钥 MCP；不能与 `WeChat` 混用。

官方升级资源属于独立控制面。`get-microi-upgrade-resource` 可以匿名读取固定白名单，但 `Publish/PublishBatch` 必须调用仅绑定该 Managed ApiEngineKey 的 `V8.Method.AuthorizeOfficialResourcePublish()`：固定 `iTdos` 官方租户、拒绝访问密钥会话，并从主库复核当前用户、状态和平台管理员角色。禁止只相信 `V8.CurrentUser.Level`，也禁止把这个可信原子复用于普通接口、租户 Hook 或表单事件；资源校验、SHA 乐观锁、事务行锁、写入及回读仍由 Managed V8 编排。

同一 Managed 会话接口包含本人初始化与敏感管理动作时，精确 `ApiRole` 不能代替动作级鉴权。SaaS v8.4.26 / `platform-sys-user-session` v1.0.5 对已归一化的 `GetSysUserPassword`，先拒绝匿名和访问密钥，再以可信 `V8.CurrentUser`、`V8.Db` 主库的本人活动状态/等级及有效管理员角色核验后调用原可信原子；不读取密码字段做授权，不使用 `DbRead`、客户端身份字段或角色名判断。标准角色授权可用于只读账号的本人会话初始化，不能把整引擎授权解释成敏感动作许可。负例使用预先确认不存在的固定用户 Id：普通账号必须先被管理员门拒绝，管理员仅验证合法路径返回不存在，禁止为验收读取任何真实密码。

v9.5.9 起，平台管理员通过系统账号表单或受管 `platform-sys-user-admin` 新建账号、重置初始口令时，可信后端默认采用 DES，成组保存 `Pwd` 和 `PwdEncode=DES`，写入前校验解密回读。AI 代发初始口令只提交原始值，不能预加密、直接写表或伪造编码。已有 PBKDF2-SHA256 摘要无法解密，需要回显时由管理员正式重置。本人改密、公开注册及短信找回使用单向摘要。官网短信重置使用固定 `official_password_reset` 调用 `V8.Method.ResetPlatformSmsPassword({Phone,SmsCode,NewPassword,ConfirmPassword,_Lang})`，由可信后端完成一次性验证码消费、原始密码哈希和会话撤销。历史编码不一致只由 `platform-sys-user-admin` 的 `RepairPasswordEncoding` 动作调用 V8.Method.RepairPlatformPasswordEncoding 可信修复原子：默认 `DryRun=true`，最多 20 个用户，写入需显式 `DryRun=false` 与 `ConfirmExecution='REPAIR_PASSWORD_ENCODING'`；不进入租户 Hook，不返回密码材料。两原子最低后端 8.7.4，应用包最低 SaaS v8.6.13 / 系统账号 v8.4.13，先确认运行版本再安装或调用。

密码注册、重置与登录要保留相同原始输入，不能在单个环节独自 `trim`。登录及重置包装器把 `_Lang`（无值时沿用 `lang` Header，再默认 `cn`）传至认证内核；缓存未预热也应返回本地化错误而不是内部 Key。手机号作为登录别名时精确账号优先，手机号重复则拒绝；验证后的身份只按认证结果 Id 回读。账号必须 `State=1` 且未删除；历史 `State=2` 是禁用，不能为了排障绕过或自动启用。

<!-- microi-progressive:begin -->
<!-- microi-progressive:chunk id=v8-security-000 sha256=fd796e46d74942e9e8723bd8ac9a0e631bef3430120b3a942a1f5fd1ff68b05c -->
## 0. 租户动态系统设置与密钥边界

**AI 默认处理路径：** 用户交付第三方 Secret 并授权配置时，优先调用 `microi_manage_server_private_secret`：List 只确认 Key/HasSecret；Save 使用 `confirmExecution=SAVE:<ConfigKey>`，固定 `IsSecret=true / IsPublic=false` 并自动脱敏回读。例如畅捷通使用 `Integration.Changjet.AppSecret`，后端从 `V8.SysConfig.ServerPrivateSettings` 使用。不要仅拒绝硬编码后停止，也不要因为 `OsClientModel` 不暴露密钥而误判服务端 V8 无法调用第三方。工具不提供原文揭示；更换已有 Key 前回读现状，超时只回读、不盲目重写。

第三方密钥（微信、支付宝、OpenAI、阿里云、ERP、SMTP）**禁止**硬编码在 V8 代码或前端。配置存放位置按内容敏感性判断，不以“第三方集成”或“仅后端调用”作为私密依据：可公开的租户业务配置建成当前租户 `sys_config` 的实体字段，在普通系统设置维护；Secret、凭据及确需保密的内容保存到 `mci_system_setting`。数据库、Redis、MongoDB、MinIO、MQ 等已有部署控制面仍由主库 `sys_osclients` 托管，子租户不能修改，不借本规则自动搬迁基础设施字段。

MinIO 部署凭据使用专用 `microi_manage_saas_minio`，不能误存到普通第三方业务 Secret，
也不能为此放宽 `microi_admin_table_data` 的秘密字段限制。先 Inspect 当前主租户及运行分区，
再以其 Revision 和 `SAVE_MINIO:<tenant>:<revision>` 确认保存；省略凭据保留，候选先探测、
事务行锁 CAS、提交后缓存刷新及运行回读。只返回 HasAccessKey/HasSecretKey，拒绝子租户和
访问密钥会话，不修改 HDFS/OSS 或桶权限。超时和 Persisted=true 的失败先 Inspect/Probe，
不能盲重放；旧后端不支持时升级正式后端，禁止用 SQL、普通表单或临时 V8 绕过。

| 配置内容 | 存放与维护方式 |
| --- | --- |
| 能力开关、入口显示、公开交互模式、可公开的 HTTP(S) 服务地址、公开 ClientId / AppId、回调地址、RP ID、Origin、Issuer、Scope | 当前租户 `sys_config` 实体字段与普通系统设置；不能仅因供应商或使用端是后端而放入私密设置 |
| API Key、ClientSecret、Token、密码、签名密钥、私钥，或 URL 中的账号密码、认证查询参数/签名票据 | 当前租户 `mci_system_setting` 的 Secret；优先把公开基础地址与认证材料拆开保存，不能将整个含认证 URL 投影给浏览器 |
| 确有隐藏要求的内部网络拓扑、未公开管理端点或其它敏感但非凭据的值 | `mci_system_setting` 的后端私密项；说明其实际保密理由，不能只凭地址含内网 IP 或字段名作一刀切判断 |

“可公开”不等于普通用户可以修改，也不等于整条配置记录匿名下发。普通系统设置仍校验管理员/已授权角色、当前租户、字段写入白名单和审计；前端只读取经审阅的安全投影。服务地址、回调、RP/Origin/Issuer 的协议规则、精确主机/来源白名单、租户绑定及各能力既有 SSRF 校验继续生效，不能借调整存放位置放宽信任边界。

同一个新配置只保留一个写入事实源，不双写两张表。本规则不自动迁移所有旧配置，也不把已有 `mci_system_setting` 记录改为 `IsPublic`。确需迁移已授权范围内的单个配置时，先检查旧值是否含认证信息/敏感拓扑；实现新实体字段、普通设置入口、权限与投影白名单、幂等迁移和缓存回读。滚动升级可采用“新 `sys_config` 显式值 → 经核验的旧私密 Key → 存量安全默认”的只读回退，明确处理关闭/清空值；完成后从私密设置列表、保存和删除入口移除该旧 Key，不批量重写未纳入本次迁移的登录或集成配置。

```javascript
// ✅ 浏览器/前端 V8 只读取 sys_config 的浏览器安全投影
var sysTitle = V8.SysConfig.SysTitle;
var githubVisible = V8.SysConfig.DisableLoginGitHub !== 1;

// ✅ 后端接口引擎/后端 V8 事件从独立节点读取私密设置
var privateSettings = V8.SysConfig.ServerPrivateSettings || {};
var clientSecret = privateSettings['Login.Gitee.ClientSecret'];
// 只能在后端使用，禁止 return、日志、审计或写入前端可读数据。

// ❌ 危险：密钥泄漏 / 跨租户串号
var openaiKey = 'sk-xxxxxxxxxx';
```

`V8.OsClientModel` 与兼容别名 `V8.ClientModel` 均为独立脱敏副本：数据库连接、AuthSecret、Redis、对象存储、MQ、MQTT、Search 的地址与凭据不会注入脚本。存量租户业务字段只作兼容，新增 Secret 不得继续依赖 `V8.OsClientModel`。

接口引擎需要保存可逆的接口私有密码或 Token 时，使用 `V8.Method.ProtectApiEngineSecret(value)` 写入密文，读取时使用 `V8.Method.UnprotectApiEngineSecret(cipher)`。宿主固定绑定当前 `OsClient + ApiEngineKey`，V8 不能指定租户、Purpose 或密钥；同租户其它接口引擎也不能解密。禁止继续用 `V8.OsClientModel.AuthSecret/DbConn` 自行派生 AES 密钥。列表仍只返回脱敏元数据，解密前仍要校验当前用户、行归属和业务权限，原文不得进入日志、审计或匿名响应。

`V8.SysConfig` 按运行端采用不同权限投影，且任何运行端都不存在 `PublicSettings` 属性。浏览器/前端 V8 只得到匿名 `GetSysConfig` 的独立脱敏 `sys_config` 投影；`mci_system_setting` 的任何记录都不会进入浏览器。后端接口引擎和后端 V8 事件得到当前租户完整、独立的 `sys_config`，全部启用的 `mci_system_setting` 则放在 `V8.SysConfig.ServerPrivateSettings`，Secret 由可信后端按租户解密。独立节点避免动态 Key 覆盖 `sys_config` 实体字段，也让前后端边界可审计。子租户调用 `V8.FormEngine.GetSysConfig(...)` 时仍强制使用当前 `OsClient`，不能借缓存命中读取其它租户配置。

Secret 只通过租户管理员专用端点写入租户绑定的认证密文。列表不返回密文或原文；临时显示必须消费 Passkey/TOTP/严格人脸一次性票据，设置 `no-store`，30 秒清除，审计不含原文。前端 V8、普通 FormEngine HTTP、匿名请求和访问密钥会话不得读取 `SecretCipher`、`ServerPrivateSettings` 或 Secret 原文；后端 V8 只能通过当前租户 `V8.SysConfig.ServerPrivateSettings[ConfigKey]` 使用已解密值，不获得通用解密器，也不得返回或记录原文。

共享基础设施只能通过受控能力访问：`V8.Cache` 自动绑定 `Microi:{OsClient}:*`，文件路径绑定 `/{OsClient}/...`，RabbitMQ 队列绑定 `microi.{OsClient}.*`，MQTT Topic 绑定 `tenant/{OsClient}/...`，Search 索引绑定 `{OsClient}_*`。V8 不得获得 Redis `IDatabase`、HDFS `ClientModel` 或原始基础设施配置。

子租户缺少 RabbitMQ/MQTT/Search 独立凭据时必须失败关闭，禁止回退主租户账号。新租户开通只有在外部 broker/search 中真实创建 user、vhost、ACL 或 API Key 后，才能标记对应服务可用。

登录和管理端必须强制 HTTPS。登录 RSA 只用于避免密码在请求体、代理调试界面中直接显示，不能替代 HTTPS，也不能作为身份认证或密码存储密钥。平台为兼容已发布客户、旧前端和浏览器缓存，保留历史登录 RSA 密钥对作为缺省回退；安全修复不得直接删除该回退并造成全量客户无法登录。需要部署专属密钥时，在主租户 SaaS 引擎【后端运行配置】中成对维护 `BackendLoginRsaPrivateKey` 与 `BackendLoginRsaPublicKey`；私钥只允许可信服务端读取，匿名 `GetSysConfig` 只返回匹配公钥。源码、环境变量、普通 V8、前端业务代码和日志中仍禁止新增或输出真正的业务私钥、JWT 密钥、支付密钥及对象存储凭据。

微信内容安全回调固定使用 `/api/wechatcontentsecurity/callback` 或第三方不支持 QueryString 时以 `/api/wechatcontentsecurity/callback--osclient--` 为路径前缀并追加 `{OsClient}--`；回调只能由服务端按签名和租户规则建立信任。

吾码现有多端兼容约定是：主 SaaS 引擎 `sys_osclients.CorsAllowOrigins` 为空时默认允许全部跨域，便于本地开发、独立前端、H5 和不同租户域名访问；配置了来源后才按精确来源或通配符限制。安全修复不得把“未配置”改成默认拒绝，否则会造成所有存量部署和本地调试突然失效。CORS 不是鉴权边界，权限仍必须依赖 Token、租户隔离、菜单/表权限和服务端数据范围。

吾码既有客户大量通过 `V8.Http` 访问内网设备、InfluxDB、内部 ApiEngine 和本机 sidecar。严格 SSRF 防护必须默认关闭：未配置时不得限制协议、URL 内嵌凭据、回环、私网、链路本地、云元数据或重定向。只有客户在 SaaS 引擎主租户启用 `SsrfProtectionEnabled` 后才进入严格模式，并用精确 `SsrfAllowedHosts` 放行；不要为这类普通运行参数增加 API 容器环境变量。

外部数据库与附件迁移属于更高风险的控制面操作：

- `microi_database` 只允许 `Level >= 9999` 的可信管理链路维护；连接字符串、密码和鉴权 Header 不得出现在日志、接口返回、前端或审计详情。
- MCP 临时连接和保存连接只接受平台认证数据库类型；保存前测试写连接和独立读连接，写入必须显式确认，返回只包含 DbKey、类型和回读状态。
- `microi_query_external_database` 是默认只读入口；`microi_execute_external_database` 是独立超级管理员入口，后端必须从当前 Token 硬校验 `Level >= 9999`。显式确认后不限制 SQL 类型，可执行数据库账号有权执行的 DML、DDL、存储过程、文件能力和多语句；审计仅保留 SQL 哈希、长度、模式和结果。
- `V8.Dbs.Open` 只能在可信后端代码中使用，连接串来自服务端密钥或管理员配置；禁止把 `V8.Param`、Header 或匿名请求里的连接串直接传入。
- `microi_import_external_attachment` 仅对后端确认的 `Level >= 9999` 当前用户开放，可访问 HTTP/HTTPS、私网、本机绝对路径和 UNC；不设固定 MCP 大小上限并采用流式迁移。源 URL、鉴权 Header、本机/UNC 路径只以哈希进入审计，能力仍受 API 服务账号和目标基础设施授权约束。
- 多节点保存连接使用按 `OsClient + DbKey` 隔离的分布式锁，并由数据库唯一索引兜底；同步数据和附件仍必须使用业务幂等键，锁不能替代唯一约束、状态机或 inbox/outbox。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=v8-security-001 sha256=9b65fd735ea804a756dc57e371e164b30899db9546a9a6d6b707993c5bccd9cc -->
## 0.5 接口引擎配置安全

代码以外，接口本身的配置项也是安全防线（详见 `v8-api-config/SKILL.md`）；只读岗位先核对 [OnlyGet 导航与混合接口](references/progressive-01-2-权限校验.md#onlyget-导航与混合接口)：

| 配置 | 何时开启 |
|------|---------|
| `IsAnonymous = false` | 非公开接口默认关闭，防止匿名调用越权 |
| `StopHttp = true` | 内部接口（核心扣款、内部计算）防止外部直接 HTTP 调用 |
| `LockKey = ...` | 写操作类接口（对账、补单）防止并发执行 |
| `RateLimit = 60/m` | 公开接口（验证码、登录）防爬虫 |
| `LogParam = true` | 仅经审查的无秘密业务参数；原生支付与秘密配置关闭参数/结果日志 |
| `ResponseType = HTTP` | 标准协议需要状态码、重定向、XML/纯文本或特定响应头 |

`ResponseType=HTTP` 不是任意响应头旁路。普通 V8 只能返回安全白名单头，`Location` 经过站内/HTTPS 校验；Host、Content-Length、逐跳头始终禁止。`Set-Cookie` 等高风险头只接受平台可信原子的进程内签名结果，V8 不能获得或伪造签名密钥。通常公开协议由Managed引擎与精确Key的最小原子承担；原始字节/重复头与独立事务寿命无法由V8保真的支付协议按上述专用契约使用薄Controller，禁止扩大为普通业务Controller。

`ApiAddress` 使用 `{OsClient}`、`{ConnectionKey}` 路径模板时，模板值是权威值并覆盖同名 Query/Form/JSON 参数；多模板歧义必须失败关闭，防止跨租户或跨连接参数混淆。

### 表单上传的防篡改边界

- `ImgUpload/FileUpload/RichText` 的“禁止匿名访问”属于权威业务配置，不是用户等级策略。普通用户通过当前菜单、表和新增/编辑动作授权后，后端应重新读取 `diy_field.Config` 决定公有桶或私有桶；禁止把所有非超级管理员上传一刀切为私有桶。
- 恢复公有字段语义不能退回信任客户端 `Limit=false`。请求必须携带表、字段、菜单、记录及必要的 TableChild 上下文，后端校验字段归属、组件类型和操作权限，并固定控件对应的安全一级目录。
- 没有字段上下文的普通上传默认保持私有安全目录；管理员可在普通 `sys_config.HdfsUploadRules` 按可信角色授予业务目录（含有界 glob）与明确公有权限。必须先拒绝实际路径中的通配符、穿越和平台保留目录，再做模式匹配；通配符不是匿名/跨租户/发布授权。微信待审图片、头像、裁剪/压缩原图等更强规则继续优先。测试同时证明公有字段/目录可用、私有请求/伪造上下文/保留目录不可绕过。

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=v8-security-002 sha256=4fbec4fff91a887a9daa2386d60375e5b411e51fd305a3d89086bc4619231144 -->
## 1. 防 SQL 注入

### SQL 来源与执行结构边界

业务接口引擎禁止接收前端 SQL 并执行。SQL 正文、表列、WHERE/JOIN/ORDER BY、运算符和
存储过程名必须来自可信服务端固定代码或白名单定义；前端仅传业务值或有限 `queryKey`。
禁止把 `V8.Param`、Header、URL/Form/JSON、`_RawBody` 的整段或片段经 `sql/query/rawSql/SqlWhere`
等别名、嵌套对象、编码解码、间接变量或跨引擎转发后执行。不能仅封禁一个参数名。
`.AddInParameter` 只绑定值，不能保护客户端控制的 SQL 正文；“仅 SELECT”、关键字正则、
只读连接或管理员登录也不能替代来源校验。受权设计期元数据与独立数据库管理 MCP 仍遵守
其控制面权限，不变成普通业务 SQL 代理。安全示例与负例验收见 `../v8-sql-query/SKILL.md`。

### 必须：参数化查询

```javascript
// ✅ 使用 _Where（自动参数化）
V8.FormEngine.GetTableData('SysUser', {
  _Where: [['Account', '=', V8.Param.account]],
  _PageSize: 20
});

// ✅ 必须原生 SQL 时：FromSql 只传 SQL，参数用 AddInParameter
V8.Db.FromSql('SELECT * FROM SysUser WHERE Account = @p0')
  .AddInParameter("@p0", V8.Param.account)
  .ToArray();
```

### 禁止：字符串拼接

```javascript
// ❌ 绝对禁止
V8.Db.FromSql("SELECT * FROM SysUser WHERE Account = '" + V8.Param.account + "'").ToArray();

// ❌ 禁止动态拼接表名/字段名
V8.Db.FromSql("SELECT * FROM " + V8.Param.table).ToArray();
```

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=v8-security-003 sha256=d927a6a615a65a697606715b2eef74b977d8a5e28c4aeb62eecd9a0228861052 -->
## 3. 输入验证

### 一次性图形验证码（9.0.0）

公开登记等匿名业务使用 `V8.Method.ValidateAndConsumeCaptcha({CaptchaId,CaptchaValue})`。
它从可信 V8 上下文读取当前租户，在共享 Redis 中原子占用消费标记，再校验平台验证码；
重复、错误、过期或依赖不可用均失败关闭，错误尝试也会消费，前端须刷新后重试。
不要自行先读后删缓存，不接受客户端指定租户，不记录验证码原文。
`Code=1 + Data.Valid=true` 才继续业务写入；验证码成功不代替限流、业务校验或幂等。

本机媒体准入接口先执行 `V8.Method.RequireLocalMediaDispatchContext(V8.Param)`，
并要求 `Code=1`；它核对宿主内部 AsyncLocal 作用域和精确动作/租户/负责人/任务/摘要/栅栏，
HTTP 参数、普通 V8 嵌套调用及伪造 `_TrustedServerInvocation` 不能建立该上下文。
业务积分和任务状态仍由受信准入接口事务与唯一约束保证，不能把原生来源证明当业务授权。

### 必填校验

```javascript
if (!V8.Param.name || !V8.Param.phone) {
  return { Code: 0, Msg: '姓名和手机号不能为空' };
}
```

### 格式校验

```javascript
// 手机号
if (V8.Param.phone && !/^1[3-9]\d{9}$/.test(V8.Param.phone)) {
  return { Code: 0, Msg: '手机号格式不正确' };
}

// 邮箱
if (V8.Param.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(V8.Param.email)) {
  return { Code: 0, Msg: '邮箱格式不正确' };
}

// ID 格式（GUID）
if (V8.Param.id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(V8.Param.id)) {
  return { Code: 0, Msg: 'ID 格式不正确' };
}
```

### 数值范围

```javascript
var pageSize = parseInt(V8.Param.pageSize) || 20;
pageSize = Math.max(1, Math.min(pageSize, 100));  // 限制 1~100

var amount = parseFloat(V8.Param.amount);
if (isNaN(amount) || amount <= 0 || amount > 999999.99) {
  return { Code: 0, Msg: '金额不合法' };
}
```

<!-- /microi-progressive:chunk -->
<!-- microi-progressive:chunk id=v8-security-004 sha256=13385475478ef17b58798db43779503a924385e599ad6ed5a8abd396949064aa -->
## 4. 防 XSS

四个字符替换不是通用 XSS 防护。必须按输出上下文处理：

- 纯文本保存原始业务值，渲染时使用 Vue 文本绑定/`textContent`，不要用 `v-html`；
- URL 只允许明确协议和域名，并通过 URL 解析器校验；
- 富文本使用平台统一 allowlist 清洗器，移除 `script`、事件属性、危险协议、`iframe/object` 等；
- V8 模板经 `v-safe-html` / DOMPurify 清洗，内联 `onclick` 等事件会被移除；交互使用平台按钮/V8 事件，不拼接可执行 HTML；
- CSV、Excel、邮件和日志还要分别处理公式注入、HTML 邮件和日志换行注入。

```javascript
var content = String(V8.Param.content || '');
if (content.length > 5000) {
  return { Code: 0, Msg: '内容过长' };
}
V8.FormEngine.AddFormData('Comment', {
  Content: content,
  UserId: V8.CurrentUser.Id
});
```

<!-- /microi-progressive:chunk -->
## 详细参考路由（渐进披露）

仅在当前任务涉及对应主题时读取；下列文件合计保留了原 SKILL.md 的全部详细知识。

- [references/progressive-01-2-权限校验.md](references/progressive-01-2-权限校验.md)：2. 权限校验；5. 防重复提交；6. 敏感数据；网页影视可信协议；9.0.5动态密码/首次改密入口、成对状态列及事故恢复；系统账号创建、管理员查看密码及创建失败必须另读[系统账号密码规范](references/system-account-passwords.md)
- [references/progressive-02-7-日志记录.md](references/progressive-02-7-日志记录.md)：7. 日志记录；8. 错误处理；9. Token、终端会话与租户隔离；10. Jint 运行时升级边界；安全检查清单；浏览器访问密钥
<!-- microi-progressive:end -->
