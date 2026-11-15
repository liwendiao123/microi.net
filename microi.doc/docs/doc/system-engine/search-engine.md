# 🔍 搜索引擎

> Microi.SearchEngine 提供 Elasticsearch 索引、同步、单文档增删改、字段映射、查询和 SearchAfter 深分页。

---

## 基本原则

数据库是业务事实源，搜索索引是可重建的只读模型。权限、余额、库存、审批状态和任务是否完成不能以 Elasticsearch 为唯一事实。

可用服务端能力包括：

- `AsyncIndex` / `AsyncTableDataToIndex`：创建与全量同步；
- `AddDocument` / `UpdateDocument` / `DeleteDocument`：增量同步；
- `AddField`：扩展字段映射；
- `GetSearchResponse` / `SearchBySearchAfter`：查询与深分页。

## 系统引擎管理入口

在「系统引擎 → 搜索引擎管理」（`/mic-search-engine`）集中查看当前租户的服务状态、表索引是否存在及文档数，并执行指定表的「同步索引结构」「同步表数据」。表单引擎中的单表同步入口仍然保留。该页由内置 `microi-platform-service` 提供，菜单随 SaaS 引擎应用交付；后端也需包含搜索管理能力，不能只更新菜单或前端。

管理页调用现有接口引擎 `platform-search-engine`。只读动作 `Status` 返回 `MicroiSearchManagement/1` 协议、`Configured`、`Reachable` 和 `Reason`；`DescribeIndex` 接收当前租户实际 `TableId`，返回 `Exists` 和 `DocumentCount`。未配置、服务不可达、索引不存在分别显示真实状态；探测失败时数量未知，不能显示为零。管理员可通过已有 MCP `microi_run_engine` 调用同一接口，不需要另建管理工具。

管理能力要求当前租户已登录的平台管理员（`Level >= 9999`），后端再次鉴权并从可信会话确定租户。客户端不能指定 ES 连接、凭据、任意索引或原始 DSL。同步前需确认目标表；请求超时只表示前端停止等待，后台可能仍在执行，先检查索引状态再决定是否重试。

### 原生搜索控制台

Elasticsearch 提供搜索 API；可将已部署的 Kibana 或其它搜索控制台接入管理页。在「SaaS 引擎 → 后端运行配置」填写可由浏览器访问的 `SearchEngineConsoleUrl`（搜索引擎控制台地址），这与后端 ES 连接地址独立，不会自动安装控制台或根据内部端口猜测地址。

控制台地址使用 HTTPS，仅本机回环地址允许 HTTP；不得包含用户名、密码、查询参数或片段。入口只向管理员展示，控制台仍使用自己的身份与权限，不自动传递吾码 Token。可在新窗口打开，也可按需嵌入；若被控制台的 CSP、`X-Frame-Options` 或浏览器登录策略阻止，应使用独立窗口，不关闭安全响应头。未配置地址时保留明确提示，不影响已配置的搜索服务。

## 租户隔离

索引名必须包含规范化 `OsClient` 与表标识。调用使用 Token/V8 服务端上下文确定的租户，不相信 Query/Body 中的 `OsClient`。Elasticsearch 地址与密码只保存在服务端 SaaS 配置，不进入前端、V8 响应或日志。

## 索引生命周期

1. 从 `diy_table/diy_field` 确定字段、类型与分词。
2. 先扩展映射，再开启双写/增量事件。
3. 用稳定主键游标全量回填并保存 checkpoint。
4. 对账数量、抽样字段和删除记录。
5. 切换读流量，保留旧索引回滚窗口。

数据库提交成功而索引失败时，使用 outbox 事件重试；`EventId` 全局唯一，消费者幂等，删除使用 tombstone。

## 查询安全

- 关键词只作为值；索引、字段、排序、脚本和聚合维度来自服务端白名单。
- 限制 `PageSize`、高亮长度、聚合桶数、超时和最大深分页。
- 普通用户的菜单 `SqlWhere` 不会自动转换为 Elasticsearch 权限。必须把可过滤的数据范围安全映射到索引查询，或先从服务端取得允许 Id；不能搜索后再由前端过滤。
- 敏感字段不入索引，日志不记录完整查询正文和结果。

## 多节点重建

全量重建和增量消费使用分布式租约、幂等事件和共享 checkpoint；`static` 状态只能做本节点优化。新旧索引遵循“先建新索引、回填、对账、切换、最后清理旧索引”。

完整规范见 `microi.skills/search-engine/SKILL.md` 与[平台安全与兼容基线](../more/security)。
