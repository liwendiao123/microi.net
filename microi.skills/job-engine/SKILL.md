---
name: job-engine
description: Microi 定时任务与可靠后台任务规范。用于配置 Microi.Job、Quartz 和接口引擎任务，设计多节点租约、幂等、重试、停机排空、恢复、进度与验收。
---

> **Microi吾码基础规范（强制）：** 任何 AI 模型与宿主每次新建或接续吾码任务，先完整读取 `../workspace-conventions/SKILL.md`，必须执行版本播报、`@microi.net/cli` 后台自动升级、Skills/MCP 同步和进度播报。安装与诊断读取 `../microi-codex-installer/SKILL.md`；更新失败延后重试，不阻断当前工作。

# Microi Job 定时与后台任务

## 何时使用

- 周期扫描、补偿、归档：`Microi.Job`
- 用户触发的长耗时安装/导入/同步：菜单后台任务
- 可靠跨服务异步：MQ + outbox/inbox
- 请求内等待外部结果：`await`，不要创建后台线程

禁止用后端 `setTimeout`、`Task.Run`、`static bool` 或本机定时器承载可靠业务。

## 持续模拟不使用秒级任务冒充

需要50ms规则步长的持续模拟应使用已安装的通用受信后台宿主，规则留应用包、业务事务留接口引擎。`NextDelaySeconds:1` 或每秒Quartz任务只能扫描租约、恢复检查点与补偿；HasMore分片不等于20Hz实时tick。后台恢复必须拥有服务端可信作用域并重读主库，不可伪造成员DiyToken或复用已过期pump scope。无法证明实际后台连续推进时，只能报告请求触发/秒级补偿，不得声称已经提供持续权威模拟。

## 平台对象

Quartz 管理能力包含查询、添加、更新、暂停、恢复、删除任务。V8 中的 `V8.Method.ManageScheduleJob` 用于能力发现、任务查询和受控管理，必须绑定当前租户的管理员身份。任务配置、接口引擎代码和执行日志属于控制面，只允许 `Level >= 9999` 维护；业务用户只能触发明确授权的后台动作。

任务通常调用稳定的 `ApiEngineKey`。接口引擎返回 `Code=1` 只表示本次执行成功，不代表调度系统可忽略重试与幂等。

## SaaS 数据库定时备份

- 主租户超级管理员在【SaaS 引擎】→【数据库定时备份】选择当前环境的 MySQL 租户，启用并保存。新装模板默认暂停、无选中租户。升级保留已有计划，遇到失效租户时按已授权范围重新选择，禁止自动扩大为全库。用 `microi_list_database_backup_tenants` 核对目录。
- 【保存设置】通过 `SaveDatabaseBackupSettings` 同步 Quartz。点【刷新计划状态】，用 `microi_query_job_runtime` 的 `action=Diagnostics`、`jobName=microiDatabaseBackupScheduler` 核实实际触发器、状态、Cron 和 `NextTime`。元数据有计划但触发器缺失时核对范围后重新保存，同时检查 `DisableTaskScheduling`。Cron 按触发器时区执行，未指定时采用调度节点本地时区。`NextTime` 为北京时间，备份卡片为服务器时间。
- 只有手动记录时，按月查固定任务 `Logs`、`HistoryLogs`，再关联后台任务和 `mci_database_backup.TriggerType=Scheduled`。调度投递、后台执行、ZIP 成功是三个不同结果。保留策略清理过期文件，保留记录。`microi_run_database_backup` 仅用于已授权的手动备份。
- 库名和 `OsClient` 取自当次执行日志或 `CurrentDatabase`。同一物理库去重，租户名只关联相同运行类型及网络的当前目录。`SelectedOsClients` 仅代表计划选择，历史信息缺失或截断时保留已知部分。排查时用 `DBBK-` 编号关联记录，不回传连接串或私有下载地址。

## 多节点设计

### 同一时刻的触发器批量领取

