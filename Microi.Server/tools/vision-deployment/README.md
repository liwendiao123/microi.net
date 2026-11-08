# 视觉服务服务器部署包

本工具在 Linux x86_64 准备一个编排，默认启动两个服务：`vision`（人员/人脸与媒体接口）、
`media`（MediaMTX 监控网关）；`behavior`（Ollama 本地行为复核）仅通过同名 profile 显式选装。
默认不下载 Qwen、不拉取或启动 Ollama、不调用大语言模型。复用已有吾码 API、
数据库、缓存、DiyToken 和视觉应用，不重复部署整个平台。当前视频节点是 Python 服务；
`Microi.Vision` 仍提供原有 .NET 视觉原子，不把容器节点称为 .NET 内核的一部分。

1.10.0 实时定位源码新增固定 SciPy 1.16.3 与 vendored ByteTrack。完整CPU镜像应从当前
`edge/Dockerfile`及`requirements.txt`构建；旧1.9.x CPU镜像不能仅COPY新源码后冒充完整升级。
`build_bundled_image.py --build`会在离线、受限的临时容器中验证这一依赖，缺失即拒绝。
服务器2本轮使用已经独立构建和回读的本地不可变镜像；本地部署不代表公共CPU镜像通道已推进。

服务器需要 Python 3.11+、Docker Engine、Compose V2。CUDA 方案还需要 NVIDIA 驱动和
NVIDIA Container Toolkit；Compose 的 `gpus` 属性要求 2.30.0+。CPU 方案可以运行模型，
速度和多路容量需要另测。请为镜像、模型、私有录像和升级回滚预留数据盘容量。
默认三个人员/身份模型共 525,146,085 字节（约 525 MB）；选装行为模型另加
3,333,461,920 字节（约 3.33 GB）。Docker 镜像和录像空间另外计算。

## 1. 初始化独立数据目录

从官网文档取得已经发布并回读的节点镜像**不可变摘要**。以下命令中的 API、前端来源、
租户和镜像摘要是现场配置；工具拒绝 `latest` 或不含摘要的镜像。示例与默认参数使用 CPU，
使用 NVIDIA 显卡时改 `--provider cuda` 并使用对应 CUDA 镜像摘要。

```bash
sudo python3 deploy.py init \
  --root /opt/microi-vision \
  --api https://api.example.com \
  --tenant your-tenant \
  --origin https://pc.example.com \
  --provider cpu \
  --image 'registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.8@sha256:4c023a24ffddb6aa39b5d4f3a23ba1b00cc3d3988f3dcc2ff69cd601663dd400'
```

CUDA 镜像：`registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.8-cuda@sha256:d3f809efe72558f40c5e31e8a763b9f4f3a3b3579eeaf8b65f843060332a7f27`。

命令以隐藏输入接收当前租户的**节点受限访问密钥**。自动化安装可用
`--relay-key-file /已受保护目录/relay.key`，文件内容不进入命令参数或日志。
**已有视觉节点或已配置签名的租户必须加**
`--signing-key-file /已受保护目录/现有signing.key`，复用该租户现有密钥；省略此参数
只适用于新租户首次初始化。不能为安装第二个节点重新生成并覆盖租户的签名密钥，
否则其它节点会失效；轮换密钥须按全部节点统一迁移计划执行。
初始化只接受明确的空目录，不覆盖存量配置；Linux root 负责将媒体写入权限及秘密读取
权限限定给 UID/GID 10001。不要把 Windows DPAPI 密文复制为 Linux 的 `relay.key`。

部署包 `1.9.8-r1` 修复首次安装的 Ollama 清单目录准备：`init` 在模型卷挂载只读前，
同时创建 `runtime/ollama-models/manifests` 与 `manifests-v2`。Ollama 0.40.13 会访问
这两个目录；仅有新清单不代表模型枚举一定成功。固定路径若为文件或链接即拒绝，已存在
的普通目录、模型、别名和私密文件不被覆盖或递归改权限。此修订不更换节点 1.9.8 镜像、
模型权重或准确率门槛；存量非空安装仍不能重新执行 `init`，应先备份并核对实际缺失目录，
再做受控维护，不通过重装覆盖已有数据。

