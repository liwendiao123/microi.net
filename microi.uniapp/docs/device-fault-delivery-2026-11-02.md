# 设备故障页调整交付记录

## 2026-11-12：物联网故障服务号通知

以下为当前规则，替代下文历史记录中“客服作为售后候补”的说明。通过 `microi_xjy / https://api.jifulii.com / xjy.Product.Internal` 的 MCP 接口引擎、表单事件、字段、菜单、通知配置和定时任务工具发布并回读，无需更新 API 容器或重发小程序。

- 新故障创建时同时固定两种职责：售后按设备合同售后 → 客户售后解析；专属客服独立按合同专属客服 → 客户专属客服解析。人工指派后以当前指定售后为准，不等人工指派才通知默认售后；未绑定微信不会让系统偷偷换人。
- 同一故障、同一接收人最多发送一次服务号通知。同人兼任两职合并，持续相同故障不重复；没有三十分钟提醒或自动转交。保留原故障周期：故障位变化产生新记录，恢复后再次发生也产生新记录。
- 微信消息使用与报修相同的服务号类目模板，吾码另建 `IoTFaultTZ`，规则为 `xjy_iot_fault_wechat`。五项字段为客户名称 `thing8`、故障名称 `thing12`、设备名称 `thing17`、发生时间 `time10`、设备地址 `thing5`。点击进入 `pages/business/detail?key=deviceFaults&id=$FaultId$`。
- 接收人必须有效、同商家、具有故障读取权限且绑定正确服务号。未绑定的一方不阻塞另一方；仍然活动且未接单的故障在绑定后可补齐其首次投递。历史故障不回补，已接单、已恢复及已变化的故障不补发。
- 数据库唯一消息账本先占位再外发。微信明确失败和网络结果未知均保留结果，禁止自动重发；只有微信明确拒绝过期令牌时刷新一次。任务每三十秒检查队列，等待绑定每分钟检查一次，这些检查不等于重复发消息。
- 为专属客服增加同商家故障读取范围，仍由原权限控制指派，只有当前负责人可接单。新增五个只读字段及 `WxNextCheckAt,Id` 索引；普通表单编辑不能更改客服归属或重开通知。

线上版本：通知引擎 `xjy-iot-fault-wechat v1.0.2`，故障调度 `xjy-iot-fault-runtime v1.0.9`，处理引擎 `xjy-iot-fault-action v1.1.1`，ServerDataV8 `v1.0.7`，SubmitBeforeServerV8 `v1.0.5`。前两者 `StopHttp=1 / AllowAnonymous=0`。兼容现有宿主内部调用缺失 `V8.InvokeType`，内部调用显式传 `_InvokeType:Server`；HTTP 禁止调用仍是必要的安全边界。

源码位于 `src/tenants/xjy/api-engines/xjy-iot-fault-*.js`、`table-events/iot-fault-*.js`；配置快照及列表权限原文位于 `notifications/iot-fault.config.json` 和 `notifications/iot-fault-list-scope.sql`。线上完整源码已核对 SHA-256 并同步到本地 V8 镜像，`.microi-meta.json` 与文件时间一致。恢复时先读目标现状，增量合并字段和角色权限，不能用快照整表覆盖。

真实验收：用户触发设备后，11:00:15 创建“传感器2故障”，11:00:31 微信接受专属客服消息；用户确认收到并能进入对应故障详情。默认售后已自动选中，但该账号未绑定服务号，状态为“部分已发送，待绑定”，未声称该售后已收信。连续检查同一故障仅有一条成功服务号账本。

列表故障修复：本次更新曾将含 `$CurrentUser.Id$` 的 SQL 用字符串替换参数拼接，触发 JavaScript `$'` 后缀展开，导致列表 SQL 语法错误。已从原条件用回调替换恢复完整占位符，11:15:58 保存回读；用户随后确认首页进入故障列表恢复正常。新增真实 SQL 条件内存执行测试，覆盖售后、客服、管理权限、撤权和跨商家边界，避免仅检查文本包含字段名。

验证：103 项专项测试通过，无失败或跳过，覆盖故障周期、首次投递、幂等、权限、未绑定、失败与未知回执、宿主兼容、列表 SQL、字段保护和既有报修回归。SQL 离线测试使用 Node 24 的内存 SQLite 并补齐 MySQL JSON 函数；不把它称为 MySQL 集成测试，线上列表由用户实测确认。

```powershell
node --max-old-space-size=384 --test --test-concurrency=1 microi.uniapp/tests/iot-fault-runtime.test.mjs microi.uniapp/tests/iot-fault-wechat.test.mjs microi.uniapp/tests/iot-fault-list-scope.test.mjs microi.uniapp/tests/fault-assignment-engine.test.mjs microi.uniapp/tests/repair-wechat-notification.test.mjs microi.uniapp/tests/repair-notification.test.mjs
```

四项同步：本次是当前租户业务配置，未扩展平台公共能力，无需更新官方应用母版、官方中文文档或 Skills；既有 MCP 工具已完成配置和回读，无需新增工具。项目文档与可版本管理源码已保存。此次真实测试不包含未绑定售后的手机收信验收，完成本人绑定后方可验收该分支。

## 16:49 后续：通知记录与服务指派