- Quartz 同次最多领取 8 个到期触发器，提前触发窗口为 0 毫秒。常规注册和延迟初始化共用设置，单条与批量领取都使用持久任务库的共享触发器锁。
- MySQL 空闲轮询先从共享任务主库读取一条到期记录。只有确认没有到期记录时才跳过领取锁和租户设置读取。发现候选、超时或读失败时执行正常的持久化领取，连续有活时直接沿用批量领取。其它节点新建的到期任务仍在下一次轮询发现。验收比较空闲锁、活跃任务时效、完成数及多节点重复领取。
- 多租户的 CDN、提醒等分钟任务集中到期时，使用同一窗口对照 `microi_job_LOCKS` 锁查询、`COMMIT`、MySQL redo 刷盘、Redis 请求量及任务成功数。真实双节点回归覆盖旧版单条领取与新版批量领取同时运行、一个计划时刻只触发一次、之后的计划不会提前执行。
- 官方 CDN 固定分钟任务先从租户主库确认受管引擎正文及待办。确认空闲后，普通领取与错过触发的恢复均按该租户的精确 JobKey 和原周期触发器排除，最长复用 15 秒。待办、待核实及到期回收恢复原调度与业务租约。探测失败或正文不匹配则由原 Quartz 流程处理。通过同窗 SQL 和日志增量核对空轮次无领取、无租约写入、无执行日志；另验独立规则、手动触发、历史分组和共享库旧节点。
- 官方平台提醒分钟任务在 MySQL 的 Quartz 领取前检查受管正文及发布批次。子租户的收件箱只按本库匹配 `Users` 提醒。`Tenants` 从主租户读取，`Editions` 从官方源读取，所以只有数据库范围与有效 JSON 快照一致时，才排除子库中这两类存量记录。主租户、可能生效的本地提醒、归属或格式不明的记录及手动触发继续使用原调度。确认空闲仅排除同一租户的周期触发器，新发布批次在下次探测重新进入调度。验收同时核对触发器、有效提醒、执行日志及 MySQL 与 MongoDB 的同期写入。
- 验证空闲探测时应使用从作业目录与正文分别读取的两个 Quartz `JobKey` 实例。同名同组按值比较，异名或异组继续走原调度。滚动更新后分别回读 CDN、空闲提醒与有效提醒的 `PREV_FIRE_TIME`，以实际触发次数发现探测被整体跳过的回归。
- 批量领取保留任务执行线程池预算、租户停用检查及并发限制。MySQL 上常规周期接口任务的多个完成确认可共用一次触发器锁和提交，每条仍走 Quartz 原有收尾。数据库事务内校验当前节点的原执行记录，避免提交响应丢失后的迟到重试解锁新一轮执行。失败时各任务独立按原策略重试。验收分别比较领取、标记触发、完成三段的 SQL 与提交次数，验证已暂停任务、存量调度器和节点切换。

### 执行日志与只读诊断

- 新执行/失败/跳过记录使用 `ScheduleExecutionLog`，按租户和原发生月份合并，等待 MongoDB 确认写入 `sys_log_<tenant>/log_yyyyMM`。固定 `TargetType=ScheduledJob`、`TargetId=JobName`，`EventId` 幂等。MongoDB 确认失败才用同一事件号写当前租户的 `diy_schedule_job_log`，两者均失败不得改变业务结果。`AddSysLog` 仅代表异步入队，不能用作本能力的持久化确认。验收同时记录执行数、MongoDB 命令数、落库事件数及关系库回退数，故障租户不得拖住其他租户。
- 表单使用字段级 Tabs，分别放置“运行日志”和“历史日志”只读表格；仅显示的页签发起查询。历史 `diy_schedule_job_log` 保留，不自动删除、搬迁或清空。
- `platform-schedule-job` 的 `logs/historylogs` 要求任务名、月份，每页最多 100 条，按时间+Id 游标多取一条判断 `HasMore`，不计算多年数据总数。Mongo 索引为 `(TargetType,TargetId,CreateTime,EventId)`；历史表索引 `(JobName,CreateTime,Id)` 通过声明式应用包交付并现场回读。
- MongoDB 运行日志返回 `CreateTimeUtc`，页面按浏览器时区显示。`SearchMonth` 仍使用原存储月份。`BeforeLogTime` 含 UTC 标记与毫秒，客户端应原样发送 `BeforeLogTime` 和 `BeforeLogId`，不要从已显示的时间生成游标。关系库历史时间按原值显示。验收包含 `Asia/Shanghai`、`Asia/Ho_Chi_Minh`、同秒多条及跨日期翻页。
- 用 `microi_query_job_runtime` 或 `microi_run_engine` 的 `Action=diagnostics` 核验启动、待机、实际执行数、领取进展、设置读取失败、触发器与心跳。一个租户的设置读取超时只能关闭该租户，不能拖住其它租户；每租户最多一个在途读，不能按轮询叠加请求。
- 旧库缺少 `diy_table.FieldDescriptionMode` 时，核对字段列表冷读取的表元数据投影。读取字段列表只需要 `Id`、`Name` 和 `Description`。用缺列夹具覆盖普通读取与事务读取，升级后核对原租户的系统设置读取及下一次任务执行。显示属性由表单引擎应用安装，系统设置真实读取失败时继续拒绝领取该租户任务。
- `logs` 首屏优先读 MongoDB，查询失败时读取关系库。成功的空集合不回退。MongoDB 翻页中遇到存储中断，提示刷新并重新选择来源；关系库兜底后使用 `historylogs` 继续翻页。两个库都不可用时显示查询失败。后台系统日志队列仍需在持久卷验收恢复重放。
- 接口引擎任务在执行点记录业务 `Code`，定制 .NET Job 由 Quartz 监听器记录成功或失败；监听器不重复写接口引擎任务。执行日志最多序列化 16,384 字符、32 层 JSON，超限时以 `LogContentSuppressed` 保留省略原因，同时记录执行状态和耗时。读取 `Code` 不遍历业务回包。MongoDB 和关系库同时失败时，每节点每分钟最多一条控制台存储告警。

