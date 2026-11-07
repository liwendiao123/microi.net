# 客户报修提醒首版交付

目标为 `microi_xjy / https://api.jifulii.com / xjy.Product.Internal`。按用户确认的首版方案实现，首页只增加常驻服务提醒，不增加弹层、系统公告或微信订阅。物联网故障继续使用原有入口和流程。

## 行为与人员

- `shenqing_shouhou` 创建 `TaskSource=CustomerRepair` 的维修任务；合同工程师、合同专属客服分别优先，账号停用、跨商家或缺少任务读取/相应动作权限时回退客户默认人员。未找到有效工程师时保留待接单任务，通过空工程师标识待分派。
- 工程师、客服同时获知，同人去重。无有效工程师时加入同商家且具备任务读取、指派动作和原任务数据范围的调度人员。额外用户/角色同样受账号状态、商家、菜单及任务行范围约束，不因收到通知获得额外权限。
- `xjy-repair-notices` 只允许 `Metrics`，授权收敛为当前已有售后任务读取权限的16个角色；后端每次仍核验有效角色及数据范围。以后新增角色时须一并维护此接口角色白名单，不能只配置通知对象。
- 提醒接口先按数据库当前用户和角色返回 QueryRequired、MenuId、TenantId、ActorId、AllAuthorized 范围提示；它不是授权凭据。首页携当前登录会话直接请求原 platform-module-data，与任务列表共用菜单 JOIN、SqlWhere 和数据范围，避免服务端嵌套查询出现参数错误。只计首版新报修的待接单任务；客服查看消息不代替工程师接单。接单、取消、完结后首页待接单数随实际状态更新。
- 单条直接进任务详情，多条进入来源为 CustomerRepair、全时间范围的待接单列表。普通人员额外限定为本人服务或客服责任任务；管理/配置人员仍由原菜单约束。周期计数保留同样筛选。

## 防重与可靠投递

前端相同内容重试复用 RequestId。服务端对账号与请求号生成 RepairRequestKey，并校验 RepairRequestHash；唯一索引和设备事务行锁防止重复创建。缺少 RequestId 的旧客户端继续可用，但同设备存在未完成维修时会阻止再次申请。检查同时覆盖任务主表及设备明细中的关联，包含仅通过明细关联设备的物联网维修。已有任务编号只有在原菜单授权回查成功时才返回。

主任务、设备状态、设备明细及 `diy_xjy_repair_notice` 在同一事务内提交；提交前不调用消息通知。后台 `XjyRepairNotify` 每30秒消费到期记录，每批最多50条，各条使用独立事务和数据库行锁。相同人员归属只通知一次；接单不会再发，人员变更递增 Revision，转派回原人员仍可产生新轮次。失败重试复用原事件编号与已登记消息日志，不删除日志、不改号补发。

元数据增量：

- `Diy_ShouhouDD` 新增隐藏只读字段 TaskSource、RepairRequestKey、RepairRequestHash；索引 `uk_shouhou_repair_request(RepairRequestKey)` 和 `ix_shouhou_repair_source_state(TaskSource,ZhuangtaiZ,TenantId)`。
- `diy_xjy_repair_notice` 新增 TaskId、TenantId、Signature、Revision、NextAttemptAt、RetryCount、State、LastError、NotifiedUserIds；TaskId 唯一索引、到期时间索引已回读。
- `diy_shouhousp` 新增 `ix_repair_device_task(KehuSBID,ShouhouDDID)` 支持跨明细查重。
- 新增内部 `xjy-repair-notify-runtime`，必须保持 StopHttp=1、AllowAnonymous=0；普通客户端仅能访问只读门面，不能传入内部 Resolve/Process/Tick 动作。

没有回填任何旧任务来源，也没有为历史维修生成待投递记录或批量补发通知。

## 运营配置

“系统引擎 → 消息通知 → 业务通知”中的“客户报修接收配置”（Key=`xjy_repair_submitted`）维护额外用户/角色。默认固定人员和角色均为空，工程师、客服及缺人时的授权派单人员由业务解析。额外接收人仍须具备原任务读取范围。

“客户报修内部投递（接收人保持为空）”（Key=`xjy_repair_delivery`）只承载平台内部通道。不要在此设置固定用户、角色或外部通道，否则运行时会停止投递并在待投递记录中保留配置错误，防止通用发送引擎再次展开跨商家接收人。投递日志归此内部规则。额外接收配置变更只影响后续需要投递的轮次，不自动重发已完成轮次。

## 验收与边界（2026-11-06）

- 48项报修、人员、权限、防重、重试和首页行为测试通过；包括真实会话模块查询契约、个人/管理范围、无权限/缺少统计不能伪装零待办。任务阶段责任相关的既有定向测试通过，架构检查通过。
- 集福鲤及标准版微信小程序生产构建、包体检查通过，主包约1534KB和1176KB；集福鲤45/45页面分享钩子完整。
- 线上接口已保存并逐字节回读，与本地应用源码和 V8 同步镜像 SHA-256 一致。接口版本：shenqing_shouhou v1.0.9、xjy-repair-notify-runtime v1.1.3、xjy-repair-notices v1.0.0。同步元数据与文件mtime已校准。
- 调度数据库与Quartz双回读正常，已观察到实际触发时间推进。只读统计、非法动作拒绝和无效设备拒绝已执行。未创建真实报修测试任务、接单、指派或向真实服务人员发送验收消息；未进行双节点故障注入。
- 全量 check:ui 在既有 tests/fault-assignment.test.mjs 的 getUser 缺失处失败；没有删除断言或将整套检查标为通过。
- 登录后已看到服务提醒区域和物联网故障列表；发现普通账号服务端嵌套任务查询返回“参数错误！GetTableData”，已改为前端携当前登录会话直接查询任务模块，临时诊断已撤除。新版前端重新构建后，用户于2026-11-06确认重新编译后“首页和任务列表都正常”，此前也单独确认原任务列表正常；此结果来自用户实测，未声称自动截图验证通过。
- 用户按 Esc 停止电脑控制后已停止界面操作；随后只使用服务端工具和用户回报继续验证。首页双类非零提醒、报修任务跳转及真实发单闭环仍待继续核对；未创建真实测试报修或发送验收消息。
- 微信产物保留在 dist/build/mp-weixin 和 dist/build/standard-mp-weixin，尚未上传、提审或发布微信版本。

四项适用性：本次为客户业务增量，既有MCP字段/索引/接口/通知/调度工具已覆盖，无需修改MCP或官方商城母版；维护项目文档，不新增平台公共API或官方文档页面，也没有需要分发的新Skills签名。

工具检查：CLI、当前MCP及工作区Skills为6.2.3。后台自动更新因用户目录写权限延后，npm最新版本未重新确认。CLI同步检查因当前Windows用户无法解密凭据保险库而停止；使用已授权MCP完成远端回读与逐字节核验，没有复制或解密凭据。
