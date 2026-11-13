# 可信录像时间轴（v1.9.11）

实时算法`/2`必须保留本次原始检测框与关联搜索窗的区别。新强检测立即以Candidate显示，不能等待跨帧确认而漏掉快走者；人体的宽关联窗不得画出来。ByteTrack单独保存本次检测位置，lost轨迹不输出；新目标双模型弱侧最低.3，强局部补检只接续已存在目标。用移动约一个身宽、后进入和空帧回归检查即时出框、同ID关联、原框尺寸和删除，不把这些合成测试当真实精度。

实时单画面通道1.10.2可选固定RF-DETR Nano 384主检与YOLOX-S640按需补检。新高分目标须有两模型的同帧位置证据，旧轨迹可用低分真实检测关联；仅新种子或既有轨迹缺强检测才补检，不按样例坐标、人数或延长丢失框来提高覆盖。模型摘要、算法标识、原JPEG摘要/PTS/代际都须校验。CPU延迟与实际覆盖分别实测，同源录像调优不替代独立盲验。

公开对象登记最低依赖 API 8.8.8 的可信已完成上传证明，时间轴/独立快脸需要节点1.9.8和应用1.9.11接口字段。当前商城发布链未投影ServerMinVersion安装门禁；必须核验实际版本与能力，不能把文档版本要求当成已强制安装限制。

本节约束新路径；生效前须分别完成应用、接口/表字段、节点镜像与目标部署验收。旧节点本地媒体和中继兼容保留，不能仅升级页面就称新时间轴已部署。

## 来源与有界计算

- 正式示例播放文件属于租户明确授权的 FileServerBak 公开对象；浏览器播放零起点 H264 MP4。H265 原片另行保管，不能将原片可下载当作浏览器可解码。节点 `/data` 仅是有界计算缓存，不长期复制整片或把临时媒体目录当正式对象存储。
- `BackupPublic`公开下载须有素材授权；已校验的备份对象不因页面Failed to fetch而重新上传或换低清副本。原件、转码播放件、原生解码像素、展示JPEG和浏览器送检帧分别记录字节/摘要与尺寸，转码说明保留来源/编码/PTS起点，缩图再放大不算恢复原片质量。播放验TLS、MIME、HEAD大小、Range206/Content-Range及正式Origin的CORS，不用对象可下代替精度验收。
- 管理员通过 `platform-vision-media.RegisterObject`，从 `V8.Method.GetCompletedPublicUploadProof` 获取 Completed、公有回读通过的对象Id、存储绑定、完整SHA、大小和私有上传manifest分块SHA。URL和块摘要不能来自浏览器自行声明。目录、游标与逐帧投影分别用固定域封存。
- 节点只在固定API、当前DiyToken及 `VisionMediaGrant/1` 专用签名请求通过后使用 `VisionRemoteObject/1` 授权；绑定tenant/owner/object/session/generation/sequence/rules/model。首版 `timelineTransport=direct`，不经中继转运用户Token。
- Range固定HTTPS来源与规范ASCII路径；校验全公网DNS、TLS主机并固定连接IP，无重定向/任意URL。服务器可信1MiB或16MiB块逐块验SHA，32MiB缓存、64MiB作业总读取预算；失败保持明确错误，不能静默下载全片。
- 既有FFmpeg只访问本进程127.0.0.1随机路径桥；限定mov/dref关闭，桥无公开端口、无Docker服务、无任意代理。取消必须等待本次原生操作退出才释放共享推理锁，finally关闭本次桥与进程。

正式页面Origin与已登记节点地址是两个配置边界。节点`origins`须精确包含地址栏的协议/主机/端口，验证OPTIONS和实际响应；另一个API别名或静态预览通过不算正式入口通过。普通capabilities继续鉴权，CORS不是匿名授权；匿名试用另需默认关闭、显式启用的独立Managed入口及专用限额票据，不能作为登录或节点故障时的自动回退。

### 公开试用与登录时间轴隔离

`platform-vision-public-trial`的`Bootstrap/Open/Frame/Read/Cancel/Close`不建立用户或DiyToken，
识别、目录和Read每次重读唯一启用默认profile的`EnablePublicTrial=1`（默认0）。公开Example同时核当前
ExampleVideosJson白名单、Ready/IsExample、RegistrySeal与FileServerBak规范路径；撤销即时生效。
Camera只传临时JPEG，不能从参数指定任意媒体URL。普通Grant/AcceptFrame/身份/图库仍要求登录。
安装包不含启用值或客户素材。Read/Cancel/Close只限本票；正文日志关闭，不建账号，不开放私有录像、上传管理、身份/人脸模板、图库、样本、考勤和正式告警。

