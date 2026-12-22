# 统一登录配置与 AI 操作

用于用户说“帮我开启企业微信、钉钉、飞书或 GitHub 登录”“配置生物登录或 Authenticator”
或要求 AI 使用当前租户 MCP 完成身份配置。它不授权切换其它租户、修改第三方账号，
也不把系统配置等同于本人登记或真实登录。

## 先发现，再配置

1. 固定用户指定的 Profile、ApiBase、OsClient 与 Type/Network，先 `microi_get_status`。
   读取当前 `microi_get_login_configuration`，必要时传 `method` 与用户给出的
   `expectedCallbackUrl`；它只读，不接受 Secret。
2. 用 `microi_get_db_schema` / `microi_get_field_list` 核对当前字段。
   后端尚未支持供应商时先升级吾码 API。缺少字段或受管绑定接口时更新责任应用，
   然后回读运行能力和 Schema。
3. 用户已经给出参数并要求配置，视为本租户该项配置的写入授权，不重复请求同一确认。
   不猜测缺少的企业标识、Secret、SSO 方向、账号映射或高权限默认角色。
4. 公开字段通过 `microi_admin_table_data` 对唯一启用且未删除的 `sys_config` 做最小补丁，
   确认字符串为 `UPDATE:sys_config:<实际Id>`，并用 `readbackFields` 限制回包。
   保留其它登录方式、品牌、ApiBase 和已有租户选择。
5. 兼容的非 Secret 私密 Key 通过 `microi_run_engine` 调用
   `platform-tenant-system-settings`，`Action=SaveNonSecret`；核对当前引擎的实际参数。
   使用 `ConfigKey`、`Value`、`ValueType=String`、`IsEnabled=true`、`IsPublic=false`。
   新能力的公开配置仍优先实体字段，不将整个公开配置再复制到私密设置。
6. 用户提供并授权的 Secret 只经 `microi_manage_server_private_secret`：
   `Save + configKey + value + confirmExecution=SAVE:<ConfigKey>`。
   Save 后 List 回读 `HasSecret / IsSecret / IsEnabled`；不在解释、报告、示例、文件、
   命令行或普通 V8 中重复秘密，也不为了配置而展示旧 Secret。
7. 参数保存并核对后再启用该方式、显示入口，重新读取能力。超时/断线先回读，
   不换 SQL、原生 HTTP、临时维护接口或新幂等键重写未知结果。

已加载 MCP 缺少工具或 `method` 的新枚举值时，先通过 `tools/list` 核对。可从旧工具的
`All` 结果回读已覆盖项，并通过 `platform-identity-verification` 的 `GetCapabilities`、
Schema 与管理员数据工具读出缺项。新版 MCP 与 Skill 由开发工具包同步，已运行的宿主
在下一次正常加载时接管。旧工具无法核实供应商、责任应用或回调时，应先完成相应升级。

## 各种方式的实际配置

