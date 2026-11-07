# Microi.Vision 架构与验收参考

## 表模型

| 表 | 主业务键 | 关键字段 |
|---|---|---|
| `mci_vision_category` | `CategoryNo` | Name、Scope、ParentId、Sort、Enabled |
| `mci_vision_subject` | `ObjectNo` | Name、CategoryId、ObjectType、RecognitionMode、ThresholdOverride、ReviewRequired、默认价格/单位/币种 |
| `mci_vision_sample` | `SampleNo` | SubjectId、Mode、ImagePath、EmbeddingBase64、ModelKey、QualityScore、Status、冰冻/新鲜度/价格及来源请求 |
| `mci_vision_request` | `RequestNo` | Mode、Status、MatchSource、StreamSessionId、FrameSequence、DetectionsJson、StabilityJson、AI 字段、冰冻/新鲜度/价格及各自来源、纠错审计、耗时 |
| `mci_vision_profile` | `ProfileKey` | 两类 ModelKey/Threshold、TopK、CandidateLimit、HnswEfSearch、连续投票、AI 开关、取帧间隔、保留策略 |

数据库隔离租户的业务表物理层可能没有 `OsClient` 列；建索引前必须以 `microi_get_db_schema` 和物理索引回读为准。若当前部署是共享表租户模型，才把真实租户字段放到唯一索引前缀，不能机械套用。

## 推荐索引

独立租户库基线：

- category: unique `(CategoryNo)`；普通 `(ParentId, Sort)`；
- subject: unique `(ObjectNo)`；普通 `(CategoryId, RecognitionMode, Enabled)`；
- sample: unique `(SampleNo)`；普通 `(ModelKey, Mode, Status)`、`(SubjectId)`；
- request: unique `(RequestNo)`；普通 `(Status, CreateTime)`、`(SubjectId, CreateTime)`；
- profile: unique `(ProfileKey)`；普通 `(IsDefault, Enabled)`。

## 状态与来源

| Status | MatchSource | Terminal | 说明 |
|---|---|---:|---|
| `Received` | `None` | 否 | 连续帧已处理，投票尚未稳定 |
| `LocalMatched` | `Database` | 是 | 当前模型版本样本达到阈值 |
| `AiPending` | `None` | 否 | 后台任务已接受 |
| `Unmatched` | `None` | 是 | 未命中且 AI 关闭 |
| `AiMatched` | `AI` | 是 | AI 标签已回写 |
| `Corrected` | `Manual` | 是 | 用户已把结果修正为当前租户的可信对象 |
| `Failed` | `None` | 是 | 本地流水线或 Worker 最终失败 |
| `ManualReview` | `None` | 是 | 高风险场景需要人工复核 |
| `LowQuality` | `None` | 是 | 低于质量阈值 |

`Status` 与 `MatchSource` 必须一起返回。AI 成功不应填充 `SubjectId`，除非后续人工确认并通过正常业务接口绑定。

生鲜字段同样保留独立来源：`FrozenStateSource`、`FreshnessSource`、`PriceSource` 只能是 `Database/AI/Manual/None`。数据库命中时样本字段优先、对象默认价格次之；未命中后 AI 才能补充。价格是区间与单位估计，不是订单或称重结算事实。

## Runtime 请求

### Recognize

```json
{
  "Action": "Recognize",
  "RequestId": "稳定幂等键",
  "Mode": "General",
  "ProfileKey": "default",
  "FrameId": "camera-01-000123",
  "StreamSessionId": "scale-01-session-42",
  "FrameSequence": 123,
  "Continuous": true,
  "ResetStream": false,
  "FileName": "frame.jpg",
  "FileByteBase64": "...",
  "ConsentConfirmed": false
}
```

Face 模式必须 `ConsentConfirmed=true`；服务端不能只信任前端 checkbox。

### Result

```json
{ "Action": "Result", "RequestNo": "稳定幂等键" }
```

轮询应在终态停止，并使用指数或有界间隔；页面卸载、取消或新帧覆盖旧帧时应中止旧轮询。

### Enroll

```json
{
  "Action": "Enroll",
  "SubjectId": "当前租户对象Id",
  "FileName": "sample.jpg",
  "FileByteBase64": "...",
  "ConsentConfirmed": true
}
```

