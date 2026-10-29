# 公开大文件续传的原生回归

5–64 MiB 的既有通用公开对象使用同一原生分片完成协议，包括仅有一个 8 MiB 捕获块的对象。6,963,310 字节回归执行真实 Prepare、签名状态恢复、NAS 分片完成、匿名 SHA/CORS/Range/健康验证及撤销清理，不重新打开 OSS 正文，也不走不透明整文件上传。

合入完整候选后，在仓库根运行：

```powershell
./Microi.Server/Microi.Tests/NativeLargeAssetTransferRegression/run-core.ps1
./Microi.Server/Microi.Tests/NativeLargeAssetTransferRegression/run-provider.ps1 -CoreAssemblyPath ./Microi.Server/Microi.Core/bin/Release/netstandard2.1/Microi.Core.dll
```

第一条编译真实 Core 源码与本目录 fixture，替换数据库、Redis、锁与网络为受控实现。第二条编译真实 HDFS 源码并引用已构建的 Core / Microi.net / Dos DLL，用固定无凭据测试域名的 HttpMessageHandler 验证真实 MinIO 请求方法；没有生产连接或 Full 发布。每轮独占 `.tmp`，回执包含输入 SHA、退出码、输入未变检查与日志。provider 也接受 `-OverlayRoot`、`-NetAssemblyPath` 和 `-OutputDirectory`，不得以此覆盖正式发布候选。

断言覆盖原始 SHA-256 的中途持久化与标准实现等价、278,657,806 与 668,734,276 字节对象在未知 PUT / part Copy / completion / range 后续作、已有完整 NAS 对象零 OSS 正文读取、元数据修复后完整 SHA 重验。现有应用的实际复制函数与 Prepare 使用的真实失败处理函数，覆盖普通非取消网络失败先撤公开授权、保留已确认私有块、主库签名回读后续传；Disable / 明确 ACL 失效则清理精确自有块，DELETE 结果未知后由 pending 门禁继续。

匿名验收测试覆盖逐段检查点、ETag 变化重验、错误 MIME / 同大小坏字节拒绝和租约丢失取消正在读取的响应。Prepare 中的数据库 SourceSnapshot 与完整调度宿主未在此夹具做线上集成；这些仍由部署后当前版本/源绑定/公开 ACL、定时任务、精确 URL、Range、真实费用分别验收。计数包含逐块不变量，不能把断言数等同独立业务场景数。

共享传输协议当前上限 2 GiB；当前应用超过上限保留既有整文件流式路径，不能声称其可分段恢复。通用资源 64 MiB / 256 MiB 限额保持。最后一个尚未形成持久块回执的请求可能重读；已有持久且核验通过的块不会盲目重拉 OSS。真实 NAS 的协议兼容、吞吐和成本不由受控 wire 测试证明。

普通公开大文件候选补充 `GenericCaptureTests.cs.fixture`，由既有 `run-core.ps1` 自动发现并与真实 Core 一同编译；RuntimeTests 的入口执行原预知 SHA 回归后执行新捕获、实际 Prepare/CAS/取消恢复和 GLB 头部检查。外部 SDK、主库和 HTTP 使用确定性 fake；不能代替真实 NAS、浏览器或账单验收。本增量编制时未运行 C# 构建/回归；须在唯一发布人批准后的合成源码（877 + unified54 + 本增量及并行语义合并）运行，不能以单独 877 作为完整 SourceRoot。
