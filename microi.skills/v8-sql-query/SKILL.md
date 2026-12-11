---
name: v8-sql-query
description: Microi V8 安全 SQL 查询指南。用于选择 V8.FormEngine _Where 或 V8.Db.FromSql，处理参数化查询、联表、聚合并避免 SQL 注入。
---

> **Microi吾码基础规范（强制）：** 任何 AI 模型与宿主每次新建或接续吾码任务，先完整读取 `../workspace-conventions/SKILL.md`，必须执行版本播报、`@microi.net/cli` 后台自动升级、Skills/MCP 同步和进度播报。安装与诊断读取 `../microi-codex-installer/SKILL.md`；更新失败延后重试，不阻断当前工作。

# Microi V8 安全 SQL 查询

你正在开发 Microi 吾码平台的 V8 引擎代码。数据库查询有两种方式：`V8.FormEngine`（推荐）和 `V8.Db`（原始 SQL）。必须遵守安全规范。

## 业务接口禁止接收客户端 SQL（强制）

接口引擎的 SQL 正文与执行结构只能来自可信、受版本管理的服务端代码或服务端白名单查询定义。
前端只传业务值，或有限的 `queryKey` / 排序键，由服务端映射为固定查询；值使用 `_Where` 或
`.AddInParameter()` 绑定。参数化只能保护值，不能让不可信 SQL 正文本身变安全。

- 禁止将 `V8.Param`、Header、URL、Form、JSON、`_RawBody` 中的完整 SQL 或片段传给
  `FromSql/Execute*`。`sql/query/rawSql/SqlWhere/SqlJoin/orderBy` 只是例子；改名、嵌套、
  Base64/加密、间接变量或转发另一个引擎，都不能改变来源不可信的事实。
- 禁止透传客户端表名、列名、运算符、WHERE/JOIN/ORDER BY 或存储过程名。需要动态排序时，
  只允许有限业务键映射为服务端固定列与方向；未知键拒绝。FormEngine 受权字段筛选协议仍可用，
  自建业务接口须限定字段/操作符并追加不可被客户端覆盖的用户、租户和业务范围。
- “仅 SELECT”、禁分号/关键字正则、只读连接、已登录/管理员、转义或参数绑定都不能代替上述来源边界。
  不为普通业务新建通用 SQL 执行代理或匿名 SQL 接口。
- 发布前检查从请求源到 SQL 执行点的数据流，包括别名和嵌套调用；用未知业务参数、伪造查询键、
  SQL 片段与越权用户负例验证拒绝，正常参数验证固定 SQL 与绑定值分离。

[可执行安全示例](examples/business-query.js) 展示 `Input` 白名单、固定查询键/排序映射与本人范围。
示例不是通用授权器，正式业务仍应校验所需角色、动作、数据范围和数据库方言。
管理员设计期保存的字段 SQL、模块 `SqlWhere/SqlJoin` 与独立受控的数据库管理 MCP 工具属于控制面；
这些能力仍保留原权限与审计，不能据此生成前端可传 SQL 的业务接口。服务端合法参数化
`V8.Db.FromSql` 能力不变。

## 性能门禁（必须执行）

写接口引擎前必须先做数据访问计划，避免“循环套循环查数据库”：

- 禁止在 `for` / `while` / `forEach` / `map` 循环内调用 `V8.FormEngine.GetFormData`、`GetTableData`、`V8.Db.FromSql`、`V8.ApiEngine.Run` 或 `V8.Http.*`。确实无法避免时，必须先说明原因，并加分页、缓存或限流。
- 多条 Id、编码、外键查询必须一次性用 `_Where: [['Id','In', ids]]`、SQL `IN`、JOIN 或聚合查询取回，再用内存字典映射。
- 需要父子、主从、用户/部门/角色名称映射时，先批量取关联表，只保留 `_SelectFields` 必要列，不要逐行查名称。
- 统计、计数、汇总优先让数据库一次 `GROUP BY` / `COUNT` / `SUM` 完成，不要把大表全部拉到 V8 里循环统计。
- 列表接口必须限制 `_PageSize`，管理端默认不要超过 100，导出或批处理必须显式分批。
- 每次查询都要写 `_SelectFields` 或明确 SQL 字段列表，禁止 `SELECT *` 用在大表、接口列表、循环前置查询中。
- 外部 HTTP、翻译、短信、AI 等慢调用不能放在数据库事务和大循环中；要么异步队列，要么批量预处理并设置超时。
- 返回前自检一次：数据库访问次数应与数据量无关或近似常数级，不能随着行数线性增长为 N 次查询。

