# 个人中心服务号通知授权绑定

入口为微信小程序「我的 → 开启服务号通知」。由 xjy Profile 的 `features.serviceNotifications`、`serviceNotificationApiEngineKey` 和路由声明启用，其他 Profile 不自动调用客户接口。当前租户在线盘点没有 UniApp 应用，本轮维护本地工程。

发送服务号按 `xjy_repair_wechat → wx_tpl_msg.WxMpId → wx_mp` 确定，不拿默认公众号或小程序 OpenId 替代。进入后查本人绑定及微信实时关注：未匹配时主动完成一次 OAuth 授权，关注服务号，左上返回后自动复核；已有绑定不重复授权。微信明确拒绝旧 OpenId 时可重新授权，网络/令牌错误保留待核验，旧绑定属于其它或不明服务号时提示管理员核对，不覆盖原 OpenId。

## 接口与安全边界

`xjy-service-notification-binding` v1.0.4 只允许 `Status / Prepare / Authorize`。用户和租户来自当前 DiyToken，不接受参数指定的身份、OpenId、WxMpId 或返回地址。Prepare 在没有冲突 OpenId 时条件更新本人空绑定的服务号归属，并登记提交后的身份刷新；下一次请求才进入 Authorize，避免读未提交的身份投影。重复操作不清空原 OpenId。

OAuth 复用官方 `platform-wechat-oauth / platform-wechat-user-binding` 的 Redis 一次性 state、微信授权码交换和可信绑定回调，没有修改官方 Managed 接口或平台 C#。网页只接受微信固定授权域名、当前 API/租户回调、预期 scope 和 32 位 state。地址只经 EventChannel 传递，不进入路由、持久化存储或分享参数；分享授权页的空参数入口不能继承原授权。

线上配置为 `AllowAnonymous=0 / StopHttp=0 / Lock=1 / ApiRole=$authenticated`。本人检查不扩大原业务菜单、任务或商家权限。绑定就绪、关注与业务规则启用分别展示；不会因绑定操作发送验收消息或补发历史通知。通知发送链路另见 [报修通知](repair-notification.md)。

## 2026-11-11 验证记录

- 新增后端与客户端回归 23 项通过，包含本人隔离、停用/匿名拒绝、冲突、空引用、并发变化、非法 URL、重复点击、换账号/离页、返回刷新及迟到错误抑制。缺失行为与空引用问题先观察到失败断言，再修复通过。`check:service-notifications` 已接入项目 `check:ui`。
- 架构、MCI 合规、47 页分享策略通过；状态页、授权页及个人中心 Vue SFC 脚本/模板编译通过。
- 复用既有 HBuilderX 小程序开发监听，新增两页已生成到 `dist/dev/mp-weixin`；开发产物 47/47 页分享钩子通过。微信开发者工具截图已确认个人中心入口显示。原生控件树仅返回 disabled pane，两次入口点击未观察到页面变化，因此没有将状态页交互或 OAuth 回调标记为实测通过。
- 本次功能、报修及故障指派定向组合 68 项通过。全量 `check:ui` 已实际执行：补齐 `fault-assignment.test.mjs` 夹具的 getUser/patchForm 协议并增加审计默认值断言后，继续在既有 `scripts/test-card-field-display.mjs:163` 的业务列表状态横线断言失败；没有修改无关业务列表或删除断言。
- MCP 保存后完整回读，真实 Jint 的 Status 成功、跳过 Prepare 的 Authorize 被拒绝；真实匿名 HTTP 返回 `1001 / MissingToken`。没有代真实用户调用 Prepare 或确认 OAuth，没有改其绑定或发送消息。
- 业务源码、V8 镜像与线上全文 SHA-256 均为 `041604ece5f85819d32a4972a67a3270b724487d09963efa632164718cb53bf9`；同步元数据和镜像 mtime 对齐 `2026-11-11 17:21:25`。仅本接口正文差异/冲突为 0，不代表全工作区同步为 0。
- 17:22 实时回读业务规则已启用，本轮没有修改规则；发送结果由报修专项记录。绑定就绪并不单独证明送达。

正式小程序构建和 visual:xjy 未执行。当前内存监测曾低至约 0.6GB 可用，宿主浏览器返回 `The browser access host is unavailable`；后续复用原生开发工具完成入口截图核对。保留用户已运行的 HBuilderX 监听进程，没有切换它正在监听的 Profile，没有上传、提审或发布微信版本。真机还须核验 web-view 业务域名、服务号网页授权回调域名和实际授权返回，不用离线测试替代。

四项同步：本次维护项目文档；租户接口复用已有 OAuth/通知能力，无需修改官方应用母版、官方中文文档或 Skills；现有 MCP 创建/保存、角色、表查询和运行工具已覆盖，无需新增工具。CLI、Skills、当前 MCP 为 6.3.0；后台更新因用户目录 EPERM 延后，npm 最新版查询因 EACCES 未取得结果。未创建需清理的临时文件或浏览器；只读资源监测进程已结束。
