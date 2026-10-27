# 历史安装包原生状态回归

使用已有 `../NativePublicResourceRegression/run.ps1 -FixtureDirectory <本目录>`。该入口编译真实 Core 源码，外部对象存储、HTTP、锁和 Redis 由离线夹具替换，不连接生产、不读取凭据。

本夹具覆盖 archive 主库签名/CAS、索引恢复、显式暂停/恢复、公开授权账本、逐段匿名校验恢复、目标变化、残余匿名授权和租约丢失。精确主库历史行到完整 manifest 的校验由 `Common/HistoricalApplicationAssetTests.cs` 覆盖；这里不将 fake I/O 当作真实跨库/网络端到端验收。共享大文件分段原子的完整 SHA、未知结果和668 MB恢复由其独立实际字节夹具负责。

生产验收须另取真实 Ready 回执、精确历史 HTTP302、NAS HEAD/单字节 Range及消费端下载，并独立比较完整日账单。
