# 部署矩阵与验收

## 中文官网路由

| 文档 | 主要用途 |
|---|---|
| `microi.doc/docs/doc/getting-started/docker-run.md` | Docker、Compose、离线包、依赖编排 |
| `microi.doc/docs/doc/getting-started/win-install-microi.md` | Windows/IIS 安装 |
| `microi.doc/docs/doc/getting-started/local-run.md` | 后端/前端源码运行、测试与构建 |
| `microi.doc/docs/doc/getting-started/start-use.md` | 部署后创建表、表单、菜单的首条业务链路 |

英文目录由中文生成，不作为本轮人工单独维护源。

## 服务依赖

| 依赖 | 作用 | 生产要求 |
|---|---|---|
| API/Worker | 后端、V8、任务与接口 | 至少双节点关键场景验证 |
| Web/Nginx/IIS | 前端与反向代理 | HTTPS、上传体积、超时、静态缓存 |
| MySQL/兼容业务库 | 平台与业务数据 | 备份、字符集、连接池、慢查询 |
| Redis | 会话、缓存、租约、进度 | 持久化/高可用、按租户 Key |
| MongoDB | 日志等文档数据 | 持久卷、容量与重放验收 |
| MinIO/HDFS | 上传和应用资源 | 公私桶、持久卷、备份、CORS |

可选依赖如翻译服务、Ollama、Qdrant 只在相应能力启用时部署，不把演示编排无条件
带入生产。

视觉引擎使用一个独立编排，默认运行 `vision/media` 两个容器；`behavior` 通过同名
profile 显式选装，默认不下载 Qwen、不启动 Ollama。复用吾码API、Web和数据库。
服务器准备工具为 `Microi.Server/tools/vision-deployment/deploy.py`，详细操作原位维护在
`docker-run.html#vision-engine-compose`。CPU/CUDA分别锁定已发布镜像digest；模型下载
校验大小/SHA，配置私有挂载，手机走平台HTTPS中继。行为模型默认不启用，独立准确率
验收与基础部署就绪分别记录。Ollama设置 `OLLAMA_NOPRUNE=true`，模型导入期间临时RW，
结束恢复RO；备份整个模型目录及注册清单。更多模型/许可边界读取 `vision-engine`。
官网各组件的独立Compose必须完整保留，按用户要求将代码默认折叠，栏目标题保留在页面大纲中；
不能因简化一键入口而删除；恢复时查询Gitee历史，
保留参数与注释，同时修正固定密码、租户配置和网络边界。群晖等未配置共享资源组的宿主默认
不启用cgroup_parent。视觉NAS辅助脚本位于官网public/downloads/vision，使用容器内Python，
无Docker socket、拒绝覆盖既有目录；完整YAML和准备步骤须同时提供，不能只给下载器链接。

## 配置归类

| 配置 | 原则 |
|---|---|
| 数据库连接 | 密钥管理/环境注入，不入库明文示例 |
| Redis/Mongo/对象存储 | 全节点一致、网络可达、租户隔离 |
| AuthSecret/JWT | 集群一致；变更会影响已有登录态 |
| ApiBase/FileServer | 与反向代理外部地址一致 |
| 上传上限 | API、代理、租户配置三层一致 |
| 日志 spool | 每节点持久卷；Mongo 恢复后幂等重放 |
| 容器内存 | 多服务共机时给每容器合理 limit |

## Docker/Compose

### 安装器的 API 容器 DNS 验收

MySQL 已还原、临时客户端权限检查通过，但 API 报 `DatabaseHostInvalid` /
`The host name or IP address is invalid` 时，不能归因为密码错误或重复导库。
先从实际 API 容器验证解析，临时客户端与 API 的网络命名空间不是同一份证据。
一键安装及 `--repair-app` 共用实际容器解析门禁；失败才对安装器管理的数据库、
Redis、MongoDB 按 Docker 实时回读的 `microi` IPv4 写 `extra_hosts` 兜底，
校验及备份编排后仅重建 API，并回读解析结果，失败恢复原编排。
外部数据库连接不参与地址固定，不改 Docker daemon、全局 DNS、防火墙或数据卷。
缺少解析工具不能视为 DNS 故障；缺少共享网络、非法地址、配置并发变化均失败关闭。
依赖重建导致 IP 变化后需重新运行修复刷新映射；解析通过不代替 HTTP、登录和业务验收。

### 部署与升级检查

恢复库在 API/Worker 启动前必须暂停业务任务与 Quartz 触发器并强回读。MySQL 5.7 的无表 `SELECT` 带 `WHERE` 时显式使用 `FROM DUAL`，兼容 8.0 和空任务表；校验命令非零退出、无标记或仅错误文本包含标记时均停止，区分 SQL 执行失败与状态不一致。中断的新安装先备份编排和数据库，保留原数据目录后恢复，不通过跳过任务暂停门禁续装。