### 运行时间刷新与配置版本分离

- 实际执行完成后，由 Quartz 监听器更新 `LastTime/NextTime`。`LastTime` 取实际触发时间，手动执行保留正式触发器的下一次计划，跳过和否决不计作执行。列表切回时只读取当前页。存量字段仍是北京时间字符串，不能套用 MongoDB 日志的 UTC 解析。
- 同一租户的常规周期完成在 12 毫秒内最多合并 8 个任务的主库读取，匹配当前计划时复用执行上下文，快照缺失或变化才读回正式触发器。每个任务仅在变化时更新两列，匹配原时间、Cron、任务名、正常状态与未删除条件。陈旧写入影响 0 行时交给原分钟校对。写回不调用通用 `UptFormData`，用户保存配置继续走原表单事件与版本链路。
- 任务调度应用 v6.2.7 声明 `diy_schedule_job(JobName)` 普通索引 `ix_database_backup_job_name`。存量库升级后通过 MCP 回读物理索引，必要时用查询计划验证任务名查找的扫描范围。同名有效任务出现多行时不任选一条写回。
- 编辑 Cron 重建触发器后，Quartz 的 PreviousFireTime 可能为空；同步时不得因此清空数据库已有的 `LastTime`，新的 `NextTime` 仍应更新。验收需覆盖“已执行任务改到当天已过时间，下一次排到次日”的场景，并分别核对新旧执行日志。
- `Key JobParam not found` 对应旧后端详情将可选参数按必填键读取。新版详情兼容历史缺键，时间刷新只读同租户的触发器，未登记或无触发器时保留已保存的时间。`ScheduleTimeSyncIncomplete` 按租户合并故障，摘要变化立即记录，相同摘要在每个 15 分钟窗口最多入队一次。共用日志库的节点以相同事件 ID 合并记录。核查任务执行时另查 MongoDB 中的 `ScheduledJob` 记录。
- 历史版本保留不自动删除。持续高 CPU 时核对 `mic_data_version` 实际物理索引，不以应用包已声明索引推断旧库已安装；用 MCP 回读 `(TableId,TableRowId,CreateTime)`，并比较 MySQL digest 两次采样的执行数、扫描行数与耗时差值。
- 此修复要求更新调度后端；既有 `platform-schedule-job`、任务元数据及 MCP 查询/保存协议保持兼容。验收覆盖两租户同名任务、两连接竞争、未变化、暂停/软删除/重命名后陈旧写入、主库选择和配置字段不变。

### 新旧平台共库过渡：停用新版调度

- 系统设置“开发配置”的 `DisableTaskScheduling`（停用任务调度）默认 `0`，缺字段、空值也按正常调度处理；只有已实现此能力的新版后端识别它。字段由“系统设置”应用和 SaaS 空库基础包交付，不写租户配置值，不逐条 Pause/修改任务状态。
- 开启时在 Quartz 领取触发器、处理 Misfire 之前按租户过滤；领取后、真正触发前重新读取系统设置缓存。禁止仅在 `IJob.Execute`、Listener veto 或业务 V8 入口 return：共享 Quartz 可能已经推进 NextFireTime，造成旧版漏执行。
- 本节点的已加载租户全部开启时，历史 `default_group` 仍按 `JobDataMap` 归属过滤。普通 MySQL 和 SQL Server 部署每次目录刷新批量读取一次历史任务；存量属性字典使用原兼容读取。领取后拒绝触发时，由 Quartz 统一归还，保留原定触发时间。压测按同窗比较 `ACQUIRED/BLOCKED → WAITING` 的 SQL 次数、实际影响行数与成功执行数，避免把重复归还算作任务执行。
- 集群故障恢复也不得清理停用租户的在途记录或创建其补偿触发器。Quartz 以故障节点为单位清理记录，所以同一故障节点混有被停用租户时，新版推迟该故障节点整组恢复，交给旧节点或关闭开关后处理；其它健康节点仍正常领取。
- 正常保存系统设置在事务提交后失效缓存，下一次调度检查生效，不用重启；不是强制中断，已经开始的任务允许完成。缓存/配置读取失败拒绝该租户的新领取，不影响其它健康租户；Redis/失效通知异常时不能承诺硬实时。
- 停用期间只读观察周期计划，不推进共享触发器；每个“租户 + Job + Trigger + 计划时间”持久化确定性事件，包含 `Status=Skipped`、`Executed=false`、`Reason=SystemTaskSchedulingDisabled` 和中文说明。Redis 原子预留与日志确定性主键共同防止多新版节点重复记录；日志说明仅代表新版未执行，旧版仍可能正常执行。不补跑业务、不补写进程停机历史；新增/修改计划的日志目录最多约 10 秒更新。
- 普通接口调用、MQ 消费、升级/应用安装等持久后台任务不属于此开关的范围。手动触发 Quartz 任务仍经过门禁。
- 交付顺序：先安装字段并打开开关，再让新版节点参与调度；确认旧版所有调度进程已停止且在途任务完成后，关闭开关交接。不同业务库分别设置，不能用一个租户的值控制全部租户。
- 验收至少覆盖：默认兼容、开关实时读取、租户隔离、共享库旧节点继续领取、领取后开关变化不推进触发器、Misfire 不误推进、多节点日志去重；不得在真实生产任务上制造副作用做测试。