平台与节点`POST /public-trial`采用独立的`VisionPublicTrialRequest/1`请求和
`VisionPublicTrialResult/1`响应域，绑定tenant/session/requestId/短效时刻及payload；
HMAC密钥不出可信后端。浏览器票据5分钟，绑定IP摘要/profile/session/source；每票30帧，
最短2秒、JPEG≤512KiB；Example与Camera默认采样均长边≤640且总像素≤409600。
v1.9.24恢复此默认，不放大小源，节点同时核输入长边与总像素；实际入口与节点状态分别回读。
Open按每IP每可信登记来源6次/固定10分钟窗、聚合60次；Camera单独6次，不能自造来源Key。
本检查路径租户120帧/10分钟、匿名native单在途，原30帧、TTL与全部V9门不变。
每票最多1次独立手机证据下的1B复核；帽子仍走专用CPU，缺证据/故障保持Unknown。

公开入口的通用不可用提示先对照Bootstrap的`DataAppend.TrialError`。
`TrialNodeUnavailable`须检查登记地址及平台到节点`POST /public-trial`的实际响应，
不能以浏览器GET `/health`成功替代；分别核DNS/TLS/网络、反代和节点拒绝分类。
不重启健康模型猜原因，不关闭验签、证书校验或扩大匿名范围；票据、签名和密钥不进日志。
Bootstrap只对明确transport/节点暂不可用/后端5xx做有限退避；initial加最多两次自动重试，
人工仍受single-flight、冷却与本地6/60秒门限制。权限/策略/签名/目录/禁用/429不自动重试，
取消使旧代际无效，忽略abort的transport未settle前不发新请求，晚成功不能恢复已关闭页面。

公开入口须复用原监控单画面/工具栏/概览，不因匿名能力另建双播放画面。
独立公开模式不因缓存Token非空自动进入私有API；只有用户明确进入工作台才权威验证会话，
宿主身份仍按DiyToken校验，认证失败不能降级开放私有业务。到期/30帧耗尽时先Close确认
nativeDrained再Open，保原限额；120秒过期清理宽限只允许Read/Cancel/Close，不接受Frame。
撤销启用或目录故障仍允许原IP/受保护票据执行Close/Cancel及排空，Cancel不返回候选正文；
Read继续核启用与示例白名单，不借清理宽限延长读取授权。

匿名示例可复用V9真实trackId、同帧faceBox和固定失效门；准确显示按原PTS0.2秒步进，
墙钟仍串行且最短2秒，不能称实时满帧率。Camera实采2秒不承诺跨帧连续；新会话、遮挡、
超0.6秒PTS缺口、3秒墙钟闲置和原预算失败均如实重锚/Unknown，不扩大门限换稳定率。
浏览器逐帧核会话/source/generation/sequence/PTS及实际送检Base64摘要，只将候选画在同张JPEG上。
手机证据仅取该帧实际人体NN anchor/recovery的原检测输出，纯跟随帧缺独立证据时保持Unknown，
不重复运行第二次人员模型、不借上帧手机框补推断。占用率/离岗等无正式时间轴依据显示未知。
结果只含匿名人员位置与分项候选，`assurance=Candidate/accuracyValidated=false/formalBehaviorCount=0`，
不写正式时间轴统计、媒体库、身份、样本或图库。取消撤销发布，原生完成前不释放唯一槽；
关闭、过期和离页均须记录清理结果，不能把Cancel响应当native已停。票据/图片/签名不进URL、
普通日志或长期证据。浏览器原片播放、公开640/409600送检采样、原640人员神经网络输入与原生帧
显示是不同通路，不能互作精度证明。v1.9.23的Example1280/921600试验不作为默认：正式画面出现
前景风扇人员误检；既有25对录像主目标覆盖25/25，但正确同ID且含Tracking最长仅1.2秒，未过原2秒门。
覆盖、空框数或相邻ID复用均不等于全景精确率、稳定率或独立90%；恢复640也不证明旧模型通过。
私有1280通道及NN640默认的历史结论分别保留，真实手机与摄像头另验。

以下新增组件均为Managed，完整登录与公开试用各守自己的授权边界：

| 组件 | 策略 | 职责 |
|---|---|---|
| `platform-vision-monitor` | `Managed` | 授权巡检会话、人员准入、时间轴复核与报告 |
| `platform-vision-edge-relay` | `Managed` | 当前用户与租户的受限节点中继能力 |
| `platform-vision-edge-media` | `Managed` | 受限中继媒体与分片读取 |
| `platform-vision-media` | `Managed` | 可信录像对象、租约、原时刻窗口与封印回读 |
| `platform-vision-public-trial` | `Managed` | 默认关闭的受限匿名示例/相机试用，与登录业务隔离 |

### 正式来源与持久编排

