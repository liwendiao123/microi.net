# OceanBase MySQL 兼容接入

- 使用 `OceanBase`、`OceanBase-MySql` 或 `OceanBaseMySql` 配置别名；Dos.ORM 复用参数化 MySQL 方言和 MySql.Data 驱动，平台运行时名称归一为 `MySql`。不支持用这些入口连接 Oracle 兼容模式。
- SQL 用户通常为 `user@tenant`，SQL 默认端口 `2881`，外部端口以实际编排为准。测试优先绑定回环地址并用已有授权的 SSH 隧道，不为连接测试公开数据库端口。
- `MySql.Data.ServerVersion` 可能去掉 OceanBase 后缀；真实身份由 `SELECT VERSION()` 读取并按端点短时缓存。每次打开及池复用时恢复驱动一致的 client/connection 字符集（默认 utf8mb4，显式配置优先），防止 COM_RESET_CONNECTION 重置为 latin1 后中文参数乱码；保留连接重置，不修改全局参数。会话 `ob_query_timeout` 继承连接串命令超时，导入器另同步事务预算。
- 使用原生 `DatabaseSeedImporter.ImportMySql57` 还原同一 SHA 的官网 SaaS 空库。逐表核对列、索引、完整行数和数据摘要，再验证真实 DDL、NULL/Unicode/日期/小数、参数化、事务、BulkInsert、Upsert、分页及平台 API；只有登录或 SELECT 1 不算全量兼容验收。
- 流式 SQL 分句必须保留字符串内部的 CRLF、CR、LF，不能用 `ReadLine()` 后统一补 LF；V8/JSON/文件正文与哈希都属于还原验收。仅行数一致不能证明内容完整。
- 复用现有服务。用户明确要求远端 OceanBase 安装时才建立对应编排及独立验收库；默认平台发布不追加此专项、不创建本地测试容器、不触及客户数据库。