每个任务必须同时具备：

1. 分布式租约：Key 至少含 `OsClient + JobKey + 计划时间/业务分片`，有唯一持有者、TTL、续租和仅持有者释放。
2. 业务幂等：稳定 `IdempotencyKey/EventId`、数据库唯一约束或条件状态迁移。
3. 可恢复状态：待处理、处理中、成功、失败、下次重试时间写共享数据库/Redis/MQ。
4. fencing：锁可能过期的资金、库存等任务使用版本号/条件更新拒绝旧持有者写入。

锁只能减少并发，不能替代幂等。

## 公开热点分流的固定调度入口

以下协议适用于包含通用公开对象 v3 的后端候选；任务元数据、应用包和客户端均须另有部署回执，不能用本文或离线测试推断已经在线分流。

- 任务表为 `diy_schedule_job`，固定 `JobName=microiPublicResourceOffloadScheduler`、`ApiEngineKey=mci-file-resource-scheduler`、`JobType=1`、`Status=正常`。只由 Quartz 原生分派进入受信调度原子；每次从当前主库回读，重复、已删除、停用、改名或改 Key 均拒绝。可编辑 V8/普通 HTTP 不能伪造宿主上下文或通过 CLR 直调运行时；目录和任务资源通过应用包交付，管理员管理沿标准 MCP；固定任务保存额外要求当前主租户管理员主库复核，拒绝访问密钥会话和仅具通用任务写权的角色。Quartz 副作用之前按当前主库、参数化 Id/名称、5 秒命令读取旧身份；新旧任一名称大小写等价命中保留任务均复核，禁止用旧 Id 改名或大小写变体绕过。
- Quartz 与旧 `PublicResourceOffloadHostedService` 共用 `PublicResourceOffload:tick` 租约；主租户范围、当前持有者、续租、fencing 和签名状态共同约束执行。管理员标准保存确认元数据持久化后，对固定主租户任务在同一租约内写入签名 `scheduler-handoff`；已暂停的合法任务也可接管，但不执行采集。表单事务 `RuntimeOnly` 路径不提前跨写，仍由首次合法原生 tick 接管。保存成功而接管未确认时返回部分保存提示，先回读，不盲目重建。接管后暂停、删除、改名、禁用任务不自动恢复旧 HostedService；handoff 按 Revision CAS 写入主库签名状态，进程重启和 Redis 丢失仍保持接管，主库不可读失败关闭。恢复必须修复原受控任务，不能删除标记绕过停用意图。
- 采集使用独立共享租约 `PublicResourceOffload:cloud-collection` 与 30 分钟 `NextAtUtc` 门禁；手动 Collect 同样受限，没有调用方 force 绕过。最新完整北京时间自然日、1 GiB / 24 小时仅为已观测字节正向下界；TOP 榜不是全部路径，空值不当零，不用客户端上报字节制造晋级。首次可信达标保存持久偏好，后续低流量不取消；新版本仍重验公开权限/副本，显式停用不被采集自动恢复。
- 每轮 4 分钟执行预算，租约最多 5 分钟。预算耗尽保存可恢复检查点并返回 `State=BudgetReached, Partial=true, AllResourcesReady=false`；`Code=1` 仍不等于所有资源复制或分流完成。外部取消、采集失败、失租和发布失败分别保留真实结果；单轮不能承诺任意体积全量复制。已确认的 8 MiB 私有暂存块可复用，通用复制受单对象 64 MiB、组 256 MiB、含入口 128 对象限制。
- 先安装拥有方应用包的 mci_file_offload_state 和 Owner/StateKey 唯一索引再部署新后端，缺表失败关闭。主库单条命令 5 秒，恢复最多 2000 条身份及 32 MiB 回执，超限/并发变更整批拒绝。4 分钟是调度预算，不承诺全部同步数据库或远端 I/O 在该时刻绝对结束；阿里云同步 SDK 使用自身 20 秒超时，取消后可能仍有在途尾部。MinIO 策略 SET 没有远端原子 CAS/fencing，前后验租、策略比对及未知结果回读无法消除外部策略写入竞态；未知结果不盲重写，不把本地租约或离线测试称为远端副作用“恰好一次”。
- 复制、Ready、公开授权、旧前缀撤权均验证当前租约；源 ACL/版本变化或停用先停止新路由，按签名 `PublishedRuns` 对旧授权逐项回读和匿名拒绝核验。旧目标无法绑定时阻断并保留未撤销事实，不能因任务返回成功而宣称旧 URL 已失效。暂停整个任务也停止后台复制/撤权推进；需要完成撤权时应保持该受控任务可运行，并先停用对应资源。
- 验收覆盖 job/host 同时竞争、双节点领取、失租前后副作用、暂停/删除后不退回 host、改 Key/主库不可用/CLR 拒绝、4 分钟部分工作恢复、源版本或权限变化、旧目标未知，以及真实消费者的第一次请求。私有、独立 JS 缺可信清单、旧富文本 HTML、Three.js 硬编码和平台 bootstrap 不因任务存在而自动分流；七个已接入客户端文件及完整边界见 `../v8-file-upload/SKILL.md` 与官网 `more/hdfs.md`。上线、小时请求下降、完整日费用下降必须分层独立验收。