正式页面的浏览器 Origin 必须精确进入节点 `origins`；登记公开节点地址不自动完成 CORS。
别名 API、本地或服务器预览通过不能代替正式入口，须同时核预检与实际响应的 CORS、TLS、
身份和分项能力。命令行200而浏览器Failed to fetch时先查这些边界，不重装模型或把连接异常
当未配置；日志只留origin/path与安全状态，Token、完整Header和签名query不落档。

长期运行组合保持一份持久Compose事实源，固定实际镜像、限额、模型只读挂载及私网服务名。
宝塔文件缺失先核项目登记的绝对路径、文件名与相对挂载解析，不在错误目录另建空编排。
迁移保留raw inspect并比较完整实际Mounts语义，不以Binds表示或数组顺序差异替代实际差异；
回滚恢复原配置和运行镜像组合，历史base指向旧镜像时必须包含正确overlay。不要启停无关服务。

## 原时刻与展示

- 默认单帧窗口、一个在途请求，按0/1/2秒固定媒体游标连续分析，不按播放时钟跳点；协议最多8帧不是弱CPU应请求8帧。Grant约110秒、作业120秒，超时不延旧框；已Accept的帧仍通过ReadWindow权威回读。
- 准确率优先模式默认等待已接受、显示窗口已回读的连续区段；可显式切换流畅预览，未知不计入有效统计。无效但已分析的帧可观看，不变成有效观测；最后不足一秒按实际覆盖报告。手动暂停撤销播放意图，等待门不得用晚回执重开。seek仅切显示与ReadWindow，不重置分析游标；单在途回读只保留最新定位意图，最多3次退避，空回执不是成功。
- TimelineFrame包含实际PTS、requestedTime、frameId、imageSha256和完整来源绑定。平台逐序号CAS保存OriginalFrame/Result/State，不把前瞻统计写到当前session.ResultJson。浏览器只在原PTS到达时显示相应统计；实际解码帧回调建立纹理锚点，遮挡/断流/过期清除，不能把旧框硬贴当前画面。
- 准确优先暂停等待时也要投影已回读窗口：若视频仍停在同一已解码原时刻，采集该帧的灰度纹理后再恢复播放，不能只依赖播放中的帧回调。原时刻短窗口可直接绘制可信框；短窗口之外必须通过当前纹理跟随，不扩大旧框容差或修改考勤。
- 手机只用一个视频解码器、小灰度纹理缓冲与有界轮询，不下载神经网络。脸框独立验证；可跟踪同帧真实人体来辅助脸位移，但不能补造未检测到的脸、身体或身份。
- 切服务前固定原作业连接快照，取消不能请求新节点。倒退清未来行为候选；历史通过ReadSummary只读查看，不猜分析代次或继续旧考勤。恢复识别关闭本人的旧Active会话并新建，导出按权威历史摘要标明分析范围与覆盖率；ThroughTime以前最近已接受帧的累计摘要不等于完整事件清单，行为只含该最新帧复核。

## 独立快脸定位

节点1.9.8的 `/face-locations` 只接受已登记HTTPS直连与现有DiyToken。独立YuNet实例、单线程执行器和单并发锁，不排RF队列、不积压旧帧；最大640像素/1MiB。响应使用VisionFaceLocations/1独立签名域，绑定当前租户/用户/会话/原时刻/原图SHA，只输出真实脸框与质量；无身体、向量、裁剪、图库或员工身份。

前端最多单在途、最高2Hz，隐藏/暂停/换源取消，原图灰度纹理有界跟随。快脸叠层不得修改人数、无人、身份、行为或考勤；未检出脸不是无人。单模型70ms不能当作鉴权网络和RF并发后的端到端时延，需另测P95与物理手机温控。

## 当前画面人体定位与服务器跟踪

录像默认连续播放时，历史分析从零逐秒推进不能承担当前画面的唯一定位来源。播放、相机与监控均应自动开启独立当前帧通道；它不能按播放时钟跳过历史考勤，也不能把位置框转成员工身份。

当前行为候选应使用节点缓存的原帧引用（用户/租户/会话/序号/时刻/图片摘要绑定），不能接受浏览器自报框。结果保留原采样时刻与 Candidate/Unvalidated，不提交正式考勤或行为数量。小目标 DetailInsufficient 与模型 ReviewTimedOut 必须显式保留；模型已配置不等于完成复核或准确率达标。Linux MPEG-TS 回归必须在实际交付镜像执行，不能以 Windows 同用例通过替代。

节点源码候选 1.9.9 的 `/person-locations` 使用 `VisionPersonLocations/1` 独立签名域，绑定当前登录用户、租户、会话、原采样序号/时刻/图像摘要和模型摘要。只有目标 capabilities 实际声明并且普通帐号真实推理通过，才能称已接通；发布页面不等于部署节点。未验收基线、未知区域、局部人体、模型置信度和训练集命中都不能证明 90%。

