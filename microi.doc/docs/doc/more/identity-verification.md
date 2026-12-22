# 登录与身份验证

<div class="mci-login-guide-marker" aria-hidden="true"></div>

<section class="mci-login-hero" aria-labelledby="login-guide-intro">
  <div class="mci-login-hero__copy">
    <span class="mci-login-eyebrow">MICROI · 账户与安全</span>
    <h2 id="login-guide-intro">系统配置交给 AI，<br>身份授权由本人完成。</h2>
    <p>从账号密码到设备免密、平台扫码和企业 SSO，选择适合团队的登录方式。所有入口最终仍使用本租户的 DiyToken、角色与数据权限。</p>
    <nav class="mci-login-jumps" aria-label="登录配置快速导航">
      <a href="#ai-login-setup">让 AI 帮我配置 ↗</a>
      <a href="#wecom-login">企业微信接入</a>
      <a href="#login-methods">比较登录方式</a>
    </nav>
  </div>
  <div class="mci-login-identity-map" aria-label="多种身份验证方式统一进入吾码">
    <div class="mci-login-origins"><span>⌁<small>设备免密</small></span><span>企<small>扫码授权</small></span><span>ID<small>企业身份</small></span></div>
    <div class="mci-login-map-line" aria-hidden="true"></div>
    <strong>Microi · DiyToken</strong>
    <p>当前租户 · 本地账号 · 原有权限</p>
  </div>
</section>

<div class="mci-doc-grid mci-login-choices">
  <article class="mci-doc-card"><span class="mci-doc-chip">日常便捷</span><h3>用自己的设备免密进入</h3><p>Passkey 调用 Windows Hello、Face ID、Touch ID 或安全密钥；Authenticator 使用标准动态口令。</p><a href="#login-flows">了解本人登记流程 →</a></article>
  <article class="mci-doc-card"><span class="mci-doc-chip">复用账号</span><h3>用常用平台扫码或授权</h3><p>Microi、Gitee、微信、企业微信、GitHub、钉钉和飞书。先绑定本人本地账号，再通过外部身份登录。</p><a href="#wecom-login">企业微信配置</a> · <a href="#dingtalk-feishu-login">钉钉与飞书配置</a></article>
  <article class="mci-doc-card"><span class="mci-doc-chip">企业协作</span><h3>连接已有企业身份中心</h3><p>OIDC、SAML2、CAS 按伙伴协议接入；本地账号、菜单与业务权限继续由吾码管理。</p><a href="./sso">查看 SSO 身份联邦 →</a></article>
</div>

## 让 AI 帮你配置登录 {#ai-login-setup}

**可以让已连接你自己租户的 AI 完成系统内配置。** 提供目标 MCP 连接和必要参数，
授权配置后，AI 应先检查实际版本与当前能力，再安全保存、启用入口并回读。
企业微信后台登记、本人设备验证和手机扫码仍分别完成。

<ol class="mci-login-steps">
  <li><span>01</span><div><strong>先看当前租户支持什么</strong><p>读取登录能力、责任应用、唯一系统设置及实时字段，避免把同名字段当成已部署协议。</p></div></li>
  <li><span>02</span><div><strong>参数各归其位，保存后回读</strong><p>公开标识与开关进入系统设置；Secret 只经专用密钥工具保存，回读只显示是否已保存。</p></div></li>
  <li><span>03</span><div><strong>本人绑定，再验证真实登录</strong><p>确认供应商后台配置，完成本人授权或设备登记；退出后重新登录，才算真实验收。</p></div></li>
</ol>

### 可直接复制的企业微信配置请求

```text
请通过我的吾码 MCP（连接名：<我的连接>）配置企业微信登录。
CorpId：<企业 ID>
AgentId：<自建网页应用 ID>
应用 Secret：<在本次授权对话或宿主保密输入中提供>
已登记回调：https://api.example.com/api/ExternalLogin/Callback?OsClient=<我的租户>&Provider=WeCom

请先核对运行版本、应用包、字段与系统生成的回调地址。
保留其它登录方式，不擅自修改全局 ApiBase，不回显 Secret。
完成保存、启用与回读后，分别说明系统配置、企业微信后台、
本人绑定和真实扫码验收的状态。
```

用户已主动提供并授权的 Secret，可以由 AI 通过专用 MCP 保存，无需重复手工填写。
宿主支持保密输入时优先使用；Secret 不出现在配置回读、源码或交付报告中。

| AI 可以完成 | 仍需独立完成 |
|---|---|
| 通过当前租户 MCP 检查版本、字段与能力 | 在企业微信、微信、Gitee 等后台登记或审核应用 |
| 保存公开标识、私密参数和 Secret，并启用入口 | 维护供应商要求的可信域名、可信 IP、应用可见范围 |
| 核对系统生成的回调、回读 `Configured` 等安全状态 | 本人绑定外部身份、登记 Passkey/TOTP、完成实际扫码 |
| 给出缺项和可复查结果 | 以真实授权回调与退出后登录证明完整链路通过 |

::: tip 回调地址是核对项
固定外部 Provider 的回调由当前有效 `sys_config.ApiBase` 生成。
用户提供的地址用于核对；AI 不能为迎合任意回调而改写全局 ApiBase。
`Configured=true` 表示配置齐备，仍不代表第三方凭据、后台登记或真实扫码已验证。
:::

