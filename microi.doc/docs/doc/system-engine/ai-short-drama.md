---
description: 吾码 AI 短剧系统涵盖剧本拆解、导演画布、角色与场景、图像视频、配音口型、剪辑导出、作品发布和统一算力运营。
---

# AI短剧

吾码把剧本文本、角色设定、分镜、媒体生成和剪辑放进同一个短剧项目。创作者可与 AI 导演对话，让它把故事拆成可编辑的制作草案，再逐镜检查素材、生成参数和成片。团队可从创作门户进入项目，在运营后台查看媒体任务与算力。

## 从剧本到成片

| 制作阶段 | 创作者可以做什么 |
| --- | --- |
| 剧本与资产 | 输入剧情和镜头要求，维护角色定妆、场景和可复用参考素材。 |
| 导演与分镜 | 用对话建立分镜草案，在画布检查镜头顺序、节点连线、提示词和模型参数，确认后提交制作。 |
| 图像与视频 | 为镜头生成首帧或参考图，按模型支持的方式生成片段。在画布预览结果、试做替代镜头和选片。 |
| 声音与口型 | 创建或引用配音，为需要的片段处理口型，保留可单独剪辑的声音素材。 |
| 剪辑与交付 | 选定片段，按镜头顺序组织视频、音轨和字幕，导出成片或在作品页展示，查看对应历史工作流。 |

<img src="https://file.microi.net/itdos/docs/cases/2026-11-23/202611/short-drama-canvas-01M83T7J9J6BA5835DTJYKNJ94.png" alt="分镜画布展示角色定妆、三组镜头节点、视频预览与导演对话" width="3828" height="1962" loading="lazy" data-fancybox="short-drama">

角色参考、场景设定和镜头衔接信息可以复用。不同模型支持的参考图数量、时长、画幅和声音能力各有差异。镜头生成后可逐段复核人物、场景和声音，在选片与剪辑阶段修正连续性。

<img src="https://file.microi.net/itdos/docs/cases/2026-11-23/202611/short-drama-work-01M83T7ZC1TF7W1M4JHRG3GVHF.png" alt="一分钟短剧作品详情，展示字幕、播放信息和可回看的历史工作流" width="3828" height="1962" loading="lazy" data-fancybox="short-drama">

## 系统如何运行

| 层次 | 职责 |
| --- | --- |
| 创作门户与微应用 | 提供作品浏览、短剧项目、分镜画布，以及图像、视频、配音、口型和剪辑工作台。 |
| 项目与导演编排 | 管理项目、角色、场景与镜头之间的关系，保存制作草案、确认节点和工作流历史。 |
| 媒体执行与算力 | 将图片、视频与声音任务交给适合的模型或工作流执行器。共享 GPU 资源时，通过统一队列查看等待、运行与任务结果。 |
| 资产与作品 | 归集素材、镜头片段与成片，以作品页展示已经发布的内容，并从作品回看对应工作流。 |
| 平台与运营 | 接入吾码租户与权限体系，按授权范围查看创作数量、任务趋势、队列与 CPU、内存、GPU、显存状态。 |

### 创作门户

<img src="https://file.microi.net/itdos/docs/cases/2026-11-23/202611/short-drama-portal-01M83T8EM1GAWKX04H8HV3F393.png" alt="AI短剧创作门户，包含新建画布、生成工具、最近上新和公开作品" width="3828" height="1962" loading="lazy" data-fancybox="short-drama">

### 运营后台

<img src="https://file.microi.net/itdos/docs/cases/2026-11-23/202611/short-drama-operations-01M83T8VBDKAK6Y64PPCW12T2P.png" alt="AI短剧运营后台，包含创作指标、任务趋势、运行与等待队列以及硬件使用率" width="3828" height="1962" loading="lazy" data-fancybox="short-drama">

相关文档：[吾码前端微应用和后端微服务](./micro-app.md) · [本地配音与对口型视频](./ai-local-speech-s2v.md) · [CPU 剪辑与多音轨导出](./ai-cpu-timeline.md)。