管理员通过 Microi MCP 原生访问密钥能力创建节点凭据：`scopes` 为 `page:open`、
`api-engine:run`，引擎仅允许 `platform-vision-edge-relay`，限定当前工作台页面及
`mci_vision_edge_job`，设定有效期，不授予通用表单读写。通过
`microi_manage_server_private_secret` 把生成的
`runtime/private/signing.key` **同一个值**写入当前租户的
`Vision.Edge.SigningKey`（已有租户只核对同值，不覆盖）。不要将值粘贴到聊天、公开配置、Shell 参数或环境变量。
公开服务地址使用“系统设置 → 开发配置 → 视觉服务地址”（`sys_config.VisionEdgePublicBase`）；
NAS 中继模式不需要在浏览器填写 NAS 内网地址，节点连接所需 API/租户/页面来源已在初始化时配置。

生成的 `compose.yaml` 是运行所需的单个编排。`compose.prepare.yaml` 只在导入模型
时临时允许行为服务写模型目录，导入命令结束自动恢复只读。两个文件都不含真实口令。
节点私有 JSON 是节点配置，不增加吾码 API AppSettings 或生产环境变量。

## 2. 下载并核验模型

```bash
sudo python3 deploy.py fetch-models --root /opt/microi-vision
```

默认只下载当前锁定的 RF-DETR、YuNet、SFace；RF-DETR 的兼容文件名仍为
`rfdetr_large.onnx`，不可仅凭该历史文件名推断模型规模或更换权重。
逐个核对大小和 SHA-256，已正确下载的文件复用；错误的既有文件保留并报错，不自动替换。
网络中断后运行原命令可继续断点下载；旧 `--only vision` 参数仍可用。
离线服务器可事先把核验一致的文件放到工具生成的对应目录，命令会复用这些文件。

CPU/CUDA 编排均不自动下载模型。RF-DETR 原 FP32 权重不因性能要求自动改成量化候选。
Ollama 设置 `OLLAMA_NOPRUNE=true`，防止尚未注册为模型的官方 GGUF blob 被启动清理。

## 3. 启动基础服务

```bash
sudo docker compose --project-directory /opt/microi-vision -f /opt/microi-vision/compose.yaml config --quiet
sudo docker compose --project-directory /opt/microi-vision -f /opt/microi-vision/compose.yaml up -d
sudo docker compose --project-directory /opt/microi-vision -f /opt/microi-vision/compose.yaml ps
curl --fail --silent http://127.0.0.1:61507/health
```

新安装此时仅运行 `vision` 与 `media`，没有行为容器。旧 1.9.2 的安装标记可只读校验，
但本工具不会重写旧 Compose/节点配置，也不会停止已经运行的行为服务；旧安装保留原编排，
升级须先备份并显式审核差异，不能把下载新版准备器当作已完成迁移。

健康回读须核对 `ready=true`、实际 `providers`、`identityModelReady=true`；使用中继时
另核对 `relayOnline=true`，使用直连时核对已登记 HTTPS 地址的鉴权请求和实际能力。
只看到 HTTP 200 或容器 healthy 不等于当前租户已经连接。
手机通过可信 HTTPS 页面连接中继或已登记的节点 HTTPS 反向代理，不访问手机自身的 `127.0.0.1`。
行为和媒体服务没有主机公网端口，节点仅映射主机环回 61507。

节点 1.9.8 的快速人脸定位与按需录像时间线要求应用 1.9.11，并使用已登记 HTTPS 直连；
中继不会自动具备这些新接口。可信媒体目录从平台 8.8.8 起提供，媒体完成、全文校验和
公开发布等长操作的异步接续要求平台 8.8.9 及支持 `PrivateFileOperation/1` 的 MCP/CLI。
安装前以实际发布与能力回读为准，不能把本包说明当作平台 8.8.9 已部署或任务已完成的证明。
公开示例的正式存储和播放来源仍为
当前租户 SaaS `FileServerBak` 的受信 MinIO 对象，节点只做有界 Range 读取与分析，不把
迁移目录当作正式原片库。快速脸框只作定位显示，不替代人员统计、身份核验或归档证据。
部署配置与模型就绪不等于目标 NAS 已完成真实播放、推理性能或 90% 准确率验收。

