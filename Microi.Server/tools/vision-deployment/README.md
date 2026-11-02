# 视觉服务服务器部署包

本工具在 Linux x86_64 准备独立的三个服务：`vision`（人员/人脸与媒体接口）、
`behavior`（Ollama 本地行为复核）、`media`（MediaMTX 监控网关）。复用已有吾码 API、
数据库、缓存、DiyToken 和视觉应用，不重复部署整个平台。当前视频节点是 Python 服务；
`Microi.Vision` 仍提供原有 .NET 视觉原子，不把容器节点称为 .NET 内核的一部分。

服务器需要 Python 3.11+、Docker Engine、Compose V2。CUDA 方案还需要 NVIDIA 驱动和
NVIDIA Container Toolkit；Compose 的 `gpus` 属性要求 2.30.0+。CPU 方案可以运行模型，
速度和多路容量需要另测。请为镜像、模型、私有录像和升级回滚预留数据盘容量。
模型文件约 3.86 GB；Docker 镜像和录像空间另外计算。

## 1. 初始化独立数据目录

从官网文档取得已经发布并回读的节点镜像**不可变摘要**。以下命令中的 API、前端来源、
租户和镜像摘要是现场配置；工具拒绝 `latest` 或不含摘要的镜像。示例使用 CUDA，
无 NVIDIA 显卡时改 `--provider cpu` 并使用对应 CPU 镜像摘要。

```bash
sudo python3 deploy.py init \
  --root /opt/microi-vision \
  --api https://api.example.com \
  --tenant your-tenant \
  --origin https://pc.example.com \
  --provider cuda \
  --image 'registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.2-cuda@sha256:6d7544b532484e513485f84010b7204939714506a8e4580a2a43716550868d4d'
```

CPU 镜像：`registry.cn-hangzhou.aliyuncs.com/microios/microi-vision-node:1.9.2@sha256:3482e10805ddc515b9eb46e68b149e11da4fc23cc1b9a453fc1575b882219d10`。

命令以隐藏输入接收当前租户的**节点受限访问密钥**。自动化安装可用
`--relay-key-file /已受保护目录/relay.key`，文件内容不进入命令参数或日志。
**已有视觉节点或已配置签名的租户必须加**
`--signing-key-file /已受保护目录/现有signing.key`，复用该租户现有密钥；省略此参数
只适用于新租户首次初始化。不能为安装第二个节点重新生成并覆盖租户的签名密钥，
否则其它节点会失效；轮换密钥须按全部节点统一迁移计划执行。
初始化只接受明确的空目录，不覆盖存量配置；Linux root 负责将媒体写入权限及秘密读取
权限限定给 UID/GID 10001。不要把 Windows DPAPI 密文复制为 Linux 的 `relay.key`。

管理员通过 Microi MCP 原生访问密钥能力创建节点凭据：`scopes` 为 `page:open`、
`api-engine:run`，引擎仅允许 `platform-vision-edge-relay`，限定当前工作台页面及
`mci_vision_edge_job`，设定有效期，不授予通用表单读写。通过
`microi_manage_server_private_secret` 把生成的
`runtime/private/signing.key` **同一个值**写入当前租户的
`Vision.Edge.SigningKey`（已有租户只核对同值，不覆盖）。不要将值粘贴到聊天、公开配置、Shell 参数或环境变量。

生成的 `compose.yaml` 是运行所需的单个编排。`compose.prepare.yaml` 只在导入模型
时临时允许行为服务写模型目录，导入命令结束自动恢复只读。两个文件都不含真实口令。
节点私有 JSON 是节点配置，不增加吾码 API AppSettings 或生产环境变量。

## 2. 下载并核验模型

```bash
sudo python3 deploy.py fetch-models --root /opt/microi-vision
```

固定下载 RF-DETR Large、YuNet、SFace，以及官方 Qwen3-VL-4B-Instruct 的 GGUF 与视觉投影器。
逐个核对大小和 SHA-256，已正确下载的文件复用；错误的既有文件保留并报错，不自动替换。
网络中断后运行原命令可继续断点下载。仅验证人员/人脸入口时可加 `--only vision`。
离线服务器可事先把核验一致的文件放到工具生成的对应目录，命令会复用这些文件。

