# 客户报修通知交付记录

目标为 `microi_xjy / https://api.jifulii.com / xjy.Product.Internal`。首版增加首页常驻服务提醒；2026-11-11 通过租户接口引擎接通服务号报修通知，无需更新 API 后端，用户已确认收到并能打开正确任务详情。物联网故障继续使用原有入口和流程。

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

## 服务号报修通知增量（2026-11-11，已验证）

用户授权核查并补投已有报修 SH00028335，服务人员实际名称为赵157。17:08:02 微信发送接口返回 errcode=0；随后用户明确确认“已收到，能打开任务详情”。未创建其它报修或批量补发历史消息。

### 当前实现

无需更新客户 API 后端。既有后端支持 V8.Http、服务端加密私密配置和接口级秘密保护，本次新增租户接口引擎直接调用微信，不修改官方 Managed 发送接口或平台 C#。

- 入口：`xjy-repair-notify-runtime` **v1.1.7**，2026-11-11 17:07:19。
- 发送：`xjy-repair-wechat-direct` **v1.0.6**，2026-11-11 17:09:18。
- 两个引擎均为 StopHttp=1、AllowAnonymous=0；前端不能直接触发发送。
- 业务规则：`xjy_repair_wechat`，Id `96011053b92093b0e2c216f64cb05a27`，**IsEnable=true、ConfigRevision=3**。固定用户及角色为空，由当前任务、商家、有效角色、原任务读取权限和服务号绑定共同确定接收人。
- 发送服务号 AppId 为 `wx82a711fd5f35953d`。专用 AppSecret 通过安全工具存入“系统设置 → 安全与服务接入”的 `Integration.WeChat.Mp.wx82a711fd5f35953d.AppSecret`，加密、非公开；源码、日志及返回值均不含秘密。
- 模板沿用 `BaoxiuSLTZ`。小程序 AppId 为 `wx0e661a2fc4f52530`，页面 `pages/task/detail?id=$TaskId$`；发送时替换真实任务 Id。网页回退使用后台绝对 HTTPS URL。

### 微信实际模板字段

实际调用微信 `get_all_private_template` 验证了模板“设备故障通知”。原吾码备注的 thing4/thing6/thing3/time1/thing12 与微信定义不一致，已同步修正模板内容、备注及业务映射：

| 微信字段 | 报修来源与空值处理 |
|---|---|
| thing8 / 客户名称 | KehuMC；为空显示“报修客户” |
| thing12 / 故障名称 | BaoxiuLX 合并；缺失用 Neirong，再缺失显示“客户报修” |
| thing17 / 设备名称 | ShangpinMC；为空显示“报修设备” |
| time10 / 发生时间 | 本次报修 CreateTime |
| thing5 / 设备地址 | AnzhuangWZ，缺失用 Dizhi，再缺失显示“位置待确认” |

thing 字段清理控制字符并限制为20个 Unicode 字符；完整地址和描述在任务详情查看。更换微信模板后必须先通过发送引擎 Probe 对照微信真实定义，不能只沿用旧备注。

### 发送与防重

继续使用 `XjyRepairNotify` 每30秒调度。主任务和站内通知提交后，微信每批最多选择10条。自动扫描起点保持微信规则原创建时间 **2026-11-11 16:27:55**，不因重新启用而批量补发更早历史报修。

接口引擎调用微信稳定令牌接口，固定 force_refresh=false，令牌仅以接口级保护密文缓存。凭据请求失败发生在发送资格领取前，配置修复后可继续；消息请求一经领取，失败和未知结果均不自动重发。微信明确拒绝无效令牌时允许重取令牌后仅重试一次，复用同一个 client_msg_id。

事件编号为 `repairwx-{TaskId}-a{Revision}`，复用唯一索引 `uq_mic_msg_event_log_event_channel_user(EventId,ChannelType,ReceiverUserId)`。独立持久化账本先领取，才发 HTTP；领取冲突、成功、失败和未知记录都不重新外发。发送成功保存微信回执；超时或响应不完整记录 Unknown，不能当作“未发送”。

本次仅对已核实的旧内核异常实施一次受控恢复：旧调用在请求微信前抛出 `DosIsNullOrWhiteSpace` 动态绑定异常。恢复使用固定故障记录、当前管理员与当前任务授权、原日志结果精确 CAS，保留原事件、原失败、旧模板内容和异常追踪，不删除日志或换号补发。此入口不支持其它任务或一般失败重发。

### 验收证据

- 原任务 `76477b65-6335-4a69-a5e6-c0af54941da1` / SH00028335，原日志 `01M74VS4YB2BQJ3S8GGN7VRZQH`，原事件 `repairwx-76477b65-6335-4a69-a5e6-c0af54941da1-a1`。
- 17:08:02 原账本转为 Succeeded，WeChatError=0，Succeeded=1、Failed=0、Unknown=0。用户确认微信已收到且能打开正确任务详情，三个环节均已验证。
- 17:09:38 再次运行原任务 WechatProcess，返回同一成功记录，FinishedAt 保持17:08:02，没有再发一条消息。
- 首次回执 msgid 经 JavaScript Number 解析，精确整数原值未保留，已在原记录注明；v1.0.6 对后续 msgid 在解析前保留十进制字符串，并增加大整数回归。首次成功以 errcode=0、持久日志和用户实际收到为证据，不把近似编号用于回执匹配。
- 调度 Diagnostics 正常；MongoDB日志09:10:00、09:10:30（UTC，即北京时间17:10:00、17:10:30）均显示实际执行成功，WeChat.Failed=0。未造新任务验证自动新单外发，也未做多节点故障注入；新单路径由集成单元测试和调度实际运行共同核验。
- `node --test microi.uniapp/tests/repair-wechat-notification.test.mjs microi.uniapp/tests/repair-notification.test.mjs`：**42通过、0失败**。覆盖字段、跳转、商家与权限、停用与解绑、令牌、并发领取、超时、防重、旧故障受控恢复和大整数回执。
- 两个引擎已完整回读并与业务源码、V8镜像逐字节核对；同步元数据和文件mtime已校准。运行时SHA-256：`22826a31529538ea09d3b94ee66ff74ffb01f1abdd0da237ad4e58846f619747`；发送引擎SHA-256：`c00cd1a45e181c40905278416e1a18d8c6b28b20fe795e37ea6464e07e17a43b`。

后续接收人员需关注服务号，并将该微信绑定到自己的平台账号；任务中分配为有效服务人员或其它授权接收人。完成一次绑定后，本通知链路不要求每次订阅。新增报修由后台定时投递；手机提示形式仍由微信客户端设置决定。

本次只交付租户报修通知。物联网故障仍走既有流程；没有改动前端、发布小程序、更新 API 镜像或修改官方应用。四项同步适用性：复用现有官方消息应用及MCP工具，维护本项目源码、测试和文档，无需修改官方应用母版、平台中文文档或Skills。CLI/Skills为6.3.0、已加载MCP为6.2.4；后台更新受本机PowerShell策略限制，未改变系统策略。