小规格宿主部署翻译与 OCR 时必须实际执行推理并同时检查 SSH/API 响应、线程数和可用内存。LibreTranslate 1.9.6 的容器入口使用 `LT_THREADS` 作为 Gunicorn worker 数，`LT_WORKERS` 不生效；使用 `LT_THREADS=1`、`ARGOS_INTER_THREADS=1`、`ARGOS_INTRA_THREADS=1` 并约束 OMP/OpenBLAS/MKL/NumExpr 原生线程。OCR 同样约束原生数学库线程。容器 Running、模型列表和健康 GET 不能代替首次真实推理验收；这些是附加服务配置，不进入吾码 API 十项启动环境变量。

一键新装从实际 MemTotal 规划整套预算：宿主预留 max(12.5%, 低于8GiB为1GiB/其余2GiB)，
其余为受管父池；API/主数据库/Redis/MongoDB/MinIO/Web 与获准模型均有单项内存硬帽并进入同一父池。
核心各帽之和超过父池时先失败；父池CPU合计为逻辑核95%，RAM+Swap帽等于RAM帽。
Redis maxmemory至多自身帽一半，Mongo显式WT cache；MySQL pool约自身帽40%，查询预留约25%，
其余扣固定开销后估计连接容量。外部数据库/MinIO、Panel和其它客户进程必须另计，不得重复预算。

新建managed MySQL的白名单OsClientDbConn按服务端连接数分配客户端池：先预留max(4,ceil(max_connections/5))，
其余按业务/Quartz两池均分且每池至多100、Min Pool Size=0。主租户相同参数读写共池，
Quartz默认寿命120秒、ORM300秒会形成独立池；多个节点/独立读库不在单API默认范围内，须重新合计。
公式不放大server max_connections，不重写external或repair旧客户连接串，也不证明重SQL并发峰值通过。

OCR默认2048MiB、翻译1024MiB，各0.75CPU/单线程；翻译初始化临时容器同样有帽。
完整核心与已选模型总帽须放得下，物理≥7680MiB且可用≥max(2048MiB,已选模型预算)才启动。
默认16GiB全同机通常跳过两个模型，不能通过压低热峰所需帽宣称全套正常。
启动后回读父级、每容器内存与含Swap帽；配置解析通过不代表运行可用。

已有安装先只读审计并退出，不能为了新默认预算自动停模型、重建容器或覆盖客户自定义。
`bash install-microi.sh --resource-audit`读取本机物理内存、可用内存和 Swap 总量，
以及当前 Docker Engine 所有容器的名称、运行状态、Memory/MemorySwap/CgroupParent/OOMKilled，
覆盖自定义命名、停止容器和同机服务。该命令不会读取环境变量或秘密。
Memory=0 表示没有容器内存硬帽。CgroupParent 为空时应回读实际 cgroup。
OOMKilled 只代表当前保留的容器状态。需备份、观察真实峰值并在维护窗口调整旧编排。
新装容量降级时唯一活动主租户在完整升级完成后设OcrEnabled=0、TranslateProvider=None，保留URL/Key，
写后回读成功才刷新API。物理不足时不得进行OCR/翻译推理验收；小规格新建MySQL pool仍至多384MiB。
应急2GiB Swap仅在既有文件、文件系统、磁盘与备份保护条件满足时准备，不计模型准入，也不扩大父池。


执行前：

1. 固定目标目录和 compose 文件，解析所有 volume 的绝对宿主路径。
2. 校验镜像 tag/digest、端口、网络、重启策略、healthcheck 和 secrets。
3. 备份数据库、对象存储与配置，并验证备份可读。
4. `docker compose config` 只作静态校验，不代表服务可运行。

发布时一次只替换部分 API 节点；readiness 正常后再替换下一节点。数据库和对象存储
卷不随应用容器重建删除。Watchtower/自动更新若启用，必须保证 AuthSecret、配置卷和
健康检查不因容器替换漂移。

离线安装包要包含精确镜像、校验和、compose、配置模板和安装说明；目标机导入后复核
镜像 digest，不能只看文件解压成功。

### 本地媒体池的后台并发配置

后端9.1.10与AI助手v9.0.8配套提供固定Managed
`platform-local-media-limits`，用于主租户真实平台管理员读取、预演并确认保存图片/视频各0–2
的并发上限。该窄入口不创建媒体池、不编辑worker/端点/测量、不自动启用V2，不能代替完整容量验收。
先完成全部API与应用包升级及旧任务排空，再通过实际MCP的Inspect/Plan/Save配置完整已批准媒体池；
页面只调整已存在池的两个数字。保存绑定本次Revision，超时只读回查，不重发。
多API节点须分别核验运行回读；`RuntimeVerified`只覆盖当前节点。
部署和测试不能把配置上限称为已证明的实际2+2容量，也不能停止或重复投递原媒体任务。

## Windows/IIS

至少核对：

- .NET Hosting Bundle 与应用目标框架匹配；
- Application Pool 使用无托管代码并具备目录权限；
- API 和 Web 站点绑定、HTTPS、反向代理与 WebSocket 配置；
- 应用数据、上传、日志和 spool 目录不放临时发布目录；
- Windows 服务/计划任务不会与 IIS 节点重复执行同一后台任务；
- MySQL、Redis、MongoDB、MinIO 服务开机启动和恢复策略。

