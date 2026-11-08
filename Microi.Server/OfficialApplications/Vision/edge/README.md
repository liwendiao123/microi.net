# 视觉巡检节点

实时通道自1.10.2支持可选 `realtime_person_model`：固定RF-DETR Nano 384、FP32、COCO91输出，SHA `3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2`（107816789B）。通过只读节点JSON或 `--realtime-person-model` 运维配置，不能由HTTP/V8指定路径或URL。需已有固定YOLOX-S640作为按需补检；主检/补检串行在原实时单槽，无新Docker服务、无PyTorch。算法回执与前端固定模型摘要一并校验。该可选权重未加入旧公有CPU镜像，部署时需明确提供已校验的只读挂载；不能仅升级页面便声称所有节点启用。

节点承担媒体上传、受控转码、人员检测、经授权的人脸特征和异步行为复核。

开发候选 1.9.9（未正式部署）：当前定位使用独立 `/person-locations`，配置 `current_person_model` 为已登记 YOLOX-S；行为通过当前原帧缓存引用自动进入 `/current-behavior-jobs`，已有 `/behavior-jobs/{id}` 读取/取消。返回 `ReviewCurrent / Candidate / Unvalidated`，仅用于带原时刻的候选提示，不提交平台历史考勤或身份。没有清晰人体细节时返回 `DetailInsufficient`；CPU 复核超时明确返回 `ReviewTimedOut`，不能伪装成完成或正常。两项接口仍需原 DiyToken、租户和已登记来源。

