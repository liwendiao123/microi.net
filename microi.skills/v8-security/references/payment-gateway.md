# 原生支付与业务事务边界（9.0.2）

后端9.0.2与系统设置v8.6.16提供微信直连Native/H5、支付宝国内电脑/手机网站支付。先部署全部API节点再安装责任应用；商户未就绪保持新订单关闭，不将源码、配置存在或离线测试当成真实支付验收。

- `microi_manage_payment_channel`只经固定Managed接口`platform-payment-channel-metadata`执行Inspect/SaveMetadata。当前有效平台管理员重新鉴权，拒绝AccessKey；ExpectedVersion/确认串保护更新。只回安全状态、Ready、版本、指纹和HasSecret。
- 私钥、APIv3密钥和平台验签材料仅通过专用HTTPS后台窗口录入，不进入MCP、可编辑V8、普通表单、URL或日志。`PaymentGateway.*`由当前租户`mci_system_setting`认证加密、唯一ConfigKey及不可变revision托管，绑定真实租户与键；通用私密工具不能改删或揭示。公开商户元数据与秘密在同一版本化配置原子维护，这是支付协议专属存储，不改变普通公开系统配置的归属规则。
- `POST /api/payment/admin/channels/{channelKey}`读取有界原始JSON，没有秘密`[FromBody]` DTO。回调固定`POST /api/payment/{tenant}/{channelKey}/{revision}/notify`，先验证完整原始字节、重复头、签名、机构身份和冻结订单，再进入业务。这里`tenant`是回调URL中的租户段，对应Controller的`osClient`，`revision`要求整数；不是请求体可覆盖的当前用户租户。它是薄Controller处理原始协议与独立事务寿命的已审例外，不授权普通业务新建Controller。
- 业务引擎固定于可信配置，启用且`StopHttp=1`。首行调用无参数`V8.Method.RequirePaymentGatewayContext()`并检查Code=1；宿主证明绑定真实租户和精确引擎、一次消费，不信任JSON中的CurrentUser、Amount、Paid或`_TrustedServerInvocation`。
- Prepare事务冻结原订单、产品、通道、revision、商户、App、金额及积分→结束事务→机构网络→独立Record/Apply事务。网络不跨订单/钱包锁。回调与查单进入同一Apply；持久提交后才能微信204/支付宝success。
- inbox、trade、ledger的业务键必须有永久物理唯一约束，不能包含IsDeleted或因软删除重开。实际入账前检查真实索引；订单、钱包、账本、交易证据与outbox同一SQL事务提交。首期数据库适配仅MySQL家族，其它Provider拒绝。
- 停用新订单不阻断旧单查单/回调。未知结果保留同一订单先查单；不能把未验签404当成机构未创建。需人工核对进入ReconciliationHold，不伪造失败重充；记录调查完成不代表补积分或退款。
- 普通/慢SQL日志都须按敏感参数标签脱敏，包括密文和支付入口。密码学、真实MySQL原子性、应用安装、原菜单/手机页面、真实商户支付分层留回执；退款、JSAPI、小程序和服务商未实现时明确列为未覆盖。

## 专用HTTP协议与身份边界

以下路径来自正式 `PaymentGatewayController` 与 `PaymentChannelAdminController`；除机构回调外均以真实DiyToken确定租户，拒绝AccessKey会话。参数名表示路径片段，不接受用户自报金额、积分、owner或付款状态。

| 方法与路径 | 授权与请求合同 |
|---|---|
| `GET /api/payment/admin/channels/{channelKey}` | 当前有效平台管理员；只读安全配置状态，不回秘密或密文。 |
| `POST /api/payment/admin/channels/{channelKey}` | 当前有效平台管理员、真实HTTPS、原始JSON白名单与版本CAS；正文ChannelKey须匹配路径。秘密仅在此专用边界录入。 |
| `GET /api/payment/channels/{channelKey}/availability` | 已登录本人；只读可用性，未就绪返回Available=false，不因此授权创建订单。 |
| `POST /api/payment/orders/{businessId}/create` | 已登录本人；JSON只允许ChannelKey和Product，订单金额/积分来自可信业务Prepare。未知结果保留原businessId查单。 |
| `POST /api/payment/orders/{businessId}/query` | 已登录本人；原订单owner校验，只返回状态，不返回买家、机构请求或商户材料。 |
| `POST /api/payment/{tenant}/{channelKey}/{revision}/notify` | 机构原始回调，不靠浏览器登录；严格验签和订单绑定，持久提交后才应答成功。 |
