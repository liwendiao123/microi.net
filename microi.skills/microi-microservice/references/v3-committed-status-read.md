# 已提交 V3 版本的状态回读

只读状态查询先保存原 finalize 的完整原生回执，确认 `PointerState=Committed`，再从正常应用上下文核验同一 AppId、active/committed 双指针、manifest、fence/row。原业务 RequestId、requestFingerprint、源与运行清单、版本和原始 CAS 保持不变。不得因为回执是 ProjectionPending 就再次 finalize；不得用普通字典版本查询为 0 证明原生版本缺失。

在上述前提成立时，同冻结 stage 请求的 `verificationOnly=true` 跳过全部资产上传。原生实现对已存在且不可变事实匹配的版本只回读 Native 版本行并返回：`PublishMode=stage`、`PhaseState=ReleaseVerified`、`Idempotent=true`、`PointerState=Committed`、`Pending=false`、`Completed=false`，并保留真实 `PublishState` 与 `VersionRowVersion/RowVersion`。这里 Completed=false 是 stage phase 的 DTO 语义，不能将它改成 true 或捏造另一份 finalize DTO。

Native PublishState 可以是 PointerCommitted、ProjectionPending、RepairRequired、Completed。前两个投影待完成状态的准确判断还应结合 fresh 应用状态，不能因为 phase Pending=false 就宣称整个应用发布完成。只有原生和应用均 Completed、应用 Published/Success、双指针/清单一致才进入下一步骤。真实版本 RowVersion 从这一受支持的 Native 回包读取，不能沿用 finalize Pending 回包中的旧行版本。

客户端只允许 `verificationOnly===true` 的上述精确幂等回读。所有原 tenant/app、RequestId/指纹、版本、源与运行清单、路由、门禁与不可变路径校验继续执行。fence 必须大于原请求期望值，应用 row 必须精确前滚 1；Native FencingToken 必须等于当前 PublishFence，RowVersion 必须等于 VersionRowVersion。普通 stage 仍只能返回未提交的 Verifying/ReleaseVerified；字符串 true、未知状态、伪 Pending、状态/指针矛盾或任何身份漂移一律拒绝。

`verificationOnly` 并非任意应用的通用只读接口：没有已存在版本且原 CAS 仍匹配时，该正常发布动作可以首次持久化 stage。因此状态读取必须先以原 Committed 回执和 fresh 双指针限定到已存在版本，保留原 CAS；不得改成当前 CAS 再声称只查询。匹配分支会使用临时分布式租约和只读行锁，不创建/更新发布记录，也不上传、重新投影或重新提交指针。回执须如实区分业务数据 0 写与临时锁操作。

旧 MCP 可能在后端正确回读之后，因旧客户端阶段断言拒绝合法 committed stage。保留真实 isError/evidenceMismatch 回执，修复并测试正式 MCP 校验器与调用点，使用新进程加载已测试的完整 MCP 入口；禁止用 wrapper 把错误改成功、伪造原生回包、越过工具拒绝调用原始 HTTP，或重发 finalize。已有连接、加密凭据、模型配置保持。npm 未发布时明确标注本地修复、源码/编译产物哈希与实际加载路径，不能称所有客户端已更新。