## 任务骨架

```js
// 接口引擎由 Job 调用；JobRunId/FireTime 由调度层传入
var idempotencyKey = String(V8.Param.JobRunId || '');
if (!idempotencyKey) return { Code: 0, Msg: '缺少 JobRunId' };

// 推荐调用专用后端能力，以唯一约束抢占执行记录
var claim = V8.FormEngine.AddFormData('job_execution', {
  JobKey: 'daily_order_summary',
  IdempotencyKey: idempotencyKey,
  Status: 'Running'
});
if (claim.Code !== 1) return { Code: 1, Msg: '已执行或正在执行' };

// 分页处理；每个业务副作用仍需自己的幂等键
return { Code: 1, Data: { IdempotencyKey: idempotencyKey } };
```

实际项目优先由数据库唯一索引和接口引擎事务完成抢占，不能仅用“先查再新增”。该唯一索引必须声明在 Manifest `tables[].indexes`，并用 `microi_create_table_index` 创建、`microi_get_table_indexes` 回读；禁止在 Job/V8 内手写 `CREATE INDEX`。任务扫描还应按实际 SQL 建立 `(OsClient, Status, NextRetryTime)` 或 `(OsClient, JobKey, ScheduleTime)` 等组合索引。

## 失败、重试与停机

- 先证明任务真的在执行：读 `Scheduler.IsStarted`、`Scheduler.NumberOfJobsExecuted` 和 `Acquisition.LastAcquisitionError`，参考 `microi.doc/docs/doc/system-engine/job.md` 的“任务不执行”。`diy_schedule_job.Status=正常`、`diy_schedule_job.NextTime` 和“插件启动成功”都不能证明触发成功；列表/详情页的 `LastTime/NextTime` 来自运行时，直接查表看到的是库内快照。
- 领取错误含 `Key 'IDX_microi_job_T_NFT_ST' doesn't exist` 时，是 Quartz 3.19 MySQL 方言依赖 `USE INDEX (IDX_{tablePrefix}T_NFT_ST)` 与 `IDX_{tablePrefix}T_NFT_ST_MISFIRE`，而触发器表缺少这两个索引（常见于历史租户库仍是旧 `QRTZ_` 前缀索引名）。平台调度器初始化会按前缀幂等补齐；人工抢修可直接执行文档中的两条 `CREATE INDEX`，索引名大小写不敏感，补完后无需重建任务或 Cron。
- 失败记录错误分类、重试次数和 `NextRetryTime`，采用有上限退避；永久错误进入人工处理。
- 后端9.0.2把`Code=0`业务回包的有界脱敏详情与重试/最终失败状态一起按原owner/fence保存；
  不再只留`Msg`而丢掉失败资源。通知中心`Detail`仍仅任务所属用户读取，摘要/Redis不带详情。
  `ResultTruncated=true`表示节点数/深度/字符预算截断，不能宣称拿到了完整原回包；密码、密钥、
  签名和临时访问地址隐藏。成功的后续checkpoint清除旧失败详情，成功终态保存实际最终结果。
  已有旧失败记录不会凭空补回详情；先修复根因，再用正式入口明确发起新任务，保留旧审计。
