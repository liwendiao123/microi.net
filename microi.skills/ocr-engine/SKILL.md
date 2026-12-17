---
name: ocr-engine
description: 为 Microi 吾码集成、配置、调用和验收 OCR。处理 V8.OCR、持久任务、PaddleX/PaddleOCR、SaaS、图片/发票PDF、有界视频与可信流采样、安全、Docker和多节点交付时使用。
---

> **Microi吾码基础规范（强制）：** 任何 AI 模型与宿主每次新建或接续吾码任务，先完整读取 `../workspace-conventions/SKILL.md`，必须执行版本播报、`@microi.net/cli` 后台自动升级、Skills/MCP 同步和进度播报。安装与诊断读取 `../microi-codex-installer/SKILL.md`；更新失败延后重试，不阻断当前工作。

# Microi OCR 引擎

电子 PDF 的已有文字优先使用 `V8.PDF.ExtractText`，调用签名见 `v8-export-import`。
扫描页及图片内容使用 OCR。混合 PDF 可先提取文本，再用 `OcrPageNumbers` 选择需要识别的页。

## 先读取相关规范

- 涉及租户配置时，读取 `../v8-saas-multi-tenant/SKILL.md`。
- 涉及外部 OCR 服务时，读取 `../v8-http-integration/SKILL.md`。
- 涉及 Base64、上传文件或私有文件时，读取 `../v8-file-upload/SKILL.md`。
- 涉及权限、密钥、日志或匿名接口时，读取 `../v8-security/SKILL.md`。
- 涉及数据库字段和表单 Tab 时，读取 `../microi-db-schema/SKILL.md`。

## 固定架构

Microi 后端只实现统一 OCR 网关、租户隔离、协议适配和安全治理，不在 .NET 进程内训练或维护 OCR 模型。默认提供方为独立部署的 PaddleX OCR 服务；业务代码只能调用 `IMicroiOcr`、`V8.OCR` 或官方 Managed 接口 `/apiengine/platform-ocr-recognize`，不得直接读取 SaaS 密钥并自行拼接 HTTP 请求。

同步识别必须绑定当前请求和当前租户。批量、超大文件或长耗时 OCR 应进入共享数据库/MQ/outbox，以全局任务 Id 做幂等；不得把任务状态、队列或锁只放在单机内存中。

## SaaS 配置

配置位于 `sys_osclients` 的独立“OCR识别”Tab：

| 字段 | 用途 | 默认值 |
|---|---|---|
| `OcrEnabled` | 租户总开关，默认关闭 | `0` |
| `OcrProvider` | `PaddleX` 或 `PaddleXHighStability` | `PaddleX` |
| `OcrEndpoint` | OCR 服务完整接口地址 | 空 |
| `OcrApiKey` | 可选 Bearer 密钥，只允许后端使用 | 空 |
| `OcrHeadersJson` | 可选服务端固定请求头 JSON | 空 |
| `OcrTimeoutSeconds` | 单次超时秒数 | `60` |
| `OcrMaxFileMB` | 单文件大小上限 | `20` |
| `OcrMaxPages` | PDF 页数上限 | `10` |
| `OcrMinConfidence` | 返回文本最低置信度 | `0` |
| `OcrVideoMaxFileMB` | 私有视频附件上限，硬上限1024MB | `512` |
| `OcrVideoSourcesJson` | 管理员配置可信流Key、Url、Enabled、AllowedRoleIds | `[]` |

这些配置不得投影到 `V8.OsClientModel`，不得由前端请求覆盖，不得写入普通日志。没有启用、没有 endpoint 或配置无效时必须失败关闭。

## 调用

接口引擎或后端表单事件中：

```js
var result = await V8.OCR.Recognize({
  FileByteBase64: V8.FilesByteBase64.invoice,
  FileName: 'invoice.png',
  UseDocOrientationClassify: true,
  UseDocUnwarping: true,
  UseTextlineOrientation: true,
  TextRecScoreThresh: 0.5,
  ReturnWordBox: false
});

if (result.Code !== 1) {
  return result;
}

return {
  Code: 1,
  Data: {
    Text: result.Data.Text,
    Pages: result.Data.Pages,
    Provider: result.Data.Provider
  }
};
```

已登录客户端调用 `POST /apiengine/platform-ocr-recognize`，请求体与 `V8.OCR.Recognize` 一致，并携带正常登录 Token。`OsClient` 以 Token 解析结果为准。该接口由官方应用以 `Managed` 策略恢复；个性化逻辑只能写入租户 `platform-runtime-custom-hook`，且官方接口不会把文件 Base64、识别原文或密钥传给 Hook。