| 方式 | 系统公开字段 / 兼容私密 Key | Secret / 本人操作 |
|---|---|---|
| 账号密码 | `sys_config` 的密码强度、错误锁定和多终端策略；以实时字段为准 | 本人输入原密码或走独立管理员重置；不读取真实密码 |
| 手机号/短信 | 供应商签名与模板；已有 `Sms.Aliyun.SignName/TemplateCode` | 专用 Secret 保存 AccessKeyId/AccessKeySecret；用户完成图形验证码、真实短信收取与输入 |
| Passkey / Windows Hello / Face ID / Touch ID | `IdentityVerificationEnabled/PasskeyEnabled/DisableLoginPasskey`；兼容 `Login.Passkey.RpId/Origins` | 无模型 Docker；本人在实际设备登记，HTTPS、RP ID 与 Origin 精确匹配 |
| Authenticator / TOTP | `IdentityVerificationEnabled/AuthenticatorTotpEnabled/DisableLoginAuthenticator`；兼容 `Login.Authenticator.Issuer` | 本人扫码并输入真实动态码，不由 AI 创建或回传个人 TOTP 密钥 |
| Microi | `MicroiLoginEnabled/DisableLoginMicroi`；兼容 `Login.Microi.ClientId/Scope` | 独立公共客户端，PKCE S256、精确回调，无共享 ClientSecret；本人绑定并逐次确认授权 |
| Gitee | `GiteeLoginEnabled/DisableLoginGitee`；兼容 `Login.Gitee.ClientId/Scope` | `Login.Gitee.ClientSecret`；Scope 默认 `user_info`；本人先绑定 |
| 微信 WeChat | `WeChatLoginEnabled/DisableLoginWeChat`；兼容 `Login.WeChat.ClientId/Scope` | `Login.WeChat.ClientSecret`；已审核网站应用、`snsapi_login`，本人先绑定 |
| 企业微信 WeCom | `WeComLoginEnabled/DisableLoginWeCom/WeComCorpId/WeComAgentId` | `Login.WeCom.ClientSecret`；企业自建网页应用；读 `wecom-oauth.md`，不创建 `Login.WeCom.ClientId/Scope` |
| GitHub | `GitHubLoginEnabled/DisableLoginGitHub`；兼容 `Login.GitHub.ClientId/Scope` | `Login.GitHub.ClientSecret`；Scope 默认 `read:user user:email`；本人先绑定 |
| 钉钉 DingTalk | `DingTalkLoginEnabled/DisableLoginDingTalk/DingTalkAppKey` | `Login.DingTalk.ClientSecret`；企业应用，`Contact.User.Read`，本人先绑定 |
| 飞书 Feishu | `FeishuLoginEnabled/DisableLoginFeishu/FeishuAppId` | `Login.Feishu.ClientSecret`；飞书自建应用，`contact:user.base:readonly`，本人先绑定 |
| 企业 SSO | `diy_sso` 的方向、OIDC/SAML2/CAS、连接与主体映射 | 读 `microi-sso`；Secret/私钥只保存到受控 Key，BoundOnly 默认，JIT 须显式非管理员角色 |
| 严格人脸/活体 | `FaceVerificationEnabled`；兼容 `Login.Face.Provider/ApiBase` | `Login.Face.ApiKey`；独立可信网关，本人真实登记/活体；与设备 Passkey 分开 |
| 浏览器访问密钥 | 本人有限期、最小 Scope、允许路由 | 复用 `microi_list_my_access_keys`、`microi_create_my_access_key`、`microi_revoke_my_access_key`；不是共享账号密码或管理员 Token |

固定外部 Provider 还需 `ExternalLoginEnabled`；登录面板受
`IdentityVerificationEnabled` 控制。`DisableLogin*` 是负向显隐开关：
缺失/空值/0 显示，显式 1 隐藏；显隐不代替后端启用与权限。

已有客户端标识、RP/Origin 等 Key 的私密存储仅为兼容，不能由本任务自动迁移其它配置。
新公开参数按实体字段规则设计；WeCom 已使用独立 `sys_config` 字段。

## 企业微信四参数的明确流程

用户可以在已授权的 AI 对话中提供企业 CorpId、AgentId、应用 Secret 与已登记回调，
由 AI 用其当前租户 MCP 配置。宿主支持保密输入时优先使用；用户已主动提供时正常完成
专用 Secret 保存，不能仅要求用户手工再填一次。过程中不回显或落盘原 Secret。

1. 查询 `method=WeCom` 与 `expectedCallbackUrl`，核对正式前后端最低 9.1.12、
   系统设置/SaaS 包、固定 Provider 目录及唯一系统设置记录。
2. 回调固定为当前有效 `sys_config.ApiBase`（保留路径前缀）加
   `/api/ExternalLogin/Callback?OsClient=<当前租户>&Provider=WeCom`。
   用户传入值仅用于核对；域名、路径、租户、Provider、重复 Query 或片段不符就说明差异。
   不能为迎合回调而擅自改全局 ApiBase，更不能接受含凭据或认证票据的回调 URL。
3. 最小写入 `WeComCorpId` 与 `WeComAgentId`，通过专用 Secret 保存
   `Login.WeCom.ClientSecret` 并回读。不要关闭其它登录方式或覆盖既有用户绑定。
4. 启用 `ExternalLoginEnabled=1 / WeComLoginEnabled=1`，显示入口
   `DisableLoginWeCom=0`。重新盘点能力与回调，保留安全状态回执。
5. 企业微信管理后台的应用、可信域名、可信 IP 和成员可见范围不是吾码 MCP 的资源；
   用户须在其企业后台完成，或另行授权受支持的第三方操作。本人绑定与手机扫码不能代做。

## 完成状态必须分层

- **配置已保存**：字段、普通私密 Key、HasSecret 状态已经回读。
- **运行能力已回读**：目标真实后端包含 Provider，入口与能力开关正确；
  `Configured=true` 仅表示配置齐备，不证明 Secret 有效或供应商已登记。
- **供应商后台待核对**：回调、应用审核、权限、可见范围、可信 IP 等尚无证据。
- **本人绑定/登记待完成**：用户尚未进行设备验证、Authenticator 登记或外部账号绑定。
- **真实登录已验收**：实际授权回调、退出后登录、必要的解绑/撤销拒绝有证据。