CPU/CUDA 编排均不自动下载模型。RF-DETR 原 FP32 权重不因性能要求自动改成量化候选。
Ollama 设置 `OLLAMA_NOPRUNE=true`，防止尚未注册为模型的官方 GGUF blob 被启动清理。

## 3. 导入本地行为模型并启动服务

```bash
sudo python3 deploy.py import-behavior --root /opt/microi-vision
cd /opt/microi-vision
sudo docker compose config --quiet
sudo docker compose up -d
sudo docker compose ps
curl --fail --silent http://127.0.0.1:61507/health
```

导入使用固定别名 `microi-qwen3-vl:4b-instruct-hf`、Instruct renderer 和停止标记，
不覆盖可能指向 Thinking 的 `qwen3-vl:4b`。导入时会启动属于本编排的行为服务，
并运行一次性 Python 客户端；完成后只有上述三个常驻服务，没有新的常驻第四服务。
导入回执 `behavior-import.json` 记录模型 digest，**不是准确率回执**。

健康回读须核对 `ready=true`、实际 `providers`、`identityModelReady=true` 和
`relayOnline=true`；只看到 HTTP 200 或容器 healthy 不等于当前租户已经连接。
手机通过原平台可信 HTTPS 页面和中继连接，不访问手机自身的 `127.0.0.1`。
行为和媒体服务没有主机公网端口，节点仅映射主机环回 61507。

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

## 5. 行为识别按真实准确率启用

默认 `node.json` 不启用行为模型。人员/人脸可推理不等于安全帽、玩手机、拍摄已达标；
“存在手机”也不是“玩手机”。当前镜头看不清的头部、手机和身份必须保留未知。
普通监控画面不能证明手机实际按下快门，拍摄标签只能定义为可见拍摄动作。

在独立留出的完整视频/日期上人工建立真值，按固定镜头、移动手机、光线和距离分层。
分别报告正/负例数、Accuracy、Precision、Recall、Specificity、覆盖率、未知占比和
置信区间；未知保留在分母，不用大量无人帧掩盖行为漏检。每种能力都超过 90% 后再启用，
离岗次数/时长另做时间线对账，人脸另报 FAR/FRR。没有足够正例的类别仍是未验收。

部署工具接受交付责任人审核过的 JSON 回执，结构为 `modelDigest`、`passed:true`、
`independentHoldout:true` 和 `metrics`。`metrics` 下分别有 `helmet`、`phoneUse`、
`photographing`，各包含 `positives`、`negatives`、`accuracy`、`precision`、`recall`、
`specificity`、`coverage`；指标使用 0–1 比例。工具只检查结构/阈值/摘要，不能自动证明
人工真值、抽样和指标真实性，不能编造这份回执来绕过验收。

```bash
sudo python3 deploy.py enable-behavior --root /opt/microi-vision \
  --acceptance /受保护验收目录/实际验收回执.json --gpu-layers 16
cd /opt/microi-vision
sudo docker compose up -d --force-recreate vision
```

`--gpu-layers` 是目标硬件测试后确定的运行参数，16 仅为命令形式示例，不是容量保证。
默认保留原配置 `node.before-behavior.json`，回滚时先停止本编排节点，再恢复原配置并重建。
升级同样先备份私有配置和媒体数据，不使用 `docker compose down -v`。
Ollama 备份须覆盖整个 `runtime/ollama-models`（包括 `blobs` 与 `manifests-v2`），
不能只保存 GGUF 或假定清单仍在旧版本的 `manifests` 目录。

## 维护者：打包与测试

```text
python -B -m unittest discover -s Microi.Server/tools/vision-deployment -p test_deploy.py -v
python Microi.Server/tools/vision-deployment/build_bundle.py --output <绝对路径.zip>
```

部署包只含准备器、模型锁、说明和第三方通知；需要公开节点源码时显式加
`--include-edge-source`，仍不会打包整个微服务、权重、私有配置和客户媒体。
模型/代码/数据许可分别核验，交付镜像中的 FFmpeg 等二进制还须保留对应许可与源代码获取
方式；详见 `licenses/THIRD-PARTY-NOTICES.md`。所有模型本地运行，无需购买所锁权重授权。