## 4. 配置监控源

没有摄像头时保留生成的空 `streams` 和 `paths`，上传录像与手机摄像头仍可用。
有摄像头时，仅在 `runtime/private/mediamtx.yml` 的 `paths` 登记来源：

```yaml
paths:
  workshop-01:
    source: rtsp://现场摄像头用户:现场摄像头口令@摄像头地址/实际路径
    sourceOnDemand: true
```

在 `runtime/private/streams.json` 保留生成的 `gateway` 内部凭据，并添加：

```json
{"id":"workshop-01","name":"车间入口","path":"workshop-01","allowedRoleIds":["当前租户角色Id"]}
```

配置内容由运维保密保存。媒体内部读取账户只授予 read，默认没有匿名发布或读取。
修改后执行 `docker compose up -d --force-recreate media vision` 并验证真实播放。
MediaMTX 负责转协议，不自动把 H.265 转 H.264；浏览器不支持的摄像头编码须在设备端改为
H.264，或另行配置并验收受控转码。不得因此把任意 RTSP URL 和口令交给浏览器。

## 5. 导入行为模型，开启候选复核；正式判定另行验收

群晖基础人员/身份流程不需要本节。确需评估 Qwen 行为复核时，再显式下载、导入：

```bash
sudo python3 deploy.py fetch-models --root /opt/microi-vision --include-behavior
sudo python3 deploy.py import-behavior --root /opt/microi-vision
```

`--include-behavior` 才下载官方 Qwen3-VL-4B-Instruct GGUF 与视觉投影器。
旧 `--only all` 单独使用会被拒绝，不能意外触发 3.33 GB 下载。
导入显式启动 `behavior` profile，只操作当前编排的行为服务，并运行一次性 Python 客户端。
模型目录仅导入阶段临时可写，正常结束或捕获失败后恢复只读；断电/强杀后须恢复主编排并核对。
导入固定别名 `microi-qwen3-vl:4b-instruct-hf`、Instruct renderer 和停止标记，
不覆盖可能指向 Thinking 的 `qwen3-vl:4b`。`behavior-import.json` 记录模型摘要，
**不是准确率回执**。对支持异步行为作业的新版节点，导入后可执行：

```bash
sudo python3 deploy.py configure-behavior-candidate --root /opt/microi-vision --gpu-layers 0
sudo docker compose --project-directory /opt/microi-vision -f /opt/microi-vision/compose.yaml --profile behavior up -d behavior
sudo docker compose --project-directory /opt/microi-vision -f /opt/microi-vision/compose.yaml --profile behavior up -d --force-recreate vision
```

候选配置只接受已导入的固定别名/摘要，并再次校验真实模型文件；不会生成“准确率通过”
回执。此步骤需配套支持 `behavior_mode` 和 `/behavior-jobs` 的新节点、平台接口和前端；
历史 1.9.3 镜像不支持，不能只给旧配置添加字段。本包镜像与 ZIP 发布版本应由正式发布
回读同步更新后再安装，不使用猜测的标签或摘要。

候选作业默认单并发、至多 3 个活动作业（执行加等待），一个巡检会话至多一项；每项
处理最多 300 秒、总有效期 600 秒。原始图像只存有界内存，完成、取消、失败或过期后
释放；SQLite 保存状态和签名结果，节点重启会把未完成作业明确标为失败。
取消后不再接受迟到结果，但不承诺 Ollama 底层计算立即停止。结果保留原帧时刻，界面
显示“疑似/需复核”；候选不能变成确证违规、处罚或正式准确率达标。模型连通/加载、
实际候选输出和正式验收是不同状态。