- 大应用包安装返回 Id 后长期 `Pending/AttemptCount=0`，先回读原任务和 `WorkerClaimFailed` 持久栈。旧版完整 `ParamJson` 共用 2 秒候选扫描时限，数据库慢读可能触发驱动超时处理中的空引用；不得凭异常文案归因业务脚本或重复提交。新版候选仅含领取必需字段，完整参数在已领取的执行槽中以任务 Id、租户、owner/fence 和有效租约约束读取，独立上限 30 秒，读后再验租约；读取失败不执行正文，仅释放本次仍拥有的租约。验收覆盖大参数慢读、读失败、读取期间租约变化和原任务成功终态；需要更新后端，MCP/CLI 升级不能代替。
- 已领取的后台任务执行失败时，先按原任务 Id 回读真实状态，再查系统日志 `Source=BackgroundTask`、`Action=ExecutionFailed`。脱敏诊断用 `Stage` 区分接口引擎执行（`ApiEngineExecution`，也包括执行前的权威引擎读取）、分片进度写入（`ContinuationProgress`）、分片重新入队（`ContinuationPersist`）和终态写入（`TerminalPersist`）；后者表示 `Complete` 本身失败，不能据此认定业务脚本失败。结合 `OwnerOsClient/ExecutionOsClient`、运行环境、`TaskId/Fence` 关联原任务；安全异常链最多 4 个节点，保留类型、`HResult`、可读取的提供商 `Number/SqlState/SocketErrorCode` 及每节点最多 4 个 CLR 方法名，不包含源码路径、行号或实参。
- 此诊断不记录异常消息正文、SQL、参数或连接串。`MessageSha256` 仅用于关联相同消息前缀：最多取前 65,536 个 UTF-16 字符后编码为 UTF-8 计算摘要，并同时记录 `MessageLength/MessageHashChars/MessageHashTruncated`；不能把截断摘要当作完整消息或根因证据。诊断走既有 `QueueSystemLog`，接受入队不等于已经持久化，必须实际查询到日志才算取得诊断证据；日志拒绝或异常不改变原任务的重试、事务、租约和失败结果，也不能触发重复提交。
- 外部调用设置超时；无法确认对方是否成功时用业务幂等号查询，不盲目重发。
- SQL Server 业务库可用但商城保存任务时报证书链不受信任时，核对调度节点主数据库连接串和实际后端版本。Dos.ORM 的 `System.Data.SqlClient` 与 Quartz 的 `Microsoft.Data.SqlClient` 缺省加密策略不同；插件仅为缺少 `Encrypt` 的旧串显式保留 ORM 的可选加密语义，普通注册和延迟初始化共用此策略。显式 `Encrypt/TrustServerCertificate` 必须保留，不能全局添加信任证书或吞掉任务保存失败。正式环境优先受信任证书；自签名测试环境仅由管理员显式配置。更新后端或连接配置后重启调度节点，再重装并回读 Quartz 任务及触发器，不能以元数据存在代替。
- 服务停机先停止接单，再在有限宽限期排空或持久化；重启扫描未完成任务。
- 若要求 `kill -9` 前也零丢失，业务成功响应前必须获得共享 outbox/MQ/WAL 持久化确认。

## 后台按钮

通知中心后台任务支持本人终态记录的单条和勾选批量删除，确认后由
`platform-background-task` 的 `Remove` 按 Id 执行。清除所有成功记录另用 `ClearCompleted`。
遇到断流或部分失败先刷新状态，保留服务端素材凭据保护。停止任务与删除记录分开执行。

### 多租户后台任务空闲恢复

恢复扫描在租户主库按现有状态、运行环境和租约条件探测一条待维护记录。空轮次只读，不执行重试次数修复或取消、失败状态更新。探测到记录后，原更新语句再次校验当前状态和租约。快速领取新任务的入口不经过维护探测。

排查 MySQL 写放大时，按同一采样窗口比较 `mci_background_task` 维护语句的执行次数、影响行数和扫描行数，并核对有任务时确实完成取消、过期租约恢复和重试耗尽处理。业务要求多个节点时，再验证同一任务的租约和最终状态。

### MySQL 持久任务的大参数与二进制日志

- v9.5.8 起，普通持久后台任务的 `ParamJson` 达到 64 KiB 时，平台把请求内容与高频状态分离，存到同库内部表 `mci_background_task_payload`。API 启动恢复扫描及后续领取、续做自动处理符合条件的旧任务。保留原任务号，已有终态按原权限查询。隐私项目的临时请求不接入持久任务存储。
- 通过平台任务接口按租户、任务身份读取原始参数。不要把主表里的引用当成业务请求，也不要从客户端传入内部引用、手工拼接参数表或在日志中输出请求正文。核验分片参数变更、重启恢复、旧数据、过期租约、跨租户拒绝及结果复用，检查同一业务操作只执行一次。
- 对照同类任务的完成量、执行轮次和 MySQL 二进制日志增量。主租户 `Source=BackgroundTask` 的 `BinlogSizeWarning` 表示实例日志合计达到 64 GiB，`BinlogInspectionUnavailable` 表示读取统计失败。实例总量不能作为单个租户的用量。保留数据库现有日志策略，不能承诺升级后立即腾出历史空间。提前清理前核实备份、复制和增量订阅需求。