服务端读取对象的 Category/Mode，不能信任调用方自行提交 SubjectName、CategoryName 或 ModelKey。

### Correct

```json
{
  "Action": "Correct",
  "RequestNo": "待修正识别记录",
  "SubjectId": "当前租户正确对象Id",
  "CorrectionReason": "人工复核原因",
  "SaveAsSample": true
}
```

服务端必须重新读取请求和对象，校验租户、权限、启用状态与识别模式；保存原结果、修正人、时间和原因。`SaveAsSample=true` 时按来源请求幂等录入，不能因重试重复生成样本，也不能绕过正常 `Enroll` 的图片、质量、模型和人脸同意门禁。

## 公开结果最小字段

允许返回：RequestNo、FrameId、StreamSessionId、FrameSequence、Mode、Status、MatchSource、SubjectId/Name、CategoryId/Name、LocalSimilarity、Confidence、对象框/TrackId、Stability、AiLabel/Category/Description/Candidates、FrozenState/Freshness/EstimatedPrice/Unit/Currency 及各自来源、ModelKey/Version、ImageWidth/Height、QualityScore、HasImage、短期授权 ImageUrl、RequestedAt、CompletedAt、ElapsedMs、ErrorMessage 和不含秘密的纠错审计摘要。

禁止返回：EmbeddingBase64、InputFilePath、图片 Base64、模型磁盘路径、AI Provider Key、系统提示词、后台任务内部载荷。

## 模型包 model.json

```json
{
  "SchemaVersion": 1,
  "ModelKey": "general-dinov2-v1",
  "ModelVersion": "1.0.0",
  "TaskType": "Embedding",
  "FileName": "model.onnx",
  "Sha256": "64位十六进制",
  "InputName": "input",
  "OutputName": "embedding",
  "InputWidth": 224,
  "InputHeight": 224,
  "ResizeMode": "CenterCrop",
  "ChannelOrder": "RGB",
  "Mean": [0.485, 0.456, 0.406],
  "Std": [0.229, 0.224, 0.225],
  "OutputPooling": "ClsToken",
  "Provider": "ONNX Runtime",
  "License": "按实际模型/权重填写",
  "SourceUrl": "权威来源"
}
```

流水线模型包可声明 `TaskType=Detection/Segmentation/FaceDetection/Pipeline` 并引用受控 detector/embedding；目前支持 YOLOv8、YOLOX、RT-DETR、SCRFD 常见张量布局，Face 模型使用 `TaskType=FaceEmbedding`。人脸必须经过检测和五点对齐，不能用简单 resize 伪装完成对齐。

## 测试矩阵

### .NET 单元/契约

- 合法 JPEG/PNG/WebP 提取与维数归一化；
- 非法 Base64、伪造格式、超大图片、像素炸弹拒绝；
- 路径穿越、错误 SHA、超大模型、不支持任务类型拒绝；
- 相同向量、相反向量、维数不一致、TopK、候选上限；
- YOLO/YOLOX/RT-DETR/SCRFD 解码、NMS、对象裁剪、人脸五点对齐；
- HNSW 精确回退、缓存指纹、IoU TrackId、连续帧窗口与最少票数；
- CPU 及目标部署环境实际可用的 CUDA/TensorRT/OpenVINO 提供程序；
- Face/General 与 TaskType 不匹配拒绝；
- V8 租户上下文覆盖调用参数；
- 能力返回不泄漏模型磁盘路径。

### 接口引擎

- 同 RequestId 幂等；
- 数据库优先且 AI 不入队；
- 未命中 + AI 开启立即返回 AiPending；
- Worker 成功/失败/重复消费收敛；
- AI 关闭直接 Unmatched；
- 低质量不进入匹配；
- 生鲜字段数据库优先、AI 只在未命中后补充，字段来源不会串改；
- Correct 校验对象与模式、保存原结果和审计，SaveAsSample 按 RequestNo 幂等；
- Recent/Result 的历史图片只返回授权 URL，不返回原始私有路径；
- 受保护向量只能在同租户同核心引擎解开；
- Hook 不接收敏感载荷且 CreateIfMissing 不被升级覆盖。

### 浏览器

