# PC 售后任务验收交付记录

目标租户：`microi_xjy / https://api.jifulii.com / xjy / Product / Internal`。
模块：售后任务 `aab7df97-4009-4d9f-89f7-ed30e5eba3fb`。

## 已交付行为

- 普通任务通过验收仅需确认，复用 `shouhou_yanshou` 和统一后端权限、状态校验；不显示或收集不通过意见。
- 收款商家验收继续单独填写到账日期，日期与验收状态在同一事务保存。
- 商家或客户验收不通过弹出一个意见字段，必填具体问题及返工要求；空白和超过 500 字禁止提交。
- 通过/退回成功后从服务器重新读取详情。保存失败保留当前页面及输入，不提示成功。
- 任务详情只读展示已保存的不通过意见。任务退回待服务、重新提交或随后通过时，只要意见非空就继续显示；空意见不展示。
- 退回弹窗独立清空本次输入，取消不会修改原任务意见。商家与客户意见分别保存到原有 `ShangjiaYSYJ`、`KehuYSYJ` 字段。
- 列表验收和驳回复用同一动作源码，保持各按钮原有稳定 ID、显隐、角色权限及其它配置。

## 源码与线上回执

可维护按钮源码：`src/tenants/xjy/form-config/after-sales-acceptance.mjs`。
表单进入事件源码：`src/tenants/xjy/form-config/after-sales-in-form.js`。
本地 V8 镜像位于工作区 `Microi-V8-Engine` 对应租户目录，按项目规则保持忽略，不强制加入公开仓。

- 模块保存后独立回读：仅 `MoreBtns`、`FormBtns` 发生变化，更新于 2026-11-10 14:56:02（北京时间）。
- `Diy_ShouhouDD/InFormV8`：v1.1.3，更新于 2026-11-10 14:56:19（北京时间）。
- 数据版本：`mic_data_version` Id `01M723WJKJFPTZG2N63XCCMQHE`，版本 `1.2.6`，备注“前端表单进入V8事件代码变更”。
- 74 个模块脚本正文与线上逐一核对一致；进入表单事件正文与回读一致，同步基线及文件时间已校准。

## 验证与边界

运行 `node --test tests/pc-task-acceptance.test.mjs tests/payment-acceptance.test.mjs tests/after-sales-support.test.mjs tests/return-visit-followup.test.mjs`，65 项通过。
测试执行实际按钮、进入表单脚本和验收引擎的内存夹具，覆盖确认/取消、商家/客户分支、空白/超长意见、权限/网络失败、真实验收代码保存意见后重新展示，以及收款、回访兼容。

线上通过 MCP 保存和独立回读完成，未对真实业务任务执行验收/退回来制造测试数据。浏览器访问宿主不可用，未完成实际页面点击和截图验收；离线测试不能代替该项。
本次不修改统一验收后端、不新增字段、不删除按钮、不调整角色权限、不部署客户容器。