1. `AttemptsJson` 配置为只读时间线：按时间倒序显示通知结果、人员、来源、指派人、计划服务时间及说明；内部用户和事件 ID 不展示。最近三条默认展开，更多记录逐批查看，空值和损坏历史有友好提示。原始数据不迁移、不改写。
2. “指派接单”复用原生表单，宽度 900px，仅保留“服务指派”分组；输入服务人员、计划服务时间及可选说明，只读显示当前指派账户和时间。PC 弹窗标题与工具栏支持换行，按钮不再被窄容器压缩遮挡。
3. 新增 `PlannedServiceAt`，日期时间以 `varchar(25)` 保存；手动指派必须填写有效日期和时间。后台从数据库身份、服务器时间生成指派审计，客户端不能伪造。确认接单创建维修任务时映射到 `Diy_ShouhouDD.YujiSHSJ`；已生成任务的记录仍在任务流程内跟进。
4. 重复保存同一安排不重复发送通知；同人调整计划保留通知轮次并记录调整内容，接单使用最新计划。没有恢复自动转交，也没有新增微信订阅功能。

已通过当前租户 MCP 保存并回读：处理引擎 v1.0.5、InFormV8 v1.0.1、菜单 ViewConfigVersion=5、字段定义与按钮。源码、Manifest、回读快照和 `.microi-meta.json` 已同步；未对真实报警做测试指派、接单或发送通知。

验证：32 项专项测试通过，涵盖历史展示、日期校验、权限、服务计划同步、审计身份、幂等和事务回滚；架构检查、ViewSchema 和按钮布局检查通过。PC 修改样式已独立编译通过；xjy/standard 微信小程序生产构建与包体检查通过，主包分别约 1520 KB/1170 KB。

验收边界：开发者工具当前显示未登录首页，浏览器访问宿主报告不可用，尚未完成登录后的视觉点击验收。`check:controls` 在既有 `business/detail.vue` 的字符串断言失败：检查要求 `this.definition`，当前 HEAD 已改为局部 `definition`；未放宽测试。此前完整 `check:ui` 的历史提交依赖问题仍见下文。小程序已生成本地编译产物，未上传审核或线上发布；后台元数据已生效，PC 样式在本地源码中。

四项同步：中文模块引擎文档和 UniApp Skill 原位补充声明式只读时间线；当前租户既有 MCP 字段/事件/菜单工具覆盖全部配置，未新增 MCP 接口；此次客户增量升级不改官方应用母版。

## 已完成

1. 通用模块列表在没有业务图标时使用紧凑的居中条数统计卡，不显示平台占位图标。
2. 故障详情由模块元数据提供水纹背景、设备图标、设备编号、客户名称、设备状态及当前负责人；取消头部固定空白高度。
3. 声明式接单动作与编辑并排放在底部固定操作栏；行按钮同时进入列表“更多”，按 Key 去重。移除手动转交入口和后端 Unavailable 动作，兼容旧客户端返回 CanTransfer=0。
4. 通知优先级为合同售后、合同专属客服、客户售后、客户专属客服。推送时选定首位有效人员并固定；取消三十分钟自动转交。发送失败保留接收人和异常供客服核查，重试不换人。
5. 保留授权客服、主管、总经理的指派入口；确认接单仅创建一张关联维修任务，后续服务、记录和验收继续使用售后任务流程。

## 平台回读

- 目标：`microi_xjy / https://api.jifulii.com / xjy.Product.Internal`。
- 菜单 `01M6D9BGBVYEA0BF6EBJ9W1GTS`：`ModuleEngineKey=diy_xjy_iot_fault`，ViewConfigVersion=4。
- 菜单按钮：指派接单、确认接单、查看售后任务。
- `xjy-iot-fault-runtime`、`xjy-iot-fault-action`：v1.0.4，保存工具回读成功。
- 故障 DataFilterV8：v1.0.3；NextActionAt 标签改为“下次通知重试”。
- 源码版本、同步元数据和文件时间已同步；没有操作现有真实报警的接单或指派。

## 验证与边界

- 24 项故障业务行为测试通过，覆盖优先级、固定接收人、旧调度、重试、权限、任务幂等及回滚。
- 5 项动态模块查询和行按钮行为测试通过；线上菜单的 Hero、列表/详情动作及任务跳转契约检查通过。
- architecture、ViewSchema、列表/详情按钮位置、列表删除兼容检查通过。
- standard 与 xjy 微信小程序生产构建及包体质量检查通过；xjy 主包约 1515 KB，45/45 页面分享钩子完整。
- `check:ui` 被已有 `test-business-menu-isolation.mjs` 的历史提交依赖阻断：当前仓库不存在 `44096d7a1`，其余该测试文件 13 项行为检查通过。未删除或跳过失败断言。
- 构建产物位于 `dist/build/mp-weixin` 和 `dist/build/standard-mp-weixin`；构建成功不代表微信审核或线上小程序已发布。
- 微信开发者工具已实际打开故障列表，确认 2 条记录正常显示、统计居中且无占位图标。随后工具持续提示检测到用户输入，用户已自行进入任务详情；未继续打断其操作。故障详情顶部与接单栏的实际点击验收未完成，不将构建或契约测试冒充视觉验收。
- 本次没有新建临时目录或远端业务测试记录；两套编译产物保留为本次可运行交付物。

## 四项同步检查

- 应用商城：客户局部变更，通过当前租户 MCP 更新既有资源，未修改官方母版或安装额外应用。
- 中文文档：原位补充 `microi.doc/docs/doc/system-engine/module-engine.md` 的跨端动作说明。
- Skills：原位补充 `microi.skills/module-engine/SKILL.md` 的移动端配置和编译边界；未宣称 CLI/插件已分发。
- MCP：既有菜单、字段和 V8 保存/回读工具已覆盖此次改动，无新增工具。