- 已登录真实菜单打开 MicroService，不是独立 Mock 页面；
- 桌面、窄屏、暗色、键盘焦点和文字对比度；
- 上传预览、清除、重复选择、错误格式/超限；
- 摄像头授权拒绝、成功、暂停、继续、强制当前帧、快速关闭与卸载清理；覆盖 getUserMedia/video.play 与关闭竞态；
- Database/AiPending/AI/Manual/Unmatched/LowQuality/AiFailed 状态和数据库→AI 两段进度；
- 桌面全宽三栏；390×844 竖屏和短横屏中采集、结果、最近记录同屏，页面级无纵向滚动且不被宿主底栏遮挡；
- 历史缩略图授权加载、原画弹窗、纠错和可选存样本；
- FaceConsent 默认未勾选，未同意按钮禁用且后端拒绝；
- Console/PageError/失败请求为 0 或逐项解释。

### 准确率

视频巡检使用应用自身 `src/accuracy-gate.js` 与 `scripts/evaluate-accuracy.mjs`：各能力独立留出集至少30正例/30反例/3场景，准确率、精确率、召回率、特异度、覆盖率均须>90%；未知不得排除，缺一类不能整体通过。该下限不保证统计充分，必须保留样本来源、真实独立标注证明、模型摘要及失败案例。离岗次数/时长/在岗率另以连续真值时间线计算误差。产品要求的90%不能用置信度0.9或协议模拟替代。

输入同时要求 `VisionAccuracyProvenance/1`：冻结逐例图SHA/原片SHA/场景/标签清单，标注/独立人工复核/曝光附件摘要，开发与留出原片清单及完整未曝光记录。评估器拒绝每能力重复图SHA、开发/留出原片交叉、清单缺失/漂移及同原片伪造多场景；同图跨能力复用不增加独立样本。结构通过不能证明真实外部人工独立性，必须另核附件。已曝光素材仅作开发/诊断，不改旧gold、IoU、Unknown或90%门槛凑分数。

连续跟随需先独立冻结逐帧可见目标框、原图/压缩JPEG摘要及PTS，再核同一ID的每一帧都匹配同一目标，获胜段含真实Tracking；只报ID持续时间不能证明没有跟错人。v6候选LK仍须通过原始外观、往返/几何/空间门，不延长2.5秒检测锚；需单列上一幅工作灰度图（每流最多230400B）和有界点集，不能把“无原彩色帧缓存”写成无像素缓存。桌面1280/5Hz与手机或粗指针640/2Hz分别验收，不把前者的旧录像局部收益外推后者、全景90%或真机温控。空person检测重试以墙钟至少500ms节流，不能由PTS快进绕过。

V7候选的真实NN重锚关联：本帧KCF/LK轨迹先通过原NCC/分格、像素与TTL门，再以IoU≥.8、宽高比.8–1.2和双向唯一性关联真实新检测；新NN裁剪的旧模板相关性可能低于原门，不能声称该裁剪也通过原NCC。只有真实Detection刷新模板及锚。不要把源码/影子排程通过当作真实批量或浏览器连续跟随通过。曾试验的V8局部人体保留在真实浏览器退化（主目标缺帧、连续仅1.6秒）后已撤回；失败源与回执保留，不能按孤立测试通过启用。

跟随输入JPEG1280不等于NN1280：默认current仍c5c2/640。节点现有current_person_model可显式选原版b043/1280（与File通道同权重），完整80类FP32/raw形状严格校验，accuracyValidated保持false；不改变默认或阈值。同25帧服务器2单/批/浏览器均2.0秒但19/25覆盖，不能称整体达标。归因中1280非空NN漏掉主目标，后续只跟别人，因此empty-only fallback不能修复；不要在无真实触发证据时添加回退路径。

V9在有效人体KCF提案的原外观失败后、LK前，有限检查xywh各{-2,0,2}的80个非原框；原.55/.20、lastbox位移/尺度、空间歧义和整步250ms均不放宽，任一后段超预算不输出先前候选，只在成功时重建当前KCF，不刷新template/anchor/ID。固定策略是最小扰动、mincell/whole降序再坐标，不能按GT挑选。服务器2原640NN+同25个1280JPEG三路均24/25，连续2.6/2.4/2.4秒，378Linux/52逐名及原生清理闭包通过；这是旧录像单目标开发联合门（至少23/25且含Tracking至少2秒），不是每能力独立90%。试验节点和独立编译预览不等于正式MicroService宿主升级；File原生显示也不等于V9摄像头跟随路径。