## 首选：V8.FormEngine + _Where（自动防注入）

支持数据库聚合的运行时提供 `V8.FormEngine.GetTableDataAggregate(table, operation, field, conditions)`。
`operation` 仅接受 `count`、`sum`、`status`，计数传空字段名。`conditions` 使用结构化 `_Where` 数组或其 JSON 字符串。
结果的 `DataAppend` 提供 `Total`、`Sum` 和 `Groups`，总数与合计在原子返回中使用字符串。
调用沿用当前登录用户的表单、行和字段权限，按主记录去重。查询后 V8 事件、分组超限和不支持的数值类型须提示失败。
使用固定业务配置映射表、操作和字段，将普通用户筛选值绑定到条件中。

`_Where` 是参数化查询语法，自动防 SQL 注入，**永远优先使用**。

```javascript
// ✅ 安全：_Where 自动参数化
var result = V8.FormEngine.GetTableData('SysUser', {
  _Where: [
    ['Account', '=', V8.Param.account],
    ['AND', 'Status', '=', 1]
  ],
  _PageIndex: 1,
  _PageSize: 20
});
```

### _Where 完整语法

```javascript
// 基本条件
[['Field', '操作符', value]]

// 操作符：=, ==, <>, !=, >, >=, <, <=, Like, NotLike, StartLike, EndLike, In, NotIn

// 多条件 AND
[['A', '=', 1], ['AND', 'B', '>', 10]]

// 多条件 OR
[['A', '=', 1], ['OR', 'B', '=', 2]]

// IN 查询
[['Id', 'In', ['id1', 'id2', 'id3']]]

// NULL 判断
[['Field', '=', null]]    // IS NULL
[['Field', '<>', null]]   // IS NOT NULL

// 分组（括号）：(Age > 18 OR Status = 1)
[['Name', 'Like', '张'], ['AND', '(', 'Age', '>', 18], ['OR', 'Status', '=', 1, ')']]

// 日期范围
[['CreateTime', '>=', '2024-01-01'], ['AND', 'CreateTime', '<', '2024-02-01']]
```

### 旧版 _Where 兼容（V8.Method.ParseWhere）

老版本前端可能传对象格式（`{Name, Value, Type, AndOr, GroupStart, GroupEnd}`）。
`V8.Method.ParseWhere` 返回统一的 `DiyWhere` 对象集合；它不是“对象转数组”函数。

```javascript
var objectWhere = V8.Method.ParseWhere(V8.Param._Where);
V8.FormEngine.GetTableData('Table', { _Where: objectWhere });
```

合并客户端筛选与接口固定条件时，必须先统一格式，禁止直接把数组条件追加到对象条件集合。
部分部署按首项类型解析整个集合，混合格式会触发转换失败并退化为空条件，导致统计返回未筛选总数。
需要兼容混合输入时，逐条调用 `ParseWhere(JSON.stringify([condition]))`，确认每条恰好解析出一个有效条件后，
再合并为同一种格式；非空输入解析为空、非法操作符或括号不平衡必须返回失败，不能继续执行统计。
存在顶层 OR 时，还须保证语义为“整个客户端筛选 AND 固定条件”，不能仅在原表达式末尾追加 AND。
回归至少比较纯数组、纯对象、混合条件、OR/分组、零结果和非法输入。

## 次选：V8.Db.FromSql（仅 SQL 字符串 + AddInParameter）

支付商户材料不得进入可编辑V8/SQL。原生支付C#的密文和支付入口使用ORM `AddSensitiveInParameter`同时保护普通/慢SQL日志；业务永久幂等键不含IsDeleted，真实唯一索引是入账前提，详见[支付边界](../v8-security/references/payment-gateway.md)。

> **⚠️ FormEngine 优先原则：** 增删改操作（INSERT / UPDATE / DELETE）必须**优先**使用 `V8.FormEngine.AddFormData` / `UptFormData` / `UptFormDataByWhere` / `DelFormData` 等方法。只有多表 JOIN、复杂子查询、GROUP BY 聚合等 FormEngine 无法表达的场景，或下文明确要求保留业务修改时间的原子计数，才使用参数化 SQL。

> **⚠️ FromSql 调用规则：** `V8.Db.FromSql` 在 V8 中只传 SQL 字符串，不要把动态值作为第二个或后续参数传给 `FromSql`。动态值必须用链式 `.AddInParameter('@p0', value)` 绑定；否则会生成平台不支持的调用签名。