<details class="mci-login-details">
<summary>AI 使用哪些 MCP 工具？</summary>

新版 MCP 提供只读 `microi_get_login_configuration`，统一返回登录方式、配置位置、
Secret 元信息、固定回调核对以及本人必须完成的操作。当前已加载进程尚无此工具时，
AI 通过工具目录确认后，可用已有工具执行相同流程：

| 任务 | 复用工具 |
|---|---|
| 当前能力与字段 | `microi_get_status`、`microi_get_db_schema`、`microi_get_field_list` |
| 公开配置最小更新 | `microi_admin_table_data`，仅修改当前租户的有效 `sys_config` |
| Secret 加密保存 | `microi_manage_server_private_secret`，只回读 HasSecret 等元信息 |
| 兼容的普通私密 Key | `microi_run_engine` 调用 `platform-tenant-system-settings` 的 `SaveNonSecret` |
| 更新责任应用 | 应用商城安装/更新工具，等待真实任务终态与资源回读 |

这些操作继续使用当前管理员会话和既有后端权限；不新增任意 SQL、网络地址或秘密读取通道。

</details>

## 一、选型与是否需要额外 Docker {#login-methods}

个人中心 v2.0.25 起首屏只加载本人必要资料，打开安全、认证器、外部账号或终端页签时才读取对应数据；查询失败显示重试状态，不把失败当成“尚未配置”。头像地址继承宿主 `FileServer`，不会将文件路径拼到 API 域名。该优化需同时更新平台内置微服务和 SaaS 引擎 v8.4.32，原有登录、改密与强身份验证权限保持不变。

| 能力 | 主流实现 | 吾码中的用途 | 是否需要额外 Docker |
|---|---|---|---|
| Windows Hello、Touch ID、Face ID、Android 屏幕锁 | WebAuthn / Passkey | 登录、改密确认、敏感操作二次验证 | **不需要**。浏览器调用系统认证器，API 只保存公钥凭据 |
| USB/NFC 安全密钥 | WebAuthn / FIDO2 | 无密码登录、高安全岗位 | **不需要** |
| Microsoft Authenticator、Google Authenticator 等 | 标准 TOTP（RFC 6238） | 账号 + 6 位动态口令登录、改密确认、敏感操作二次验证 | **不需要**。服务端只保存认证加密后的 TOTP 密钥 |
| Microi 登录 | OIDC 授权码 + PKCE S256 | 自部署吾码复用 `microi.net` 注册的官方账号，登录已绑定的本地账号 | **不需要**。每个部署单独登记公共客户端与精确回调，无需 ClientSecret |
| Gitee、微信开放平台、GitHub | OAuth 2.0 / 微信网站应用扫码协议 | 已绑定外部身份后的免密码登录 | **不需要**。只需在租户系统设置中填写平台应用凭据 |
| 企业微信 WeCom | 企业自建应用扫码授权 | 企业成员登录已绑定的本地账号 | **不需要**。配置本企业 CorpId、AgentId、Secret 与可信回调域名 |
| 钉钉 DingTalk、飞书 Feishu | 企业应用 OAuth 2.0 授权码 | 用已绑定的企业应用身份登录本地账号 | **不需要**。配置应用标识、Secret 与精确回调 |
| 企业 SSO | OIDC / SAML2 / CAS | 连接企业身份中心或让其它系统使用吾码身份 | 吾码协议侧不需要额外模型 Docker；身份源按企业部署 |
| 账号密码 / 手机号短信 | 密码认证 / 实际短信验证码 | 保留日常登录与恢复路径 | 不需要模型 Docker；短信供应商须实际开通 |
| 浏览器访问密钥 | 有限期、最小 Scope 的密钥兑换 | 固定页面看板、会议室屏幕 | 不需要；不是通用管理员账号密码 |
| 服务端严格人脸 + 活体检测 | `Microi Face Gateway v1` 对接云厂商或私有模型服务 | 必须由服务端统一判定的人脸场景 | **通常需要独立服务**；可以是云 API 网关，也可以是额外 Docker/集群 |

因此，绝大多数“用本机人脸/指纹登录吾码”的需求优先使用 Passkey，不需要像本地 OCR 那样加载模型容器。只有业务明确要求“服务端保存人脸主体、活体检测、跨设备统一比对”时，才部署或采购严格人脸服务。核心 API 节点不加载人脸模型，避免每个节点重复占用 GPU/内存。