服务器2轻量行为profile固定InternVL3-1B alias及原生manifest摘要，只允许CPU/candidate；1024 context、32 batch、2线程、128输出token、keep_alive=0。不得由请求覆盖模型/options，alias或digest漂移必须ModelNotReady。仅声明phoneUse/photographing，且同一人体原框内独立手机检测证据通过分数/尺寸门后才进入原生复核；无证据则Unknown并skip，不能把False或完成作业当语义通过，skip不计真实推理。helmet固定Unknown，由独立CPU专用模型承担。资源稳定、逐次ps.models严格空列表、平台同PTS签名链和每能力独立90%分别验收；8图加两次重复不增加独立样本。

Timeline逐full/tile交接共享锁必须保原模型、逐步输入与调用顺序、阈值/NMS、末尾可变face锁及完整帧恰一次AcceptFrame；factory/next/close在工作线程执行，任意重复取消先native-drain再放锁，不能提交部分帧或饿死历史分析。旧同步入口仍整帧执行同一计划。调度本身不减少总NN量、不中断单ORT。390项回归与旧单图14RF两臂严格等价只是代码/模型证据；隔离2GiB预留不足而File=notRun不得计真实交锁通过。完整页面墙钟、File-only、逐NN耗时、120秒TTL/正式历史覆盖及90%分别记录；对照路径/外部负载不同不能把差额全归锁。测试临时目录须真满足原2GiB磁盘保护，不改生产门或断言换取通过。持久AST夹具用规范化结构与原文SHA并跨目标Python验证，不用版本相关默认ast.dump哈希冒充可移植。

手机中继验收须走真实HTTPS API与本地节点出站轮询，覆盖512KiB上传校验/重复片/缺片/所有权、私有HLS票据/分段/到期、原分辨率取帧、内存复核、并发Control/Media通道和失效领取。普通请求不得注入ASGI身份，媒体票据不得跳读Detect作业而绕过生物特征清理。固定16槽以数据库Revision作CAS围栏，禁止将普通Redis SetIfNotExists当完整租约。旧FormEngine的_Cache为整数，传0；bigint毫秒期限在固定槽集合内比较，避免旧提供商筛选时转Int32。

另覆盖分片上传断网→取消→名额释放→重新上传，以及合并后取消不删除转码输入。未知结果或浏览器消失时须有已授权录像库取消与闲置回收；不能让Receiving永久占住名额。临时复核帧到期须主动扫除，不能仅在下一次识别时惰性清理。

移动浏览器分别覆盖Chromium与WebKit、320宽、横屏、44px触控、规则/人员管理、相机授权/取消/释放，以及页面内大画面保留SVG叠加。浏览器设备模拟不等于真实iPhone/Android/海康实机；物理验收缺失时必须明确记录。

至少分离 train/reference 与 test，测试集不能复用完全相同文件充当准确率。商品需覆盖角度、包装、遮挡、数量、背景、秤盘和光照；鱼类需覆盖鲤鱼/鲫鱼等相近类；人脸需覆盖姿态、光照、遮挡并按同意范围采样。

报告：样本数、类别数、Top-1、Top-K、混淆矩阵、阈值、FAR、FRR、P50/P95/P99、硬件、模型/权重版本与失败样本。完全相同图片命中只能算协议/回归测试，不计为泛化准确率。

## 发布证据

分别保存：

- 源码路径与测试命令；
- NuGet 包清单和公共源回读；
- Docker tag/digest 与匿名回读；
- MCP 表/字段/索引/菜单/引擎/事件回读；
- MicroService SourceManifestHash、RuntimeManifestHash、RouteSnapshotHash 与 committed version；
- 应用商城 PackageSha256、PackageSize、StoreVersionId、ResourceSnapshotHash；
- 目标平台版本、实例重启、真实登录浏览器截图；
- 素材 URL、许可证、作者/署名要求、本地 SHA-256；
- 未完成的模型包、物理摄像头、GPU 或生产部署边界。