DS1821+ 无 GPU 的实际复测中，补齐旧 `manifests` 目录后，一次固定 Instruct 候选已
从排队进入执行，但观察到 290 秒仍未产生分类结果，随后明确取消。此次只证明目录修复
消除了该次快速 `ModelNotReady` 故障，**不能称行为模型已可用或准确率已通过**；取消
回执也不证明 Ollama 原生计算瞬间停止。人员与快速人脸的通过回执不能替代安全帽、玩手机
或拍摄复核；这台 NAS 的候选耗时需要单独验收，不应把 Qwen 作为逐帧实时检测承诺。

尚未导入/连接的默认 `node.json` 不调用行为模型。人员/人脸可推理不等于安全帽、玩手机、拍摄已达标；
“存在手机”也不是“玩手机”。当前镜头看不清的头部、手机和身份必须保留未知。
普通监控画面不能证明手机实际按下快门，拍摄标签只能定义为可见拍摄动作。

在独立留出的完整视频/日期上人工建立真值，按固定镜头、移动手机、光线和距离分层。
分别报告正/负例数、Accuracy、Precision、Recall、Specificity、覆盖率、未知占比和
置信区间；每项至少 30 正例、30 反例、3 组独立场景，未知保留在分母，不用大量无人帧掩盖行为漏检。每种能力都超过 90% 后再启用正式判定，
离岗次数/时长另做时间线对账，人脸另报 FAR/FRR。没有足够正例的类别仍是未验收。

部署工具接受与应用相同的 `VisionAccuracy/1` 原始验收集，并额外要求 `modelDigest`
匹配导入摘要、`split:"holdout"`、`independentLabels:true`。`cases` 中逐例包含唯一
`id`、64 位 `sourceSha256`、独立场景 `group`、`capability`、布尔 `expected` 和
布尔或 `null` 的 `predicted`。三种行为使用 `noHelmet`（正例表示未戴安全帽）、
`phoneUse`、`photography`；可以同时携带应用其它能力的样本。
工具重新计算各行为的五项指标，必须全部严格大于 0.9，未知计入分母。旧 `metrics`
汇总回执不足以证明样本/分组，拒绝直接启用。原始素材、人工真值及分组独立性仍由交付
责任人审核，不能编造样本来绕过验收。通过这三类的启用门禁不代表其它能力已通过整体验收。

```bash
sudo python3 deploy.py enable-behavior --root /opt/microi-vision \
  --acceptance /受保护验收目录/实际验收回执.json --gpu-layers 16
sudo docker compose --project-directory /opt/microi-vision -f /opt/microi-vision/compose.yaml --profile behavior up -d behavior
sudo docker compose --project-directory /opt/microi-vision -f /opt/microi-vision/compose.yaml --profile behavior up -d --force-recreate vision
```

`--gpu-layers` 是目标硬件测试后确定的运行参数，16 仅为命令形式示例，不是容量保证。
默认保留原配置 `node.before-behavior.json`，回滚时先停止本编排节点，再恢复原配置并重建。
升级同样先备份私有配置和媒体数据，不使用 `docker compose down -v`。
Ollama 备份须覆盖整个 `runtime/ollama-models`（包括 `blobs`、`manifests` 与 `manifests-v2`），
不能只保存 GGUF 或假定清单仍在旧版本的 `manifests` 目录。

## 维护者：打包与测试

```text
python -B -m unittest discover -s Microi.Server/tools/vision-deployment -p "test_*.py" -v
python Microi.Server/tools/vision-deployment/build_bundle.py --output <绝对路径.zip>
```

部署包只含准备器、模型锁、说明和第三方通知；需要公开节点源码时显式加
`--include-edge-source`，提供两个 Dockerfile、`.dockerignore`、固定依赖和完整 13 个运行模块，
仍不会打包整个微服务、权重、私有配置和客户媒体。打包测试直接检查 ZIP 内 Docker COPY、
本地 Python 导入闭包及逐文件原字节，不把归档生成成功当作目标服务器部署成功。
模型/代码/数据许可分别核验，交付镜像中的 FFmpeg 等二进制还须保留对应许可与源代码获取
方式；详见 `licenses/THIRD-PARTY-NOTICES.md`。所有模型本地运行，无需购买所锁权重授权。