标准成功结果包含 `Provider`、`Text`、`Pages`、`ElapsedMilliseconds`。每页包含 `PageIndex`、`Text`、`Regions`，每个区域包含 `Text`、`Confidence` 和归一化后的 `Polygon`。

## 协议与输入边界

- `PaddleX` 使用基础服务协议 `POST /ocr`。
- `PaddleXHighStability` 使用 KServe 协议 `POST /v2/models/ocr/infer`。
- 接受 PDF、PNG、JPEG、BMP、GIF、TIFF、WebP；同时检查文件扩展名、Base64 和文件魔数。
- 固定 `visualize=false`，避免服务返回大体积可视化图片。
- 由服务端限制文件大小、超时、PDF 页数、响应体大小和最低置信度。
- 禁止接受调用方传入 endpoint、API key、任意请求头、代理地址或本地文件路径，防止 SSRF 和密钥绕过。
- 日志只记录租户、提供方、状态码、耗时和安全裁剪后的错误，不记录文件 Base64、识别原文、API key 或完整响应。
- 9.0.8 的供应商 HTTP/处理错误、超时与取消使用本地关联号，错误消息与日志 `TraceId/TargetId` 一致；上游错误仅保留数值错误码、固定异常类别与有界请求号 SHA-256，不回显 `errorMsg` 或任意上游 Trace。合法成功请求号保持兼容，控制字符/分隔注入或超长编号改用安全回退。
- 用既有 `microi_query_system_observability` 的 `Logs` 按 `type/source=OCR`、实际月份和关联号分页查询；新版可用 32 位关联号查询 `Trace`。旧超时可能没有响应编号，旧日志 Trace 字段可能为空，应按 OCR 类型/时间/正文核对，不新增诊断引擎或读取供应商秘密。
- 处理选项省略不传，显式布尔值原样保留。小裁图成功、整页失败或约 60 秒超时仅是样本事实，不能直接归因复杂表格、Paddle 版本或盲升超时；先取得实际部署版本、脱敏日志及资源证据。

## 图片提速与小字放大

- `ImagePreprocess: { Rotation: 0 }` 用于确认已摆正的图片，可跳过文档方向分类和展平且复用原图片字节。方向未知和拍照展平继续使用原识别选项。
- `Crop: { X, Y, Width, Height }` 使用原图像素。平台先裁剪再顺时针旋转，`Rotation` 仅可为 0、90、180、270。固定模板只需要部分文本时用裁剪，验收时按裁剪范围对照字段。
- `UpscaleSmallText: true` 对最长边不超过 640 像素的区域放大 2 倍，适合低清小字。用同一批原图对比关键字段正确率、整行正确率和网关耗时。高置信度仍可能是错字，特别是 `B/8`、`I/1` 和 `O/0`。
- 输入仅限 8 MiB 内的 PNG/JPEG。需要解码时校验单帧、正常 EXIF 方向、单边 8192 和 8 Mi 像素。局部处理只触发一次上游调用并共用租户时限，返回几何坐标映射回原图。真实变换才返回 `ImageTransform`。文档方向分类及展平必须省略或为 `false`。
- `V8.OCR.Recognize` 与 Managed HTTP 同步、后台提交使用 `ImagePreprocess`。新版 `microi_ocr_recognize` 使用 `imagePreprocess`，先经 `describe_tool` 核对 Schema。Managed v1.0.5 的 `Action:Describe` 需返回 `ImagePreprocessProtocolVersion: 1`，以确认包和 API 均支持该模式。

## 有界扫描 PDF 预处理（需含此实现的新 API 镜像）

复杂扫描 PDF 可以在第一次模型调用前显式选择 `RasterizePdf: true`。网关先以固定 Poppler 工具将每页按150 DPI、最长边2400栅格化，再按2×2、重叠64像素生成4块PNG，串行复用当前租户的同一 OCR 提供方与配置快照。`PdfRotation` 只接受0/90/180/270，表示顺时针旋转；未传为0。此模式须将 `UseDocOrientationClassify`、`UseDocUnwarping` 设为false，避免未知变换使区域坐标失真；文本行方向选项仍可按需要传入。

```javascript
var result = await V8.OCR.Recognize({
  FileByteBase64: V8.FilesByteBase64.document,
  FileName: 'scan.pdf',
  RasterizePdf: true,
  PdfRotation: 270,
  UseDocOrientationClassify: false,
  UseDocUnwarping: false,
  UseTextlineOrientation: false
});
return result;
```