慢检测需要跟踪时，应评测真实当前像素的服务器跟踪，分别限制原帧缓存、原生线程、重放年龄、目标数和 CPU。KCF/CSRT 的 `update=true` 本身不是当前人仍存在的证据：必须测试遮挡、换景、纹理相似物和人员消失，验证当前外观并清除失效框。手机继续禁止连续神经网络推理；服务器跟踪的效果、丢框率、NAS P95 和物理温控需独立验收。

### 当前帧候选协议与跟随验收

应用 1.9.16 / 节点 1.9.9 的当前帧通路仍是候选。节点须实际声明 `serverTrackingReady`、协议、传输方式和已登记算法，前端在建会话时快照固定算法；不能由响应自行切换或接受未知算法。此通路与连续历史统计、身份、图库和行为证据分离。

- `/tracking-frames` 返回独立签名 `VisionTrackingFrame/1`，绑定 tenant/owner/session/source/generation/sequence/time、JPEG/原像素摘要、模型和检测锚点。浏览器不能自报框。当前默认采集长边最多640、总像素最多230400，200–500ms反馈节拍；1280/921600只保留协议兼容。5Hz是采样上限，不是吞吐承诺。
- `/tracking-batches` 使用 `VisionTrackingBatch/1`，一次鉴权的协议上限是5张/5MiB；当前客户端冷启动1张，按预算最多升至3张，只有一个HTTP在途。采集、待发、在途和待显示合计最多10槽；满时丢新图，缺口绑定随后首张实际入队图，不提前破坏仍连续的旧队列。
- 每帧只显示同一JPEG解码的bitmap与坐标，按原PTS延迟播放；新模式关闭手机NCC灰度搜索/重放。源PTS间隔>.6秒、序号缺口、换源和变代必须重锚，不能伪造每秒帧号。画面寿命从采集起最多6秒，空采样/停用清屏；局部过期只释放自身，有效在途批次不因另一帧过期而撤销。HTTP超时/取消须等原请求和native工作排空后才准入下一项。
- 当前算法为 `OpenCV-KCF-face384-relative-rest640+initial-appearance+fresh-anchor/5`。大脸锚点按相对面积≥`65536/(1280*720)`、ROI短边/画面短边≥`96/720`选384/82944工作图，其余人体/小脸为640/230400；只是计算档位，摘要、外观和归一化输出仍基于原图。不能把工作图变小理解成模型精度自然不变。
- 普通 `TrackingLost` 与人脸核心超预算可在同原图真实复检一次；人体 `TrackingDeadlineExceeded` 则保持Unknown、下一帧复锚，不在同帧追加慢人员推理。复检仍失败则未知。旧检测锚墙钟过期后，只有本帧已有新检测、源锚年龄和最近有效像素年龄均≤2.5秒，才可经当前KCF、初始整体/分块外观及IoU一对一关联续接匿名ID；最终框/摘要来自新检测。KCF-only旧锚过期、3秒闲置、250ms核心预算、.55/.20外观阈值、遮挡/交叉拒绝和租户/用户隔离继续有效。不能强留旧ID或旧框凑连续时长。
- 候选身份池只复用固定可信API的HTTP连接；每个请求继续核验本次DiyToken/租户，复制白名单认证头，拒收/发送Cookie、环境代理与重定向，不缓存用户或权限，不把续签Token写默认头。401/403与平台503分开，续签只属于本次响应。池由同事件循环lifespan持有，节点工作排空后关闭，启动失败也关闭；不能以连接复用省略授权校验。
- 实际显示验收读取canvas绘制成功后写入的高精度 `presentedPts/presentedSequence/presentedFramehash`，清屏/绘制失败必须与像素同时撤销。不能把整秒HUD、待发队列时间、服务端已回包时间或未成功绘制的元数据当已呈现；最终候选源码、真实显示与Linux/目标设备回执分别绑定。

CPU候选镜像必须在Python数值库导入前固定标准 `OPENBLAS_NUM_THREADS/OMP_NUM_THREADS/MKL_NUM_THREADS=1`；它们是第三方节点线程参数，不得加入Microi API业务环境变量。`cv2.setNumThreads(1)`不会限制其它BLAS池。生产依赖的真实读回曾显示NumPy与OpenCV各16线程，2CPU三帧对照仅限池后移动KCF为48ms，默认284ms；原生框/NCC/门限相同。该方向回执不代替Linux全闭包、真实端到端、NAS或物理手机温控，纯灰度失跟反例必须保留，不降低原阈值。CUDA构建须由调用方显式传已验固定CPU摘要，不能沿用旧1.9.8默认或宣称GPU已验收。

