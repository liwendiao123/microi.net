# 吾码宿主磁盘维护协议 1

独立 Linux root 服务 `microi-disk-guard.service`，控制 socket 固定为
`/run/microi-disk-guard/control.sock`。无需业务 API、数据库或服务器面板保持在线。
状态、策略、闲置基线、任务保护与回执持久化在 `/var/lib/microi-disk-guard`。

新安装默认开启：15 分钟监测、北京时间 03:00 常规清理，空间/inode 85% 预警、90% 暂停新下载，
可用空间另保留 5 GiB；镜像连续闲置满 7 天，保护当前与两个不同历史版本、已验证回滚版本及活动任务。
首次登记保守保留存量历史候选，未知验证状态不冒充业务健康。策略关闭只关闭自动删除，监测继续。

仅 root 明确登记的 API/Web 仓库参与候选；`data` 登记只监测其真实数据盘，不回收数据库镜像。
所有容器（包括停止容器）引用、共享/多标签镜像、未知来源镜像与维护任务保护均保留。
实现没有卷删除、容器删除、全局 prune、构建缓存删除或 Docker 日志截断动作。
删除使用同一 Unix 连接复核 Engine ID、所有容器引用、精确镜像标签/摘要，再非强制删除与回读。

安装与升级使用 `sudo bash install-microi.sh --disk-guard-install`。服务使用 .NET Native AOT 自包含可执行文件，沿用原控制 socket、SQLite 账本、回滚记录和维护保护。目标机无需安装 Python 或 .NET。旧版安装记录与旧发行文件保留，用于切换失败时恢复原服务。

发行目录按 SHA-256 保存在 `/opt/microi-disk-guard/releases`，服务单元保持 systemd 219 兼容的写入边界。安装时保留原有启停和开机启用状态。原服务正在执行维护时，升级停止并保留原任务。

从 `HostDiskGuard` 目录使用 `docker buildx build --platform linux/amd64 --output type=local,dest=bin/host-release/linux-x64 .` 编译，ARM64 对应 `linux/arm64` 和 `bin/host-release/linux-arm64`。发布前核对 ELF 静态链接及 Linux 控制通道测试，随后为安装器更新 `native-release.json` 中的不可变下载地址和 SHA-256。

宿主 CLI：

```bash
/opt/microi-disk-guard/current/microi-disk-guard status
/opt/microi-disk-guard/current/microi-disk-guard preview
/opt/microi-disk-guard/current/microi-disk-guard enroll --name microi-install-api --role api
/opt/microi-disk-guard/current/microi-disk-guard enroll --name microi-install-client --role web
```

本机 `guarded --operation 唯一任务号 --images '镜像引用JSON数组' --required-bytes 字节数 -- 命令 参数`
在同一宿主锁内先校验空间并登记保护，再执行明确的本机维护命令。该命令入口不由 HTTP 暴露。
失败任务的镜像保护不自动超时删除；处理原任务后才完成保护，避免把恢复现场当成闲置镜像。

预估镜像大小与实际回收字节分别记录；空间腾出不表示数据库或文件系统已恢复正常。
保护仍占满磁盘、业务数据增长或文件系统故障时，保留服务现场、暂停新增下载并提示扩容/排查。
