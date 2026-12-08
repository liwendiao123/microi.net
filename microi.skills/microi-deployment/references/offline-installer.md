# 完全断网的一键安装

## 入口与范围

平台安装器源码位于 `数据库、案例、文档、资料/`：

- `microi-offline-prepare.sh` 调用 `offline/prepare.py`，在联网机器用 Python 3.11+
  标准库制作 Linux x86_64 核心 ZIP，不要求制包机安装 Docker。
- `install-microi-offline.sh` 验证清单、准备 Docker、导入并核对镜像，再执行同包的
  `install-microi.sh`；禁止再维护一份独立、落后于在线安装器的业务编排。
- ZIP 带 shell 自解压前导、静态 BusyBox 和独立 musl 工具运行时；root 使用
  `sha256sum -c microi-offline-linux-x86_64.zip.sha256 && sh microi-offline-linux-x86_64.zip`。
  目标机无需预装 Docker、Compose、unzip、Python、curl 或 OpenSSL。

Linux 内核、systemd、cgroup 控制器、CPU 指令与必要内核模块不是用户态包可以补齐的
依赖。当前核心包要求 x86_64、内核 4.18+、systemd 与 CPU AVX；CentOS 7 旧内核应
早期拒绝，不能沿用在线脚本的发行版清单冒充所有版本通过。发行时记录实际 Ubuntu、
CentOS 等版本的断网安装结果；WSL/chroot 工具验证不等于完整服务器验收。

核心镜像从冻结的在线脚本提取：MySQL 5.7、Redis、MongoDB、MinIO、MinIO mc、
MySQL 管理客户端、API/Web、Microi.Panel。在线脚本已停用的向量组件不恢复默认安装；
OCR 和翻译的模型必须另行离线交付并实测后才能启用，不能在断网环境启动下载任务。

核心ZIP继续复用同包在线安装器的完整资源预算：宿主余量、所有核心单项硬帽、MySQL/Redis/Mongo内部缓存与父池总帽一致，不维护离线特例。重新制包后才包含修复；修改源码不能证明既有下载ZIP已更新。旧安装只读审计并退出，保留客户限额和数据。

## 制品与宿主边界

1. 制包前盘点输出盘与 Docker VHD 所在宿主盘。Registry 清单、压缩层 digest 与解压后
   diff_id 逐个核对，导出到指定输出目录，不向容量不足的本机 Docker 拉取。
2. 固定脚本输入快照和镜像 config/digest；续做复用同一快照。明确采用新输入时使用
   `--refresh-inputs`，随后重新制作候选并验收，不能混搭并发发布中的面板版本。
3. ZIP64 支持由包内 Python 处理，路径、普通文件类型、去重清单、大小和 SHA-256 全部
   校验后才部署。工具运行时在 `/opt/microi-offline/runtime` 独立安装，不替换系统 libc
   或 Python；对应服务运行期间该目录是长期依赖，不能作为临时目录删除。
   宿主磁盘维护使用冻结安装器所固定的 .NET AOT 制品，制包时校验源码入口之间的摘要一致性，
   成品中包含 `runtime/microi-disk-guard-linux-x64`。运行时从已校验的包中安装这个可执行文件。
4. Docker classic store 的 `.Id` 是 config ID；Docker 29 containerd store 可能返回
   manifest digest。只接受清单中的这两种身份；legacy archive 导入产生新 manifest 时，
   用 `docker image save` 流式回读原 config 字节 SHA-256、架构和实际 RootFS diff_ids。
   不能只按 tag、架构或 Running 状态认定镜像相同。
5. 已有 Docker 只复用，不覆盖 daemon、数据或启动失败的服务；缺少 Compose 且目标
   插件路径不存在时可安装包内插件。离线 Compose 持久使用 `pull_policy: never`，
   安装入口同时禁止联网 pull/build、包管理器和外网 curl。镜像缺失或身份冲突失败关闭。
6. 新装入口发现已有吾码编排、面板或 Ops 即停止，保留数据。宿主锁防并发；工具运行时
   使用临时目录解压、成功后原子替换。成功/失败和可捕获信号均清理自有临时目录，
   硬中断残留须先按 PID/归属核验，不能删除活动任务锁或用户原 ZIP。

## 验收与公开下载

- 真实断网 VM 使用独占虚拟交换机、没有默认网关，记录内核/系统、预装工具与空 Docker
  状态。使用实际 ZIP 自解压并完成数据库导入、核心升级与 readiness、Web 登录和
  MinIO 公私桶操作、面板 HTTPS 健康；重启后复核持久化及服务自动启动。
- 离线入口 umask 077 下，MySQL 无秘密配置必须显式 0644，避免容器忽略大小写设置。
  面板登记继承本次 API/Web 仓库，宿主监测只读暴露 `/home`；运行目录由 systemd
  以 0700 创建并保留 inode，防止 Docker 重启时先创建 0755 导致严格校验失败。
- MySQL 使用 `--protocol=TCP --host=127.0.0.1` 执行就绪查询和后续 SQL，拒绝镜像
  初始化期间尚未开放 TCP 的临时 socket；不要用固定延时接受随机成功。
  CentOS sudo secure_path 缺少 /usr/local/bin 时由离线入口补齐，校验文本使用 LF。
- 单元回归覆盖损坏/缺失/越界归档、工具引导、镜像两种 ID 与重打包验证；保留既有端口、
  十项 API 配置白名单与先装面板保护的回归。测试自有 VM、目录、进程和临时产物须收尾。
- 官方 ZIP 通过已核验的 iTdos MCP v3 原始字节流上传，源码仓只存代码、下载 URL、大小、
  SHA-256 与验收回执。不得把 ZIP、镜像层、截图或测试 VHD 提交 Git。
- 当前 NAS 历史安装包原生协议上限是 2 GiB，先从 Capabilities 实测；小于上限的公开
  ZIP 可用 `PinHistoricalAsset` 精确选择已完成 V3 版本，等待原生复制和匿名校验 Ready。
  禁止直写 Ready、伪造下载流量、泄露 MinIO 密钥或绕过当前源/版本绑定。
- 官网下载使用受管 `mci-file-resource-archive-download` 的精确 SourceTenant/AppKey/
  VersionId/AssetPath 入口，NAS 未就绪或健康失败时回到同版本 CDN。分别验证上传、
  NAS 原始字节/Range/MIME、入口选址与回退；不要用桶 Probe 或云上传成功替代复制验收。
