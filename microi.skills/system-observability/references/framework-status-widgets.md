# 框架常驻状态部件

9.0.11已发行，包含后台Mongo遥测、Latest/History、128项目录、GPU/多盘默认布局及新版展示；9.0.7基础部件继续保留。HTTP首读、有界WS/404恢复和Linux cgroup兼容是后续源码修复，尚无新发行/客户部署回执；不能用已有9.0.11版本号代替本次制品与实际运行核验。

系统设置 v8.6.21 的 ServerMinVersion/ClientMinVersion 均为 9.0.9；SaaS v8.8.31 的 ServerMinVersion=9.0.8、ClientMinVersion=9.0.9。SaaS 的结构最低版本不能证明旧 API 具有新遥测原子；按实际目标回读 Bootstrap、存储样本、历史查询与页面状态，再登记验收结果。

## 固定协议

- 主入口`platform-framework-status`：Bootstrap、Snapshot、Latest、History、GetConfig、Catalog、SaveConfig。通过已有`microi_run_engine`调用；没有新增旁路HTTP工具。Latest为受限原始Mongo样本，Snapshot为布局投影，History为时间窗。
- `V8.Method.ManageFrameworkStatus`仅允许固定官方引擎；从可信上下文取tenant/user，再查当前租户主库有效账号/等级。访问密钥会话拒绝；配置和Comfy宿主观察限定当前管理员。
- 实时引擎`platform-framework-status-live`要求`V8.Method.RequireApiEngineSocketContext()`。复用`/api-engine-socket`的Invoke/EngineMessage，只接Snapshot。WS每15秒快照，不是服务端主动push。
- 首屏先HTTP Bootstrap→HTTP Snapshot并呈现，再后台连接WS，不并发两次Snapshot。单次HTTP期限10秒；start/Invoke各5秒独立期限，某轮重连+调用最多先后两段。每轮完成后15秒刷新；失败15/30/60秒±20%抖动且封顶60秒，仅有效WS快照重置失败计数，首屏异步start不推迟HTTP刷新。
- 隐藏、身份切换及最后卸载清除期限并停止旧连接，迟到结果丢弃。404按API/tenant/user/token缓存5分钟，到期再Bootstrap；显隐/重挂不热轮询，手动retry/身份改变立即探测。匿名或缺可信用户/token保持disabled、0请求。
- 真实Runner信封的消息是`V8.Param.Message`，`V8.Param.Socket`只含连接/事件信息。测试必须使用真实同级信封，不能在夹具伪造`Socket.Message`掩盖协议差异。WS非成功业务回包也须停止该连接并尝试同一只读HTTP Snapshot，不能把truthy的Code=0当成功或永远重用坏通道。
- `microi_save_engine_code(responseType=SignalR)`是既有真实工具合同；不存在`microi_set_engine_response_type`。

## 声明式配置与升级

公开布局为`sys_config.FrameworkStatusWidgets`实体longtext，信封`{revision,config}`，固定Key=`Framework.StatusWidgets.v1`。按可信`V8.SysConfig.Id`取有效行，允许合法多启用配置；客户端不选行。Hash绑定Key、有效记录Id和实际存储原文。

管理员先GetConfig/Catalog，再正常POST SaveConfig：Key/ExpectedRevision/ExpectedHash/Config。配置≤24KiB、信封≤32KiB，provider/metric必须来自服务端目录；禁止schema含HTML、脚本、SQL、URL或任意执行键。未知结果先回读，不自动重发。不能用缓存Level/Param角色/伪造方法标记授权。

注册目录最多128个指标，最终投影快照仍最多48个，单provider最多24项、扩展provider最多8个；目录容量增加不能放宽快照与字节预算。内置多设备目录增大时，必须给既有租户硬件/业务provider留足并存空间，不能删除旧Id或靠重写客户布局规避容量。新目录须配套更新后的`ManageFrameworkStatus`原子。

NULL继承内置默认；空字符串/坏JSON为错误；widgets空数组显式隐藏，不能用逻辑或恢复默认。首期只有租户配置，没有前端编辑器/个人跨设备偏好。普通FormEngine允许未改值但从本次RowModel移除，防止并发覆盖专用CAS；目标更改/重复别名/ByWhere拒绝，保其它列和原Hook。

顶部为24px主题色圆形漩涡百分比，每6秒按`top.metricIds`轮播，最多8项；默认包括内存、CPU、GPU/显存和多卷，仅改变NULL继承的内置默认，保留已保存租户数组。不可用项跳过轮播，全部缺失才显示“—”。旧磁盘`availablePercent`在占用视图使用`100-value`；缺总量不从可用字节猜已用量。五档颜色按占用升高表达风险，未知不补零；非百分比扩展保留真实单位，不把任务数/温度画成占用百分比。

详情为圆形占用仪表，磁盘一律“已用”。侧栏仅将图标、名称和数值放在同一行，不另列WS/时间或增加矩形填充卡片。`HideFrameworkFunctions`的`FrameworkStatusTop`与`FrameworkStatusSidebar`独立控制两处；均隐藏时释放共享连接并停止请求，侧栏版权/租户内容保留。页脚为持续CSS水波；页面隐藏与卸载清除定时器，减少动态效果时停止装饰动画，折叠与亮暗主题保持可读。

单一Managed拥有者为`app.microi.sys-config`，默认扩展`platform-framework-status-custom-hook`为Tenant/CreateIfMissing，保留已有正文包括空值。SaaS仅镜像其既有共享表中的新列结构，不能携带或覆盖租户配置值。必须fresh完整已发布基线+真实标准导出增量，保全部既有数组/策略/历史；片段plan中的create_table/banner绝不能对已有表整包执行。

