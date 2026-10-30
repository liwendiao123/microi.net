# 原生公开资源复制与分流回归

从仓库根目录执行：

```powershell
pwsh -File Microi.Server/Microi.Tests/NativePublicResourceRegression/run.ps1
```

脚本编译当前 `Microi.Core` 真实源码与回归桥接，执行复制、权限撤销、恢复、分流、任务及持久化行为断言。Redis、对象存储、分布式锁和 HTTP 使用隔离的测试替身；不读取租户连接或生产凭据、不访问生产数据库、不复制线上文件。测试正文使用 `.cs.fixture` 后缀，避免被主测试项目重复编译。

每次运行在仓库 `.tmp/native-public-resource-regression/<唯一编号>/` 保存源码/测试 SHA、编译日志、运行日志、公开路由样例及 `receipt.json`。只有编译和运行退出码均为 0，且执行前后源文件未变，才记录成功；临时失败与旧回执不能替代当前候选验证。

审查隔离补丁时可传 `-OverlayRoot <目录>`。该目录必须包含 `Microi.Server/Microi.Core`，同相对路径覆盖当前源码，新增文件自动纳入；回执记录实际逐文件 SHA。正式验证默认不传 OverlayRoot，针对已合并候选运行。此专项回执不能替代平台正式发布、线上复制、消费者访问或完整日费用验收。

`HistoricalObjectTests.cs.fixture` 覆盖公开 JSON 的自动达标/人工历史纳入、精确源绑定与版本复核、完整复制及 raw SHA/大小路由证明、低流量/Redis丢失/内容更新、暂停与私有撤权、重复调用、64 MiB/独立JS/任意URL拒绝以及租约丢失/取消。人工纳入测试不伪造24小时指标；自动资格单独由测试源验证。测试替身只替换外部IO，运行实际 Core 状态机。
