# 中文官网文档到 Skill 的责任映射

本表覆盖 `microi.doc/docs/doc/` 下除 `about/update-log.md` 之外的全部中文
Markdown。第一列是相对 `microi.doc/docs/doc/` 的路径；第二列 Skill 名必须与
`microi.skills/<name>/SKILL.md` 一致。

| 中文文档 | 责任 Skill | 覆盖重点 |
|---|---|---|
| `about/faq.md` | microi-system-delivery, microi-deployment | 常见问题、能力边界和故障路由 |
| `about/microi-training-syllabus.md` | microi-system-delivery, business-blueprint | 培训知识域和交付全景 |
| `about/partner.md` | microi-system-delivery | 信息型页面；产品与交付能力索引 |
| `about/template.md` | microi-system-delivery | 信息型页面；官方内容模板 |
| `form-engine/all-form-component.md` | microi-form-engine, microi-form-layout | 当前控件配置、日期精度、物理类型、业务编号/历史编码、自动编号/只读预估和布局 |
| `form-engine/form-custom-control.md` | microi-form-engine, microi-client-frontend | 定制控件、前端扩展边界 |
| `form-engine/form-datasource.md` | microi-form-engine, microi-datasource-mapping | 选项数据源、逐字段关联回填/清空/异步代次、快照和回显 |
| `form-engine/form-engine-info.md` | microi-form-engine, microi-client-frontend, v8-crud-api | 表单模型、工具栏、可读记录标题、字段定位、列表预热与详情刷新、紧凑密度、草稿查看、差异对比及恢复 |
| `form-engine/form-field-info.md` | microi-form-engine, microi-form-layout, v8-table-event | 表单/字段属性与事件、TableAlign、普通字段与折叠分组及页签各自的图标说明 |
| `form-engine/model-engine.md` | v8-template-engine | 表格/表单模板 |
| `getting-started/docker-run.md` | microi-deployment, vision-engine, v8-mq-mqtt, v8-tcp-integration | Docker 部署、负载均衡与 SignalR 直连及协商回退、MQTT/TCP 接入、历史独立编排、群晖CPU视觉双服务及可选行为模型与验收 |
| `getting-started/docker-run.md#吾码服务器运维面板` | microi-deployment, microi-ui | 独立服务器面板、Docker 插件版本、Nginx/SSL、冷备份恢复、共存与 Ops 迁移 |
| `getting-started/local-run.md` | microi-deployment, microi-client-frontend, playwright-e2e | 源码本地运行、URL 切换 ApiBase/OsClient 与并行浏览器隔离 |
| `getting-started/source-code-architecture.md` | workspace-conventions, microi-system-delivery | 多仓源码边界、模块地图和修改路由 |
| `getting-started/start-use.md` | microi-system-delivery, module-engine | 快速使用和首个模块 |
| `getting-started/win-install-microi.md` | microi-deployment | Windows 部署 |
| `edition-comparison.md` | microi-system-delivery | 信息型页面；版本授权、续费边界和选型建议 |
| `index.md` | microi-system-delivery | 产品能力总览和知识路由 |
| `more/copy-module.md` | module-engine, app-store | 模块复制、迁移和依赖 |
| `more/password-policy.md` | v8-security, microi-system-delivery | 密码强度、首次登录强制改密、旧账号兼容、活动会话与原子提交回执 |
| `system-engine/left-tree-descendants.md` | microi-left-right-layout, module-engine | 上级树节点按授权后代范围加载、标量/JSON组织关系与跨租户应用升级 |
| `system-engine/mci-button-states.md` | microi-ui, ui-design | 按钮文案/图标布局、加载/禁用/聚焦状态、主题对比度及可访问名称 |
| `more/db-dictionary.md` | microi-db-schema | 核心表和字段归属 |
| `more/dos-orm.md` | dos-orm, v8-sql-query | ORM 查询、参数和事务 |
| `more/dos-result.md` | v8-utilities, v8-crud-api | DosResult/DosResultList 返回协议 |
| `more/enterprise-ai-development-series.md` | microi-system-delivery, microi-form-engine, module-engine, v8-api-config | 信息型页面；企业 AI 开发课程与平台引擎实践索引 |
| `more/hdfs.md` | v8-file-upload | 分布式文件存储、URL、本机原始流断点续传、固定 Primary/BackupPrivate 私有备份及显式 BackupPublic 最终文件公开、普通上传日额度排查和调额、MCP 专用上传免计日额度、原字节与匿名有界回读 |
| `more/identity-verification.md` | v8-security, v8-utilities, microi-sso, microi-system-delivery, microi-microservice, app-store, v8-saas-multi-tenant | DiyToken、登录配置与只读 MCP、本人绑定、企业微信/钉钉/飞书应用标识与私密 Secret、Passkey/TOTP、企业 SSO 与严格人脸 |
| `more/office.md` | v8-export-import, microi-microservice | Office 导入导出与在线编辑集成 |
| `more/security.md` | v8-security, v8-sql-query | 平台安全和兼容基线、业务接口禁止客户端 SQL 与受权控制面边界 |
| `more/sso.md` | microi-sso, v8-security, app-store | 双向 OIDC/SAML2/CAS、账号映射、协议端点、安全基线、商城发布与验收 |
| `more/sys-config.md` | v8-utilities, microi-deployment, microi-client-frontend, ui-design, v8-security, v8-api-config, dos-orm, microi-frontend-sdk | 系统/租户配置、外观、密度与框架显隐；9.0.2支付原始协议、元数据MCP/秘密分离、固定StopHttp业务适配、永久幂等和独立验收 |
| `system-engine/ai-engine.md` | ai-engine, v8-http-integration, microi-ai-application | 在线技能表单、MCP 服务发现与确认、模型代理、License、V8.AI、对话与跨端权限 |
| `system-engine/ai-short-drama.md` | ai-engine, microi-ai-application, page-engine | AI 短剧制作阶段、导演画布、媒体执行、作品与算力运营概览 |
| `system-engine/ai-cpu-timeline.md` | ai-engine, v8-file-upload, job-engine, v8-security | 本人私有素材探针、原生CPU有声剪辑、受保护上传音频检查收据、独立队列与分层验收 |
| `system-engine/ai-local-speech-s2v.md` | ai-engine, job-engine, v8-security | 本地预置音色配音、声音驱动视频、共享GPU准入、本人强引用、口型与真实媒体验收边界 |
| `system-engine/ai-cad.md` | ai-engine, v8-api-config, microi-ai-application, app-store | 吾码接口引擎到 SolidWorks 桌面插件的参数计划、模型回读、BOM 与图纸交付边界 |
| `system-engine/digital-human-live.md` | ai-engine, microi-microservice, app-store, playwright-e2e | 自建数字人直播、本机推理、话术知识、OBS 接入、4K 功能截图与实测边界 |
| `system-engine/ai-employee-center.md` | ai-engine, job-engine, v8-security, microi-microservice | AI 员工职责、任务依赖、草稿验收、执行租约和 OpenClaw 节点 |
| `system-engine/ai-data-analysis.md` | ai-engine, v8-security, v8-saas-multi-tenant | 权限感知 Schema、NL2SQL、实时经营分析、追问与数据边界 |
| `system-engine/business-model.md` | business-blueprint, ai-engine, v8-sql-query | 对象与关系、指标发布口径、数据血缘、数据库聚合和授权 |
| `system-engine/ai-creative-studio.md` | ai-engine, v8-image-processing, v8-file-upload | 图片、视频、音乐、29 项图像工具、HDFS 结果与创作安全边界 |
| `system-engine/ai-platform-governance.md` | ai-platform-governance, app-store, business-blueprint, page-engine | 门户、身份、配置、发布、服务韧性、Trace/日志、资产协作与可恢复导入 |
| `system-engine/ai-workflow-suite.md` | business-blueprint, v8-workflow, microi-system-delivery | AI 工作流、蓝图、业务本体工程、状态机、自动化流和流程挖掘 |
| `system-engine/system-observability.md` | system-observability, performance-testing, v8-debugging, microi-microservice | 系统日志、Trace、热点接口、资源监控、网络流量归因、安全治理、AI/MCP 与商城交付 |
| `system-engine/framework-status-widgets.md` | system-observability, microi-client-frontend, v8-api-config, microi-deployment, app-store | 顶部与侧栏状态、WS定时快照、宿主/容器来源、可信provider、布局CAS和默认升级保全 |
| `system-engine/app-store.md` | app-store | 应用移植、业务数据选集与快照、目标角色授权、租户配置和附件、安装升级回滚、公开 API 与历史版本预览 |
| `system-engine/databases.md` | dos-orm, v8-sql-query, microi-deployment | 扩展数据库与迁移 |
| `system-engine/datasource-engine.md` | datasource-engine | 数据源定义、执行和供数 |
| `system-engine/cache.md` | v8-cache-pattern, v8-saas-multi-tenant | L1/L2 架构、租户 Redis、Pub/Sub 失效、V8 安全代理与 Redis 管理器 |
| `system-engine/file-manage.md` | v8-file-upload, microi-client-frontend | 文件柜、公私桶管理、在线预览、回收站、跨平台与 MinIO 同步 |
| `system-engine/job.md` | job-engine | 调度、后台任务和分布式恢复 |
| `system-engine/micro-app.md` | microi-microservice, microi-ai-application, microi-deployment | 前端微应用入口、后端多语言与 gRPC、私有镜像发布、双端私有源码拉取回执、三方合并和版本校验 |
| `system-engine/multi-end-client.md` | microi-client-frontend, microi-mobile-app-quality, microi-uniapp-frontend | PC/WebOS/UniApp/App 边界、5+ 注入与签名包启动验收、统一快捷登录、租户长效会话、地图服务、单列安全区、持续动效与公开交付 |
| `system-engine/microi-ui.md` | microi-ui | Microi.UI 组件和主题 |
| `system-engine/message-notification.md` | message-notification | 统一消息通知微服务、原 mic_msgset 多通道配置、MCP/Skills、租户/产品版本与帐号范围、后端重启领取、居中弹窗与 SignalR/轮询恢复 |
| `system-engine/module-engine.md` | module-engine, v8-menu-buttons, v8-template-engine, microi-mobile-app-quality, microi-left-right-layout | 菜单统计、复合列/卡片、业务编号展示、真实追溯、按钮角标、节点V8结构化OR筛选和页面入口 |
| `system-engine/mq.md` | v8-mq-mqtt | RabbitMQ 租户连接、队列规范化、事务发布、消费确认、有限重试、幂等与多节点运行 |
| `system-engine/mqtt-engine.md` | v8-mq-mqtt | MQTT Broker、SaaS 认证、Topic ACL、V8 事件、设备路由、下行与生产部署 |
| `system-engine/page-engine.md` | page-engine | 界面引擎 JSON |
| `system-engine/print-engine.md` | print-engine, v8-frontend-events | 服务端模板打印与蓝牙直连边界 |
| `system-engine/bluetooth-printer.md` | v8-frontend-events, print-engine, microi-client-frontend, microi-microservice | GP-M322 与 CC4 双型号、TSPL/CPCL/ESC-POS、BLE/SPP、微服务平台普通打印桥、旧 V8 兼容及实机验收 |
| `system-engine/report-engine.md` | report-engine | 虚拟报表和导出 |
| `system-engine/saas-engine.md` | v8-saas-multi-tenant, microi-deployment | 企业统一目录、选择性纳管、子系统角色、统一改密、移出成员与退出纳管、HTTP(S) 免登录切换、MCP 回读；租户识别、开库租约与版本；官网授权签发与客户上传验签 |
| `system-engine/search-engine.md` | search-engine | Elasticsearch 索引和查询 |
| `system-engine/email-engine.md` | email-engine | 邮箱系统、源码商城安装、账号维护、收发同步和邮箱 MCP |
| `system-engine/spider-engine.md` | spider-engine | 浏览器采集和 Worker |
| `system-engine/ocr-engine.md` | ocr-engine, v8-file-upload, v8-saas-multi-tenant, v8-security, microi-frontend-sdk | 图片/发票PDF、有界视频与可信流、本人持久任务、超时排错、独立模型服务、租户配置和V8/HTTP/MCP验收 |
| `system-engine/vision-engine.md` | vision-engine, ai-engine, microi-microservice, app-store, v8-security | ONNX 视觉特征、样本匹配、视频脸框与有界跟随、授权图库与私有示例、异步候选复核、微服务与商城交付 |
| `system-engine/translate-engine.md` | translate-engine | 多语言与翻译供应商 |
| `system-engine/unity-integration.md` | unity-integration, v8-api-config, microi-client-frontend | Unity UPM、WebGL/Windows、多人租约、公屏、DiyToken 与 V8 通讯边界 |
| `system-engine/visualization-engine.md` | page-engine, microi-ui, microi-microservice | 3D、LIS 型材库、CAD、goView 与数据大屏能力边界；空间合批、透明/AO、完整手势、安全镜头、纯读取诊断和同DPR连续交互验收；世界坐标玻璃牌、实际相机裁剪与异步场景原子提交；真实ModelKey实例与CAD细部绑定、静态AO的T·R·S/独立UV1/非色彩/合批核验、限定族有界并集与来源保全；明确暂停的完整AO结果复用与真实输入/资源失效验证 |
| `system-engine/wf-engine.md` | v8-workflow | 工作流设计和事件 |
| `v8-engine/ai-apiengine.md` | ai-engine, v8-api-config, microi-system-delivery | AI 编程与短提示词；完整开发默认清单覆盖原推荐提示词 1–8 |
| `v8-engine/api-engine.md` | v8-api-config, v8-utilities | 接口上下文、配置、分布式锁续租和调用 |
| `v8-engine/apiengine-index.md` | v8-crud-api, v8-api-config, v8-sql-query | 接口引擎实战、参数白名单与禁止客户端 SQL 的生成规范 |
| `v8-engine/form-engine.md` | v8-crud-api, v8-formengine-http, module-engine, microi-form-engine | FormEngine API、HTTP、原生查询身份/统计范围与按表主库策略 |
| `v8-engine/mcp-server.md` | microi-system-delivery, microi-codex-installer, v8-security, v8-saas-multi-tenant, v8-export-import | PDF 文本提取发现、企业目录固定引擎发现与回读、MCP 工具、命令行通道、权限、审计、文件、日志、备份与访问密钥 |
| `v8-engine/microi-agent.md` | microi-codex, microi-codex-installer | Microi Agent桌面安装、WorkBuddy原生路径及信任边界、宿主工具发现、官方CLI调用、诊断与更新 |
| `v8-engine/v8-client.md` | v8-utilities, v8-frontend-events, v8-table-event, v8-http-integration, v8-security, ai-engine, print-engine, uniapp-mall-assets | 全部前端 V8、日志/评论/版本四阶段事件及真实写入回执、平台 AI、强身份验证、扫码与文件边界 |
| `v8-engine/v8-server.md` | v8-utilities, v8-table-event, v8-api-config, v8-http-integration, v8-security, ai-engine, v8-sql-query, v8-export-import | 全部后端 V8、PDF 文本层与 OCR 选择、活动事件同父事务/空配置兼容、强身份票据、平台 AI、影视可信 JSON/Stream/模型与管理员文件镜像、永久回执及 0–100 MiB 私有流边界、专项路由及可信服务端 SQL/绑定值边界 |
| `v8-engine/vs-code-plugin.md` | v8-explorer-tree, microi-client-frontend, workspace-conventions | VS Code 插件、Microi CLI、AI/MCP 初始化、类型、资源树和共享工作区 |
| `v8-engine/where.md` | v8-crud-api, v8-sql-query | 参数化 `_Where` 条件 |

## 维护规则

- 中文文档新增、删除或移动时，同一变更必须更新本表。
- 一篇文档可以有多个责任 Skill，但第一个应是主要承载者。
- “责任 Skill”不是把全文复制过去，而是保证 AI 能发现能力、调用正确 API、
  遵守安全边界并找到详细参考。
- 方法签名发生冲突时回查当前源码；文档旧写法仅作为兼容说明。
