# 周期收款、回访专项人员分配

目标连接为 `microi_xjy`，API 为 `https://api.jifulii.com`，OsClient 为 `xjy`。

## 1. 客户及合同专项验收字段

客户 `Diy_Kehu`、合同 `Diy_Dingdan` 均新增：

| 字段 | 名称 | 用途 |
|---|---|---|
| `ZhuanxiangYSR` | 专项验收人员 | 姓名选择框，SQL 与本表专属客服一致 |
| `ZhuanxiangYSRDH` | 专项验收人电话 | 选择人员后同步带入电话 |
| `ZhuanxiangYSRID` | 专项验收人员ID | 隐藏关联字段，防止重名造成错误分配 |

字段位于两张表的服务信息折叠区。清空选择时同步清空 ID 和电话；文本回显和设计模式不触发错误清空。电话使用文本保存，支持座机与分机。

PC 合同客户字段事件负责选择客户后的成组带入，合同 InFormV8 补齐从客户详情进入新增页的默认值。合同后端新增事件为未提交的专项字段补客户默认值，编辑时保留订单已有快照。小程序通过租户表单钩子实现同样的选择、清空、初始化和隐藏 ID 提交，不执行任意前端 V8。

可回放字段定义及字段事件位于 `resources/xjy/special-task-owners/fields.json`，表级事件位于同目录。远端同步镜像仍由 Microi-V8-Engine 管理，禁止强制加入根仓忽略目录。

## 2. 周期收款、回访任务

`kehu_dingqirw` 仅对收款 `10`、回访 `7` 使用 `CollectionFollowup` 分配模式。普通及续签合同使用相同规则：

| 任务字段 | 优先来源 | 空配置回退 |
|---|---|---|
| 服务人员、ID、电话 | 订单 `YewuY / YewuYID / YewuYDH` | 客户 `FuzeR / FuzeRID / FuzeRDH` |
| 客服验收负责人、ID、电话 | 订单 `ZhuanxiangYSR / ZhuanxiangYSRID / ZhuanxiangYSRDH` | 客户同名专项字段 |

人员和电话按同一来源成组读取。订单已配置人员而电话为空时保留空电话，不拼接另一人的电话。两边均未配置则留空，不回退旧专属客服或售后人员。明确指定的账号无效、停用、跨商家或名称无法唯一匹配时，生成失败，并保留原待办任务。

真实生成在共享事务中重新读取订单、客户和账号；不信任调用方提供的人员快照。分配缓存区分专项与原客服模式，避免同一服务人员承担不同任务类型时混用验收人。预览摘要包含人员快照，预览后修改负责人或专项电话需重新预览。

验收动作继续按既有角色、菜单、按钮及流程作用域校验，本次人员配置不授予额外验收权限。其他服务类型、任务日期、金额、设备明细、已执行任务保留与待办重建规则维持原逻辑。没有批量回填历史任务或自动重建真实客户任务。

## 验证回执（2026-11-03）

客户详情的订单列表新增补充验证：兼容 PC 的 Add/Insert 模式及 Select 空对象，优先读取与 KehuID 匹配的 ParentForm/ParentV8 当前客户值，无父表上下文时读取已保存客户；异步读取期间保留用户新选值。此入口采用订单 InFormV8 初始化，不改变既有子表菜单和索引配置。新增入口回归已先复现旧代码失败，再验证修复通过。

- 两张表字段、SQL 等同、显隐、排序、选择事件均已通过 MCP 回读，表结构缓存已刷新。
- 周期生成接口与负责人解析接口已保存线上，版本分别为 `v1.1.3`、`v1.0.2`；源码完整回读、SHA-256 及本地正文核对通过。
- 合同两个表级事件及客户选择字段事件已保存并回读；同步元数据及本地文件时间已对齐。
- 真实服务器只读解析成功：服务人员采用数据库订单负责人，伪造快照被忽略；未配置专项人员时留空。
- 真实服务器 Preview 成功，仅预览，无真实任务增删改。
- 68 项针对性测试通过；`check:architecture` 通过。
- `build:mp-weixin`（xjy）通过，45/45 页面分享钩子及包体质量检查通过。构建产物为 `dist/build/mp-weixin`，未执行微信渠道上传或正式发布。
- 扩大执行 `check:ui` 时，原有 `test-business-menu-isolation.mjs` 因仓库缺少历史提交 `44096d7a1` 停止；未删断言或修改该用例。
- 浏览器访问宿主不可用，未取得真实 PC/小程序页面截图或真机验收；接口及离线联动测试不能替代该部分验证。

定向复测命令：

```sh
node --test tests/special-task-owners.test.cjs tests/special-inspector-metadata.test.cjs tests/customer-periodic-engine.test.cjs tests/customer-installation-prefill.test.mjs tests/customer-service-assignment.test.mjs scripts/test-xjy-order-contract.mjs
```