输入分辨率诊断必须把原始帧与产品640/230400/JPEG.78采样后的帧分组并冻结字节摘要；把640再放大1280不能恢复细节。固定四train图、10已标人员的同权重完整80类诊断，原图1280为TP8/FP0/FN2/U0，产品640JPEG再送1280为TP4/FP3/FN6/U1；80%/40%召回不是独立专家盲验，更不是90%结论。不得据此登记模型或调整原标签/阈值；仍需原帧采集设计、训练/诊断隔离、未知分母和新人工真值。

手机/粗指针设备设置最小采样间隔500ms，桌面保持原200–500ms反馈；batch恢复/失败/probe和legacy single路径均不能越过手机下限。该调整不改变.6秒源缺口、6秒画面寿命、10槽或2秒连续验收，不把降低JPEG工作量写成真机不发热保证。

这仍是HTTP采样后的同步画面，完整手机WebRTC上传和同步视频/坐标回传尚未实现。不能据它宣称百路摄像头容量、原视频全帧轨迹或物理手机不发热。部署仍复用原 `vision/behavior/media`，不因新增跟踪协议增加常驻容器；CPU通道与固定版本/摘要、Watchtower白名单须分别回读，自动更新器启动不等于新候选已经部署。

跟随验收分别记录真实Detection/Tracking、同ID原PTS连续时长、实际DOM框连续时长、丢框/换ID、当前帧摘要、未知覆盖与P95。重复同图、模拟clock、指定ROI、单帧出框和协议200都不能当独立泛化准确率；缩采样纹理漂移须保留失败，不改阈值或把清框回归描述成连续通过。安全帽、手机使用、可见拍摄和身份仍需各自独立真值，实验模型未合格保留候选或未知。源码、Linux、目标NAS、真实手机温控和各项90%门禁逐层报告，不以某层通过替代其它层。

## 登记录像原生帧显示通道

`VisionFileDisplayFrame/1` 是与旧Timeline/Tracking域隔离的源码候选。`GrantDisplayFrame`只核当前用户、本人Active File会话、封存对象和固定pipeline，不写Revision、TimelineStateJson、统计、身份或图库。POST只返作业元数据，即使Completed幂等重放也不带图片；GET逐次重新鉴权及重查媒体授权后才返图，不能凭旧grant继续返回撤权图片。平台连接池拒Cookie，不缓存权限；单worker、取消后原生排空、最多8记录/1完成JPEG和TTL均有界。

先支持可信登记H264播放件的原生BGR24解码，不在检测前scale/JPEG；旋转/SAR/编码或PTS语义不支持时明确拒绝。YOLOX-S1280派生完整80类模型固定SHA `b043286f955262e16f5a7dbf09f35511bf0cecc9591285ee71cfa1d71a956110`，原640模型协议不变。YuNet同帧定位仅产生脸框和faceKnown，不提模板或猜身份。三摘要分别表示文件、原像素、实际展示JPEG字节，不互换。

前端File仅按绘制成功actualPTS推进，最多一作业/一bitmap；seek、暂停、换源、隐藏和错误撤销旧代，晚回包不能复活。原正式时间轴继续按既有规则分析，显示只按实际已呈现时刻回读sealed投影；显示通道不扩大有效覆盖或自动授权采集。摄像头/直播维持v5，完整WebRTC与物理温控另验。能力必须实际ready才启用；已发布RC2不含此后续源码通道，不能给旧启动器添加未知配置项。

取消排空使用独立、有界的请求上下文：重复stop、切源或卸载不能中止已经执行中的DELETE确认，
也不能提前释放同一worker准入。只有真实nativeDrained回执或原作业TTL届满才能继续；HTTP超时、
写入结果未知和取消失败仍保守等待，不缩短TTL或把未知改为完成。回归须先复现“进入DELETE后再次stop”
导致自保等待，再验证取消请求未被第二次stop中止、新源只在原生排空后准入，晚结果不重绘旧图。

四train原图1280召回80%、缩图再放大40%、固定分块未改善，均不是独立90%验证。原生取帧、连接、模型文件回读和单帧出框不能替代人员/脸/安全帽/手机/拍摄各自的独立验收。

含人员模型的节点候选使用独立Docker模型层，固定 `/opt/microi-vision/models` 两个公开权重及其大小/SHA/来源/完整许可通知；不进Git、NuGet或浏览器包，不在运行中下载或扫描任意目录，不写NAS只读模型挂载。显式配置优先，缺省auto，`bundled_models=disabled`关闭回退，JSON null不是可靠关闭语义。实际普通UID必须可遍历目录并读取只读文件；构建前后来源、/app运行闭包、/opt模型白名单、标签/摘要、NAS及回滚分别验收。不能把独立模型层理解成客户模型质量或CPU通道已更新。