> **共享事务：** `V8.Db` 是主库会话，`V8.Db.FromSql` 不会自动加入接口引擎事务。需要与表单、其它 SQL 或流程共同提交/回滚的操作，必须使用 `V8.DbTrans.FromSql`；依赖本事务尚未提交结果的查询也一样。`V8.FormEngine`、`V8.ApiEngine.Run` 继续显式传第三参数 `V8.DbTrans`。禁止从安全代理取内部事务并自行提交。

> **父子互斥与快照：** 权限查询可能已经建立一致性读快照，随后取得父记录行锁不代表普通子表查询自动变成当前读。需要判断“同父记录只有一份待处理”时，统一子行到父行的锁序，取得父锁后以主库当前提交值读取其他子行，并用可空业务占位列的唯一索引兜底；终态在同一事务释放占位。不要反向锁另一条已经等待该父锁的子行。事务外读取不能用来读取本事务尚未提交的更新，也不能将业务写入移出共享事务。

> **永久回执查询：** 已锁定业务目标时，不要再用 `FOR UPDATE` 查不存在的回执唯一键；间隙锁可能与父行锁形成等待环。不可变回执可先读本事务可见值，再补主库当前读以跨过旧快照，保留操作者/目标/意图摘要校验及永久请求键唯一约束。验收覆盖共享事务内回放、当前提交值回放、同键不同意图拒绝、不同子记录并发、原失败请求原键重试及回执失败时业务回滚；不能仅凭一次未见日志声称没有锁冲突。

```javascript
// ❌ 错误形态：不要把动态值作为 FromSql 的第二个参数传入

// ✅ 优先：改用 FormEngine（单表增删改查都优先这样写）
V8.FormEngine.UptFormData('t', { Id: id, A: val1, B: val2 });

// ✅ 必须用原生 SQL 时：FromSql 只传 SQL，参数用 AddInParameter
V8.DbTrans.FromSql("UPDATE t SET A=@p0, B=@p1 WHERE Id=@p2")
     .AddInParameter("@p0", val1)
     .AddInParameter("@p1", val2)
     .AddInParameter("@p2", id)
     .ExecuteNonQuery();
```

当 `_Where` 无法满足复杂查询（多表 JOIN、子查询、聚合统计）时使用 `V8.Db`：

```javascript
// ✅ 安全：使用 @p0, @p1 占位符，并用 AddInParameter 绑定
var list = V8.Db.FromSql(
  'SELECT a.Id, a.Name, b.OrderCount FROM Customer a LEFT JOIN (SELECT CustomerId, COUNT(*) OrderCount FROM OrderHeader GROUP BY CustomerId) b ON a.Id = b.CustomerId WHERE a.Status = @p0'
).AddInParameter("@p0", 1).ToArray();

// ✅ 安全：多个参数
var row = V8.Db.FromSql(
  'SELECT * FROM SysUser WHERE Account = @p0 AND DeptId = @p1'
).AddInParameter("@p0", V8.Param.account)
 .AddInParameter("@p1", V8.Param.deptId)
 .First();

// 统计
var count = V8.Db.FromSql(
  'SELECT COUNT(*) FROM OrderHeader WHERE Status = @p0 AND CreateTime >= @p1'
).AddInParameter("@p0", 1)
 .AddInParameter("@p1", V8.Param.startDate)
 .ToScalar();

// 非查询（UPDATE / INSERT / DELETE）
V8.DbTrans.FromSql(
  'UPDATE SysUser SET LastLoginTime = @p0 WHERE Id = @p1'
).AddInParameter("@p0", DateNow('yyyy-MM-dd HH:mm:ss'))
 .AddInParameter("@p1", V8.CurrentUser.Id)
 .ExecuteNonQuery();
```

> 老版本兼容：要把维护接口复制到旧部署时，不要假定 `DateNow` 或 `System.DateTime.Now.ToString(...)` 一定可用。若数据库类型固定，可直接使用该数据库的当前时间表达式（例如 MySQL 的 `NOW()`）；跨数据库代码则应按数据库类型选择表达式或传入平台已确认支持的时间值。

### V8.Db 方法速查

| 方法 | 返回 | 用途 |
|------|------|------|
| `.ToArray()` | 数组 | 查询多条 |
| `.ToDataTable()` | 结果表 | 兼容旧脚本的 `Rows.Count`、`Rows[i]["列名"]`、`Rows[i][列序号]` 和 `Rows[i].ItemArray` |
| `.First()` | 对象 \| null | 查询单条 |
| `.ToScalar()` | 单值 | COUNT / MAX / SUM 等 |
| `.ExecuteNonQuery()` | 影响行数 | UPDATE / DELETE / INSERT |

