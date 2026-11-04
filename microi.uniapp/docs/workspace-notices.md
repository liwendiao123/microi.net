# 工作台业务提醒扩展

工作台支持租户 `runtime.js` 可选导出 `loadWorkspaceNotices({ user, callApiEngine })`。未提供此方法的标准版保持原行为；租户自行调用有服务端权限校验的接口，返回 `{ key, title, count, detail, menuId }[]`。`menuId` 必须为真实授权菜单，点击使用通用模块列表。平台页面不包含租户表名或租户判断。

进入工作台立即请求，在前台每 30 秒刷新；离开页面停止轮询并丢弃未完成响应。账号切换清除旧提醒。请求失败保留上次结果并显示重试入口，不能将失败显示为零待办。扩展独立于 AI 助手、消息 Tab 和微信订阅权限。

集福鲤通过 `xjy-iot-fault-action` 的 `Metrics` 动作取得待接单、待人工分派数量。设备故障处理仍使用后台动态菜单及白名单 ActionSchema，详情操作放在 `ViewSchema.Views[].Layout.Actions`。本扩展只在小程序打开时展示业务提醒，不提供微信后台消息推送。

回归：`node --test tests/workspace-notices.test.mjs scripts/test-home-and-form-actions.mjs`。构建需分别验证标准版与集福鲤版。