### 后台调度并行数热调

- 主租户 `sys_osclients.BackgroundTaskMaxParallel` 控制每个 API 节点的后台执行槽，合法运行范围 4–16，缺失或非正数默认 4。包含热调修复的后端每轮读取已生效 SaaS 配置；正常保存并刷新租户配置后无需重启。
- 升容允许后续轮次领取更多任务；缩容不取消或重发已领取任务，运行数自然低于新上限后再领取。配置读取必须覆盖 SaaS 初始化后真正注册的读取器，不能只验证启动早期映射。
- 用 `platform-background-task` 的 `Action=WorkerStatus` 回读 `Readiness.MaxParallelTaskCount/RunningSlotCount`。后台短分片的槽数不等于 GPU 长推理数，不能据 4 个槽推断最多只能运行 4 个媒体任务；媒体池、工作器和已测资源批准分别验收。

### 创作任务与长期素材引用

- 后端9.0.3起，原生本机媒体 `__microi_native_ai_local_media__` 和 CPU 时间线/私有音频检查 `__microi_native_ai_timeline_export__` 的任务身份与结果作为长期素材引用保留。通知中心 `ClearCompleted` 只清除可归档的普通成功任务；固定两类任务不计入清除数，`Remove` 返回明确拒绝。服务端固定 Worker 身份决定策略，客户端不能传保留/删除开关。
- 保留条件直接放在数据库清理/软删除的同一条原子 UPDATE 内，仍限定原租户、本人、运行环境和终态；不能只先查再拒绝，以免完成和清理并发时隐藏刚生成的素材。普通任务清理、其它原生 Worker 和取消协议保持原有语义。
- 状态/结果查询、素材强引用和后续剪辑仍按本人、租户、原生任务/收据及对象完整性校验，不因保留而开放其它用户的数据。创作页面不得提供通用清空/移除这些任务的入口；需要资源生命周期管理时应另做显式授权、引用检查和审计流程。
- 本变更不恢复历史已删除任务，不补造丢失结果，也不保证底层对象永久可用。回归需实际执行 ORM 清理 SQL，覆盖普通清理、两固定 Worker、租户/用户/运行环境隔离及完成与清理并发；本地数据库引擎回归不能代替客户数据库和长期素材复用验收。

满足任一条件即按后台任务设计：预计超过 2 分钟、500 条以上、1000 个以上扇出子操作、100 次以上外部调用、总量未知且可能持续运行，或安装/初始化/批量导入/批量生成/全量同步/迁移/备份。预计超过 10 分钟时，仅设置 `RunBackground=true` 仍不够，必须按 checkpoint 分片，每片独立事务。

菜单按钮设置 `RunBackground/BackgroundTask/IsBackgroundTask=true` 和 `ApiEngineKey`，并配置 `BackgroundTaskOptions`：

- `IdempotencyKey` 或 `IdempotencyKeyFields`：跨节点、重试和重复点击保持稳定。
- `ConcurrencyKey`：DDL、安装等不能并行的工作使用同一租约组。
- `BusinessTable + BusinessId`：关联业务记录。
- `BusinessStatusField + BusinessTaskIdField`：业务记录至少标记“后台处理中”和任务 Id；推荐再配置 `BusinessProgressField + BusinessEtaField`。

按钮提交成功后，平台前端会通过当前用户的 `V8.FormEngine` 权限把业务记录标记为“后台处理中”并写入任务 Id；后台服务不能直接相信客户端字段名而绕过表单权限。接口引擎仍必须在最后一片或异常补偿中把该业务记录改成“已完成 / 失败 / 已取消”，并保留任务 Id 供详情追溯：

```js
var task = V8.Param._BackgroundTask || {};
if (task.BusinessTable && task.BusinessId) {
  var patch = { Id: task.BusinessId };
  patch[task.BusinessStatusField] = '后台处理中';
  patch[task.BusinessTaskIdField] = task.Id;
  V8.FormEngine.UptFormData(task.BusinessTable, patch);
}
```

不得让通用后台服务按客户端传入的任意表名/字段名直接写库；需要脱离前端自动标记的专用任务，应在受控接口引擎中使用固定表名和固定字段名。

