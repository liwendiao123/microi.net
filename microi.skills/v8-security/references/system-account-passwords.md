# 系统账号密码与创建失败排查

## 选择正式账号入口

- 创建系统账号使用既有受管 `platform-sys-user-admin`：
  `Action=AddSysUser`，`Param` 提供原始 `Account/Pwd` 和授权范围内的账号属性。
  可通过 `microi_run_engine` 调用，写入仍使用原工具的确认与服务器角色门禁。
- 不把 `Pwd/PwdEncode` 交给通用 `microi_admin_table_data`，不写 SQL，
  不创建 `diag_*`、`ops_*` 或一次性维护引擎来绕过密码管线。
- v9.5.9 起，平台管理员通过系统账号表单或受管 `platform-sys-user-admin` 新建账号、重置初始口令时，可信后端默认采用 DES，成组保存 `Pwd` 和 `PwdEncode=DES`，写入前校验解密回读。当前租户有效平台管理员须经过主库权限复核，访问密钥和委托人员不享有明文查看权。
  系统生成的租户所有者重置口令也使用 DES。既有哈希只能由授权重置产生新初始口令。
  客户端只提交原始密码，不预编码或提交 `_EncodePwd`。
- 公开注册、短信重置和本人验证改密使用各自原生哈希流程。
  原生注册准备的哈希只能携带宿主进程内的一次性证明经过表单事件，
  普通 HTTP、MCP、V8 对象或伪造标志不能获得该证明。
- 存量 DES 密码继续支持登录。“查看密码”只读取已保存的有效 DES 密文，
  限可信平台管理员及准确租户、用户 Id，拒绝访问密钥、普通角色、匿名和通用 FormEngine。
  PBKDF2 摘要无法还原，忘记密码时使用正式重置流程。

## 根据安全诊断定位失败

| `DataAppend.CredentialCode` | 含义与处理 |
| --- | --- |
| `PASSWORD_STATE_METADATA_INCOMPLETE` | 系统账号表单或成对状态字段元数据缺失、重复；检查并更新系统账号应用 |
| `PASSWORD_STATE_APPLICATION_UPGRADE_REQUIRED` | 首次改密要求的物理结构缺失或半安装；先更新支持成对状态列的商城安装器，再更新责任应用 |
| `PASSWORD_POLICY_CONFIGURATION_AMBIGUOUS` | 当前租户有多条启用且未删除的系统设置；核对有效记录，不重写密码脚本 |
| `PASSWORD_POLICY_CONFIGURATION_INVALID` | 策略字段类型、数值或重复属性不合法；只修已确认的字段 |
| `PASSWORD_PREPARATION_UNAVAILABLE` | 未分类失败；保留 `DiagnosticId`、发生时间和后端版本，核对对应服务日志 |

旧后端仅返回通用告警时，不能凭告警猜测根因。先获取不含密码的诊断和资源状态；
没有实际异常证据前不调整 `PwdV8`、盐值、`PwdEncode`、密码策略或账号数据。
日志只记录固定诊断码、异常类型和关联 Id，不记录密码、配置正文或连接串。

## 必须保留的兼容语义

- 存量元数据 `IsDeleted=NULL` 按未删除处理；不能因为该值为空就认定
  `diy_table/sys_user` 或 `PwdRevision/PwdChangeRequired` 缺失。
- `PwdShortestLength=0` 采用历史默认 6–20 位，不表示“长度 0 导致策略无效”。
- `PwdForceFirstChange` 控制新建/管理员重置后的首次改密；
  `RequirePasswordChangeStepUp` 控制本人改密的强身份验证，不能混为一谈。
- 数据值以 PBKDF2 自描述前缀开头时，不能仅凭旧 `PwdEncode=DES` 标签
  认定混用必然导致建号失败，更不能修改标签后尝试 DES 解密。
- 两个状态字段逐个核对且各唯一；两条同名元数据不能替代另一字段。
  半安装或真正缺失仍失败关闭，通过责任应用修复，不写启动循环迁移。
- `sys_user` 的服务器提交前事件在 `Delete` 直接返回成功，账号删除继续走原表单权限和事务校验。
  `Insert` 和 `Update` 继续调用可信的 `PrepareSysUserFormPassword`。删除时出现密码准备权限错误，应核对并更新系统账号应用事件。

修复验收需覆盖同一失败条件下的创建、单向摘要格式、管理员重置、存量 DES 的登录与受控查看。
他人的分享对话不是目标租户写入授权，不根据分享页里的账号名选择服务器或重置账号。
