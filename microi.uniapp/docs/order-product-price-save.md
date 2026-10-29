# 订单商品合作方式切换后的价格保存

## 原因与修复

`Diy_DingdanSP` 的 `Xianjia` 是页面上的设备原单价。切换合作方式时，租户报价逻辑已把租赁原单价更新为商品的 `ZulinXJ`；但通用原生保存只收集可编辑字段，报价提交钩子未返回只读的 `Xianjia`。后端部分更新因此补回旧买断基价，并据此计算优惠幅度：实际单价 5000 / 旧基价 11000 = 45.45%。

- `src/tenants/xjy/order-product-cooperation.mjs` 的 `prepare` 显式返回 `Xianjia`、`Yuanjia`，与已有滤芯原价及实际价格一起保存。
- 当前租户 `Diy_DingdanSP/SubmitBeforeServerV8` 在新增、切换合作方式或商品、缺少旧基价时，以同一事务读取商品对应基价。租赁读取 `ZulinXJ`，其它方式沿用 `Xianjia`；保留人工实际单价、原有订单归属/审批/续签校验。
- 没有切换计价依据的历史订单继续保留历史基价。没有批量重算或修改已有合同金额。
- 后端事件通过 MCP 保存并独立回读；代码版本 `v1.1.1`，保存时间 `2026-10-27 11:05:05`（北京时间），数据版本记录 `1.1.4`。本地事件正文、同步元数据和 mtime 已校准。

## 验证

以下命令在项目目录运行：

```sh
node --test scripts/test-order-product-pricing.mjs scripts/test-order-renewal-form.mjs tests/order-product-price-save.test.cjs
node scripts/check-xjy-order-product-cooperation.mjs
node scripts/check-architecture.mjs
```

服务端回归直接读取工作区当前租户同步的完整事件源码；缺少该源码时会失败，不使用内置旧副本。新增断言先在旧代码上复现 4 个失败，再验证修复通过。计价、续签和服务端事件共 54 项通过，涵盖租赁 5000/100%、切回买断、人工议价、历史基价、零值、读价失败、权限与审批拒绝、删除及仅服务续签。

微信小程序编译通过；未上传或提审小程序。此服务端修复对旧客户端切换合作方式的保存路径直接生效，不依赖新包。

完整 `check:ui` 在既有 `scripts/test-business-menu-isolation.mjs` 中因历史 Git 对象 `44096d7a1` 不存在而失败，未修改或跳过该断言。没有真机截图验收。

## 线上验收边界

MCP 管理员没有商家归属，因此不能通过受控草稿流程录入商品验收数据；未更改身份、权限或商家绑定。唯一创建的空验收草稿已通过原有 Cancel 接口关闭，随后 Get 返回“订单草稿已结束”，没有新增正式合同或商品。

只读核对的商品配置为买断 11000、租赁 5000。当前数据库未找到该商品“租赁 + 原单价11000”的有效记录；截图对应的既有记录需订单编号定位，尚未作历史数据修正。完整的线上业务保存与真机回读尚待该记录或具有商家归属的验收会话。

本次是租户业务修复：无需变更官方应用商城、通用文档、Skills 或 MCP 协议。CLI/Skills/MCP 当前为 6.1.7；后台更新器返回 recent-completed，本次 npm 官方查询因环境网络权限 EACCES 未完成，未宣称重新验证了最新版本。