## 来源、共享采样与权限

本轮硬件原始样本由API节点统一后台采集，固定主租户Mongo连接池存储，不为每租户/浏览器复制整机数据。CPU/内存5秒，GPU/固定磁盘/可读温度30秒；最新值覆盖更新，历史30秒桶、30天TTL。只读前端快照从Mongo读取，后台采样/持久化失败不能触发请求现场采样；未知/过期与存储错误分开保留。

固定原子`TelemetryLatest`无客户端选路，`TelemetryHistory`只接受`FromUtc/ToUtc/Take`；Managed的`History`不调用布局/租户Hook或现场采集。UTC范围≤30天、Take≤720、节点固定当前API，返回`Rows/FromUtc/ToUtc/Take/Truncated`。每次主库复核主租户管理员；子租户管理员、访问密钥和客户端Tenant/Node/Owner/SQL/URL不能扩权。历史可用于监控曲线，但提供接口不等于全部监控图表已集成。

每卷和GPU保留自己的真实时间戳、挂载点及容量；可用GPU的显存百分比基于已用/总量，缺分母不推算。CPU/盘温度受实际驱动/硬件可见性限制，不可读保持null/unavailable，不填零、不以ACPI虚拟值或任务数量替代。注册目录≤128、最终快照≤48仍独立受限；过多设备须明确省略/截断边界。

- Snapshot根与每指标带sourceScope、resourceId、mountPoint、observedAtUtc；未知value为null/unavailable，真实0必须来自成功采样。过期保原时戳，不伪造新鲜。
- API无宿主挂载时只称容器/服务。Linux按self/cgroup与mountinfo定位当前v1/v2组；CPU max/-1仍用可见运行时CPU数并受cpuset/有限小数配额约束，首次/重置/身份改变为null。RAM仅同组usage配有限limit；无限/缺limit保留已用字节但total/percent=null，不借host MemTotal补齐。
- 磁盘排序/截断前排文件bind及伪文件系统，保留真实目录bind/overlay根但scope仍container；不是宿主所有物理盘。普通身份CPU仍按API进程/service口径，不能据它推导host数据。
- Windows后台使用固定OS API/DriveInfo采集，不接收客户端盘符；API所在盘不等于资料盘。可信主租户管理员经既有原子读Mongo样本，普通身份保持service/container范围，缓存与宿主隔离；首次CPU无有效时间窗不补0。Linux继续遵守既有容器与宿主可见性边界。
- 兼容provider的每API/resource15秒single-flight仍保留，不替代新的独立硬件后台泵。调用者取消只停止自己的等待，挂起采集未排空不并发重试。业务缓存必须含tenant和本人/管理员scope，权限每请求重新核验，不能缓存授权结论。
- 固定原生统计按tenant、owner或DB管理员、runtime type/network及两个真实native worker过滤，不读任务参数/输出/日志。native Pending/Running只是调度状态。
- 可选AI插件只读现有受信服务器配置的固定GET /queue；拒重定向、超限与坏JSON，只返回Comfy running/pending数量，不返prompt/Endpoint。跨API的分布式单采仍待实测，不能宣称已验。
- 宿主可选采集器无公网端口/业务凭据/Docker socket；固定proc文件、经设备核验的两个空目录探针、NVML、独占卷原子快照。API只读挂载。新增安装须独立审镜像digest/UID/GID/路径/设备；镜像更新不自动加权限。

## 连接与采样排错

先核同一API/OsClient/正常会话的Bootstrap及Snapshot，分别保留Code、白名单Reason、来源scope与时间戳。Bootstrap Code1不证明Snapshot成功，Snapshot Code1也不保证每个metric有值；同版租户不能武断归为同一根因。

- 404先核固定引擎安装/路由；401/403核当前真实会话/权限；均不自动扩权或写入资源。
- Snapshot的StatusCollectorUnavailable映射安全提示“采样数据暂不可用，请检查后台采样及存储”，不回显自由Msg/栈。核API采样注册、固定主租户Mongo连通/认证/权限，不能误查子租户业务库；Memory.MongoDB的ServerStatus/DBStats及Evidence.SharedStorage错误是线索，不是单凭UI断言Mongo根因。
- null/unavailable为单项暂无采样；HTTP/WS通道、Mongo存储及宿主可见性分别验，未知不补0。仅明确Supported=false/白名单Unsupported提示需升级，其它坏协议仍为响应异常。Mongo故障不能回退现场采样假成功。
- 新修复的浏览器/容器回归、原已发行11、目标实际部署分别记证；通用MCP查询、私有源码同步或文档嵌入不等于运行时升级。

## 宁展示例与验收

独立`nz-framework-status-provider`仅按真实Owner范围/当前DB管理员统计，排除明确验收SeedBatch；成功需原生任务和输出记录。计数是业务任务，不冒充作品/输出文件/客户验收/收入。终态成功率注明全部时间，分母零为null；用户全量数仅管理员。租户Hook只能登记固定受保护provider，不能由前端提交EngineKey。

至少验证：50并发单采、作用域/撤权、过期/取消/挂起、坏配置、显式空、真实SQL CAS及普通表单不覆盖新版本、CreateIfMissing保全、源/镜像/应用分别核对。Node/Jint/SQLite/组件编译不是MySQL/SignalR/宿主/浏览器验收；按层如实报告缺口。