## 身份、图库与候选

- Grant由会话明确 `enableIdentity && identityConsent` 决定identityPolicy；capturePolicy同时要求runtime.CanCaptureFaces和会话captureFaces未关闭。变更开关新建会话，不能沿用旧授权。
- Node同一JPEG复用私有MatchFaces/CaptureFaces；SFace只在已授权时运行。身份使用opencv-sface-2021dec，图库独立opencv-sface-2021dec-gallery-v1；图像/向量/__backend不进入公开作业或帧表。
- captureStatus为Disabled/NoEligibleFace/Completed/Unavailable，samplesAdded0..1；只有可信Operational故障可Unavailable。签名/权限/未知故障硬拒绝。CaptureFaces与AcceptFrame不是同事务；后者失败不意味着前者已回滚。
- 平台按权威人员/邀请目录重算准入，后台改名只覆盖当前显示名，不改历史封存；可变名字不能触发同序号全JSON冲突，身份Id/box/PTS/统计仍不可改变。没有录像发生时间时邀请时段保持Unknown，不用观看时间兜底。
- 已接受原帧后最多30秒一次低频行为候选，使用同JPEG和原PTS。共享单并发作业，最多600秒生命周期；ReviewTimeline绑定originalObservationSha256、behaviorJobId及原身份shape，仅追加Review投影，Candidate/Unvalidated与formalBehaviorCount0不变，不能改正式考勤。

## 许可与验收

固定旧权重来源是 onnx-community/rfdetr_large-ONNX@4988fbacee4aa815e43c2e0666377ab26bddf1e8（560输入）。`tile-small-v2`指小目标补充分块算法，不证明权重为Small。模型卡及当时官方COCO权重声明Apache-2.0；HF导出缺原始PT摘要与完整导出脚本，不能声称已证明每个张量溯源，也不能把其它代次规格自动归同一许可。逐模型保留来源/SHA/第三方通知。

协议/单测通过不等于目标NAS吞吐、手机温控、海康兼容或90%准确率通过。实际推理时延、解码Range预算、播放覆盖率、边框精度、行为分项正反样本、身份误接受/误拒绝分别验收。没有独立真值则保留未验收，不能用模型置信度或人工诊断少量图替代。

## 连续播放与实时定位 v1.10.0

主视频不得等待推理或被送检JPEG覆盖。匿名Open后用GrantRealtime签发30秒授权，
300秒会话/1200帧，二进制JPEG最多512KiB。只有节点能力与授权均允许1920时，桌面才用
1920长边/2073600像素；旧节点保留1280/921600，手机仍640且最多2Hz。编码超预算时有界
降质、必要时退回1280，不能放大小图制造细节。单客户端串行、节点零排队，模型SHA固定。
核对session/source/generation/sequence/PTS/实际JPEG摘要和尺寸，只有最新检测参与短期显示，
外推最多650ms，媒体年龄1000ms/收包墙钟800ms超期清框；Candidate与formalBehaviorCount0不变。
隐藏只停止送检/清框、保留播放意图；显示恢复不能越过用户暂停、切源或代次，真机后台权限另验。

绘制层可按当前媒体时刻对同一稳定trackId的`displayBox`做120ms短时校正，复用原RAF；
人体与人脸分域，原检测box/faceBox、签名PTS、人数/身份/考勤不变。首现或ID消失、reset、
seek/切源/代次变化、过期、时间不连续或大空间跳变立即直达/清除，不延长原有效门。
暂停和旧逐帧原帧路径不插值，`prefers-reduced-motion`时直达；平滑显示不作精度或跟随覆盖证明。

服务器2已上线node1.11.0、实时算法`/3`、max1920、facePipelinev2与behaviorProviderReady，
原生回归504项通过。1.11.0公开应用与官方商城包均已发布并分别回读摘要，现有录像的画框
连续性、小目标漏检与误检仍未达标；发布完成、节点health或单测不能当作完整交付。

切源/seek使用新视频实例与代次，迟到事件和play回执仅属于旧实例。公开录像8秒解码进度及媒体
时间未前进才进入有界恢复，保留进度和暂停意图；新seek/换源/隐藏撤销旧watch，不用亮度判黑屏。
送检图和各模型计算尺寸分别记载。历史`/3`的body等比限制长边1280；新FOV通道中仅全图S
使用该工作图，Tiny及按需Nano读取同张送检原图ROI，实际框映回同帧原图。1080p
送检的face/头盔ROI保留原生1920×1080 JPEG像素，不能冒称全模型均在原生1080计算。

