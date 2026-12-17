# 📄 OCR 识别引擎

Microi.OCR 是吾码面向图片、PDF 和有界视频采样的统一文字识别引擎。它把文件校验、租户隔离、模型服务访问、超时与容量限制、结果归一化放在可信后端，业务通过 V8、HTTP 或 MCP 调用。

电子 PDF 的原文优先使用 [V8.PDF.ExtractText](../v8-engine/v8-server.md#v8-pdf) 读取。
扫描页和图片内文字使用本页的 OCR 引擎识别。

[在线试用吾码 OCR](https://api.microi.net/micro-app/itdos/microi-ocr/index.html) 支持免登录体验。
先选择图片、发票、扫描 PDF、视频或 PDF 文本提取，点击识别或提取按钮即可处理示例。
页面将示例结果与本次实际耗时分别标明。可以下载示例或换用自己的脱敏文件。
试用页面支持按原件预览 4K、8K 图像。JPEG、PNG、WebP、BMP 最高 64 MB、1 亿像素、单边 32768，
超出接口直传预算时浏览器会生成等比副本。服务端直传单帧图最高 20 MB、2500 万像素、单边 16384。
PDF 最高 5 MB，扫描识别最多 3 页。MP4 最高 8 MB，最多 3 个采样点。
业务系统通过已认证的租户接口处理私有文件、受信视频流和后台任务。

:::: tip 先看结论
预计能在网关等待窗口内完成的小文件可以同步识别；CPU 模型、PDF、多帧视频优先使用官方接口的 `Submit → Result` 持久任务协议。视频默认只抽取前 25 秒的 6 帧，绝不逐帧扫描整部文件。业务代码不得直接拼接 OCR 服务地址或读取密钥。
::::

## 它解决什么问题

OCR 引擎负责把图片或 PDF 转成“全文 + 分页 + 文本区域 + 置信度 + 坐标”的结构化结果，适合：

- 发票、收据、合同、证照、申请表和扫描档案的文字提取；
- PDF 多页文本提取、全文检索预处理和归档辅助；
- 拍照上传后的方向校正、文档展平和文本行方向识别；
- 通过区域坐标高亮原图文字，或交给后续接口引擎提取业务字段；
- 由 AI/MCP 在用户明确授权后读取本地文档文字。

| 能力 | OCR 引擎负责 | 业务系统继续负责 |
|---|---|---|
| 文本识别 | 全文、分页、区域、置信度、坐标 | 发票号码、金额、姓名等业务字段映射 |
| 文件防护 | 格式、Base64、文件魔数、大小和页数校验 | 上传权限、附件归属、保留期限 |
| 多租户 | 按当前登录租户读取服务地址和策略 | 菜单、表、行级权限与业务审批 |
| 模型服务 | 统一适配 PaddleX 基础与高稳定协议 | 模型精度评测、算力规划和扩缩容 |
| 运行方式 | 单文件同步、本人持久任务、有界视频采样 | 批量编排、业务幂等、人工复核 |

OCR 只输出识别结果，不自动断言文本真实无误，也不等于票据验真、身份证联网核验或电子签章验证。登录验证码的生成与可选识别由 `Microi.Captcha` 承担，与业务文档 OCR 是两条独立能力链。

## 工作原理

~~~text
文件上传 / 已登录客户端 / MCP
              │
              ▼
V8.OCR.Recognize 或 platform-ocr-recognize
              │
              ▼
Microi.OCR：租户绑定、输入校验、限额、认证、结果归一化
              │
              ▼
独立 PaddleX/PaddleOCR 服务：CPU、GPU 或服务池
~~~

| 层 | 职责 | 信任边界 |
|---|---|---|
| 业务层 | 选择文件、触发识别、消费结果 | 只能传文件和识别选项 |
| 官方 Managed 接口 | 为 PC、移动端、外部登录客户端提供稳定 HTTP 路由 | 以验证后的 DiyToken 租户为准 |
| `V8.OCR` | 为接口引擎提供租户绑定能力 | 调用方不能覆盖租户、地址、密钥或 Header |
| `Microi.OCR` | 校验文件、读取 SaaS 配置、调用供应商、裁剪响应并记录 Trace | 只在可信 .NET 后端运行 |
| PaddleX 服务 | 加载模型并执行推理 | 建议只允许 API 内网访问 |

模型不加载到每个 Microi API 节点中。多个无状态 API 节点可以访问同一 OCR 服务池，模型扩容、CPU/GPU 选择和 API 扩容因此可以独立进行。

## 选择调用入口

| 场景 | 推荐入口 | 原因 |
|---|---|---|
| 接口引擎、表单后端事件、Job | `V8.OCR.Recognize` | 保存即生效，可继续编排 FormEngine、流程和通知 |
| PC、UniApp、第三方已登录应用 | `POST /apiengine/platform-ocr-recognize` | 官方稳定路由，统一鉴权与租户绑定 |
| Codex、VS Code、其它 MCP 客户端 | `microi_ocr_recognize` | 支持本地绝对路径，并有显式授权与安全审计 |
| 可信平台 .NET 扩展 | `IMicroiOcr.RecognizeAsync` | 复用相同校验、租户配置和返回模型 |

普通业务不要直接调用 `http://microi-ocr:8080/ocr`。否则会绕过租户开关、文件上限、密钥隔离、统一错误、Trace 和升级兼容。

## 快速启用

### 第一步：部署 OCR 服务

使用吾码 Docker 一键安装时，OCR 是默认附加能力。脚本创建 `microi-install-ocr` 独立编排，容器健康且 SaaS 字段与配置回读通过后才启用当前主租户；失败会保留日志并明确标记“OCR 未启用”，不会伪装成可用。

#### 通用 CPU 编排（自动按核数分配） {#cpu-compose}

适用于支持 CPU 配额和内存控制的 Linux amd64 Docker 主机。已有吾码一键安装的用户可直接查看下方的资源核验方法。
单独部署时，在目标主机新建一个目录，将下方两个文件放在一起。使用仓库源码时直接进入
`Microi.Server/Microi.OCR/deploy/paddlex` 即可。

先运行 `bash ocr-compose.sh config` 查看实际配置。脚本向当前 Docker 引擎读取逻辑核数及内存，
每次执行都重新计算。默认将 OCR 容器的 CPU 时间限制在总量的 **75%**，有竞争时调低相对权重。
系统在各逻辑核之间调度，其他服务仍会共享内存带宽、磁盘与缓存。

| Docker 可用逻辑核 | OCR 容器上限（核当量） | 单个预测器线程数 | 给其他任务留出的 CPU 时间 |
| ---: | ---: | ---: | ---: |
| 1 | 0.75 | 1 | 25% |
| 2 | 1.50 | 1 | 25% |
| 4 | 3 | 3 | 25% |
| 8 | 6 | 6 | 25% |
| 16 | 12 | 8 | 25% |
| 32 | 24 | 8 | 25% |

**内存**按 Docker 内存的一半计算，上限 8192 MiB。内存与含交换空间的总限额相同。
例如 8 GiB 的 Docker 引擎会给 OCR 4 GiB。独立脚本最低需要 2 GiB 的 OCR 预算。
与数据库等共用主机时，应按现有服务占用留出余量，可显式降低预算。

**一键安装**会先扣除宿主预留、核心服务与所选翻译服务的配额，再按剩余预算以 128 MiB 为单位向下取整，
最多 8192 MiB。预算不足 2048 MiB 或可用内存不足时沿用附加模型跳过机制。存量服务更新后需重新创建容器。

::: details 文件一　compose.cpu.yml（复制完整编排）
~~~yaml
name: microi-ocr

services:
  microi-ocr:
    image: registry.cn-hangzhou.aliyuncs.com/microios/paddlex-ocr:3.6.1-paddle3.2.2-cpu
    init: true
    restart: unless-stopped
    ports:
      # 默认只允许宿主机上的 Microi API 访问，不直接暴露到公网。
      - "127.0.0.1:${MICROI_OCR_HOST_PORT:-18080}:8080"
    shm_size: "4gb"
    # 通过 bash ocr-compose.sh 自动按目标 Docker 引擎的逻辑核与内存选择配额。
    cpus: "${MICROI_OCR_CPUS:-0.75}"
    cpu_shares: 512
    mem_limit: "${MICROI_OCR_MEMORY:-8g}"
    memswap_limit: "${MICROI_OCR_MEMORY:-8g}"
    # 减少 CPU 配额时应一并调低预测器线程数，避免多层并行抢占同一份预算。
    environment:
      PADDLE_PDX_CPU_NUM_THREADS: "${MICROI_OCR_THREADS:-1}"
      OMP_NUM_THREADS: "${MICROI_OCR_THREADS:-1}"
      MKL_NUM_THREADS: "${MICROI_OCR_THREADS:-1}"
      OMP_WAIT_POLICY: "PASSIVE"
      OPENBLAS_NUM_THREADS: "1"
      NUMEXPR_NUM_THREADS: "1"
      MICROI_OCR_DET_EDGE: "${MICROI_OCR_DET_EDGE:-2432}"
      PADDLE_PDX_MODEL_SOURCE: "bos"
      PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK: "True"
      ONEDNN_PRIMITIVE_CACHE_CAPACITY: "256"
    # 复用已固定的 PaddleX 3.6.1，按图像类型选择处理路径。
    entrypoint: ["python", "-c"]
    command:
      - |
        import copy
        import os
        import time
        from concurrent.futures import ThreadPoolExecutor
        from importlib.util import find_spec
        from pathlib import Path
        from threading import Barrier, local

        import cv2
        import numpy as np
        import yaml
        from paddlex import create_pipeline
        from paddlex.inference.serving.basic_serving import create_pipeline_app, run_server

        # 复用固定镜像的原始产线和服务协议。高清与方向处理仍走原模型。
        cv2.setNumThreads(1)
        source = Path(find_spec('paddlex').origin).parent / 'configs/pipelines/OCR.yaml'
        base = yaml.safe_load(source.read_text())
        edge = int(os.environ['MICROI_OCR_DET_EDGE'])
        base['SubModules']['TextDetection'].update(limit_type='max', limit_side_len=edge)
        precise = create_pipeline(config=copy.deepcopy(base), device='cpu')
        count = min(8, max(1, int(os.environ['PADDLE_PDX_CPU_NUM_THREADS'])))
        workers = ThreadPoolExecutor(max_workers=count)
        state = local()

        def warm_worker(barrier):
            # 每个线程独占一个预测器。每个预测器只使用一个计算线程，防止嵌套并行。
            from paddlex.inference.models import create_predictor
            from paddlex.inference.models.runners.paddle_static.config.pp_option import PaddlePredictorOption
            state.rec = create_predictor(
                model_name='PP-OCRv4_mobile_rec', device='cpu', batch_size=4,
                pp_option=PaddlePredictorOption(cpu_threads=1))
            list(state.rec([np.full((48, 320, 3), 255, dtype=np.uint8)]))
            barrier.wait(timeout=45)

        def recognize_lines(batch):
            return list(state.rec(batch, return_word_box=False))

        class ParallelRead:
            def __init__(self, original):
                self.original = original

            def __call__(self, crops, return_word_box=False):
                if return_word_box or len(crops) < 10 or count == 1:
                    yield from self.original(crops, return_word_box=return_word_box)
                    return
                # PaddleX 按宽高比排好序。先派发长行，按原序收取，文字与多边形一一对应。
                chunks = [crops[i:i + 3] for i in range(0, len(crops), 3)]
                jobs = [workers.submit(recognize_lines, batch) for batch in reversed(chunks)]
                try:
                    for job in reversed(jobs):
                        yield from job.result()
                finally:
                    for job in jobs:
                        job.cancel()

        def prepare_fast():
            config = copy.deepcopy(base)
            config.update(use_doc_preprocessor=False, use_textline_orientation=False)
            models = config['SubModules']
            models['TextDetection'].update(
                model_name='PP-OCRv4_mobile_det', limit_side_len=960, unclip_ratio=1.45)
            models['TextRecognition'].update(model_name='PP-OCRv4_mobile_rec', batch_size=6)
            pipeline = create_pipeline(config=config, device='cpu')
            barrier = Barrier(count)
            jobs = [workers.submit(warm_worker, barrier) for _ in range(count)]
            for job in jobs:
                job.result()
            pipeline._pipeline.text_rec_model = ParallelRead(pipeline.text_rec_model)
            return pipeline

        fast = None
        # 小内存档避免同时加载两组模型。模型源不可用时继续提供原服务。
        if edge >= 1792 and count > 1:
            try:
                fast = prepare_fast()
                print('Microi OCR parallel ready', count)
            except Exception as exc:
                print('Microi OCR using server only', type(exc).__name__)
                workers.shutdown(wait=True, cancel_futures=True)

        def suitable(images, options):
            if fast is None or len(images) != 1 or options.get('return_word_box'):
                return False
            h, w = images[0].shape[:2]
            if not (1152 <= h < 3750 and h >= w and h <= 3 * w):
                return False
            flags = ('use_doc_orientation_classify', 'use_doc_unwarping', 'use_textline_orientation')
            if all(options.get(key) is False for key in flags):
                return True
            # 保留显式设置和部分传参的原有含义。仅在全部省略时自动判断纸张和方向。
            if any(options.get(key) is not None for key in flags):
                return False
            preview = cv2.resize(images[0], (96, 128), interpolation=cv2.INTER_AREA)
            if np.mean(preview.min(axis=2) > 218) <= 0.68:
                return False
            # 复用已加载的文档方向模型，倒置、侧转或方向存疑时按原始选项处理。
            direction = list(precise.doc_preprocessor_pipeline.doc_ori_classify_model(images))[0]
            return int(direction['label_names'][0]) == 0 and float(direction['scores'][0]) >= 0.90

        class OcrRouter:
            def predict(self, images, **options):
                start = time.perf_counter()
                try:
                    if suitable(images, options):
                        pages = list(fast.predict(images, **options))
                        page = pages[0]
                        scores = [score for score, text in zip(page['rec_scores'], page['rec_texts'])
                                  if len(text.strip()) >= 2]
                        if len(pages) == 1 and len(scores) >= 6 and sum(scores) >= .90 * len(scores):
                            print('OCR upright ms', round((time.perf_counter() - start) * 1000))
                            yield page
                            return
                except Exception as exc:
                    print('OCR precision fallback', type(exc).__name__)
                # 低置信度、稀疏文字或异常时重新处理完整输入。日志只记录路径和耗时。
                yield from precise.predict(images, **options)
                print('OCR precision ms', round((time.perf_counter() - start) * 1000))

        app = create_pipeline_app(OcrRouter(), base)
        run_server(app, host='0.0.0.0', port=int(os.environ.get('MICROI_OCR_SERVICE_PORT', '8080')))
    stop_grace_period: 90s
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    volumes:
      # 首次启动下载的官方模型在重启/升级后复用。
      - microi_ocr_models:/home/microi/.paddlex
    healthcheck:
      test:
        - CMD
        - python
        - -c
        - "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/health', timeout=3).read()"
      interval: 30s
      timeout: 5s
      retries: 10
      start_period: 10m
    logging:
      driver: json-file
      options:
        max-size: 20m
        max-file: "3"

volumes:
  microi_ocr_models:
    name: microi-ocr-models

networks:
  default:
    # 其它 Compose 中的 Microi API 可把该网络声明为 external 后，通过
    # http://microi-ocr:8080/ocr 访问；宿主机进程使用 127.0.0.1:18080。
    name: microi-ocr
~~~
:::

::: details 文件二　ocr-compose.sh（自动计算配额）
~~~bash
#!/usr/bin/env bash
# 每次部署按目标 Docker 引擎的容量重算。只向本次 Compose 子进程传递预算。
set -euo pipefail
cd -- "$(dirname -- "$0")"
export LC_ALL=C
read -r cores bytes < <(docker info --format '{{.NCPU}} {{.MemTotal}}')
if [[ ! "$cores" =~ ^[1-9][0-9]*$ || ! "$bytes" =~ ^[1-9][0-9]*$ ]]; then
  echo '无法确定 Docker 可用 CPU 或内存。' >&2
  exit 1
fi

# 允许在共享机器上主动降低上限。独立部署最多占 Docker 内存的一半。
percent=${OCR_CPU_PERCENT:-75}
if [[ ! "$percent" =~ ^[1-9][0-9]?$ ]]; then
  echo 'OCR_CPU_PERCENT 须为 1 到 99 的整数。' >&2
  exit 1
fi
quota=$(awk -v n="$cores" -v p="$percent" -v cap="${MICROI_OCR_CPUS:-}" 'BEGIN {
  budget = n * p / 100
  if (cap != "") {
    if (cap !~ /^[0-9]+([.][0-9]+)?$/ || cap < 0.01) exit 1
    if (cap < budget) budget = cap
  }
  printf "%.2f", budget
}') || { echo '请检查 MICROI_OCR_CPUS。' >&2; exit 1; }
threads=${quota%.*}
((threads >= 1)) || threads=1
((threads <= 8)) || threads=8
if [[ -n "${MICROI_OCR_THREADS:-}" ]]; then
  [[ "$MICROI_OCR_THREADS" =~ ^[1-9][0-9]?$ ]] || { echo '请检查 MICROI_OCR_THREADS。' >&2; exit 1; }
  ((MICROI_OCR_THREADS >= threads)) || threads=$MICROI_OCR_THREADS
fi

memory=$((bytes / 1048576 / 2))
((memory <= 8192)) || memory=8192
if [[ -n "${MICROI_OCR_MEMORY:-}" ]]; then
  if [[ ! "$MICROI_OCR_MEMORY" =~ ^([1-9][0-9]{0,5})([gGmM])$ ]]; then
    echo 'MICROI_OCR_MEMORY 请使用 4g 或 4096m 格式。' >&2
    exit 1
  fi
  cap=${BASH_REMATCH[1]}
  if [[ ${BASH_REMATCH[2]} == [gG] ]]; then cap=$((cap * 1024)); fi
  ((cap >= memory)) || memory=$cap
fi
if ((memory < 2048)); then
  echo 'OCR 预算不足 2048 MiB，请增加 Docker 可用内存。' >&2
  exit 1
fi
# 小内存规格收窄检测工作区，避免把 8 GB 主机的推理峰值带到 2 GB 容器中。
edge=2432
((memory >= 6144)) || edge=1792
((memory >= 4096)) || edge=1440
export MICROI_OCR_CPUS="$quota" MICROI_OCR_THREADS="$threads" MICROI_OCR_MEMORY="${memory}m" MICROI_OCR_DET_EDGE="$edge"
echo "OCR 预算  CPU $quota / $cores  线程 $threads  内存 ${memory} MiB  检测长边 $edge" >&2
exec docker compose -f compose.cpu.yml "$@"
~~~
:::

**命令行启动**时在同一目录依次执行以下命令。

~~~bash
bash ocr-compose.sh config
bash ocr-compose.sh pull
bash ocr-compose.sh up -d --no-build
bash ocr-compose.sh ps
~~~

**宝塔或 1Panel** 用户在目标 Docker 主机执行 `bash ocr-compose.sh config`，
将输出中从 `name:` 开始的完整 YAML 粘贴到容器编排。已有项目沿用原项目名、卷、网络和回环端口。
更换主机或调整 vCPU 数量后重新生成。直接复制带变量的模板会使用保守的静态值。

**降低共享服务负载**时可以在命令前加环境变量。下例将 OCR 限制为 CPU 的 60% 和最多 4 GiB 内存。
以后重建时沿用相同参数。独立脚本的 `OCR_CPU_PERCENT` 接受 1 至 99 的整数。

~~~bash
OCR_CPU_PERCENT=60 MICROI_OCR_MEMORY=4g bash ocr-compose.sh up -d --no-build
~~~

**验证限额**时等待模型加载完成后执行。第一条取得容器 ID，第二条按顺序返回 CPU 纳核数、
内存字节数、含交换空间的总字节数。8 核、16 GiB 的独立部署默认应为
`6000000000 8589934592 8589934592`。在面板中部署时将 `ocr_id` 设为面板实际容器 ID。

~~~bash
ocr_id=$(bash ocr-compose.sh ps -q microi-ocr)
docker inspect --format '{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}} {{.HostConfig.MemorySwap}}' "$ocr_id"
docker stats --no-stream "$ocr_id"
curl -fsS http://127.0.0.1:18080/health
~~~

#### 纵向印刷件加速

新版编排支持只传文件。竖版合同和表单默认先判断纸张亮度和方向。
对于已确认正向的清晰印刷件，可同时关闭文档方向、展平和文本行方向，跳过这两项判断。
对满足条件的单页，
编排使用 PP-OCRv4 轻量模型检测文字，并让多个独立预测器同时识别长行。
服务按原始区域顺序返回结果。每个识别线程独占一个单线程预测器，最多 8 个。

~~~js
const result = await V8.OCR.Recognize({
  FileName: 'document.jpg',
  FileByteBase64: base64,
  UseDocOrientationClassify: false,
  UseDocUnwarping: false,
  UseTextlineOrientation: false,
  ReturnWordBox: false
})
~~~

| 条件 | 服务处理方式 |
| --- | --- |
| 单页，高度 1152 至 3749，宽高比在 1∶3 至 1∶1 之间，关闭以上四项 | 轻量模型按长边 960 检测，使用输入图片取字 |
| 同样尺寸的单页，省略三个方向和展平选项，关闭或省略词级框 | 浅色背景占比超过 68%、整页正向且方向置信度至少 90% 时尝试轻量模型。其余按原始参数处理 |
| 有效文字行少于 6，或平均置信度低于 90% | 使用原 PP-OCRv5 服务端模型重新识别整页 |
| 多页、横图、尺寸超出上述范围、只传部分预处理项、显式启用方向处理、展平或词级框 | 直接使用原服务端模型 |

以上有效行指去除首尾空白后至少有两个字符的行。行数和置信度只能帮助选择处理方式。
金额、账号或编号请核对原件。需要更高细节时，在线试用勾选“细节优先”。
网页默认会对部分浅色背景的纵向 JPEG 生成等比副本，保留原件供下载，文字框映射回原件坐标。

轻量模型首次启动从 Paddle 官方 BOS 下载并写入已有模型卷。容器至少需要 4 GiB 内存、
2 个计算线程及上面的固定版本。低配档、模型加载失败或离线环境缺少轻量模型时使用原服务端模型。
在日志中查看 `Microi OCR parallel ready`、`OCR upright ms` 和 `OCR precision ms`，
分别核对并行模型启动、快速处理和完整处理。计时从模型入口开始，页面总计还包括文件准备、上传和结果传输。

#### 4K、8K 图片与检测尺寸

上传原图的分辨率、检测文字区域的分辨率、逐行取字使用的像素是三个不同概念。
本编排使用 PaddleX 3.6.1、PaddlePaddle 3.2.2 与 PP-OCRv5 服务端模型。
检测阶段按比例缩小大图，模型再从输入图的对应位置取字。高清原件可以直接提交给 `V8.OCR.Recognize`，
仍须满足租户文件大小和反向代理请求体限制。启用显式 `ImagePreprocess` 时另有解码限制，见下方说明。

| OCR 容器内存 | 完整模型检测阶段长边上限 |
| --- | ---: |
| 2 GiB 至不足 4 GiB | 1440 |
| 4 GiB 至不足 6 GiB | 1792 |
| 6 GiB 至 8 GiB | 2432 |

小字密集的图纸和长截图应核对页边、金额与编号。大图有漏字时，可先按原件像素裁出目标区域，
或分区识别并核对重叠行。检测尺寸提高会增加峰值内存和耗时。请用相同原件复测。

#### 调整 CPU 推理线程

`PADDLE_PDX_CPU_NUM_THREADS`、OpenMP 和 MKL 使用相同线程数，默认取 CPU 配额的整数部分，
最少 1、最多 8。可用 `MICROI_OCR_THREADS` 进一步下调。OpenBLAS 和 NumExpr 采用单线程。
容器配额限制所有进程的总 CPU 时间，单张图片的实际利用率取决于模型和文字区域数量。
群晖旧内核请使用下方专用示例。

复测时保留同一份原图、模型和预处理参数，分别记录首次和连续识别耗时。
如果健康检查正常但识别时出现 502 或服务重新加载模型，检查容器重启次数、退出码、
内存峰值和宿主 OOM 记录。已摆正的图片可以对照关闭方向分类与展平的结果。

:::: warning 容器地址不要混用
API 在宿主机运行时使用 `http://127.0.0.1:18080/ocr`；API 与 OCR 在同一个 `microi-ocr` Docker 网络时使用 `http://microi-ocr:8080/ocr`；一键安装编排中的 API 使用 `http://microi-install-ocr:8080/ocr`。宿主机不能直接解析 Docker 服务名。
::::

完整的一键安装顺序、ARM64/GPU 边界和网络编排见 [Docker 部署（一键安装）](../getting-started/docker-run.md)。

#### 群晖 NAS 独立部署

仓库的 `Microi.Server/Microi.OCR/deploy/paddlex/compose.synology.yml` 提供
amd64 群晖示例：绑定回环 1808、4 GB 内存、1 GB 共享内存、单线程数学库和
10 MB × 10 日志轮转。先核对 NAS 架构、可用内存和已有负载，再创建 Container Manager 项目。

部分旧群晖内核不支持 NanoCPUs/CFS，`cpus` 会令创建失败；示例改用
`cpuset:"0"` 和 `cpu_shares:256`。这是 CPU 亲和性和竞争权重，不能解释成硬性百分比上限。
模型使用 named volume；不要用空目录遮住镜像中的预置模型。

外部 API 可通过 DSM「控制面板 → 登录门户 → 高级 → 反向代理服务器」访问：
选择空闲 HTTPS 入口，目标为 `http://127.0.0.1:1808`，SaaS Endpoint 使用该
HTTPS 入口的 `/ocr`。配置与域名匹配的证书、API 来源 ACL 和大于租户 OCR 总预算的
读取超时；禁止公开裸模型端口或关闭 TLS 校验。先验证 `/health`，再通过吾码持久任务识别样本。
DSM 编辑器显示正文不代表磁盘已保存，还须核对 `compose.yaml` 字节数及实际容器配置。

### 第二步：配置当前租户

管理员进入 `SaaS引擎 → OCR识别`，配置下列字段：

| 字段 | 用途 | 默认或限制 |
|---|---|---|
| `OcrEnabled` | 当前租户总开关 | 默认 `0`，失败关闭 |
| `OcrProvider` | 上游协议 | 默认 `PaddleX` |
| `OcrEndpoint` | 完整服务地址 | 必填；仅后端读取 |
| `OcrApiKey` | 可选 Bearer 密钥 | 未在固定 Header 提供 Authorization 时使用 |
| `OcrHeadersJson` | 可选固定 Header JSON | 最多 20 个 Header |
| `OcrTimeoutSeconds` | 单次上游调用超时 | 默认 60 秒，范围 1～300 秒；一键安装写入 120 秒 |
| `OcrMaxFileMB` | Base64 解码后的单文件上限 | 默认 20 MB，平台硬上限 100 MB |
| `OcrMaxPages` | 接受的最大返回页数 | 默认 10 页，平台硬上限 100 页 |
| `OcrMinConfidence` | 租户最低识别置信度 | 0～1，默认 0 |
| `OcrVideoMaxFileMB` | 私有视频附件流式下载上限 | 默认 512 MB，硬上限 1024 MB |
| `OcrVideoSourcesJson` | 管理员维护的可信流来源 | 默认 `[]`；不向普通 V8 或前端投影 |

`OcrProvider` 支持：

| 配置值 | 上游协议 | 典型用途 |
|---|---|---|
| `PaddleX` | `POST /ocr` | 仓库 CPU 基线与普通单机/服务池 |
| `PaddleXHighStability` | `POST /v2/models/ocr/infer` | PaddleX 高稳定性 KServe 外层协议 |

`OcrApiKey`、`OcrHeadersJson` 和 `OcrEndpoint` 不会进入前端 `SysConfig` 或普通 `V8.OsClientModel`。配置保存后应刷新共享租户缓存，并从另一 API 节点复测，不能只看当前节点界面值。

### 第三步：做一次最小识别

先使用一张小型 PNG/JPEG 完成单页识别，再测试真实 PDF。成功返回 `Code=1`、非空 `TraceId`、`Text`、`PageCount` 和 `ElapsedMilliseconds`，才说明网关与模型链路真正可用；容器 `healthy` 本身不等于业务识别成功。

## V8 接口引擎调用

上传请求中的文件可从 `V8.FilesByteBase64` 读取。下面示例保留全文和区域结果，业务可在成功后继续写表或触发流程：

~~~javascript
var fileBase64 = V8.FilesByteBase64.invoice;
if (!fileBase64) {
  return { Code: 0, Msg: '请选择需要识别的发票图片。' };
}

var result = await V8.OCR.Recognize({
  FileByteBase64: fileBase64,
  FileName: 'invoice.png',
  UseDocOrientationClassify: true,
  UseDocUnwarping: true,
  UseTextlineOrientation: true,
  TextRecScoreThresh: 0.5,
  ReturnWordBox: false
});

if (!result || result.Code !== 1) {
  return result || { Code: 0, Msg: 'OCR 未返回结果。' };
}

return {
  Code: 1,
  Data: {
    Text: result.Data.Text,
    AverageConfidence: result.Data.AverageConfidence,
    PageCount: result.Data.PageCount,
    Pages: result.Data.Pages,
    TraceId: result.Data.TraceId
  }
};
~~~

### 请求参数

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `FileByteBase64` | string | 图片/PDF 必填 | 文件 Base64；也接受标准 `data:*;base64,` 前缀；视频还可用授权附件或流来源 |
| `FileName` | string | 否 | 建议传安全文件名，最长 255 字符；扩展名必须与文件内容一致 |
| `UseDocOrientationClassify` | boolean | 否 | 启用文档整体方向分类 |
| `UseDocUnwarping` | boolean | 否 | 启用拍照文档展平/畸变校正 |
| `UseTextlineOrientation` | boolean | 否 | 启用文本行方向分类 |
| `TextRecScoreThresh` | number | 否 | 0～1；只能提高租户最低阈值，不能降低 |
| `ReturnWordBox` | boolean | 否 | 上游支持时返回字级框；普通全文识别可关闭以减小响应 |
| `ImagePreprocess` | object | 否 | 对 PNG/JPEG 选择已知方向、原图区域或小字放大 |

支持 `PDF`、`PNG`、`JPEG/JPG`、`BMP`、`GIF`、`TIFF/TIF`、`WebP`。平台同时检查 Base64、文件魔数和扩展名，不能通过伪造后缀绕过格式限制。

完整 V8 方法索引见 [V8 函数－后端](../v8-engine/v8-server.md#v8-ocr)，文件接收与上传方式见 [接口引擎](../v8-engine/api-engine.md#接口配置) 和 [分布式存储](../more/hdfs.md)。

## 图片识别提速与小字放大

选项由业务场景决定。已经摆正的截图可以省去文档旋转和展平。固定版式只读某个区域时，
先裁剪再识别可以减少模型处理的内容。低清小字可试用放大，按关键字段正确率和耗时验收。

| 场景 | `ImagePreprocess` 选项 | 处理方式 |
| --- | --- | --- |
| 已经摆正的截图 | `{ Rotation: 0 }` | 直接提交原图片，省略上游文档方向分类与展平 |
| 已知图片需要转正 | `{ Rotation: 270 }` | 顺时针旋转，接受 0、90、180、270 |
| 固定模板取字段 | `{ Crop: { X: 80, Y: 120, Width: 920, Height: 260 } }` | 裁剪原图像素范围，再识别该区域 |
| 低清小字 | `{ UpscaleSmallText: true }` | 所选区域最长边不超过 640 像素时按 2 倍放大 |

```javascript
return await V8.OCR.Recognize({
  FileName: 'delivery.png',
  FileByteBase64: V8.FilesByteBase64.delivery,
  ImagePreprocess: {
    Crop: { X: 80, Y: 120, Width: 920, Height: 260 },
    Rotation: 0
  }
});
```

框选用原图像素，右边界和下边界不包含在范围内。平台按裁剪、旋转方向和放大倍率处理，
`Polygon` 仍返回原图坐标。实际变换时，`ImageTransform` 返回原图尺寸、裁剪框与送识别的尺寸。
`UseDocOrientationClassify` 和 `UseDocUnwarping` 必须省略或设为 `false`，
`UseTextlineOrientation` 可按需开启。省略 `ImagePreprocess` 时由原识别设置处理。

该选项适用于 8 MiB 内的 PNG/JPEG。需要解码时还校验 8 Mi 像素、单边 8192 像素、
单帧和正常 EXIF 方向。图片处理及唯一一次上游调用共用租户时限。方向未知、拍照文档需展平、
PDF 或视频时，使用对应的原有识别选项。放大可能增加处理时间，关键编号仍须核验。

同步 HTTP 和持久任务传 `ImagePreprocess`，专用 MCP 传 `imagePreprocess`，
内部字段名一致。更新含此能力的 API 及 SaaS 引擎后，`Action: "Describe"` 回读
`ImagePreprocessProtocolVersion: 1` 再使用。采用新版 MCP 工具时可通过 `describe_tool` 核对参数。

## PDF 与发票

原生文字 PDF、扫描 PDF 和多页 PDF 均可使用 `FileName: 'invoice.pdf'`
及文件 Base64。普通模式直接交给模型服务，返回原文、分页及区域；它不自动提取税务
结构化字段，也不执行发票验真。金额、税率、发票号码应在后续业务接口中校验并人工复核。

加密、损坏或页数超限的 PDF 应明确失败。不要因为扩展名是 PDF 就跳过魔数校验，
也不要把整页超时解释为“不支持 PDF”。PDF 的实际耗时受页数、分辨率和模型算力影响，
应先用持久任务做一份最小样本，再评估大批量负载。

### 有界扫描 PDF 预处理（需含此实现的新 API 镜像）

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

## HTTP 调用

已登录客户端调用官方 Managed 接口：

~~~http
POST {ApiBase}/apiengine/platform-ocr-recognize
Authorization: Bearer <DiyToken>
OsClient: <当前租户>
Content-Type: application/json

{
  "FileByteBase64": "<文件Base64>",
  "FileName": "contract.pdf",
  "UseDocOrientationClassify": true,
  "UseDocUnwarping": true,
  "UseTextlineOrientation": true,
  "TextRecScoreThresh": 0.55,
  "ReturnWordBox": false
}
~~~

该接口 `AllowAnonymous=0`，请求体中的 `OsClient` 会被忽略，以验证后的 DiyToken 租户为准。它不接受 Endpoint、Provider、API Key、Authorization 覆盖、任意上游 Header、代理地址或服务端文件路径。

`platform-ocr-recognize` 是“SaaS引擎”官方应用托管的 `Managed` 资源，不应直接写入个性化代码。若要在识别后提取合同编号、写入业务表或启动流程，请新建租户接口引擎，在其中调用 `V8.OCR.Recognize` 后继续编排。

官方 `platform-runtime-custom-hook` 只接收阶段、来源接口和结果码，不接收文件 Base64、识别原文、服务地址或密钥。因此它适合做轻量流程门禁，不适合承载识别结果解析。

## MCP 调用

吾码 MCP 的 `microi_ocr_recognize` 适合让 Codex、VS Code 或其它 MCP 客户端读取当前用户明确授权的本地图片/PDF。示例参数：

~~~json
{
  "filePath": "D:\\documents\\contract.pdf",
  "includePages": true,
  "includeRegions": false,
  "maxTextChars": 100000,
  "useDocOrientationClassify": true,
  "textRecScoreThresh": 0.5,
  "confirmExecution": "OCR"
}
~~~

MCP 规则：

- 图片/PDF 的 `filePath` 与 `fileByteBase64` 二选一；视频的这两项与
  `video.File`、`video.SourceKey` 四选一；仅查询结果时只传 `taskId`；
- `filePath` 必须是绝对路径、普通文件，符号链接会被拒绝；
- 文档字节会发送给当前租户管理员配置的 OCR 服务，因此必须显式传 `confirmExecution="OCR"`；
- `includePages` 默认关闭，`includeRegions` 会同时启用分页；这两个参数只控制 MCP 返回内容，不改变 OCR 识别；
- `maxTextChars` 范围为 1,000～200,000，默认 100,000，用于避免识别全文挤满 AI 上下文；
- 工具不接受 OsClient、Endpoint、Provider、API Key、Header 或 Authorization 覆盖；
- 审计只记录安全文件名、字节数、SHA-256 和选项，不记录本地路径、文件内容、识别文本或凭据。

新版专用工具支持 `background:true`、稳定 `requestId` 和 `taskId` 结果查询；
视频通过 `video` 传入同名 typed 选项。先检查当前工具 Schema，旧 CLI 可通过
`microi_run_engine` 调用下列 Managed 协议。专用工具源码更新不等于当前宿主已经加载新版。

## 长耗时识别与超时诊断

官方 Managed 接口 v1.0.4 提供 `Microi.OCR/2` 协议。先调用
`{Action:'Describe'}` 检查后台任务能力及 `VideoProtocolVersion`。
视频原子要求协议 `1`；仅升级接口引擎不能代替后端运行时升级。

```javascript
// 客户端持久保存该逻辑请求的 requestId，网络错误后沿用它查询，不生成新任务。
var submitted = await V8.ApiEngine.Run('platform-ocr-recognize', {
  Action: 'Submit',
  RequestId: requestId,
  FileName: 'invoice.pdf',
  FileByteBase64: fileBase64,
  UseDocOrientationClassify: false,
  UseDocUnwarping: false
});
// Code=2 表示已入队或尚在处理，保存 TaskId；不会自动当作识别成功。
var result = await V8.ApiEngine.Run('platform-ocr-recognize', {
  Action: 'Result',
  TaskId: submitted.Data.TaskId
});
```

| 动作 | 语义 |
|---|---|
| `Recognize` 或省略 `Action` | 同步兼容；调用方等待识别结果 |
| `Submit` | 以当前用户与稳定 RequestId 幂等入队，返回 `Code=2/TaskId` |
| `Status` | 只读本人任务状态，`Code=1` 不代表识别成功 |
| `Result` | 未完成返回 `Code=2`；结束后返回原 OCR 结果或失败状态 |

结果查询不重新识别；同一 RequestId 不允许换输入。任务使用平台共享持久存储，
最大尝试次数 1，不自动重试。内联输入最多 2 MiB；大视频使用私有附件引用。
异步任务会在本人任务存储中保存输入和结果，须纳入任务权限与保留策略；
“审计日志不记原文”不表示任务从未保存文档。

浏览器约 30 秒出现 `signal is aborted without reason` 时，先核对实际取消时间、
SDK 版本和第三参是否传到请求层。SDK 的 `ApiEngine.Run(key,data,{timeout:...})`
已支持选项和旧回调；超时归一为 `TimeoutError / MICROI_HTTP_TIMEOUT`。
已内嵌旧 SDK 的微服务需要重新拉取、合并并发布。CDN 的 524 与浏览器取消是不同
等待窗口，单纯调大前端 timeout 不能延长 CDN。超时后服务端可能仍在执行，禁止自动重发。

## 视频文件与视频流

要求部署包含视频协议 v1 的 API 和固定 FFmpeg/FFprobe 依赖。视频模式由
`Video` 对象显式启用，省略时保留原图片/PDF 行为。

```javascript
return await V8.OCR.Recognize({
  FileName: 'inspection.mp4',
  FileByteBase64: V8.FilesByteBase64.video,
  Video: { TimesSeconds: [0, 1.5, 3], MaxFrames: 3 },
  UseDocOrientationClassify: false,
  UseDocUnwarping: false
});
// 精确帧号改为 Video: { FrameIndices: [0, 30, 60], MaxFrames: 3 }。
// 帧号从 0 开始，不能与 TimesSeconds 或起止区间混用。
```

| 选项 | 默认与边界 |
|---|---|
| `TimesSeconds` | 指定文件寻址时刻，唯一、非负、在视频时长内，最大 24 小时 |
| `FrameIndices` | 精确零基帧号，唯一、0～18000；晚帧需要解码更长前缀 |
| `StartSeconds / EndSeconds` | 区间模式，单次窗口最多 60 秒 |
| `IntervalSeconds` | 默认 5 秒，范围 1～60 秒 |
| `MaxFrames` | 默认 6，硬上限 12；超预算拒绝，不默默截断 |
| `SkipDuplicateFrames` | 默认 true；仅对解码后像素完全一致的帧复用结果 |
| `File` | 已上传私有附件的授权上下文，与 Base64、SourceKey 三选一 |
| `SourceKey` | 管理员登记的流来源 Key；调用方不能传任意流 URL |

几百 MB 的文件应先上传到当前租户私有存储，再传真实授权上下文：

```javascript
return await V8.OCR.Recognize({
  FileName: 'inspection.mp4',
  Video: {
    File: {
      FilePathName: attachmentPath,
      FormEngineKey: 'inspection_record',
      FormDataId: recordId,
      FieldId: videoFieldId,
      SysMenuId: authorizedMenuId
    },
    StartSeconds: 10, EndSeconds: 20, IntervalSeconds: 5, MaxFrames: 3
  }
});
```

字段、菜单、记录与附件路径必须真实匹配；后台重新校验当前用户的私有文件权限。
大文件流式落本次私有目录，不把整段视频 Base64 放入 SQL 任务。
下载、探测、解码、各帧 OCR 共用一个 `OcrTimeoutSeconds` 总预算。
节点只允许一个视频解码请求，忙时拒绝；帧 OCR 串行执行，任一失败即停止，
不返回部分成功，也不自动重试。输入至约 4K，样本最长边 1280，小图不放大。

平台管理员读取文件柜的私有对象时，可使用
`File:{ResourceKind:'FileManagerObject',FilePathName:path,ResourceId:path,SysMenuId:fileCabinetMenuId}`。
必须是真实文件柜菜单与当前租户的同一对象；普通用户仍使用已授权表单附件上下文，
不能借文件柜模式读取整个私有桶。

管理员维护 `OcrVideoSourcesJson`，例如：

```json
[{"Key":"line-camera","Enabled":true,"Url":"rtsp://camera.internal/live","AllowedRoleIds":["实际角色Id"]}]
```

URL 和可能存在的凭据只保留在受保护的 SaaS 配置。未配置角色时仅平台管理员可调用；
普通用户须匹配服务端角色。流请求使用
`Video:{SourceKey:'line-camera',EndSeconds:10,IntervalSeconds:5,MaxFrames:3}`，
只采当前时刻后的有界窗口，不支持回放历史帧。它适合单次文字巡检，不承担持续录像
或无限实时推理；实际 RTSP/HLS 协议、网络和取消能力须逐部署验收。

视频结果增加 `Frames`、`SampledFrameCount`、`RecognizedFrameCount` 和
`VideoDurationSeconds`。每帧含文字、区域、样本尺寸、请求时刻或精确帧号、
`TimestampKind` 与重复帧来源。`RequestedTimeSeconds` 是请求寻址点，
不冒充解码后的精确 PTS；`PageCount` 不用于计算视频帧数。

Linux 使用固定 `/usr/bin/ffmpeg`、`/usr/bin/ffprobe`、`/usr/bin/prlimit`。
Windows 使用 API 输出目录下 `tools/ocr/ffmpeg.exe` 与 `ffprobe.exe`，
须部署可信版本并保护 ACL；不能从请求或生产环境变量指定可执行程序。
原生进程退出后才清理临时目录。节点限流不等于跨节点模型池并发控制。

## 返回结果

所有入口最终使用 `DosResult`。典型成功结果：

~~~json
{
  "Code": 1,
  "Msg": "",
  "Data": {
    "Provider": "PaddleX",
    "TraceId": "8f74f1f5989d4da7b538de5a90f4f9a4",
    "FileName": "invoice.png",
    "FileType": "PNG",
    "Text": "增值税电子普通发票……",
    "AverageConfidence": 0.96,
    "PageCount": 1,
    "ElapsedMilliseconds": 821,
    "Pages": [
      {
        "PageIndex": 0,
        "Text": "增值税电子普通发票……",
        "AverageConfidence": 0.96,
        "Regions": [
          {
            "Text": "发票号码",
            "Confidence": 0.98,
            "Polygon": [[126, 84], [246, 84], [246, 116], [126, 116]]
          }
        ]
      }
    ]
  }
}
~~~

| 字段 | 用途 |
|---|---|
| `Text` | 跨页合并后的全文，适合检索、摘要和后续字段提取 |
| `Pages` | 分页结果；每页包含文本、平均置信度和区域 |
| `Regions` | 文本块、置信度和多边形坐标，可用于原图高亮 |
| `AverageConfidence` | 识别结果的平均置信度，只能作为复核信号 |
| `TraceId` | 串联 API 与 OCR 服务诊断，报错时优先保留 |
| `ElapsedMilliseconds` | 网关本次识别耗时，可用于容量和超时评估 |

不要只判断 HTTP 200。业务成功必须判断 `Code===1`；低置信度、空文本或页数异常还应进入人工复核。

## 常见业务模式

### 单据识别并写入业务表

推荐新建业务接口引擎：

1. 校验当前用户是否可访问附件和目标业务记录；
2. 调用 `V8.OCR.Recognize`；
3. 使用确定性规则或经批准的 AI 提取字段；
4. 校验金额、日期、编号等业务规则；
5. 把 OCR 原文、TraceId、置信度和人工复核状态一并保存；
6. 最终提交仍由表单权限、状态机和事务控制。

OCR 结果不能直接替代原始附件。原文件应按业务保留策略存入私有文件系统，识别文本与业务字段要能追溯到同一附件版本。

### 批量合同、档案或票据

当前 Managed 接口提供本人持久 OCR 任务；更大的批量归档仍应在业务层按文件编排：

- 为每个文件生成稳定任务 Id 和幂等键；
- 状态至少包含待处理、处理中、成功、失败、待人工复核；
- Worker 使用租约领取任务，并记录尝试次数和下次执行时间；
- 成功写入结果与任务完成必须位于可恢复的事务边界；
- 失败重试前先确认上次调用是否已经产生业务副作用；
- 任务事实不能放在进程内队列、`static` 字典或本地临时文件中。

### OCR 后接全文检索或 AI

先保存可追溯的 OCR 原文，再异步建立搜索索引或调用 AI。隐私、合同、证照等内容只有在供应商和数据出境策略获批后才能发送给外部模型；检索缓存 Key 和日志不要写原文。

## 部署与容量规划

| 项目 | 当前平台边界 |
|---|---|
| 单次超时 | 默认 60 秒，租户可配 1～300 秒 |
| 单文件 | 默认 20 MB，服务端硬上限 100 MB |
| 返回页数 | 默认 10 页，服务端硬上限 100 页 |
| 上游响应 | 服务端硬上限 16 MB |
| 源码 CPU 基线 | 4 CPU、8 GB 内存、4 GB `shm` |
| 镜像架构 | 当前公开基线为 `linux/amd64` |

这些是安全上限，不是性能承诺。上线前应使用真实图片尺寸、PDF 页数、清晰度和并发量压测 P50/P95/P99 延迟、内存峰值、错误率与识别质量。

GPU 环境需要按显卡驱动选择匹配的 CUDA 镜像与 PaddlePaddle wheel；ARM64 需要单独构建和验证。不要把 CPU Dockerfile 直接当作 GPU 镜像，也不要在生产使用浮动 `latest`。

模型卷 `microi-ocr-models` 用于复用预置/下载模型。健康检查有较长启动宽限，是为了低配机器首次复制和加载模型，不代表单次业务请求可以等待同样长的时间。

## 安全边界

:::: danger 文档内容可能是敏感数据
身份证、合同、病历、财务票据和内部资料在识别前必须确认处理授权、供应商边界、存储期限与审计要求。OCR 可用不等于允许把任意文件发送给模型服务。
::::

- 租户身份以 `V8TenantContext` 或验证后的 DiyToken 为准；调用参数不能切换到其它租户；
- 服务地址、密钥和固定 Header 只由可信后端从 SaaS 引擎读取；
- 远程 OCR 服务应使用 HTTPS、访问控制和最小网络白名单；本地服务只开放到 API 内网；
- 上游 3xx 自动跳转被禁用，Endpoint 只允许 HTTP/HTTPS 且不能包含 URL 凭据或 Fragment；
- `Host`、`Content-Length`、`Content-Type`、`Connection` 等危险/逐跳 Header 会被拒绝；
- 文件后缀、Base64 和魔数三重校验，返回体也有 16 MB 硬上限；
- 生产日志只保留必要的 Provider、Host、Trace 和错误分类，不记录文件 Base64、识别全文或密钥；
- `OcrMinConfidence` 是租户下限，调用方只能提高，不能通过传更低阈值绕过；
- OCR 后续写表仍需执行菜单、表、字段、行级权限、状态机、幂等与审计。

详细安全原则见 [平台安全与兼容基线](../more/security.md)。

## 故障排查

| 现象 | 优先检查 | 处理建议 |
|---|---|---|
| 当前租户未启用 OCR | `OcrEnabled`、租户是否正确、配置缓存 | 开启当前租户并刷新共享缓存 |
| 当前租户未配置服务地址 | `OcrEndpoint` 是否为空 | 按 API 所在网络选择宿主机或 Docker 内网地址 |
| Provider 配置无效 | `OcrProvider` | 使用 `PaddleX` 或 `PaddleXHighStability` |
| 服务返回 HTTP 4xx/5xx | Endpoint 路径、API Key、固定 Header、上游日志 | 用 `TraceId` 对照上游；不要把密钥写进业务脚本 |
| 调用超时 | 服务是否完成模型加载、图片/PDF 大小、CPU/GPU、并发 | 先降低样本规模并观察资源，再按压测调整超时与容量 |
| FileName 与内容不一致 | 文件扩展名和魔数 | 保留真实扩展名，不要只改后缀 |
| 文件超过限制 | 解码后大小、反向代理/API 请求体上限、`OcrMaxFileMB` | 三层上限取最小值；不要只提高租户字段 |
| PDF 返回页数超限 | `OcrMaxPages` 和上游 PDF 页数策略 | 拆分文件或转为可恢复批量任务 |
| HTTP 200 但业务失败 | `DosResult.Code`、`Msg`、`TraceId` | 必须按 `Code` 判断成功 |
| Docker 内网地址不可达 | API 是否加入 `microi-ocr` 网络、服务名是否匹配 | 宿主机用 `127.0.0.1:18080`，容器用服务名 |
| MCP 输出被截断 | `TextTruncated`、`maxTextChars`、`includePages` | 在许可范围内提高字符上限，按页处理，不要盲目开启全部 Regions |
| 识别文字不准确 | 原图清晰度、方向/展平选项、阈值、模型版本 | 建立标注样本集，以字段准确率和人工复核率评估 |

故障信息对外应保持稳定简短，详细原因通过 `TraceId`、API 日志和 OCR 容器日志关联。不要把上游原始响应、Header 或文件内容直接返回给客户端。

9.0.8 网关在供应商 HTTP 错误、处理错误、超时和调用方取消时返回本地关联号，日志的 `TraceId`、`TargetId` 与错误消息中的编号一致。供应商错误只保留数值 `ProviderErrorCode`、固定异常类别 `ProviderErrorType` 与有界上游请求号的 `ProviderTraceSha256`；这些字段仅说明上游报告的错误，不代表已确认部署版本或根因，不返回错误原文、识别文本或凭据。合法成功响应仍兼容供应商请求号；含控制字符、分隔注入或超过 128 字符的请求号改用安全关联号。

管理员可通过 `microi_query_system_observability` 的 `action="Logs"`、`type="OCR"`、`source="OCR"`、`searchMonth="yyyyMM"` 分页查询，并以 `keyword=<关联号>` 收窄；新版日志也可用 `action="Trace"` 与同一 32 位 `traceId` 查询。旧版本的 OCR 日志只在正文和 `TargetId` 保存关联号，且超时响应可能没有编号，此时按实际月份、OCR 类型和请求时间核对，不能把 Trace 查询为空解释成未发生调用。日志查询沿用当前租户与平台可观测性管理员权限，不新增匿名诊断入口。

方向分类、展平、文本行方向和字级框参数省略时不传给上游；显式 `false`、`true` 保持原值。整页或 PDF 超时应记录实际耗时、选项和服务端安全日志，再核供应商版本及资源；不能仅凭小裁图成功就断言不支持复杂表格，也不能把提高超时当作根因修复。

## 上线验收清单

- [ ] “系统引擎”侧边栏能够打开本页面，桌面与移动端锚点可用；
- [ ] OCR 容器健康，API 所在网络能够访问正确 Endpoint；
- [ ] 当前租户基础 OCR 与视频配置字段存在、保存成功并在另一 API 节点生效；
- [ ] PNG/JPEG 单页、PDF 多页各至少一份真实样本返回 `Code=1`；
- [ ] 返回包含 `TraceId`、`Text`、`PageCount`、耗时与预期分页/区域；
- [ ] 非法 Base64、伪造后缀、超大文件、超页数和低阈值绕过均被拒绝；
- [ ] 未登录 HTTP 请求被拒绝，正文 `OsClient` 不能切换租户；
- [ ] V8、HTTP、MCP 三个入口至少分别完成一次授权样本验证；
- [ ] 日志和错误响应不出现 Base64、识别全文、API Key 或固定 Header；
- [ ] 批量场景具备共享任务、幂等键、租约、重试和人工复核状态；
- [ ] 使用标注样本记录字段准确率、人工复核率、P95 延迟和资源峰值；
- [ ] 升级、重启和多节点切换后再次完成真实识别，而不只检查健康状态。

## 相关文档

- [V8.OCR 后端 API 参考](../v8-engine/v8-server.md#v8-ocr)
- [Docker 部署（一键安装）](../getting-started/docker-run.md)
- [SaaS 引擎](./saas-engine.md)
- [接口引擎](../v8-engine/api-engine.md)
- [分布式存储](../more/hdfs.md)
- [搜索引擎](./search-engine.md)
- [平台安全与兼容基线](../more/security.md)