最终仍签发本租户 DiyToken；不按昵称/邮箱自动认领账号，不将 SSO、配置成功、
HTTP 200 或模拟供应商响应当成用户已登录。AI 能获得明确配置知识与工具，
不代表任意模型都能无条件替代人的身份验证或第三方后台授权。

## 钉钉与飞书登录

### 直接开通钉钉

收到「帮我开通钉钉登录」就按下面的顺序执行。发现和保存均限当前已授权租户。

1. `microi_get_login_configuration` 传 `method=DingTalk`，接着调用 `microi_configure_dingtalk_login` 的 `Plan`。先处理 `ConfigurationBlockers`，缺系统设置字段或受管绑定接口时，按应用商城流程更新对应应用并重新盘点。确认登录页有钉钉卡片。
2. 把 `CallbackUrl` 原样提供给管理员。协助在钉钉开放平台配置企业应用、完整回调、`Contact.User.Read`、可见范围并发布。本人扫码登录控制台、授权和敏感输入交由本人操作。已有应用标识和有效私密凭据直接复用。
3. 需要补充时只向用户收集公开 AppKey。AppSecret 由本人在「系统设置 → 安全与服务接入」填写，或使用宿主受保护输入与 `microi_manage_server_private_secret`，保存 `Login.DingTalk.ClientSecret`，再确认 `SecretReady=true`。聊天、示例、日志和回执禁止出现原文。
4. `OtherEnabledProviders` 列出外部总开关开启后可能同时生效的入口。核对影响和原授权后，传 `action=Enable`、缺少时的 `appKey`、已登记的 `expectedCallbackUrl`、本次计划的 `confirmExecution=ConfirmExecution`。工具只补齐当前租户所需的公开字段。已有不同应用时单独办理换应用和重新绑定。
5. 回读 `Available` 和 `Visible`。写入超时先用 `action=Verify` 复查。引导用户用原账号进入「个人中心 → 外部账号」扫码，核对 `BoundForCurrentUser` 对应的当前 MCP 身份。另开独立浏览器会话，选择「登录方式 → 钉钉登录」，本人授权后验证实际租户、账号和权限。工具中的 `LoginVerified=false` 留给真实浏览器登录单独验收。

### 两个供应商的依赖与兼容操作

- 用当前租户的真实管理员 DiyToken 调用 `microi_get_login_configuration`，`method` 选
  `DingTalk` 或 `Feishu`。访问密钥会话无法管理这项配置。
  `CanProceedWithConfiguration=true` 表示 API 公布了协议、公开字段齐备、绑定接口
  至少为 `v1.2.1` 且安全状态正确、回调校验通过。否则按 `ConfigurationBlockers` 处理。
- `RuntimeAdvertised=true` 且 `ExternalLoginEnabled=false` 表示 API 已支持供应商，
  当前租户关闭了总开关。缺字段先更新「系统设置」，缺绑定接口先更新「SaaS 引擎」。
  启用前确认 PC 前端包含对应卡片。只在用户已授权的当前租户内安装或配置。
- 回调沿用有效 `sys_config.ApiBase` 下的 `/api/ExternalLogin/Callback?OsClient=<租户>&Provider=<供应商>`。
  在钉钉或飞书开放平台登记完整回调、开通所需权限并配置应用可见范围。
- 飞书或兼容旧版工具时，用 `microi_admin_table_data` 保存 `DingTalkAppKey` 或 `FeishuAppId` 并回读。用
  `microi_manage_server_private_secret` 保存对应 `Login.DingTalk.ClientSecret` 或
  `Login.Feishu.ClientSecret`，回读 `HasSecret=true`。优先用宿主的受保护输入。
  已明确授权后，开启 `ExternalLoginEnabled` 和对应供应商能力，将其 `DisableLogin*` 置 `0`。
  公共总开关从关闭改为开启时，先盘点其它已经配好的供应商并说明一同生效的入口。
- 可信后端消费钉钉 `authCode`，用固定 `users/me` 的 `openId` 确认身份。飞书消费 `code`，
  使用 PKCE S256 和 OAuth v3，再取 `open_id`。绑定主体为应用标识与 Open ID 的稳定摘要。
  回调和票据消费都校验应用标识，换应用后由本人重新绑定。第三方凭证留在可信后端。
- 从个人中心完成本人绑定，再验证退出后授权、租户和角色、解绑后拒绝、旧应用票据及重复消费。
  新应用包以禁用空模板交付。真实授权要求目标企业发布可用应用并由本人完成。

自然语言示例

> 帮我在当前吾码租户配置飞书登录。先核对能否配置并告诉我需要登记的完整回调。凭据就绪后只开启飞书，由我本人绑定。