人体ByteTrack第二阶段仅对已有轨迹使用弱关联：score≥.2允许IoU距离≤.7，更弱仍≤.5；
二者是距离上限，非置信度，弱框不能建新轨，输出仍取当前NN原框。已排空closed tombstone
不占8个活跃槽，未排空记录继续计活跃；总记录缓存仍有硬上限，不能简单忽略closed任务。
公开Open每IP每可信source固定10分钟窗6次、aggregate60，Camera仍6；来源先过登记校验，
不能使用浏览器自报sourceId创建额度桶，原帧/TTL/节点并发门不变。

`realtimeFacePipeline=yunet-global-and-roi-agreement-v2`保留global 0.9；可信同帧body头部ROI
仅作输入，原生锚点≥0.6、两次不同有效尺度确认各≥0.85、三框两两IoU≥0.5且原像素短边≥20
才显示Candidate，分数取三次最小值。最多4个ROI按sequence轮转、最多13次NN、单次不超过640，
ROI按32步长动态补边。不能画假脸、把插值当细节或用人体框代替脸证据。

私有授权使用VisionPrivateRealtimeGrant/1、当前DiyToken重验owner、独立会话与明确身份同意。
仅授权后台旁路SFace和MatchFaces能读当前人员模板，向量不回传，匿名协议拒绝姓名字段；
库空或原始脸不足80px/质量门不足均不能制造身份。不得自动录入测试头像或放宽质量门。

## 轻量原图全景通道（1.12.1）

`FOVTiny832+FOVTiny416-TwoCurrentROI/1` 使用同 V1 检查点固定 832 全景导出及 416 区域导出，
人体每帧最多1次832和2次416；不调用 Nano/S 做人体，独立 S 手机低频旁路继续有效。
可信配置只复用 `realtime_person_model/realtime_refiner_model`；不能新增请求指定模型。
global摘要固定 `1f86e97430daf8c6f6c3ef7af48b4bcc28bbe897b0e4dab3045ae6b6d7c12159`，
refiner与phone分别沿用已登记416与独立S。Bootstrap与结果都核精确 `global/refiner/phone`，
不能和旧 FOV 的 `discovery/refiner/global` 混配。

旧小人ROI上下文不足则重新居中；全景分数低于0.2仍保留原分进入原匹配，但不能压掉
真实ROI复检。新生0.6、弱关联保护与显示期限不变，框与分数逐条对应当前推理，禁止输出旧预测。
公平探索先全大格再全边界格，原集合不增删。实际同源录像开发表现、重复JPEG冷启动和
真实浏览器必须分别记录；Unknown小框不得按数量增长认定找回焊工或计TP/FP/TN。
832导出未再次训练，沿用V1的21张Unknown历史和独立准确率缺口；不能以源码合入代替部署验收。

## FOV 原图小目标通道（1.12.0）

1.12.1修复signed public-trial Capabilities逐字段投影，须端到端验匿名Bootstrap三摘要与GrantRealtime；
私有health/ASGI推理通过不代表公有能力投影完整。缺失/额外/错误模型项不能标FOV ready。

`RFDETR-N384+FOVTiny416+YOLOX-S640-MotionROI/1` 是独立固定算法，不能沿用 `/3`
的单摘要验收。可信节点配置 `realtime_refiner_model` 显式启用，且 Nano/S/Tiny 三摘要必须
与 `realtimeFramesModelArtifacts` 精确匹配；Grant、签名包和前端能力均沿原授权链核验。
未配置保持旧通道，不能由请求参数指定模型路径、下载地址或浮动权重。

全图 S 工作图长边最多1280；原图 Tiny 最多4个局部视野、按需 Nano 最多1个局部视野，
视野读取本次送检图，不从计算缩图放大。每帧 S/Tiny/Nano 调用上限1/4/1。
源内游标公平轮转并保留全画面探索，旧轨迹/运动只安排真实当前推理，不能输出运动框、
ROI、扩大搜索窗、预测框或lost框作为人。身体y搜索尺度只供关联，回传必须恢复当前原框。
不同人匹配一对一；当前较高原分只保护该检测，禁止把分数转移到另一低分框。

固定 Tiny FOV-v1 为 `e5accedc4af35336e992b9383bff6d2ce65ac8ba810824319c7163a5874225d1`，
20258871B、FP32、输入1×3×416×416、RAW输出1×3549×85、完整80类竞争但仅人员证据可用。
训练Tiny的phone67输出强制丢弃；手机仍只取独立S的真实当前结果，PhoneVisible不是PhoneUse。
新FOV通道的原图人体ROI手机补检与主推理共用native单槽，复用独立S，每来源最多30秒一次。
每帧1次全图S与低频额外1次S分别记预算；主推理已超过1秒时不追加，原1.5秒deadline不变。
只轮转当前score≥.5的匿名人体，同源seek/重锚不能清30秒预算；Close废弃晚结果并真实排空。

