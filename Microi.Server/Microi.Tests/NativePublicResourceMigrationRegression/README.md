# 公开热点升级迁移回归

合并候选后，从仓库根运行唯一针对入口：

```powershell
pwsh -File Microi.Server/Microi.Tests/NativePublicResourceRegression/run.ps1 -FixtureDirectory Microi.Server/Microi.Tests/NativePublicResourceMigrationRegression -LanguageVersion latest
```

此入口编译真实 Core 源码，调用真实 Queue、Prepare、SourceSnapshot、路由、签名持久化及升级迁移路径；真实 Dos.ORM 命令由进程内 DbProvider 接收，以验证主库、参数化、CAS 与 5 秒命令期限。Redis、分布式锁、OSS/MinIO 和匿名 HTTP 使用受控替身，不读取租户凭据或连接生产。仅执行本目录迁移测试，不执行旁边旧的 92 项全套，也不启动 Full、发布或下载线上对象。

无源绑定的旧 Ready 不自动获得当前来源授权；显式重申完整同清单后保留旧 NAS 副本，已有绑定不一致必须新运行。另覆盖 Disabled/handoff 原样迁移、Redis 丢失、来源观察起点及新控制键实际数据库访问。测试退出码与逐源 SHA 回执保存在既有 runner 的独占 `.tmp/native-public-resource-regression` 子目录。
