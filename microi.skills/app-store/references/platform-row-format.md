# 历史平台表行格式与覆盖安装

`Managed` 资源按授权应用包覆盖，`CreateIfMissing`、业务数据和租户扩展按原合同保留；“强制覆盖”不等于删除客户数据或绕过平台兼容版本、权限、哈希与资源所有权校验。

MySQL 的 `COMPACT`/`REDUNDANT` 会把 TEXT 前缀内联，旧备份即使恢复到新 MySQL 仍可在菜单 INSERT 时触发 1118 / 8126 字节行限制。后端启动与独立导入器在添加列、写菜单之前检查固定平台表的实际 ENGINE/ROW_FORMAT，仅对真实 InnoDB 旧格式执行 `ALTER TABLE ... ROW_FORMAT=DYNAMIC`。不得重写客户列、删索引、关闭严格模式或吞掉 ALTER 错误。

后台按表复用前置检查点并强回读，现代格式不写 DDL，ValidateOnly 保持只读；新动态表显式使用 DYNAMIC。回归须在已授权现有 MySQL 上重现旧行格式的实际 INSERT 失败，再证明原数据、索引、默认值、中文/Emoji 和重复覆盖均保持正确；不能用字符串断言或当前空库安装一次代替旧库回归。