FOV-v1开发集有21张后续降Unknown的疑似空背景：train12实际参与V1训练、val9未做验证
前向或检查点选择。V1历史权重不因后来排除建议而变成已净化版本；21张不得计可靠负例、
TN/FP/特异度或准确率证明。V2排除重训不是本版本注册权重。无人工独立真值、同源相邻帧
和反复观看调优仍属开发证据，不能声称90%或泛化通过。

回到前台且video仍实际playing时才重新arm 8秒解码进度watch；手动paused不arm，
不能因静止恢复而打断用户暂停。模拟visibility生命周期通过不等于真实OS后台验证。
真机暂缓，真实手机使用阳性/拍摄、独立正反素材、身份闭环、真海康和OS后台仍分别留gap。
人脸真实候选/安全帽候选的历史NN正例须在最终节点和实际浏览器复验，不继承单帧或旧S body结果。

PPE旁路复用同一原帧。手机先有同人体原始尺寸足够的独立目标才调用固定1B，
全节点外部任务一项、无队列、至少30秒间隔，旧任务未完成不得重投。`/api/ps`只证明权重驻留，
不证明busy或idle；业务准入共用REVIEW_LOCK。启动恢复先校验固定alias/digest，再以空请求load、
unload的严格完成回执及ps真正为空建立排空屏障，不能仅凭卸载回执或等待时长解除未知。
后台握手最多30秒，失败/超时保持RecoveryPending并重试，不阻塞body/face；已发chat遇连接、
超时或取消的不确定结果必须invalidate后重新握手。恢复完成后允许同摘要idle-resident复用，
错误摘要或其它驻留模型仍拒绝准入，不卸载陌生模型。health的behaviorProviderReady/State区分
配置存在与可接收任务，不能只凭模型列表就宣称行为可用。
换源只撤销旧结果发布，视频不等外部行为；Close分别报告本地nativeDrained与
externalBehaviorDrained，不能混为所有服务已停止。迟到行为标原时刻，不贴当前人或计正式违规。
焊弧、焊枪、焊接面罩不等于手机或安全帽证据。现有录像回归不得冒充独立90%验收；本轮真机
暂缓、独立正反素材不足的缺口保留，不能用未知填成正常。
新CSRT/KCF及浏览器纹理桥接候选红测已拒绝，未接入实时`/3`或延长旧框；远人持续覆盖、
近人ID切换与超过1秒P95仍有缺口。真实播放、当前检测、跟随连续性分别验收。
旧V9原帧检查协议继续兼容，其2秒/30帧门只适用于该检查协议，不能冒充当前默认播放策略。

## 实时CPU模型与当前人脸关联

矩形全景、HP07候选训练来源、双ROI、弱关联与手机调度的完整边界，见 [实时CPU模型与跟随策略](realtime-cpu-profiles.md)。

## 专用CPU安全帽候选与慢任务隔离

v1.9.18开发候选使用同视觉容器中的受控DAMO ONNX，独立`VisionHelmetCandidates/1`及`damoyolo-safetyhelmet-person-head-roi-v1`；model SHA固定ff2a83c668d520ca0fbd4d7cb420cfdfaf42f8fc8e6e4a33efd0146754f5d4f6。人员上部/可信脸附近取原生ROI，不resize，最多6个、单ROI262144/总524288 padded像素。>.6只是候选门，不能绕正式行为门或作为90%依据；手机/拍摄分项不得由安全帽就绪推导为正常。

File结果绑定同原生像素/PTS与父签名；Camera/Live仅已登记HTTPS直连支持的新端点复用原跟踪JPEG及签名。当前/待播同帧才画候选，迟到仅显示原时刻历史卡，不套当前图。一个候选lease仍计入原10槽，6秒寿命不延长，不新增JPEG采集/编码/浏览器模型。源签名2秒龄期由同节点判，提交使用收到跟踪回执后的本地performance期限，不能假设手机和NAS墙钟一致。旧节点/平台中继不支持该端点时不发送无效任务；手机/粗指针关闭旧本地纹理扫描回退，PC兼容另验。

PPE单槽无队列。超时先Unknown并将槽交内部drain持有，底层真实结束前仍Busy；不能同步等待慢PPE而卡住已完成的body/face，也不能提前释放槽并启动第二路native。迟到结果不补写旧签名帧，主动取消/关闭仍真实排空。关联冲突、无头、超预算、触边或故障为Unknown，未关联头部只显示候选线索，不制造员工违规、人数、考勤、身份或图库记录。验证含旧超时行为确实失败、新行为及时返回且槽未提前释放、真实模型分层耗时及普通用户HTTP；未取得NAS/真机/独立精度回执前保持开发候选。