> 别名：`.ToList()` = `.ToArray()`，`.ToModel()` = `.First()`，`.ExecuteScalar()` = `.ToScalar()`

`ToDataTable().Rows` 兼容适用于包含修复的后端，主库、只读库、事务和扩展库行为一致。
空结果的 `Rows.Count` 为 `0`，SQL `NULL` 读取为 `null`。已成功返回结果表但 `Rows` 为
`undefined` 时，核对后端的 CLR 成员过滤及运行版本。升级后旧脚本可沿用原写法。

### 读写分离

```javascript
V8.Db.FromSql(...)      // 主库（读写）
V8.DbRead.FromSql(...)  // 从库（只读，适合报表和大量查询）
// 未部署读写分离时 V8.DbRead 与 V8.Db 一致
```

### 跨应用查询（扩展数据库）

```javascript
var list = V8.Dbs.OracleDB1.FromSql('SELECT * FROM Table WHERE Id = @p0')
  .AddInParameter("@p0", id)
  .ToArray();

// 不写入 microi_database：创建仅当前请求使用的临时会话
var tempDb = V8.Dbs.Open(
  'SqlServer',
  'Server=db.example.com,1433;Database=app;User Id=user;Password=***;Encrypt=True;TrustServerCertificate=False;'
);
var tempList = tempDb.FromSql('SELECT Id, Name FROM Customer WHERE Status = @p0')
  .AddInParameter('@p0', 1)
  .ToArray();
```

`V8.Dbs.Open` 与保存连接支持 Dos.ORM 当前提供驱动和方言的 `MySql`、`SqlServer`、`Oracle`、`PostgreSql`、`DaMeng`、`KingBase`；具体 CPU、操作系统、数据库版本组合仍需真实验收，不代表第三方适配认证。SQL Server 生产连接启用加密与服务器证书校验，域名必须匹配证书且 API 宿主信任签发 CA，不以跳过校验作为通用修复。动态连接串只能来自可信服务端密钥或管理员代码，禁止使用 `V8.Param.ConnectionString`，禁止记录或返回。外部 SQL 的表名、列名、排序字段必须来自已校验元数据白名单；动态值继续使用 `AddInParameter`。

MCP 结构发现使用 `microi_inspect_external_database`，安全抽样默认使用只读的 `microi_query_external_database`。当用户明确要求数据库管理级能力时，使用独立的 `microi_execute_external_database`：它只允许后端确认的 `Level >= 9999` 当前用户调用，显式确认后可执行目标数据库账号有权执行的任意 DML、DDL、存储过程、数据库原生命令或多语句。输出行数限制只保护 MCP 传输，不限制数据库副作用；审计只记录 SQL 哈希、长度、模式和结果，不得记录 SQL 正文、连接串或密码。

不要用 `microi_get_db_schema` 读取第三方库，也不要在对话中搬运全库数据；持续同步应创建参数化、分页、幂等的服务端任务。最高权限入口不等于跨租户，也不能超越目标数据库账号自身权限。

## 数据库事务

### 接口引擎事务（自动管理）

```javascript
// 接口引擎创建 V8.DbTrans；V8.Db 是独立主库会话，不自动加入它：
// 返回 Code=1 → 自动提交事务
// 返回 Code≠1 → 自动回滚事务
// 手动调用 V8.DbTrans.Commit() 或 V8.DbTrans.Rollback() 均无效
V8.DbTrans.FromSql('UPDATE Account SET Balance = Balance - @p0 WHERE Id = @p1')
  .AddInParameter("@p0", 100)
  .AddInParameter("@p1", fromId)
  .ExecuteNonQuery();
V8.DbTrans.FromSql('UPDATE Account SET Balance = Balance + @p0 WHERE Id = @p1')
  .AddInParameter("@p0", 100)
  .AddInParameter("@p1", toId)
  .ExecuteNonQuery();

// V8.DbTrans 可传给 FormEngine 和 ApiEngine.Run 共享事务
V8.FormEngine.UptFormData('Table1', { Id: 'x', Status: 1 }, V8.DbTrans);
V8.ApiEngine.Run('other-engine', { Id: 'x' }, V8.DbTrans);
```

### 扩展数据库事务（手动管理）

```javascript
// 扩展数据库需要手动管理事务
var exTrans = V8.Dbs.OracleDB1.BeginTransaction();
try {
  exTrans.FromSql('UPDATE t1 SET a = @p0 WHERE Id = @p1')
    .AddInParameter("@p0", 1)
    .AddInParameter("@p1", id1)
    .ExecuteNonQuery();
  exTrans.FromSql('UPDATE t2 SET b = @p0 WHERE Id = @p1')
    .AddInParameter("@p0", 2)
    .AddInParameter("@p1", id2)
    .ExecuteNonQuery();
  exTrans.Commit();
} catch (ex) {
  exTrans.Rollback();
} finally {
  exTrans.Close();  // 必须释放事务对象
}
```

