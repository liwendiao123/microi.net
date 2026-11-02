# 设备故障页调整交付记录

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
- 构建产物位于 `dist/build/mp-weixin` 和 `dist/build/standard-mp-weixin`；构建成功不代表微信审核或线上小程序已发布。实际页面视觉验收另行记录。

## 四项同步检查

- 应用商城：客户局部变更，通过当前租户 MCP 更新既有资源，未修改官方母版或安装额外应用。
- 中文文档：原位补充 `microi.doc/docs/doc/system-engine/module-engine.md` 的跨端动作说明。
- Skills：原位补充 `microi.skills/module-engine/SKILL.md` 的移动端配置和编译边界；未宣称 CLI/插件已分发。
- MCP：既有菜单、字段和 V8 保存/回读工具已覆盖此次改动，无新增工具。
