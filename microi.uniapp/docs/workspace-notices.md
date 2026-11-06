# 工作台业务提醒扩展

工作台支持租户 `runtime.js` 可选导出 `loadWorkspaceNotices({ user, callApiEngine })`。未提供此方法的标准版保持原行为；租户自行调用有服务端权限校验的接口，返回 `{ key, title, count, detail, menuId }[]`。`menuId` 必须为真实授权菜单，点击使用通用模块列表。平台页面不包含租户表名或租户判断。

提醒统一在首页“服务提醒”区域以两列等宽卡片显示，不自动弹窗。每张卡片仅展示居中的标题及下方指标，移除左侧待处理总数与右侧箭头，整卡仍可点击；只有一类提醒时占满一行。租户可提供 `metrics: [{ label, value }]`，集福鲤显示待接单和待分派数量，零值弱化、非零值按类别着色；未提供指标时仍居中显示原 `detail`。可选 `tone` 区分类别；租户可导出 `openWorkspaceNotice({ notice, navigateTo })` 处理固定业务路由，返回 `true` 表示已处理，否则仍进入通用模块列表。服务端只返回授权业务编号，不向页面提供可执行代码或任意导航地址。

进入工作台立即请求，在前台每 30 秒刷新；离开页面停止轮询并丢弃未完成响应。账号切换清除旧提醒。请求失败保留上次结果并显示重试入口，不能将失败显示为零待办。扩展独立于 AI 助手、消息 Tab 和微信订阅权限。

多个来源独立刷新；一个来源失败保留该来源的旧结果，其他来源正常更新，`hasErrors` 标识统一重试提示。报修只有一条时进入现有任务详情，多条进入带来源、待接单状态、全时间范围及相同人员范围的任务列表。周期计数也从同一授权列表计算。

客户报修接入与维护见 [报修通知交付记录](repair-notification.md)。

集福鲤通过 `xjy-iot-fault-action` 的 `Metrics` 动作取得待接单、待人工分派数量。设备故障处理仍使用后台动态菜单及白名单 ActionSchema，详情操作放在 `ViewSchema.Views[].Layout.Actions`。本扩展只在小程序打开时展示业务提醒，不提供微信后台消息推送。

回归：`node --test tests/workspace-notices.test.mjs scripts/test-home-and-form-actions.mjs`。构建需分别验证标准版与集福鲤版。
