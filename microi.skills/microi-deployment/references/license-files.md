# 自助签发与文件部署

官网个人中心 `/profile.html#/license-files` 使用官方固定连接的本人会话。
先调用 `official_account_licenses` 的 `Action:"Capabilities"`，只有服务端返回
`CanGenerate:true` 才显示独立菜单；账号必须是有效 `Personal/Enterprise`，不能按
浏览器缓存、账号名称、等级或手工传入的 `LicenseType` 放行。

签发复用 `/api/License/Apply`，填写 HID、公司、联系人、电话、版本、两个到期时间、
备注及当前授权账号密码。官方验证码策略由 `/api/License/GetCaptcha` 决定。
密码只存在本次请求内存，完成或离开页面立即清除，不写日志、本地存储、源码或交付记录。
账号权益与最终签名仍由可信后端验证；个人版不能扩大为企业版，期限不能超过权益。

「账号授权到期时间（UTC）」为空的个人版或企业版账号可在官网或 `/#/license` 在线申请时选择「永久」。显式永久沿用现有签名字段 `ExpirationDate`，使用 `9999-12-31T23:59:59Z`，授权服务仍需复核账号权益。`/#/license` 将永久授权显示为「永久有效」。运行授权与更新服务分别计期，更新服务留空默认一年。

`official_account_licenses` 默认列表仅含本人摘要、每页20条。下载使用
`Action:"Download", RecordId`，在主库重新核验当前账号、本人 `ApplyUserId`、
已签发状态、未撤销和未过期，再按需返回 `microi.net.lic` 正文；不预取全部文件。
同一HID重新签发沿用原授权记录，不承诺历史签名文件永久保留。结果未知先查记录。

客户 `/#/license` 的上传入口在已授权和未授权状态都可用。文件不超过1MiB，
客户端仅预检JSON信封；真正的RSA签名、HID、期限及主租户管理员权限由现有
`/api/License/WriteLicenseFile` 验证。不能用普通HDFS上传替代授权部署。
客户只取得签名文件，不取得签发私钥。子租户继续只读；本机写入成功但恢复节点登记失败
必须报告部分成功，刷新状态后再决定恢复操作，不能盲重传。

资源归属为SaaS引擎v8.8.40中的既有Managed接口，无新增C#、配置或MCP专用写通道。
既有 `microi_get_engine_code`、`microi_save_engine_code`、`microi_run_engine`、
官方资源发布与回读即可维护。官网/PC源码、应用包发布、客户部署分别验收。