## 仅更新计数而保留业务修改时间

普通 `FormEngine.UptFormData` 会自动推进系统 `UpdateTime`，不能靠 `_NotSaveField` 抑制。
浏览量、收藏量等不代表内容修改的计数，如果业务明确要求保持修改时间与版本，允许使用
当前事务中的固定列、参数化原子 SQL；权限校验、目标定位和公开范围仍沿用原流程。
计数增量使用 `Count = COALESCE(Count,0) + 1`，不能先读后写丢失并发增量。
收藏等同时写状态与总数的场景须在同一事务锁定固定业务行，更新状态、聚合总数并回读；
重复请求保持幂等，禁止手动提交接口引擎事务。SQL 不得顺带修改 `UpdateTime` 或内容版本。

列表使用修改时间排序时，要明确权威时间、空值与非法日期的回退、稳定唯一键平局规则，
有时区ISO值与无时区审计值混用时，先查明该业务的权威时区并归一到同一时间轴，不能按浏览器或执行进程的本地TZ解析。
并在服务端全局排序后分页，不能只排序已加载的首屏。验收同时回读计数、原始时间、版本，
覆盖重复请求、超过一页、非空旧业务日期加较新系统修改日期；不要通过改历史日期或单条特殊置顶掩盖问题。

## 绝对禁止

```javascript
// ❌ 绝对禁止：拼接 SQL 字符串
var sql = "SELECT * FROM SysUser WHERE Account = '" + V8.Param.account + "'";
V8.Db.FromSql(sql).ToArray();  // SQL 注入漏洞！

// ❌ 禁止：动态拼接表名
var sql = "SELECT * FROM " + V8.Param.tableName + " WHERE Id = @p0";

// ✅ 正确做法：单表查询优先使用 FormEngine + _Where
var result = V8.FormEngine.GetTableData('SysUser', {
  _Where: [['Account', '=', V8.Param.account]],
  _PageSize: 20
});
```

## 常见查询模式

### 分页查询

```javascript
var pageIndex = parseInt(V8.Param.pageIndex) || 1;
var pageSize = Math.min(parseInt(V8.Param.pageSize) || 20, 100); // 限制最大100

var result = V8.FormEngine.GetTableData('TableName', {
  _Where: [['Status', '=', 1]],
  _OrderBy: 'CreateTime',
  _OrderByType: 'DESC',
  _PageIndex: pageIndex,
  _PageSize: pageSize
});

return { Code: 1, Data: result.Data, Total: result.DataCount };
```

### 模糊搜索（多字段）

```javascript
var keyword = V8.Param.keyword;
var where = [['Status', '=', 1]];
if (keyword) {
  where.push(['AND', '(', 'Name', 'Like', keyword]);
  where.push(['OR', 'Code', 'Like', keyword]);
  where.push(['OR', 'Phone', 'Like', keyword, ')']);
}

var result = V8.FormEngine.GetTableData('Customer', {
  _Where: where,
  _PageIndex: 1,
  _PageSize: 20
});
```

### 关联查询（SQL JOIN）

```javascript
var list = V8.Db.FromSql(`
  SELECT o.Id, o.OrderNo, o.TotalAmount, c.Name AS CustomerName
  FROM OrderHeader o
  INNER JOIN Customer c ON o.CustomerId = c.Id
  WHERE o.Status = @p0 AND o.CreateTime >= @p1
  ORDER BY o.CreateTime DESC
`).AddInParameter("@p0", 1)
  .AddInParameter("@p1", V8.Param.startDate)
  .ToArray();
```

## 注意事项

- `V8.Db.FromSql` 只传 SQL 字符串，参数占位符从 `@p0` 开始递增，动态值用 `.AddInParameter("@p0", value)` 绑定
- 服务端 `V8.FormEngine` 操作默认不触发表单 V8 事件；确需触发时在参数中加 `_InvokeType: 'Client'`
- 查询结果数量较大时务必分页，`_PageSize` 默认最大 1000
- `V8.DbRead` 适用于不需要实时性的报表查询
- 接口引擎的事务由平台自动管理，**不要手动调用** `V8.DbTrans.Commit/Rollback`
- 扩展数据库事务必须手动调用 `BeginTransaction/Commit/Rollback/Close`