IIS 进程启动不代表 API 可用，仍要检查 readiness 和真实登录路径。

## 本地源码运行

macOS 的一键发布探针通过 `run_with_timeout` 使用 GNU `timeout`、`gtimeout` 或仓库 Node 工具 `Microi.Server/tools/run-with-timeout.mjs`。缺少 GNU 命令不能据此判定 Docker 不健康；超时工具只停止自身创建的探针进程。官网专用选项 6 不发布 DLL/NuGet，后端发布的加密门禁保持有效。

Obfuscar 路径转换只适用于 Git Bash/MSYS/Cygwin。macOS/Linux 的 `/Users`、`/usr` 等绝对路径直接传给工具；Windows 优先 `cygpath`，无该命令时只转换完整盘符根路径。修复后使用隔离副本验证五个 DLL 和指纹，再重新执行一键脚本的 PlatformRelease 与最终加密产物冒烟。

在线 AI MCP 的生产依赖和命令复制为完整、自足的运行快照，生产命令链接解析为真实文件，保留执行权限；损坏、越界及目录循环链接提前拒绝。临时构建目录清理后命令必须仍能运行，旧依赖不得残留；不放宽原制品门禁。

前端构建的 macOS 可用内存按有界 `vm_stat` 的真实页大小计算空闲页加可回收文件页，不叠加匿名非活动、压缩或预读页。解析失败和探针超时回退原生空闲量；Windows/Linux 保持原统计方式。吾码PC默认现代构建保持6144MiB堆，以5632MiB进程树预算加max(1GiB,物理内存3%)准入，32GiB约6.5GiB、64GiB约7.42GiB；97%暂停、95%以内连续五秒恢复。低于8GiB宿主至少保留1.5GiB余量，宿主限堆/自定义堆及未知阶段回退到堆加有界原生开销；串行压缩/legacy仍为1536/2048MiB堆、768MiB原生下限，32GiB启动目标约3.25/3.75GiB。各阶段分别计算，不跳过保护，不结束共享服务。

后端：

- 使用当前仓库规定的 .NET SDK；
- 公开源码打开 `Microi.Server/Microi.net.sln`，五个闭源库使用同版本 NuGet；创建人完整源码才使用 `Microi.Anderson.sln`。目标 `net10.0` 需要 Visual Studio 2026 18.0 起及与 SDK 功能带匹配的 IDE，不能把 VS 2022 加装 SDK 视为受支持配置。
- 排查 `NU1105` / `NETSDK1004` 时，分别检查项目文件是否公开交付、是否完整列入方案、是否被卸载以及还原是否成功。CLI 递归 restore 通过不能证明 VS 方案项目图完整；公开闭包回归还必须检查全部传递依赖及 Debug/Release 配置，包含 `ReferenceOutputAssembly=false` 的独立进程夹具。
- 修复方案后在不含闭源源码的隔离公开候选中还原、构建；可用 `dotnet restore Microi.Server/Microi.net.sln -p:RestoreRecursive=false` 验证方案列出的全部项目均获得还原资产，再执行 `dotnet build Microi.Server/Microi.net.sln -c Debug --no-restore`。该命令行证据不等于真实 Visual Studio 界面验收，不删除引用或关闭功能来掩盖错误。
- 配置开发专用数据库/Redis/Mongo/对象存储；
- 先跑定向测试，再按资源允许程度执行更大构建；
- 不让本地调试连接生产写库。

前端：

- 使用仓库规定的 Node/npm/pnpm 版本；
- 复用已有 Vite 服务，不重复启动；
- `src/config.json` 的 `ApiBaseDev` 是默认值；本地 URL 可在 `#` 前用
  `?OsClient=...&ApiBase=...` 以最高优先级覆盖 ApiBase 与租户；
- 多组 `ApiBase + OsClient` 并行时按组创建独立浏览器 Profile/进程或 Playwright context，不能在
  同一同源 context 的多个 Page 中混测；
- 人工第二组至少使用无痕窗口，但多个 Chrome 无痕窗口可能共享临时会话，不能承担多组强隔离；
- 从线上页面读取 `window.__MICROI_RUNTIME_ENDPOINT__`；旧版无该对象时按 URL、window 全局、
  同源状态、域名解析/成功请求逐级确认，禁止猜测；
- 本地页面成功不替代宿主 Token、OsClient、菜单权限和生产构建验收。

## 最小上线验收

- API liveness 200，readiness 200；依赖降级能在 readiness/日志中体现。
- Web 首屏、登录、退出、Token 刷新正常。
- 管理员与普通角色各验证一个菜单和数据权限。
- FormEngine 新增/编辑/查询，ApiEngine 调用正常。
- 公有/私有文件各上传、预览/下载一次，Range/HEAD 按需验证。
- Redis/Mongo/对象存储短暂不可用后可恢复，无永久死锁或静默丢失。
- 双节点同时触发同一 Job/消息，业务副作用仅一次。
- 发布中终止一个节点，其余节点继续服务；恢复节点不重复初始化。
- 回滚步骤和恢复点已实际验证或明确标记未验证。
