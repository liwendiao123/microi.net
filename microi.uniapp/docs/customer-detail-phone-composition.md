# 客户详情人员电话组合

配置入口：PC 后台【模块引擎 → 客户管理 → 跨端视图 → 模块展示设计器 → 移动端详情】。

当前客户管理模块 `af4ee06b-0226-4472-bb43-c9c058225606` 的 `ViewSchema.MobileDetail.PhoneBindings` 配置：

| 人员字段 | 电话字段 |
| --- | --- |
| `ZhuanshuKF` | `ZhuanshuKFDH` |
| `ShouhouRY` | `ShouhouRYDH` |
| `ZhuanxiangYSR` | `ZhuanxiangYSRDH` |
| `AnzhuangLXR` | `AnzhuangLXRDH` |

2026-11-06 通过 `microi_xjy` MCP 在 `https://api.jifulii.com`、`OsClient=xjy` 写入并独立回读。四组均开启组合、显示号码、拨号图标及隐藏独立电话行。配置版本由 86 更新到 87；回读比对仅 `ViewSchema/ViewConfigVersion/UpdateTime` 发生变化，原 `Views`、`EnableViewSchema=0` 及全部其它模块字段保持一致。没有修改客户业务记录。

## 生效范围与回退

- 仅 `pages/business/detail` 消费当前模块显式配置。同组两个字段均可见且电话列实际返回时，才把电话放在人员值右侧；长姓名自然换行。
- 原姓名控件和字段动作仍由原渲染器负责；空电话无拨号，脱敏/非法号码只展示，不额外查询原文。
- 缺失、隐藏、重复或交叉绑定回退原行；未配置模块、PC、列表、新增和编辑保持既有路径。
- 可逐组关闭【启用组合】恢复独立行。保存模块并刷新详情后，会清除旧组合缓存。
- PC 配置入口需要使用本次 PC 源码；小程序展示需要编译本次 UniApp 源码。菜单保存不等于客户端已发布。

## 验证入口

```powershell
cd microi.uniapp
npm.cmd run check:detail-contact-phone
node scripts/check-view-schema.mjs
node scripts/check-architecture.mjs
cd ../Microi.Client
node --test --test-concurrency=1 tests/mobile-detail-phone-config.spec.mjs tests/module-presentation-designer-sfc.spec.mjs tests/view-schema-runtime.spec.mjs tests/module-presentation-runtime.spec.mjs
```

回归覆盖实际详情分组计算、8 行合为 4 组、开关关闭恢复、空值、脱敏、隐藏/缺列、重复绑定、长姓名值保留及其它视图不变，共 53 项相关测试通过。详情页、新组件和 PC 设计器均做 Vue 脚本/模板/样式定向编译。

已复用现有开发编译器的增量结果，回读 `dist/dev/mp-weixin/pages/business/detail.json` 确认新组件注册，并核对页面 WXML/WXSS 包含组合渲染；新组件的 JS/JSON/WXML/WXSS 均存在且非空。本任务未启动或关闭共享编译进程，也未新增临时目录或测试服务。当前机器可用内存约 1.9GB，未运行全量 PC/小程序构建，也未进行真机拨号及运行截图验收；客户端尚未发布。