吾码服务端使用 [Fido2NetLib](https://github.com/passwordless-lib/fido2-net-lib) 验证 WebAuthn 证明。浏览器只把签名结果交给后端；Windows Hello、Face ID 等生物数据仍由操作系统安全区掌管，不会上传到吾码。

## 二、DiyToken 是会话与权限单一事实源

Passkey、TOTP 和严格人脸只回答“当前用户是否完成了足够强的身份验证”。验证成功后：

- 登录场景仍由平台签发 DiyToken，继续绑定 `OsClient`、终端类型和 `did`。
- 菜单、角色、部门、表权限、数据范围、接口引擎权限和平台控制面权限仍按吾码服务端授权快照判断。
- 自定义敏感操作只获得一个两分钟有效、只能使用一次的票据；它不是第二套登录 Token。
- 访问密钥会话不能申请或消费生物识别步进票据，避免看板密钥升级为控制面身份。

这意味着现有项目无需迁移到 ASP.NET Identity，也不需要重建用户、角色、部门或菜单授权数据。

<span id="login-flows"></span>

## 三、内置流程

### 手机号注册与短信登录

H5、AI 应用等可复用 `send-sms-reg`（图形校验后发信）与 `platform_auth_sms_login`（验证码登录/首次注册）接口引擎，最终仍签发 DiyToken。SaaS 引擎 `v8.3.9` 将缺失的公开图形校验包装入口纳入 `Managed` 应用资源；只有发送器 `send_sms_reg` 并不代表注册依赖完整。

发送参数为 `Phone`、`_CaptchaId`、`_CaptchaValue`，租户取可信 `V8.OsClient`。图形验证码校验成功后以 Redis `HashDelete` 的原子返回值决定是否获得消费权，按当前租户的 IP 和手机号分别限流，再交给短信发送器；内部派发证明不返回客户端，绑定手机号、短时有效且只能消费一次。旧 `send_sms_reg` 公开地址保留，但同样执行图形校验，**旧调用未携带图形验证码时将被拒绝**，不能继续依赖历史无需校验的发送行为。

供应商凭据仍在当前租户【系统设置 → 安全与服务接入】中维护，不写入应用源码或包内。发送结果未知时先核对供应商/平台记录，不自动重复发信。模拟验证码、供应商响应和 DiyToken 签发仅用于隔离测试；模拟通过不能标记为真实运营商送达。

### 1. Passkey 登录

1. 登录页读取当前租户身份验证能力。
2. 浏览器向后端申请 WebAuthn challenge。
3. 用户通过系统人脸、指纹、PIN 或安全密钥完成验证。
4. 后端校验 RP ID、Origin、challenge、公钥签名、用户验证标记和签名计数。
5. 后端读取仍启用的 `sys_user`，签发标准 DiyToken 登录结果。

账号可以留空以使用可发现凭据；输入账号时，Passkey 必须与该账号准确匹配。不存在的账号与错误凭据使用相同的通用失败边界，不能用于枚举用户。

### 2. Authenticator 登录

1. 用户在【个人中心 → 身份验证器】扫码绑定 Microsoft Authenticator、Google Authenticator 或其它兼容 TOTP 的应用。
2. 每个验证器可分别勾选“允许免密码登录”和“允许二次授权”；服务端在每次验证时重新读取该策略。
3. 登录页选择 Authenticator，输入账号和当前 6 位动态口令，不需要输入密码；验证成功后仍签发 DiyToken。

标准 TOTP 的 6 位码不能全局唯一标识用户，因此新浏览器上仍需要账号；只有 Passkey 可发现凭据支持真正不输入账号。TOTP 密钥使用租户绑定的带版本 AES-GCM 密文保存，动态码还带共享 Redis 限流和计数器防重放。

### 3. Gitee、微信扫码与 GitHub 登录

1. 租户管理员在【系统设置 → 安全与服务接入】创建并启用对应 Provider 的 `ClientId` 与 `ClientSecret`。
2. 用户先使用原有方式登录，在【个人中心 → 外部账号】绑定自己的 Gitee、微信或 GitHub 身份。
3. 此后登录页点击【登录方式】中的对应气泡，浏览器通过独立授权窗口完成 OAuth/扫码授权；回调只向原始可信 Origin 回传 90 秒、一次性登录票据。
4. 后端根据 `Provider + ProviderSubject` 查找当前租户的有效绑定，重新读取仍启用的 `sys_user`，再签发标准 DiyToken。

未绑定的外部身份不会自动创建吾码用户，也不会按邮箱或昵称猜测账号归属。Provider 的授权、换 Token 和用户信息端点固定在后端白名单中，租户只能配置开关、名称、说明、Scope、ClientId 与 ClientSecret，不能把 OAuth code 或 Secret 改送到任意地址。

Microi、Gitee、微信、企业微信、GitHub、钉钉和飞书是平台内置、端点固定的外部身份登录。企业自建身份中心、Keycloak/ADFS/Entra ID、双向 OIDC、SAML2 或 CAS 请使用 [SSO 身份联邦](./sso)。

### 3.1 Microi 官方账号登录 {#microi-login}

Microi 登录让独立服务器部署的吾码使用在 [microi.net](https://microi.net/) 注册的官方账号完成身份验证。
本地租户仍保留自己的用户、角色与业务数据；用户须先绑定本人账号，官方账号不会自动获得本地权限。

1. 更新平台前端、后端及官方“系统设置”“SaaS引擎”应用包。每个部署在官方身份服务单独登记一个公共 `ClientId`，
   认证方式为 `none`，要求 PKCE S256 与 nonce；回调必须与当前租户【开始授权】返回的 `CallbackUrl` 精确一致。
2. 在【系统设置 → 安全与服务接入】保存并启用 `Login.Microi.ClientId`；Scope 使用 `openid profile email`。
   Microi 登录不需要 `ClientSecret`，官方包也不分发公共密钥、已登记客户端或用户绑定。
3. 打开 `sys_config.MicroiLoginEnabled`。用户先用本地账号登录，在【个人中心 → 外部账号】选择 Microi，
   在官方授权窗口登录并确认绑定；完成后可退出本地账号，再通过【登录方式 → Microi 登录】登录。
4. 需要隐藏入口时，在【系统设置 → 界面风格 → 登录界面与入口】开启【关闭Microi登录入口】
   （`DisableLoginMicroi=1`）；停止该能力使用 `MicroiLoginEnabled=0`。

官方端必须先部署支持 `Preview` 的新版后端，再发布官网授权页；旧后端会忽略该参数，把首屏预览当作完成授权并消费请求。

外部账号列表与解绑需要后端 **8.5.10 或更高版本**，以及 **SaaS引擎 v8.4.23 或更高版本**。
如果本人已登录，但个人中心提示“此接口已禁止http调用”，请配套升级后端与应用包；
内部绑定接口 `platform-external-login-binding` 应保持 `StopHttp=1`，不要通过开放该接口绕过错误。
公开入口验证本人 DiyToken 后，使用一次性内部协议授权调用绑定业务；租户 Hook 执行前该授权即已消费。

官方端点固定为 `https://api.microi.net/sso/iTdos/authorize`、`/token`、`/userinfo`，
此入口使用 OAuth 2.0 授权码、PKCE S256 与官方 UserInfo：官方服务校验客户端、精确回调、授权码期限和 verifier，
本地后端校验一次性 state，再通过固定 HTTPS 端点兑换 Bearer Token、读取稳定 `sub` 并查找有效绑定。
本入口不读取或信任 `id_token`；需要验证 ID Token 的通用 OIDC 联邦请使用 SSO 模块。
昵称和邮箱只作为展示资料，不用于自动认领账号；未绑定、已停用或已解绑的身份均不能登录。
每个部署的 `ClientId` 对应独立的 pairwise `sub`；更换 `ClientId` 后需要重新绑定，不能按邮箱迁移或认领旧绑定。

生产回调只允许 HTTPS，不使用通配符；本机 HTTP 仅用于受控开发且仍须单独登记。
官方绑定与登录的真实验收需完成一次授权回调、退出后登录、解绑拒绝和隐藏入口检查。
应用包发布、离线协议测试或接口返回成功均不能替代该闭环，也不会自动替客户部署前后端。

### 4. 修改密码

可从框架右上角头像菜单选择【修改密码】，在居中、可拖动的弹窗中填写当前密码、新密码和确认密码。
弹窗复用官方个人中心的安全流程；已登记强验证因子且租户要求二次验证时，继续执行 Passkey、Authenticator 或严格人脸校验。
密码字段在成功提交或关闭弹窗后清除。入口需要新版平台前端与内置平台服务资源；现有个人中心的完整安全设置入口仍可使用。

个人中心先按 `用户Id + 编码后的新密码` 计算操作摘要，再按用户选择完成 Passkey、Authenticator 或严格人脸验证。后端重新计算同一摘要并原子消费票据；票据与当前租户、用户、用途和摘要任一项不符都会拒绝。

已经登记强因子的用户必须完成步进验证；没有登记任何因子的存量用户继续执行原密码校验，避免升级后把自己锁在系统外。管理员重置他人密码属于独立的控制面授权，不复用“本人改密”票据。

### 5. 自定义特殊场景

<details class="mci-login-details">
<summary>展开 V8 敏感操作与一次性验证票据示例</summary>

前端表单/列表 V8 负责发起用户交互：

```javascript
var actionHash = await V8.Identity.CreateActionHash({
  Version: 1,
  Action: 'ApprovePayment',
  RecordId: V8.Form.Id,
  Amount: V8.Form.Amount
});

V8.Identity.Verify({
  Purpose: 'ApprovePayment',
  ActionHash: actionHash,
  Method: 'Auto', // Auto | Passkey | Totp | Face
  Code: '' // Method=Totp 时传 Authenticator 当前 6 位码
}, function (result) {
  if (result.Code !== 1) return V8.Tips(result.Msg, false);
  V8.ApiEngine.Run('approve-payment', {
    Id: V8.Form.Id,
    IdentityVerificationTicket: result.Data.Ticket
  }, function (saveResult) {
    V8.Tips(saveResult.Msg, saveResult.Code === 1);
  });
});
```

后端接口引擎必须从数据库重读权威数据，并用同一规范重新计算摘要，然后消费票据：

```javascript
var formResult = V8.FormEngine.GetFormData('payment_order', {
  Id: V8.Param.Id,
  _SelectFields: ['Id', 'Amount', 'Status']
});
if (formResult.Code !== 1) return formResult;

var form = formResult.Data;
var canonical = JSON.stringify({
  Version: 1,
  Action: 'ApprovePayment',
  RecordId: form.Id,
  Amount: form.Amount
});
var actionHash = V8.EncryptHelper.Sha256Hex(canonical);
var verified = V8.Method.ConsumeIdentityVerificationTicket({
  Ticket: V8.Param.IdentityVerificationTicket,
  Purpose: 'ApprovePayment',
  ActionHash: actionHash
});
if (verified.Code !== 1) return verified;

// 验证通过后再执行敏感写入；业务本身仍需权限、状态机、幂等和审计。
return V8.FormEngine.UptFormData('payment_order', {
  Id: form.Id,
  Status: 'Approved'
});
```

前端传来的 `ActionHash` 不能作为后端事实。金额、记录状态、接收人、命令版本等影响授权结果的字段都要由后端重读并按固定字段顺序计算。票据消费成功不代替菜单/表权限、行级规则、幂等键或数据库事务。

</details>

## 四、租户系统设置与安全边界

数据库、Redis、MongoDB、MinIO、MQ 等部署级连接仍由主控面的 `sys_osclients` 管理。
登录能力、入口显示和新增的公开标识维护在本租户 `sys_config`，例如企业微信 CorpId/AgentId。
Secret 保存在 `mci_system_setting`，由【安全与服务接入】的可信入口维护。

现有 OAuth ClientId、Passkey RP/Origin、Authenticator Issuer 等私密 Key 继续兼容读取；
可公开的标识不因旧存放位置而变成秘密，也不借本次配置自动迁移其它登录设置。
不为普通登录配置新增 API 环境变量或 `appsettings` 节点。

两张表的边界固定，不允许用运行时勾选把私密记录临时公开：

- `sys_config` 的实体字段进入前端 `SysConfig` 安全投影；不存在 `PublicSettings` 包装层。
- `mci_system_setting.IsPublic` 是停用的历史兼容字段，所有普通值与 Secret 都仅供后端，任何记录都不会进入浏览器。
- Secret 只通过可信后端写入租户绑定的认证密文，列表永远掩码。临时显示原文必须先完成 Passkey、TOTP 或严格人脸二次验证；响应使用 `no-store`，30 秒后前端清除，审计不记录原文。
- 前端 V8、普通 FormEngine HTTP、匿名请求和访问密钥会话不能读取私密设置。后端接口引擎/后端 V8 事件从当前租户 `V8.SysConfig.ServerPrivateSettings[ConfigKey]` 使用普通私密值或 Secret，但不得回传、记录或写入前端可读数据；ClientSecret 从不进入浏览器。

登录与身份常用设置如下：

| Key | 类型/可见性 | 说明 | 默认值 |
|---|---|---|---|
| `sys_config.IdentityVerificationEnabled` | Bool / 浏览器公开 | 登录方式总开关 | `1` |
| `sys_config.PasskeyEnabled` | Bool / 浏览器公开 | Passkey/WebAuthn | `1` |
| `sys_config.AuthenticatorTotpEnabled` | Bool / 浏览器公开 | TOTP Authenticator | `1` |
| `sys_config.RequirePasswordChangeStepUp` | Bool / 浏览器公开 | 已有强因子时改密需二次验证 | `1` |
| `sys_config.ExternalLoginEnabled` | Bool / 浏览器公开 | 第三方登录总开关 | `1` |
| `sys_config.FaceVerificationEnabled` | Bool / 浏览器公开 | 严格人脸入口 | `0` |
| `sys_config.GiteeLoginEnabled` / `WeChatLoginEnabled` / `GitHubLoginEnabled` | Bool / 浏览器公开 | 对应外部登录能力 | `0` |
| `sys_config.MicroiLoginEnabled` | Bool / 浏览器公开 | Microi 官方账号登录；每个部署需先单独登记公共客户端 | `0` |
| `sys_config.DisableLoginPasskey` 等七个实体字段 | Bool / 浏览器公开 | 关闭对应登录入口；缺失、空值或 `0` 默认显示，显式 `1` 才关闭 | `0` |
| `sys_config.WeComLoginEnabled` / `DisableLoginWeCom` | Bool / 浏览器公开 | 企业微信能力开关与关闭入口开关，相互独立 | `0` |
| `sys_config.WeComCorpId` / `WeComAgentId` | String / 浏览器安全投影 | 企业 ID 与自建网页应用 ID；公开标识 | 空 |
| `Login.WeCom.ClientSecret` | String / Secret | 企业微信自建应用 Secret，仅在可信后端换取应用令牌 | 无 |
| `sys_config.DingTalkLoginEnabled` / `FeishuLoginEnabled` | Bool / 浏览器公开 | 钉钉与飞书分别启用 | `0` |
| `sys_config.DingTalkAppKey` / `FeishuAppId` | String / 浏览器公开 | 钉钉 AppKey 或飞书 App ID | 空 |
| `Login.DingTalk.ClientSecret` / `Login.Feishu.ClientSecret` | String / Secret | 应用密钥，由后端换取访问凭证 | 无 |
| `Login.{Provider}.ClientId` | String / 服务端私有 | OAuth 应用 ClientId | 无 |
| `Login.{Provider}.ClientSecret` | String / Secret | Gitee、WeChat、GitHub 的 OAuth 应用 ClientSecret；Microi 无此项 | 无 |
| `Login.{Provider}.Name` / `.Description` / `.Scope` | String / 服务端私有 | 名称、简介和授权 Scope | 平台安全默认值 |

`{Provider}` 支持 `Microi`、`Gitee`、`WeChat`、`WeCom`、`GitHub`、`DingTalk` 和 `Feishu`。企业微信、钉钉和飞书的公开应用标识从上述 `sys_config` 字段读取。回调地址优先按当前租户有效 `sys_config.ApiBase`（含路径前缀）生成，路径为 `/api/ExternalLogin/Callback?OsClient={租户}&Provider={Provider}`。在供应商控制台登记【开始授权】返回的 `CallbackUrl`。生产环境必须使用 HTTPS，`localhost` 用于受控开发。

### 企业微信 WeCom 登录 {#wecom-login}

v9.5.9 起，在企业微信内打开后台并选择【企业微信登录】，当前页通过 `snsapi_base` 静默授权。请将实际访问的 HTTPS 域名登记到 SaaS 的 `DomainName`，非默认端口也要一致。回调后原窗口直接返回登录页，用一次性票据完成登录。已绑定的用户可以回到原业务路由。若提示登录已失效，请从同一个企业微信窗口重新发起。桌面端继续扫码。

此 Provider 用于企业微信自建应用。先更新包含该能力的平台前后端
（正式版本最低 `9.1.12`），以及“系统设置”“SaaS引擎”应用包。

<div class="mci-login-parameter-grid">
  <article><span>01 · 公开标识</span><strong>CorpId</strong><p>企业管理后台的企业 ID，保存到普通系统设置。</p></article>
  <article><span>02 · 应用标识</span><strong>AgentId</strong><p>本企业自建网页应用 ID，与所用 Secret 配套。</p></article>
  <article><span>03 · 私密凭据</span><strong>应用 Secret</strong><p>仅通过专用 Secret 工具保存，不进入公开字段。</p></article>
  <article><span>04 · 精确核对</span><strong>已登记回调</strong><p>与系统生成值一致；域名、路径、租户及 Provider 均需匹配。</p></article>
</div>

1. 在企业微信管理后台创建或选择自建网页应用，开启授权登录，配置可信回调域名、
   应用成员可见范围和实际 API 服务器的可信 IP。
2. 在普通系统设置的登录分组维护 `WeComCorpId` 与 `WeComAgentId`。
   在【安全与服务接入】新增或编辑 `Login.WeCom.ClientSecret`，填写该应用的 Secret 并启用。
   两个公开标识不能填写到私密 Key 中，Secret 不能填写到普通字段中。
3. 开启 `ExternalLoginEnabled` 与 `WeComLoginEnabled`。
   `DisableLoginWeCom=0` 显示入口；未配置时显示“未开启”或“待配置”，不能发起有效授权。
4. 先用原有方式登录吾码，在【个人中心 → 外部账号】绑定本人企业微信。
   完成后退出，再选择【登录方式 → 企业微信登录】验证扫码登录。

| 协议阶段 | 固定地址与处理 |
|---|---|
| 扫码授权 | `https://open.work.weixin.qq.com/wwopen/sso/qrConnect`，参数为 `appid=CorpId`、`agentid`、编码后的 `redirect_uri` 与一次性 `state` |
| 回调 | `/api/ExternalLogin/Callback?OsClient={租户}&Provider=WeCom`；返回地址来自租户权威 API 配置 |
| 应用令牌 | 后端使用 `https://qyapi.weixin.qq.com/cgi-bin/gettoken`；Secret 不进入浏览器 |
| 成员身份 | 后端使用 `https://qyapi.weixin.qq.com/cgi-bin/auth/getuserinfo` 校验 `errcode`，只接受非空成员 `userid` |

稳定主体为 `CorpId:userid`，再与当前租户及 `Provider=WeCom` 共同匹配绑定。
外部联系人的 `openid` 不作为成员账号；相同昵称、邮箱或手机号不会自动认领账号。
更换 CorpId 或 AgentId 会使在途授权及未消费票据失效，停用应用或本地用户也会拒绝登录。
扫码登录不创建组织、角色或自动同步企业通讯录。

本地前端可连接已配置的公网 API 验证真实扫码；本地源码协议测试与真实成员扫码分别验收。
仅发布配置包不能使旧后端自动具备 WeCom 协议，应用包也不携带企业标识、真实 Secret 或用户绑定。

### 钉钉与飞书授权登录 {#dingtalk-feishu-login}

先更新包含两个供应商的吾码前后端，再更新官方「系统设置」和「SaaS 引擎」。以当前租户的
`microi_get_login_configuration` 回读运行能力和回调。`RuntimeAdvertised=true` 表示后端支持该协议，
`CanProceedWithConfiguration=true` 表示当前租户的字段、受管绑定接口和回调检查通过。
租户管理员可向吾码 AI 说「帮我在当前租户配置飞书登录，先核对能否配置和要登记的回调」。
钉钉可以直接说「帮我在当前租户开通钉钉登录」。AI 会先检查现有配置，列出本企业需要完成的操作。

1. AI 用 `microi_configure_dingtalk_login` 的 `Plan` 读取当前租户的完整回调、应用依赖、登录开关和密钥状态。已有应用可以复用。
2. 管理员在钉钉开放平台登记该回调，开通个人信息权限并发布应用。将公开 AppKey 提供给 AI，在吾码「系统设置 → 安全与服务接入」填写钉钉 AppSecret。密钥只在受保护的输入区填写。
3. AI 按本租户计划执行 `Enable`，一次写入所需的公开字段并回读。外部登录总开关关闭时，计划会列出打开后可能一起生效的供应商。重复执行会复用已生效的设置。
4. 用原账号登录「个人中心 → 外部账号」，选择钉钉并扫码。AI 用 `Verify` 核对当前登录人的绑定。另开登录窗口，选择「登录方式 → 钉钉登录」，本人授权后核对账号、角色和菜单。

| 配置 | 钉钉 | 飞书 |
| --- | --- | --- |
| MCP `method` / 回调 `Provider` | `DingTalk` | `Feishu` |
| 开放平台 | 企业应用，开通获取个人信息 `Contact.User.Read`，设置成员可见范围 | 国内飞书自建应用，申请 `contact:user.base:readonly`，发布并设置成员可见范围 |
| 普通系统设置 | `DingTalkAppKey` | `FeishuAppId` |
| 安全与服务接入 | `Login.DingTalk.ClientSecret` | `Login.Feishu.ClientSecret` |
| 启用能力 / 关闭入口 | `DingTalkLoginEnabled` / `DisableLoginDingTalk` | `FeishuLoginEnabled` / `DisableLoginFeishu` |

1. 在对应开放平台登记吾码 API 生成的完整回调。以 `iTdos` 为例，钉钉使用
   `https://api.example.com/api/ExternalLogin/Callback?OsClient=iTdos&Provider=DingTalk`，
   飞书使用同一租户下的 `Provider=Feishu` 回调。
2. 填写应用标识，通过【安全与服务接入】保存并启用 Secret。开启总开关 `ExternalLoginEnabled`
   和对应能力开关，关闭入口开关置 `0`。配置和能力回读后，用户从【个人中心 → 外部账号】绑定本人身份。
3. 退出吾码，从【其他登录方式】选择钉钉或飞书，完成真实授权并验证本地账号、角色和菜单。
   解绑后再次尝试，应提示先绑定。

钉钉回调接收 `authCode`，后端换取用户凭证后读取 `openId`。飞书接收 `code`，用 OAuth v3
与 PKCE S256 交换用户凭证，再读取 `open_id`。绑定按当前吾码租户、供应商、应用标识与 Open ID 匹配。
更换应用需要重新绑定。第三方凭证只在后端的授权交换中使用，成功后由吾码签发当前租户的 DiyToken。
供应商昵称用于识别绑定，账号和权限由当前租户已有绑定决定。

### 微信网站应用扫码登录

1. 在微信开放平台使用已审核的网站应用，并确认该应用已获得微信登录权限。
   授权回调域名必须匹配【开始授权】返回的 `CallbackUrl` 所属域名。
2. 在【系统设置 → 安全与服务接入】启用并保存 `Login.WeChat.ClientId`
   （填写网站应用 AppID）与 `Login.WeChat.ClientSecret`（填写 AppSecret）；
   Scope 使用 `snsapi_login`。随后开启系统设置的 `WeChatLoginEnabled`。
3. 先用已有吾码账号登录，在个人中心绑定本人微信；退出后再选择微信扫码登录。
   未绑定的微信身份不能直接进入系统，也不会自动获得管理员权限。

微信授权地址使用 `https://open.weixin.qq.com/connect/qrconnect`，应用标识参数为
`appid`；Gitee 和 GitHub 继续使用 `client_id`。AppSecret 不进入授权 URL、浏览器或应用包。
其它租户安装平台应用后仍须配置自己的网站应用凭据与回调域名。

本地前端可以通过明确的 `ApiBase` 指向已配置的公网 API 进行扫码联调；
本地后端生成的 `localhost` 回调不能代替开放平台已登记的公网域名。
自动化验证授权参数、拒绝路径与普通登录后，还须用真实微信完成一次绑定和扫码登录验收。

### 入口显示与存量兼容

浏览器公开的关闭入口开关包括 `DisableLoginPasskey`、`DisableLoginAuthenticator`、`DisableLoginMicroi`、`DisableLoginGitee`、`DisableLoginWeChat`、`DisableLoginWeCom`、`DisableLoginGitHub`、`DisableLoginDingTalk` 和 `DisableLoginFeishu`。旧 `Login*Display` 用于兼容尚未升级的租户。旧 `mci_system_setting` 的 `Login.*.Enabled` / `Security.PasswordChange.RequireStepUp` 在有兼容映射且新实体字段缺失或为空时回退读取。企业微信、钉钉和飞书使用各自的实体开关。

基础空库应用 `app.microi.saas-engine` 会幂等安装身份表、动态私密设置表、外部身份表、公开系统设置字段和平台内置微服务。存量租户的增量能力由独立“系统账号” `app.microi.sys_user` 与“系统设置” `app.microi.sys-config` 安装：前者唯一拥有用户偏好/资料 Managed 接口与用户 Hook，后者唯一拥有租户私密设置 Managed 接口与设置 Hook；这些接口不再复制到 SaaS 或应用商城包。安装器不会覆盖租户已有明确选择。运行时只在新字段缺失或为空时读取历史 `mci_system_setting` / `sys_osclients` 值；管理员一旦保存新字段，`sys_config` 就成为能力开关的唯一事实源。

## 五、平台数据

应用包创建六张 `mci_` 平台安全/配置表：

- `mci_identity_credential`：用户公钥凭据、凭据哈希、签名计数、认证器信息、状态和最后使用时间。
- `mci_identity_device`：凭据与设备摘要、可信状态和最后在线信息。
- `mci_identity_face`：人脸供应商、不透明主体引用、登记和验证状态；不保存人脸原图或模板。
- `mci_identity_totp`：认证加密后的 TOTP 密钥、用途策略、最近接受计数器和状态；列表、日志和 API 不返回明文密钥。
- `mci_system_setting`：当前租户后端私密业务设置、Secret 密文、来源和排序；不保存公开配置或部署级连接配置。
- `mci_user_external_identity` 保存当前租户吾码用户与各内置外部身份的不透明主体绑定。

`CredentialIdHash` 必须有唯一索引，登记还会使用租户隔离的分布式租约；唯一约束与幂等检查共同防止双节点重复登记。challenge 保存到共享 Redis 五分钟，敏感操作票据保存两分钟并使用原子 `GETDEL` 消费，不能用进程内字典代替。

## 六、HTTP API

统一前缀为 `/api/IdentityVerification/`：

- `GetCapabilities`：读取租户能力；匿名只返回开关，登录用户额外返回本人是否已登记因子。
- `BeginPasskeyRegistration` / `CompletePasskeyRegistration`：登记 Passkey，要求普通 DiyToken 登录会话。
- `BeginPasskeyAuthentication` / `CompletePasskeyAuthentication`：登录或步进验证。
- `ListAuthenticators` / `RenameAuthenticator` / `RevokeAuthenticator`：管理本人凭据。
- `UpdateAuthenticatorPolicy`：分别控制某个 Passkey/TOTP 是否允许免密码登录、是否允许二次授权。
- `BeginTotpEnrollment` / `CompleteTotpEnrollment` / `ListTotpAuthenticators` / `RevokeTotpAuthenticator`：登记和管理 Authenticator。
- `VerifyTotp`：用于账号 + 动态口令登录或签发敏感操作一次性票据。
- `BeginFaceVerification` / `CompleteFaceVerification`：创建严格人脸会话并轮询完成。

外部登录使用 `/api/ExternalLogin/`：

- `Begin` / `Callback` / `CompleteLogin`：创建一次性 OAuth state、接收固定供应商回调并换取 DiyToken。
- `ListBindings` / `RevokeBinding`：列出和撤销当前用户自己的外部身份绑定。

租户动态设置使用 `/api/TenantSystemSettings/`：匿名只允许 `GetPublic`；管理员可 `List`、`Save`、`Delete`，Secret 原文还必须通过 `GetRevealChallenge` + `Reveal` 完成一次性步进验证。

业务页面优先使用 `V8.Identity` 或平台个人中心，不要自行拼接 WebAuthn 二进制结构。后端业务统一调用 `V8.Method.ConsumeIdentityVerificationTicket`，不要新增“验证成功布尔值”或可重复使用的自定义 Token。

## 七、Microi Face Gateway v1

核心平台只依赖最小协议：

```http
POST {FaceApiBase}/v1/verification/sessions
Authorization: Bearer {FaceApiKey}
Content-Type: application/json
```

请求包含 `TenantReference`、`SubjectReference`、`Mode`（`Enroll` / `Verify`）、`Purpose`、`ReturnUrl` 和 `RequestId`。响应返回 `SessionId` 与 HTTPS `SessionUrl`。

```http
GET {FaceApiBase}/v1/verification/sessions/{SessionId}
Authorization: Bearer {FaceApiKey}
```

完成响应至少返回 `Status`/`Verified` 与相同的 `SubjectReference`。吾码会拒绝主体不一致、非 HTTPS 或越过配置网关域名的会话地址。供应商回调、活体策略、留存期限、未成年人/敏感个人信息同意和地区合规由部署方按业务所在地落实。

## 八、启用顺序与验收

1. 更新平台前端与后端，再在商城检查并更新本功能需要的 `app.microi.saas-engine`、
   “系统账号” `app.microi.sys_user`、“系统设置” `app.microi.sys-config` 及平台服务。
   启动恢复不等于完整安装可选身份应用；只更新应用包也不会替换后端 DLL 或登录页静态资源。
   回读实际表、公开开关、索引、接口单一归属和 `microi-platform-service` 版本。
2. 在【系统设置】打开统一身份、Passkey / TOTP 能力及对应登录入口；登录页【登录方式】应能展示已启用方式。Passkey 的生产前端必须使用可信 HTTPS，并建议显式配置 RP ID/Origins；需要严格人脸时再配置网关。
3. 在【个人中心 → 身份验证器】登记 Passkey/TOTP，并逐个决定是否允许免密码登录、二次授权；至少保留两个恢复因子或管理员重置路径。
4. 如需外部登录，在【系统设置 → 登录与身份】配置 Provider 开关、ClientId、ClientSecret 和可选 Scope，先在个人中心绑定，再从退出后的登录页完成真实授权。
5. 验证 PC 和手机登录、本人改密、用途策略切换、凭据/外部绑定撤销、TOTP 重放、OAuth state 重放、重复票据、过期票据、跨用户/跨租户票据。
6. 多节点同时完成同一登记/绑定、验证中断、Redis 短暂故障和滚动升级；断言凭据/外部主体唯一、票据最多消费一次、DiyToken 权限不扩大。
7. 最后再启用严格人脸，并完成真实供应商/活体检测和隐私合规验收。

浏览器虚拟认证器可以验证 WebAuthn 协议和页面流程，但不能宣称通过了真实 Windows Hello、Face ID、指纹硬件或第三方活体检测；这些必须在目标设备和供应商环境单独验收。