这是请求开始前选择的处理路径，不会在整页超时或结果未知后自动重发。原图片和未启用此选项的PDF保持既有路径。每次最多8MiB、4页且不超过租户 `OcrMaxPages`，总栅格不超过24Mi像素，结果最多2000区域/256000字符。栅格、旋转和所有分片HTTP共用原 `OcrTimeoutSeconds` 的一个剩余预算，不给每块重新计时；任何失败/取消都立即停止，不返回部分成功、不自动重试。取消后外部provider是否已经停止仍需运行端独立确认。API节点只允许一个在途预处理文档，忙时立即拒绝；这是本节点内存保护，不是共享任务或跨节点provider租约。

`PageCount` 保留原PDF页数，不能把四块计成四页；同文且几何IoU≥0.6的跨块重叠项保高置信度，实际不同位置的重复字词仍保留。区域坐标映射回旋转前、最长边2400的原页栅格像素，不是PDF point/mm；按旋转后页面顺序合并全文，不承诺重建表格/流程图语义。缺少可信多边形时失败关闭。

Linux API运行镜像通过同一发行APT渠道包含 `poppler-utils` 和 `util-linux`，仅使用固定 `/usr/bin/pdfinfo`、`/usr/bin/pdftoppm`、`/usr/bin/prlimit`；不读客户PATH，不接受请求指定程序/目录/URL。每个原生渲染进程限制512MiB地址空间/60秒CPU/64文件描述符，同时受原请求取消令牌控制。必须在实际不可变镜像核对工具版本、包版权/来源记录、非root临时目录权限和取消退出；Windows需正式部署固定 `tools/ocr` 工具和受ACL保护的服务临时目录，不能借开发机Codex内置工具冒充生产依赖。

HTTP沿原 `platform-ocr-recognize` 传相同typed字段；Managed正文已完整转交 `V8.Param`，无需新增表、改权限或覆盖租户Hook。MCP通用 `microi_run_engine` 可调用同Managed入口并传相同参数，仍需明确文档处理授权；MCP源码已为 `microi_ocr_recognize` 支持 `rasterizePdf` 和 `pdfRotation` 两个选项；使用前必须通过 `describe_tool` 核对当前已安装CLI的实际Schema。源码合入和平台镜像发布不代表CLI/npm已经分发，未发布或未安装时不能声称专用工具可用，也不能传入未知字段后假定生效。批量/长耗时/持久幂等继续使用现有共享任务方案，本模式不伪造可恢复任务。

本地真实PDF栅格和HTTP-handler合同测试不等于真实Paddle全页准确率通过。完成新API正常发行、实际Linux镜像和provider单次受控全页验收前，不宣称原扫描PDF已修复。

## Docker 与多节点

