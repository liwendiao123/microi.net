# 企业微信 WeCom OAuth

企业微信使用固定外部 Provider `WeCom`（自建网页应用），与微信网站应用 `WeChat` 分开。
公开配置只保存在当前租户 `sys_config.WeComLoginEnabled`、`WeComCorpId`、
`WeComAgentId` 和 `DisableLoginWeCom`。Secret 通过
`microi_manage_server_private_secret` 保存到 `Login.WeCom.ClientSecret`；
不新增私密 `Login.WeCom.ClientId`、Scope 或任意端点配置。

## 协议与身份

- v9.5.9 起，企业微信内置浏览器发起登录时使用 `WeComWebView=true`、随机 `BrowserNonce` 和 `snsapi_base` 整页跳转。SaaS 的 `DomainName` 必须包含实际 HTTPS Web 域名和非默认端口。回调依据 Redis 中的原始状态回传短票，前端在路由初始化前清理片段，校验同窗口随机值与租户后仅调用一次 `CompleteLogin`。验证无 opener、取消、过期、跨租户、伪造来源和重放。桌面扫码和本人绑定仍使用弹窗。

- 扫码地址固定为 `https://open.work.weixin.qq.com/wwopen/sso/qrConnect`，参数为
  `appid=CorpId`、`agentid`、编码后的 `redirect_uri` 与一次性 `state`。
  不套用标准 OAuth 的 `client_id` 或微信网站应用的 `snsapi_login`。
- 后端使用固定 `https://qyapi.weixin.qq.com/cgi-bin/gettoken` 换取应用令牌，
  再用 `/cgi-bin/auth/getuserinfo` 消费授权 code。code 最大 512 字节，一次有效。
  不将 Secret、应用令牌或供应商响应中的用户票据交给浏览器或租户 Hook。
- 只接受 `errcode=0` 与非空成员 `userid`；外部联系人的 `openid` 不作为成员账号。
  绑定主体为 `CorpId:userid`，再按当前租户和 Provider 隔离。
- state 和登录票据保存在共享 Redis 并原子消费；授权期间更换 CorpId、AgentId，
  停用供应商或本地用户均拒绝。回调仍由当前租户有效 `sys_config.ApiBase` 生成。
- 先绑定本人再扫码登录，不按姓名、手机号或邮箱认领，不自动创建用户、角色或同步通讯录。

## 配置与验收

用户提供 CorpId、AgentId、Secret、回调并要求配置时，按
[统一登录配置](login-configuration.md#企业微信四参数的明确流程) 使用其当前租户 MCP
完成写入与回读，不要求重复手工填写。回调只核对，不能擅自覆盖全局 ApiBase。

1. 回读目标租户 Schema 与能力，确认正式前后端不低于 9.1.12，并更新
   “系统设置”“SaaS引擎”包。配置包发布不能证明后端协议已经部署。
2. 核对企业自建应用、可信回调域名、可信 IP 和成员可见范围。普通系统设置维护
   `WeComCorpId / WeComAgentId / WeComLoginEnabled / DisableLoginWeCom`。
3. 用专用 Secret MCP 的 List 确认元信息；有真实凭据与授权时才 Save，并回读
   `HasSecret / IsSecret / IsEnabled`。其它租户只接收禁用空模板，不复制实际凭据。
4. 本地账号登录后，从个人中心绑定本人企业微信，再退出并验证真实扫码登录和解绑。
   未配置时保持不可用；协议模拟、源码回归与真实成员验收分开报告。
5. 覆盖错误码、非成员、空主体、企业间同名成员、在途配置变更、重放、本人归属、
   未绑定拒绝和存量四种 Provider 兼容。无企业凭据时不伪造二维码、绑定或登录成功。

可复用通用 MCP Schema、字段、管理员数据、引擎、Secret 与商城工具；
无需新增 WeCom 专用 CRUD 或任意网络端点工具。