Linux 使用 `imageio-ffmpeg==0.8.0` 的更新二进制。旧 0.6.0 捆绑 FFmpeg 的 MPEG-TS 输入崩溃已在实际容器重现，升级后同一重封装用例通过；上游说明见 [imageio-ffmpeg #126](https://github.com/imageio/imageio-ffmpeg/issues/126)。当前模型精度、连续全员跟随、手机温控及 NAS 部署仍须分别验收。
区域、员工/邀请、离岗、考勤和报告事实保存在当前租户的接口引擎中。
原有 Microi.Vision 图片/样本匹配链路继续独立工作。

## 技术选择

| 部件 | 用途 | 固定来源 |
|---|---|---|
| RF-DETR legacy Large 560 + ONNX Runtime | 人员/手机目标与重叠分块检测候选；YOLOX保留兼容 | 锁定2025年ONNX导出及SHA，模型卡与同期官方code/weights声明Apache-2.0；不等同新版Large704 |
| IoU 高低分关联 | 当前镜头匿名轨迹 | 本应用规则；不称为完整 ByteTrack 或员工身份 |
| OpenCV YuNet + SFace | 人脸检测、五点对齐、模板匹配 | opencv/opencv_zoo，对应模型目录分别为MIT、Apache-2.0 |
| Qwen3-VL 4B + Ollama | 手机使用、安全帽、疑似拍摄复核 | QwenLM/Qwen3-VL；本地运行，不调用云模型 |
| InternVL3-1B + Ollama CPU候选 | 仅有独立同人手机证据的手机使用/拍摄复核；安全帽走独立CPU通道 | 固定ggml-org revision、两份GGUF及原生manifest，见THIRD-PARTY-NOTICES.md |
| MediaMTX | RTSP → HLS / 可选 WHEP | bluenviron/mediamtx v1.21.3，MIT |
| FFmpeg / imageio-ffmpeg | MPEG-PS/HEVC 等私有录像转 H.264 | 原始文件只读，播放副本在媒体目录；留意所用 FFmpeg 构建许可 |

本目录的 `compose.yaml` / `compose.cuda.yaml` 是三个服务的开发实验编排：`vision`负责检测/人脸/媒体接口，
`behavior`运行Ollama，`media`运行MediaMTX；不等同于官网默认服务器部署方案。
官网[视觉服务部署说明](https://microi.net/doc/getting-started/docker-run.html)中的安装包默认只启动 `vision`、`media` 两个服务，
行为服务通过可选 profile 按需部署；模型下载及能力启用还需完成对应校验，不因容器启动而视为识别已达标。
两种编排都复用已有吾码API、DiyToken、租户、数据库和缓存。

服务器2的轻量试验profile使用节点已有五字段：`ollama`指向私网服务、`behavior_model=microi-internvl3:1b-instruct-hf`、固定`behavior_digest=6ed6a824388cb81c0c6a24494fbf12b34dfa01f515e754e0cd850efb6bc544bb`、`behavior_mode=candidate`、`behavior_gpu_layers=0`。需先受控导入权重并核原生GGUF Jinja模板；现有4B导入命令仍只服务其原模型。1B固定1024上下文、32 batch、2线程、128输出token、keep_alive=0，请求不能覆盖配置。无合格同人手机框则全Unknown且跳过大模型；跳过不计真实推理，1B不判断安全帽。十次原生推理资源回归通过只证明服务器2资源稳定，手机使用和拍摄语义、90%精度、平台同PTS投影和物理手机温控分别验收。通用安装继续默认关闭行为服务。
本机允许复用已存在的原生Ollama/MediaMTX；是否实际运行于容器以部署回执为准。
Docker不是功能前置；生产部署需给媒体/模型单独的数据盘，并配置HTTPS或平台中继。
没有登记的物理摄像头、实际手机或标注集不能声明已验收。

## 安装和启动

Python 3.12，安装 `requirements.txt`。Windows显卡在独占环境安装 `requirements-windows-gpu.txt`，
启动加 `--provider directml`；不要把DirectML wheel覆盖到其它任务的共享Python环境。模型按 `models.lock.json` 下载并验 SHA-256；
不将权重、视频、人脸照片、登录态或密钥打入源码包。

通过绑定当前租户的 `microi_manage_server_private_secret` 保存
`Vision.Edge.SigningKey`，节点使用同一随机值（至少32字符）。不含秘密的公开节点HTTP(S)地址由管理员在
**系统设置 → 开发配置 → 视觉服务地址**（`sys_config.VisionEdgePublicBase`）维护，不存入私有密钥项；
签名值、访问密钥等敏感内容继续使用“安全与服务接入”。地址公开不代表普通用户有权修改它。
前端只向该登记来源、当前站点或环回发送会话。密钥文件由节点服务账号独占，
禁止放进应用源码、可下载目录或 URL。API AppSettings/容器环境变量不增加业务配置项。

```powershell
python edge/server.py --data D:/MicroiData/Vision/media `
  --model D:/MicroiData/Vision/models/rfdetr_large.onnx `
  --face-models D:/MicroiData/Vision/models `
  --api https://api.example.com --tenant tenant1 `
  --signing-key-file D:/MicroiData/Vision/private/signing.key `
  --origin https://pc.example.com --port 61502
```

需要行为复核时启动固定本地模型，并加 `--ollama http://127.0.0.1:61504 --behavior-digest <已核验的64位SHA256>`。
节点每次复核先检查已安装模型的digest，标签漂移时返回未知，不自动拉取其它模型。
固定使用Instruct标签；不使用可能指向Thinking的`qwen3-vl:4b`默认别名，`think:false`不能替代模型品种核验。
行为复核限制为512像素裁剪、2048上下文和128个输出token，并在闲置1分钟后释放模型。
显存不足时可在节点私有配置设置`behavior_gpu_layers`（0至200，0为CPU），或使用独立行为推理GPU；
该设置只能由运维配置，浏览器请求不能覆盖。数值应按目标硬件压测确定，不能用配置值冒充吞吐保证。
模型的真实 digest、硬件、延迟和场景指标记录在部署验收回执，不以模型自报置信度代替准确率。
`--imports` 仅接受管理员启动时指定的只读录像目录；浏览器只拿到登记文件 Key，不能提交磁盘路径。

## 监控网关

MediaMTX 只绑定环回地址；HLS 使用 `127.0.0.1:61506`。生产配置使用随机内部读写凭据，
节点私有streams文件的gateway.user/password与读账号一致，不使用any匿名读。
在 MediaMTX 私有配置中登记摄像头 RTSP 来源，在节点 `--streams streams.json` 中配置对应名称：

```json
{"streams":[{"id":"workshop-01","name":"车间入口","path":"workshop-01","allowedRoleIds":["当前租户授权角色Id"]}]}
```

监控源默认仅管理员可看，普通人员按显式allowedUserIds/allowedRoleIds授权；
本机登记录像目录仅向管理员开放。
工作台选择“监控视频流”，刷新并选择登记源后连接。
节点核验 DiyToken 后签发5分钟播放票据，代取指定路径，摄像头密码不返回前端。
若源为 H.265 而目标浏览器不支持，先由受控 FFmpeg 服务转 H.264，再推入 MediaMTX。
NVIDIA节点验证驱动和NVENC后可用 `--encoder nvenc` 加快录像转换；默认CPU保持跨平台兼容。
浏览器也可播放管理员提供的不含摄像头凭据的 HTTPS HLS/WHEP 入口；必须启用相应 CORS。
WHEP 需要完整 ICE 连通性与 HTTPS 信令，不能只凭一个播放 URL 宣称海康设备已接通。

手机优先使用平台已登记并经 Bootstrap 验证的 HTTPS 节点；未登记时回退平台 HTTPS 中继，中继节点只需出站连接。用户显式选择中继时保留该选择。页面本身仍须可信HTTPS和摄像头授权；手机里的 `127.0.0.1` 指手机自身。

管理员通过Microi原生访问密钥能力创建有到期日的节点凭据：`scopes` 为 `page:open`、`api-engine:run`；`allowedApiEngineKeys` 只允许 `platform-vision-edge-relay`，不授予表单读写；允许页面与回跳页面为当前视觉工作台，表名范围仅登记 `mci_vision_edge_job`。由实际用户自己的DiyToken创建，不共用本机节点的凭据。MCP需先获取规范化授权摘要，再以相同载荷及摘要创建；用户已授权配置时由AI完成该工具闭环。

一次性明文仅保存为安装用户的DPAPI密文：在Windows运行 `pwsh -File edge/Set-RelayCredential.ps1 -ConfigPath <private/node.json>`，在隐藏输入中粘贴访问密钥；不得把明文放命令行、JSON配置、源码或聊天回执。安装目录需包含 `server.py` 与 `relay.py`。精确重启登记的视觉节点后，`/health` 中 `relayOnline=true` 表示出站连接成功；凭据到期/吊销后明确离线，需由管理员轮换。

分片为512KiB、4个客户端通道，每段SHA-256，最终合并前检查全部分段；取消上传回收未提交分片，已接管合并/转码的录像仍可在库中查询。失去浏览器的未完成上传可在录像库取消，或由节点在15分钟无进展后回收；复核原始帧在110秒到期后按15秒周期从内存回收。播放采用短期私有HLS，录像识别仍提取原始分辨率帧。节点/反向代理可继续按原方式直连；选择反向代理时允许Range、较长上传超时和受控请求体。

## 协议和资源边界

登记录像的显示与正式 Timeline 仍共享主推理锁。Timeline 按原顺序完成全帧、原有分块及末尾人脸/合并处理，每次原生步骤完成并排空后交锁，让等待的显示任务获得执行机会；旧同步 `infer_image` 入口仍整帧执行同一计划。模型、图像、阈值、分块数和 NMS 不变，完整帧完成后才签名及 AcceptFrame，取消不提交部分结果。此调度不减少神经推理总量，也不能抢占正在执行的一次 ORT。

服务器2旧单图两臂各7RF+1YuNet的输入张量、原始输出及最终全部字段严格一致；390项Windows和Linux回归通过。隔离2GiB诊断按预注册内存预留跳过了File插入子项，不能把核心等价写成真实交锁或完整页面提速通过。完整API延迟、Timeline的120秒期限/实际覆盖、持续负载与各能力准确率仍须分别验收。测试数据目录须真实满足既有2GiB磁盘保护，不能把小tmpfs导致的507通过降低生产门槛掩盖。

- 所有上传、检测、人员和登记源接口继续使用当前租户 DiyToken；Token 续签向浏览器传回。
- `/assets` 流式接收原始字节，不把大视频整体 Base64 放入内存；最多8GiB、每用户最多2项处理中。
- 启动时未完成作业标记失败；不会把中断当成功。媒体库可查看和删除完成/失败副本。
- 上传/转码前检查磁盘空间；源协议只允许本地文件格式，不能从视频载荷读取任意网络 URL。
- 图片按真实请求流、编码长度、像素和尺寸限制；权重严格校验固定哈希。
- `/detect` 签名当前帧；`/review` 验原帧签名和图片哈希，单独复核，后台只追加事件。
- 人脸模板在同一接口引擎内加解保护，普通人员列表不返回向量或密文；原始人脸图片不落盘。
- 录像开始时间与签名新鲜度分开；断流、跳播、身份未知不补造员工离岗事实。
- 私有媒体默认保留在节点盘上；由使用者在录像库删除，运维应按实际用途设置磁盘保留计划。

## 验收

```text
npm ci
npm test
npm run build
python -B -m unittest discover -s tests -p test_edge.py
node tests/live-mcp.cjs       # 显式配置MCP profile与测试密钥文件，创建并清理随机测试记录
```

`tests/browser.e2e.cjs` 的 `run` 接受当前受保护会话 Token、测试入口、私有录像夹具与输出目录，
测试结束关闭自己创建的浏览器。Token 只在调用进程内传递，不能写回执。
分别记录真实录像闭环、模拟摄像头、录像回推 RTSP、真正手机/海康设备和独立标注集结果。
行为复核逐人裁剪，远景头部像素不足时安全帽状态强制未知，手机/拍摄正例还需可见手机目标佐证。
签名证明节点推理和归属，不等同独立硬件采集证明；观测统计不能当作不可篡改的考勤凭证。
Precision/Recall/F1、身份 FAR/FRR、未知占比、P50/P95/P99、离岗次数和时长误差必须分项报告。
无正例的类别、低质量人脸、未实测设备和未部署节点保持“未验收”。

## 免费商用与训练边界（v1.9.1）

所选模型可全部在本地运行，无需购买模型授权；部署仍须保留各组件许可证及通知。
RF-DETR使用这里锁定的legacy Large 560 ONNX导出。`tile-small-v2`表示小目标分块规则，并不是Small模型规格；文件名也不能作为新版规格的依据。同期官方说明Base/Large代码与COCO预训练权重均为Apache-2.0，当前Nano/Small/Medium/Large也不是“仅Large可免费商用”；其它PML规格或InsightFace非商用预训练权重不能自动替换。固定来源与溯源边界见`THIRD-PARTY-NOTICES.md`。
许可依据与权重SHA在`models.lock.json`，Qwen3-VL-4B-Instruct官方模型卡标明Apache-2.0。
CUDA/cuDNN属于免费使用的厂商运行库，不声称它们是开源模型。

预训练人员检测、人脸检测/特征提取部署后即可推理；员工还须授权录入模板。
手机目标不是“玩手机”标签，安全帽和疑似拍摄当前由Qwen异步复核，尚不是独立验收通过的专用动作模型。
远景头部/手机细节不足时返回未知；普通视频不能证明手机实际按下快门，也不能推断员工工作意图。
不能承诺所有项目安装即90%；应按客户固定镜头与移动手机分别留出完整视频/日期，先测评再决定是否微调。
需要专用PPE/时序模型时，RF-DETR定制检测和MMAction2/SlowFast是后续可训练路线；未安装或未训练不得列为已实现能力。

## Compose部署

`compose.yaml`默认三个CPU服务，`compose.cuda.yaml`为NVIDIA覆盖文件。镜像固定linux/amd64摘要。
CPU用于协议与模型验证，多路实时识别应在目标GPU做延迟和显存容量测试后确定并发。

1. 在数据盘准备`runtime/models`、`runtime/media`、`runtime/ollama-models`和私有配置目录。
2. 按`models.lock.json`下载并校验RF-DETR Large、YuNet、SFace；Ollama模型固定为已核验的Qwen digest。
3. 只读挂载`private/node.json`、`streams.json`、`mediamtx.yml`和两个secret文件。不要把Windows DPAPI密文直接复制给Linux。
4. CPU运行`docker compose up -d --build`。CUDA先构建依赖基底`docker build -t microi-vision-node:1.9.8 .`，再运行`docker compose -f compose.yaml -f compose.cuda.yaml up -d --build`。
5. 检查`/health`的detector/providers/identityModelReady/relayOnline，随后用真实签名帧、私有录像和当前租户完成业务验收。仅容器healthy不能证明模型准确率。

`node.json`示例（均为节点自身部署配置，不增加吾码API环境变量）：

```json
{
  "host":"0.0.0.0", "port":61502, "data":"/data",
  "model":"/models/rfdetr_large.onnx", "face_models":"/models", "provider":"cuda",
  "api":"https://你的吾码API", "tenant":"你的OsClient",
  "signing_key_file":"/run/secrets/signing.key", "relay_credential_file":"/run/secrets/relay.key",
  "streams":"/run/config/streams.json", "ollama":"http://behavior:11434",
  "behavior_model":"qwen3-vl:4b-instruct", "behavior_digest":"替换为已安装模型的64位SHA256",
  "origins":["https://你的前端域名"]
}
```

`streams.json`的`gateway.baseUrl`在Compose内设置为`http://media:8888`，同时配置MediaMTX内部读账号。
海康RTSP和密码只配置在私有`mediamtx.yml`；示例工程不携带任何真实摄像头地址。
容器端口只映射环回61507，手机继续使用平台HTTPS中继；媒体/行为容器不发布公网端口。
全离线交付须提前导出镜像与模型并携带许可证/哈希，运行阶段不下载权重、不访问云模型。
CPU编排的`node.json`须将`provider`改为`cpu`；CUDA示例不能原样用于无GPU的CPU节点。

### v1.9.7 登记示例的只读共享

管理员在唯一活动默认策略的 `ExampleVideosJson` 明确登记的录像，允许本租户已登录用户播放和创建自己的识别会话。直连节点使用当前 DiyToken 从固定平台接口读取白名单；中继由平台重新计算白名单并注入受信身份上下文。浏览器自报 owner、Actor 或共享标志不授予权限，普通上传和删除仍严格属于原用户；人脸图库保持原有私有授权。

只有配置中列出的 Ready 媒体可共享，不遍历全库、不自动公开客户素材。NAS迁移仅由运维导入指定示例的 analysis/playback 文件和校验索引，保留 asset ID 与 owner，不复制整库、密钥或人脸资料。原始录像向 FileServerBak 公有桶的备份是独立、明确授权的操作，不能把上述登录播放票据当作原片已公开的证据。


## 当前画面人体定位候选（节点 1.9.9，尚未正式发布）

`current_person_model` 是节点只读 JSON 中的可选模型路径，不是 API 环境变量，也不接受浏览器指定路径。`/person-locations` 只接受登记直连节点上的现有 DiyToken，长边最多 1280 像素、1MiB、单在途且繁忙立即 429。独立 ORT 实例使用两个 CPU 线程，避免排在原 RF 历史推理锁后面。

`VisionPersonLocations/1` 绑定 owner、tenant、session、sequence、time、原图 SHA 和模型 SHA，只返回人体框、质量与独立签名。不包含员工身份、行为或考勤，不写图库；旧节点兼容路径可用前端有界纹理跟随，新服务端模式见下文。未启用、无效或过期结果不能变成无人。

白名单模型的 `accuracyValidated=false` 是未验收基线；新场景权重不得只填写一个摘要便加载。候选模型须先冻结来源、许可、训练/留出分组，按实际精度和目标 CPU 时延决定是否登记。当前源码候选不证明 NAS 已升级，也不证明安全帽、使用手机或拍摄已经可用。

### 当前原帧服务端跟踪（候选，待目标部署验收）

`/tracking-frames` 使用现有 DiyToken 与已登记 HTTPS 直连，接收 session/source/generation/sequence/time/image；浏览器不能提交检测框。JPEG 长边最多 1280、总像素最多 921600、正文最多 1MiB。周期检测沿用原模型和分数阈值，中间图像由 OpenCV KCF 加初始整体/分块外观复核处理；检测锚点一对一重新关联，匿名轨迹不继承人员身份。脸与人体使用独立状态，遮挡、失效、不连续或超预算均清框。

`VisionTrackingFrame/1` 独立签名绑定当前 JPEG 摘要、用户/租户、来源与代次、序号/时刻、模型和检测锚点。它仅用于显示，不作为新考勤、行为、图库或身份输入。服务保留单原生 worker 和有界会话/目标；忙时 429，HTTP 取消/超时后排空 native 工作，再清状态和释放准入。

浏览器默认采集长边不超过 640、总像素不超过 230400 的 JPEG，以 200–500ms 反馈节拍采样，呈现**同一 JPEG 解码画面与坐标**，关闭新模式的手机 NCC 灰度搜索/重放。上述 1280/921600 是协议兼容上限，不是当前手机默认值。5fps 只是采样上限，实际帧率随解码、网络和推理降低；原视频全帧轨迹缓存与完整 WebRTC 双向视频回传尚未实现。移动端仍承担采样、JPEG 编解码及绘制，NAS 吞吐、真实手机发热和逐人 90% 留出集验收仍待完成。

可选 `/tracking-batches` 声明 `VisionTrackingBatch/1`，协议一次 HTTP 鉴权最多处理 5 张、总 JSON 最多 5MiB；当前客户端冷启动 1 张，按最近耗时与预算逐级升至最多 3 张。独立采样且只有一个 HTTP 在途，采集中/待发/在途/待显示共用 10 槽；满时丢新图，缺口绑定随后首张实际入队原帧，序号或 PTS 间隔超过 .6 秒拆批重锚。每帧保留独立签名、JPEG 摘要、原时刻及同 bitmap；从采集起 6 秒过期的画面清除，单帧局部过期不撤销另一批有效请求，HTTP 超时仍须排空后再准入。它不是完整 WebRTC 或百路容量方案。真实整链曾有框但匿名 ID 过早重置，连续跟随仍待严格回执，不能以 Detection 数量替代 Tracking 持续时间。

算法 v5 为 `OpenCV-KCF-face384-relative-rest640+initial-appearance+fresh-anchor/5`。大脸锚点相对面积不少于 `65536/(1280*720)` 且 ROI 短边/画面短边不少于 `96/720` 时固定采用长边 384/82944 像素工作图，其余人体与小脸采用 640/230400；这只是计算档位，检测阈值不变，外观和摘要仍使用原图。普通 `TrackingLost` 与人脸核心超预算可在同帧真实复检一次；人体 `TrackingDeadlineExceeded` 则保持未知、下一帧复锚，不在同帧追加慢人员推理。复检仍失败保持未知。

仅当当前帧有新检测、源锚年龄和最近有效像素墙钟年龄均不超过 2.5 秒时，允许当前 KCF、初始整体/分块外观及 IoU 一对一关联续接匿名 ID，输出仍由新检测框重建。KCF-only 旧锚过期、.6 秒源间隔、3 秒闲置、250ms 核心预算、.55/.20 外观门槛及租户/用户/来源隔离均保持；不能靠强留旧 ID 或旧框凑连续时长。

候选 `IdentityPool` 只在节点同一事件循环的 lifespan 中复用有限连接，逐 HTTP 请求仍调用固定可信 API 的 `platform-current-user`；认证头只来自本次调用，拒绝 Cookie、环境代理与重定向，不缓存身份或权限。401/403 保留拒绝语义，平台网络/服务失败返回503；续签只附本次响应，节点工作排空后关闭连接池，启动失败也关闭池。canvas 的高精度原 PTS/序号/摘要只在真实绘制成功后写入，清屏或失败撤销；这些候选改动仍须绑定最终源码与完整 Linux/浏览器回执。

KCF 需要单一 contrib-headless OpenCV 安装，不能同时装两个提供 `cv2` 的包。安全帽/手机使用/拍摄的专用模型实验尚未合格，行为服务只保留原帧候选或未知，不把手机检测框当作行为完成。

### 数值库线程和高分辨率输入边界

CPU 候选 Dockerfile 在任何 Python 数值库导入前设置 `OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1`。这是第三方节点的计算库线程设置，不是新增 Microi API 业务环境变量。实际生产依赖镜像中，NumPy和OpenCV各加载一个16线程OpenBLAS池，尽管 `cv2.getNumThreads()` 已为1；受限后两池均1线程。独立2CPU/768MiB、每档三帧的真实像素对照中，默认GRAY+CN的移动帧为284ms/577ms累计CPU，受限后48ms/47ms累计CPU；原生bbox、原图NCC与所有KCF参数一致，原250ms门通过。CFS节流是跨线程累计值，不能当成同等长度的墙钟停顿；这不是稳态吞吐或目标NAS实测。灰度特征变体丢失目标，未采用。

当前默认640/230400 JPEG会丢失远处细节，1280模型不能恢复已经丢失的信息。四张既有train图、10个已标人员的诊断中，官方同权重80类640重导出先通过RAW对齐；原始1920×1080送1280为TP8/FP0/FN2/U0，当前Canvas640/JPEG.78再送1280为TP4/FP3/FN6/U1。后者的保守精度仅50%，前者召回也只有80%；原标注非专家独立盲验，没有资格宣布90%。原图采集通道、模型登记与逐项真实精度仍须独立验收。

`Dockerfile.cuda` 的 `CPU_IMAGE` 已移除旧1.9.8默认值。构建方必须显式传入已验证、含当前Contrib依赖的固定CPU镜像摘要，并自行核对摘要/依赖；`ARG` 非空不等于自动校验其已获验收。当前GPU wheel版本未变，本次线程诊断仅在CPU镜像执行，不能外推CUDA构建、推理或NVIDIA运行兼容通过。旧版固定Compose与 `cpu` 通道保持原镜像，新的线程修复须随新候选镜像分别构建、测试、发布和部署。

### 存量 CPU 自动更新通道

已发布 `microi-vision-node:cpu`，远端摘要与既有 1.9.8 完全相同：`sha256:4c023a24ffddb6aa39b5d4f3a23ba1b00cc3d3988f3dcc2ff69cd601663dd400`。1.9.9 候选不在此通道；通用 Compose 继续使用不可变版本/摘要。现场 NAS 已切换 `registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:cpu` 并回读运行，Watchtower 保留原六项，仅追加实际 `vision` 容器后重建启动；Ollama、MediaMTX 仍固定。五个经核对的一次性旧项目/容器已删除，宿主目录、模型、数据与私有配置全部保留，常驻只保留原 `vision/behavior/media` 三容器。后续新版本须先通过对应门禁、发布不可变镜像再移动通道，不能把本次通道接线当作 v5 候选部署或 90% 验收。

## 可信时间轴与独立快脸定位

新时间轴需要配套应用接口、字段和已登记HTTPS节点；正式H264媒体属于FileServerBak权威公开对象，节点按授权Range和分块SHA计算，不永久复制整片。固定每1秒媒体游标连续分析，默认准确率优先等待已分析区段；流畅预览的未知区段不计统计。单帧窗口、连续序号、原PTS不因慢CPU改成播放时钟跳点。身份/私有图库仍由原授权桥控制，行为是原帧异步候选，不写正式违规。

`/face-locations` 是独立快脸定位API：当前DiyToken、仅登记HTTPS直连、640像素/1MiB、单原生线程/无等待队列。YuNet实例独立于RF和身份提取器；繁忙429，取消等本次原生计算退出再放锁。返回VisionFaceLocations/1专用签名绑定的脸框和原采样摘要，不输出人体、员工身份、向量、裁剪或统计。手机最多单在途2Hz，使用同帧轻量纹理跟随；未检出脸不能宣告无人。

NAS逐模型诊断的YuNet约63–70ms不含鉴权网络或与RF并发，RF单全幅约9.89–15.61s；YOLOX诊断存在机械误框与真人漏检，不能默认替换RF来追速度。独立准确率、手机温控、真实并发时延和目标设备播放须分别验收。

## 登记录像原生帧候选

`POST/GET/DELETE /file-frame-jobs`使用独立`VisionFileDisplayFrame/1`显示协议。仅受控H264对象经只读`GrantDisplayFrame`授予Range，禁止任意URL、模型路径、用户自报框或FFmpeg参数。原生BGR24输入固定高清检测模型；最大8,294,400像素，解码20秒、读取64MiB预算、32MiB读取缓存不变，不在检测前scale/JPEG。旋转、非方形像素或不支持的编码/时间语义明确拒绝。

全节点单worker、无等待队列、最多8条短状态和1张完成JPEG；总TTL120秒、结果15秒，取消后等待自己的FFmpeg/原生线程退出。POST只返元数据，包括Completed重放；GET逐次核验DiyToken和当前会话/资产授权，再返回图。平台连接池拒Cookie、固定可信目标、每请求独立头，绝不缓存权限。与正式推理共用`INFER_LOCK`，不靠并行加载大模型提升纸面吞吐。

模型配置`file_frame_person_model`仅接受固定1280完整80类派生权重：35,897,058字节，SHA-256 `b043286f955262e16f5a7dbf09f35511bf0cecc9591285ee71cfa1d71a956110`。旧`current_person_model`仍是640契约。YuNet同帧只定位脸，返回faceKnown，不提取身份模板；手机只接展示JPEG和归一化框。文件、BGR像素与展示JPEG原字节分别散列。此增量不在已发布RC2内，不能把新键加进旧启动器或仅凭nodeVersion判断就绪。

原帧显示不调用Process/CaptureFaces/Review，不写Revision、考勤或身份。旧正式分析独立运行，显示页面按实际绘制PTS回读投影；Unknown不变无人或正常。File慢CPU时按分析后的源时刻慢放，Camera/Live保持原v5；本通道不证明WebRTC原流、NAS吞吐、手机温控或90%准确率。

## 可选独立人员模型层

`Dockerfile.bundled`配合受控构建器和`bundled-models.lock.json`，把C5/640及b043/1280固定ONNX放入 `/opt/microi-vision/models`。源码只保存登记、来源和完整许可通知，权重从已核本机原字节复制到独立构建上下文；不进Git/NuGet/浏览器包，不在运行时下载。`bundled_models`默认为auto，仅在固定文件存在且大小/SHA与无链接检查通过时回退；显式路径优先，disabled关闭默认选择，JSON null沿旧launch语义省略。

模型目录可遍历、权重只读；不能对整个COPY目录设置0444使UID10001读不到模型。实际镜像须检/app闭包、/opt精确模型/通知、普通UID读写边界及真实模型加载。通用无模型镜像保留原未就绪行为；该候选不证明NAS升级、行为能力或90%精度，不自动移动CPU标签。

## 专用安全帽 CPU 候选（v1.9.18 开发中）

`VisionHelmetCandidates/1` 是独立显示候选，固定DAMO FP32模型SHA `ff2a83c668d520ca0fbd4d7cb420cfdfaf42f8fc8e6e4a33efd0146754f5d4f6`。产品使用`damoyolo-safetyhelmet-person-head-roi-v1`，从同一原生BGR图取受信人员/人脸ROI，原生RGB+pad32、不resize，固定>.6/.7类别NMS；每帧最多6 ROI、单个262144/总524288 padded像素，结果映回全图。完整模型17张输入的数值一致性与产品ROI准确率是不同证明；后者尚无90%结论。

`helmet_model`仅来自私有节点配置或已核验的只读独立模型层；缺模型不影响人体/人脸。`helmetCandidateReady`及分项protocol/profile/model SHA通过后才准入。Camera/Live POST `/helmet-candidates`只接收原JPEG、trackingObservation和trackingSignature，每次当前DiyToken验身份，再验原签名域、owner/tenant/session/source/generation/sequence/时刻和JPEG/像素双摘要。服务端源签名龄期2秒；客户端以单调时钟/HTTP期限及原图6秒lease限制迟到，不强依赖手机墙钟。

File候选随同一原生PTS、像素摘要和父签名返回。无效画面、无可信ROI、无头、类别冲突、人员关联歧义、尺寸/时间预算或运行故障只把PPE变Unknown；不修改body/face或正式统计。超时响应先Unknown，后台唯一drain继续持有同一个PPE槽；无队列，迟到结果永久丢弃，主动取消/关闭等native真实退出。启动时busy检查不等于与后续主模型全局互斥，目标机器须验证CPU/内存并行预算。
