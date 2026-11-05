# 报修安装联系信息映射

报修页 `pages/native/repair` 的显示名称保留“联系人”和“手机号码”，设备选定后从所属客户的安装联系信息回填，提交后保存到售后任务的同名安装字段：

| 页面 | 客户回填来源 | 报修参数及任务字段 |
| --- | --- | --- |
| 联系人 | `Diy_Kehu.AnzhuangLXR` | `AnzhuangLXR` |
| 手机号码 | `Diy_Kehu.AnzhuangLXRDH` | `AnzhuangLXRDH` |

安装信息未填写时留空，允许用户手工填写；不把普通客户联系人混作安装联系人。任务列表继续读取原有安装联系字段。

接口源码维护在 `src/tenants/xjy/api-engines/shenqing-shouhou.js`，发布时通过标准 MCP 保存到 `shenqing_shouhou`，并回读到本地 V8 同步镜像。旧客户端的 `KehuLXR/KehuLXRR/KehuDH`（含 `_RowModel`）继续兼容；新安装字段优先，显式空电话保持为空。新客户端不修改普通客户联系方式，任务的普通联系方式从权威客户资料生成独立快照。

## 验证记录（2026-11-05）

- `npm run check:repair`：15 项通过，覆盖回填、手工输入、空值、旧参数、撤权和失败无写入。
- 加上 `scripts/test-task-responsibility.mjs`：23 项通过。
- `repair.vue` 的 SFC 脚本、模板编译与架构检查通过。
- 微信开发者工具现有增量编译产物 `dist/dev/mp-weixin/pages/native/repair.js` 已包含新的回填和提交字段，WXML 保留“联系人、手机号码”；这是开发编译产物检查，未替代正式完整构建及视觉验收。
- 远端 `api.jifulii.com / xjy.Product.Internal` 已保存并回读 `v1.0.6`，保存时间 `2026-11-05 17:29:55`；源代码 SHA-256 为 `ebfe897fb77479b1e61fd98e2d57ef34442a2ffbe96a901e6935112367e4f496`（含远端原始换行）。本地同步镜像正文、元数据时间和 mtime 已对齐。
- 远端缺少设备编号的烟测按预期拒绝，没有创建线上验收任务；既有任务数据保持原样。
- 全量 UI 检查在既有 `fault-assignment.test.mjs` 夹具缺少 `getUser` 时停止；额外设备地图检查的旧源码断言与当前实现不一致。相关文件没有本次修改。
- 内存不足，未启动完整小程序构建和视觉回归，未验证真机。SFC 编译与离线业务测试不能替代这些验收。
- CLI 同步状态受当前 Windows 用户凭据解密限制；本次使用已认证 MCP 完整源码 SHA-256 与本地元数据等价核对，目标接口未推送、远端差异、冲突均为 0。
- 开工分支为 `master`，上游 `origin/master`。远端拉取成功后，发现任务之前已有 69 笔未推送提交，新增对象约 63.5 MiB，超过 50 MiB 推送检查阈值；本次不一并推送这些历史提交。全部历史待推送提交和当前索引的保护路径检查均为 0。