- OCR 模型服务独立部署，固定 PaddleX/PaddlePaddle/模型版本；不要使用浮动 `latest` 直接上线。
- CPU 基线位于 `../../Microi.Server/Microi.OCR/deploy/paddlex/`，固定 PaddleX 3.6.1 与 PaddlePaddle 3.2.2；公开镜像固定为 `registry.cn-hangzhou.aliyuncs.com/microios/paddlex-ocr:3.6.1-paddle3.2.2-cpu`，当前只交付 `linux/amd64`。PaddlePaddle 3.3.0 存在 CPU oneDNN PIR 推理兼容问题，在完成真实图片回归前不得升级。
- 发布镜像使用同目录 `publish-image.ps1`：它从根目录发布配置读取凭据，通过隔离 Docker 配置和 `--password-stdin` 登录，推送后退出并匿名回读公开摘要。不得在命令行、日志或文档中展开用户名/密码，也不得只凭 `docker push` 返回成功就宣布国内镜像可用。
- 发布镜像时执行 `create_pipeline("OCR")` 预置默认产线模型。运行时使用 named volume 挂载 `/home/microi/.paddlex`，让 Docker 首次创建卷时从镜像复制模型；不要改成空宿主机 bind mount，否则会遮住镜像内的预置模型并触发重新下载。
- OCR 宿主机端口只绑定 `127.0.0.1`；Docker 化 API 与 OCR 同时加入 external bridge 网络 `microi-ocr`，一键安装的内部 endpoint 固定为 `http://microi-install-ocr:8080/ocr`。不得通过公网/LAN 回环调用同机 OCR。
- `install-microi.sh` 默认尝试安装 OCR，但先部署 API/Web 并通过 liveness、完整 `ServerVersion` 升级链和 readiness。随后必须依次满足“固定镜像拉取并回读为 amd64 → OCR healthy → Upgrade29 的 9 个物理字段数据库回读 → 唯一活动主租户 → 配置写入后回读 → API 重启 readiness”才设置 `OcrEnabled=1`；任一步失败都保持 OCR 能力关闭并记录警告，但不得中断已经可用的核心平台。字段每秒回读一次且最多 15 秒；正常升级应首轮命中，镜像过旧或迁移失败应快速关闭 OCR，禁止无意义等待 5 分钟。不要用安装脚本直接伪造 `diy_field` 元数据绕过 Upgrade29。
- API/Web 官方浮动 `latest` 必须在 Compose 启动时强制回源拉取，避免旧本机镜像缺少 Upgrade29。核心门禁失败时输出“安装未完成”恢复汇总并保留非零退出码；OCR 字段、服务或配置门禁失败时，成功汇总明确显示“OCR SaaS 未启用”和附加能力警告。两种汇总都不是启用 OCR 的依据。
- 默认 OCR 预算为逻辑 CPU 的 75%，RAM 和 RAM+Swap 上限相同，最多 8192 MiB。一键安装从父池扣除核心服务与所选翻译预算，剩余按 128 MiB 向下取整，OCR 最低准入 2048 MiB。安装时需物理内存至少 7680 MiB，可用内存至少为 `max(2048 MiB, 已选模型预算合计)`。不足时沿用安装器跳过机制。首次压测应查大图和多页 PDF 的峰值、退出码、OOM 记录及同窗负载。
- 独立部署在上述目录用 `bash ocr-compose.sh config` 按目标 Docker 容量生成 YAML，再用 `bash ocr-compose.sh up -d --no-build` 启动。内存取 Docker 内存一半、最多 8 GiB。PaddleX 3.6.1 的 `PADDLE_PDX_CPU_NUM_THREADS`、OMP 和 MKL 使用配额向下取整的 1 至 8 个线程。单核 NAS 兼容示例仍用单线程。用 `docker inspect` 回读 NanoCpus、Memory 和 MemorySwap。
- 检测与上传分辨率分开评估。完整模型在内存达到 6 GiB 时检测长边默认 2432，4 至不足 6 GiB 用 1792，低于 4 GiB 用 1440。4K、8K 保留高清底图，分别核对 EXIF、坐标、细字字段与耗时。
- CPU 编排在至少 4 GiB 和两个线程时启用纵向印刷件加速，首次从官方 BOS 缓存 PP-OCRv4 移动模型。限单页高 1152 至 3749、宽高比 1∶3 至 1∶1，关闭或省略词级框。文档方向、展平、文本行方向都关闭时直接尝试轻量识别。三项都省略时先判断浅色纸张及整页方向，只有正向且方向置信度至少 0.90 才尝试。其它组合保留原处理。按长边 960 检测并行读行，多字符有效行不足 6 或均分低于 0.90 时整页回退 PP-OCRv5。验收分别实测仅传文件、三项关闭、倒置及显式开启校正，检查日志中的 `Microi OCR parallel ready`、`OCR upright ms`、`OCR precision ms`。官网细节优先使用完整模型。
- 客户对比时用同一原件及参数分别直调、经 MCP 和真实页面上传，记录浏览器总计、网关耗时和模型计时。核对每处重复金额和小数点、编号、长行、印章、阅读顺序与原图坐标。模型置信度不能直接作为字符准确率。
- 吾码官方试用通过 [OCR 文字识别](https://api.microi.net/micro-app/itdos/microi-ocr/index.html) 体验。仅向公开试用提交可公开测试的文件。对有文本层的 PDF 先用 `V8.PDF.ExtractText`，按 `OcrPageNumbers` 决定是否识别扫描页。大文件的同步识别与后台入队分别测试；当 UTF-8 任务参数达到 64 KiB 时，MySQL 会检查独立参数表。
- OCR 使用固定不可变版本，不加入只跟踪 API/Web 浮动标签的 Watchtower 自动更新列表；升级镜像时先发布新 tag、匿名回读 digest/架构，再修改 Compose 与安装器。
- 登录国内镜像源必须从本机发布配置读取凭据并走 `docker login --password-stdin`，不得输出密码。推送成功不是发布验收，必须使用隔离的匿名 Docker config 回读 manifest/digest，必要时再做匿名拉取。
- 不要在内存不足的共享开发机上直接构建模型镜像。构建前检查物理内存、Docker 占用与同类进程；保留至少 `max(6 GB, 物理内存 20%)`，不足时延后构建而不是停止他人服务。
- API 多节点共享同一个或同一组 OCR endpoint；每节点仅保留无状态 `HttpClient`。
- OCR 服务至少配置 readiness、并发上限、CPU/GPU 资源上限、请求体上限和访问控制。
- GPU 推理采用独立 Worker/服务池，避免 OCR 模型抢占 Microi API 内存。
- 滚动升级时保持旧新 OCR 响应协议兼容；协议变更先扩展解析器，再升级服务。

## 持久 OCR、视频与超时排错

- Managed v1.0.4 的 `Action:Describe` 返回 `Microi.OCR/2`、后台支持及 `VideoProtocolVersion`。视频需原生协议1；接口源码更新不能代替后端部署。
- 长耗时使用 `Action:Submit,RequestId:<稳定值>`；返回 `Code=2/Data.TaskId`，按原Id调用 `Status/Result`。未完成Result为Code2，结束返回原OCR结果。输入摘要幂等、本人范围、最多尝试1次，无自动重试。查询不重新识别。
- 任务内联文件最多2MiB；输入和结果保存在本人任务存储，须遵守权限与保留策略；普通审计日志仍不记原文。不把任务持久化误述成从未保存文件。
- 专用MCP `microi_ocr_recognize` 新Schema包含 `background/requestId/taskId/video`；以当前 `describe_tool` 为准。旧已安装工具使用通用 `microi_run_engine` 调Managed协议，不能传未知字段假定生效。
- 浏览器约30秒取消先检查实际Network时间及内嵌SDK `ApiEngine.Run` 第三参选项是否到达请求层；通用SDK已修复旧回调兼容和选项转发。fetch超时为 `TimeoutError/MICROI_HTTP_TIMEOUT`。CDN524是独立窗口，长任务不能只加timeout。未知结果先查原任务，不盲重发。
- 图片/PDF仍用 `FileByteBase64/FileName`；原生、扫描、多页发票PDF均需真实模型验证。OCR不是发票验真或金额自动入账。加密、损坏和超限应失败关闭。
- `Video`启用视频模式：`TimesSeconds`、零基 `FrameIndices`、起止区间三种互斥。默认0/5/10/15/20/25秒6帧，最多12帧、区间最多60秒、间隔至少1秒、帧号最多18000、文件寻址最多24h；不得默认全帧分析。
- 大视频先上传私有存储，传 `Video.File` 的真实FilePathName及表/记录/字段/菜单授权上下文；与Base64、SourceKey三选一。流仅管理员受信SourceKey，不能传任意URL。未配角色默认平台管理员，普通用户须匹配服务端角色。
- 流只采当前开始的短窗口，不支持历史帧定位或无限推理。示例：`Video:{SourceKey:'camera',EndSeconds:10,IntervalSeconds:5,MaxFrames:3}`。
- 下载、探测、解码、串行帧OCR共享一个租户超时；本节点一个视频请求、忙时拒绝，逐像素哈希精确去重，失败不返回部分成功。输入至约4K、输出长边1280且不放大小图。节点限流不能当跨节点模型池租约。
- 结果 `Frames` 含SampleIndex、FrameIndex或RequestedTimeSeconds、TimestampKind、Width/Height、Text/Regions及重复来源；不伪造精确PTS，PageCount不是帧数。
- Linux固定 `/usr/bin/ffmpeg`、`ffprobe`、`prlimit`；Windows固定API输出 `tools/ocr/ffmpeg.exe/ffprobe.exe`。不用PATH或生产环境变量配置；核对可信版本、ACL、子进程取消与退出后临时目录清理。
- Synology旧内核可能不支持NanoCPUs/CFS：按真实创建错误使用 `cpuset`+`cpu_shares`，模型卷使用named volume；NAS公网入口必须正确证书、来源ACL和反代超时。编辑器显示正文不等于compose文件已保存，核对磁盘字节数及容器配置。

## 验收记录

交付时分别报告：

1. 源码：网关、V8、REST、SaaS 字段、密钥投影隔离是否齐全。
2. 定向测试：基础协议、高稳定协议、低置信度过滤、错误响应、配置隔离。
3. 数据库：目标 `OsClient` 的 Tab、字段和物理列经 MCP 写后回读。
4. 服务：真实 PNG/JPEG/PDF 至少各一例，包含中英文、旋转和多页场景。
5. 多节点：两个 API 节点同时调用，同租户限制一致，服务故障时均能超时/降级且不泄漏密钥。
6. UI：SaaS 配置表单能查看独立 Tab、保存配置，密码字段不出现在普通前端上下文。

没有真实 OCR endpoint、服务版本和样例识别结果时，只能声明“平台接入完成、运行验收待配置”，不能声明生产 OCR 已可用。