接口通过 `V8.Method.UpdateBackgroundTask({Current,Total,Msg,Log})` 上报已提交的真实工作量，`Log`/`AppendLog` 用于追加任务详情（不得包含密码、Token 或密钥）。平台按实际吞吐计算 `EstimatedEndTime`；总量未知时不传 `Total`，通知中心显示“不定进度/估算中”，禁止用固定 10%、阶段占位或计时器伪造进度。失败和取消停在最后真实进度，不得显示 100%。

后台状态、消息和错误的固定中文同样必须通过 SQL 参数绑定，不能把中文写成普通 SQL 字符串字面量；SQL Server 在 Latin1 等代码页下会先将其变为问号，再写入 `nvarchar` 列。修复覆盖入队、领取、分片重排、取消、重试和失败路径，保留原有租约、fencing 和条件更新。历史 `StatusText` 缺失或仅含问号/替换字符时，前端只能为 `Pending/Running/Retrying/Succeeded/Failed/Canceled` 显示已知状态文案；未知状态及自定义文本不能被吞掉，不批量重写历史审计或原始错误。验收需在真实 Latin1 SQL Server 隔离库证明旧字面量会损坏、新状态和消息完整，且过期 fencing 仍拒绝写入；显示兜底不等于安装成功。

分片接口在仍有后续工作时返回：

```js
return {
  Code: 1,
  Data: {
    BackgroundTask: {
      HasMore: true,
      Checkpoint: { LastId: lastId },
      Current: committedCount,
      Total: totalCount,
      NextDelaySeconds: 1,
      Msg: '本批已提交，等待下一批'
    }
  }
};
```

最后一片返回普通 `Code:1`。每个业务副作用还要用 `_BackgroundTaskIdempotencyKey + 业务行Id` 建唯一约束；`_BackgroundTaskFencingToken` 用于拒绝租约过期旧执行者的写入。

## 长任务的 Jint 预算

后台 Worker 最终仍调用接口引擎，因此每个执行片段都受 `Timeout`、`MaxStatements`、单层累计分配预算、根调用树累计分配预算、JavaScript 递归和接口嵌套深度限制。`LimitMemory=2048` 表示当前片段累计分配了多少托管字节，不表示实时占用或预留 2GB 物理内存。

- 总任务运行 10 分钟、30 分钟或数小时是允许的；单个连续 Jint 调用不应承担全部时长。
- 每片在预算内提交事务并返回 `HasMore + Checkpoint`；Worker 重新入队后会创建新的 Jint Engine，新片重新获得超时、语句和累计分配预算。
- `V8.ApiEngine.Run` 的多层编排可以保留。新版父子单层分配隔离后，子接口不会被所有祖先重复计费，但根调用树仍有整体预算；循环调用由独立的嵌套深度上限终止。
- 捕获失败时读取 `DataAppend.V8Limit.Code`。内存/调用树/语句/超时分别缩小批次，递归错误修复函数递归，嵌套深度错误检查循环编排；不要统一归因于服务器资源不足。
- 可记录 `V8.Limits` 到脱敏诊断日志，但不要在每条业务数据上重复输出。
- 接口引擎和表后端事件分别使用正向 `sys_apiengine.V8Limit`、`diy_table.V8Limit`；二者默认 `0`，不设置 Jint 单片预算，只有明确需要限制单片时才设为 `1` 并配置超时、语句、分配和递归值。后台任务仍优先 `HasMore + Checkpoint`，因为不限 Jint 预算不等于数据库长事务、进程常驻内存、取消、并发或节点故障风险消失。

## MCP 工作流

1. 读取表、接口引擎和现有任务。
2. 先设计幂等键、状态机、租约和补偿。
3. `microi_save_job` 保存任务，写入需明确确认。
4. 回读任务 cron、启用状态、Key、接口引擎。
5. 两节点同时触发、重复投递、持有者中止、Redis 故障和滚动升级验收。

## 验收清单

- [ ] 任务配置仅管理员可改
- [ ] 两节点同一时刻触发，业务副作用仅一次
- [ ] 重复消息/请求不会重复扣减或生成流水
- [ ] 锁持有者退出后可恢复，无永久死锁
- [ ] 失败可重试、可追踪、可人工补偿
- [ ] 新旧版本滚动共存，状态和消息合约兼容
- [ ] 未知总量不显示假百分比；已知总量由 Current/Total 唯一推导
- [ ] ETA 来自真实吞吐，样本不足时明确显示“估算中”
- [ ] 业务记录可通过 BackgroundTaskId 跳转通知中心排查
- [ ] 超过 10 分钟的任务有 checkpoint，重启后从最后已提交批次恢复
- [ ] 单片低于超时/语句/累计分配预算，任务总时长不依赖放大单次接口上限
- [ ] 嵌套接口没有循环调用，且错误日志包含结构化 `V8Limit` 分类和调用路径
