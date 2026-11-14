# 本地配音与声音驱动视频（9.0.3候选）

配音先生成本人私有音频，再把该音频和角色参考图交给声音驱动视频档位。执行统一在Microi.AI，所有GPU任务进入同一持久队列、并发1；没有额外开放给用户的TTS端口。源码候选尚不代表客户服务器已开通。

## 从对白到有声镜头

<div class="mci-doc-grid">
  <section class="mci-doc-card">
    <h3>01 · 生成配音</h3>
    <p>朗读文本进入共享 GPU 队列，成功后保存本人私有 FLAC 与真实探针。</p>
  </section>
  <section class="mci-doc-card">
    <h3>02 · 驱动人物画面</h3>
    <p>本人音频强引用与角色参考图交给 S2V，再进入同一个 GPU 队列。</p>
  </section>
  <section class="mci-doc-card">
    <h3>03 · 剪辑与混音</h3>
    <p>选择保留原声、替换配音或混音，由独立 CPU 队列输出有声成片。</p>
  </section>
</div>

| 能力 | 输入与结果 | 执行资源 |
|---|---|---|
| 配音 | 朗读文本 → 本人私有 FLAC | 共享 GPU 队列 |
| 声音驱动视频 | 本人音频 + 参考图 → 说话画面 | 同一个共享 GPU 队列 |
| 剪辑与混音 | 镜头与受控音轨 → MP4 | 独立 CPU 队列 |

## 配音档位与私有音频

首阶段使用Qwen3-TTS CustomVoice的预置音色，支持中文等受控语言。朗读文本不超过600字符，真实输出不超过30秒；超时、超长或媒体异常明确失败。固定离线权重和独立Python环境避免覆盖Comfy主环境的依赖；只有一个审计过的配音节点被加入白名单。模型支持情况以[Qwen官方仓库](https://github.com/QwenLM/Qwen3-TTS)为准。

配音输出为FLAC，保存到本人私有HDFS，带整体SHA、真实采样/时长及探针种类。视频输入使用`NativeTaskId + OutputIndex + ExpectedSha256`，服务端校验当前用户、原生任务成功状态、私有永久存储、真实内容大小和ffprobe，不接受网页上的裸URL、本地路径或自报所有者。当前逐镜输入限定约5秒；较长对白先在创作流程中拆镜，不静默截断。

## 声音驱动视频与帧数

Wan2.2的S2V需要专用视频权重和wav2vec2音频编码器。服务上有节点不能证明这些模型已安装，更不能证明72GB显卡已通过峰值显存和口型质量验收；官方[Comfy S2V教程](https://docs.comfy.org/tutorials/video/wan/wan2-2-s2v)的FP8路径仍需目标硬件实测。首尾帧、Animate和S2V是不同条件控制能力，应分别验收，不能互相代替。

当前5秒S2V图候选保持16fps，profile的81为采样latent帧；固定抽取80帧后生成5秒视频，不能宣称源模型原生24fps。旧77帧候选仅历史。新图需要独立物理口型验收。

## 与 CPU 剪辑衔接

配音进入CPU剪辑时，每镜可选择保留原声、替换配音或混音，数值入出点和增益有固定范围。中间件使用PCM避免逐镜有损编码延迟，最终只编码一次AAC；见[CPU时间线导出](./ai-cpu-timeline.md)。这不等于字幕、音乐生成、声音克隆或100分钟人物一致性已完成。

驱动视频也可来自本人已成功的CPU裁剪任务：`DrivingVideoReference`保存该任务号、`OutputIndex: 0`和最终输出SHA，保留原GPU镜头。对H3的124帧原片，使用`landscape768`（1344×768）选取前5000ms，得到120帧/24fps的受控输入。平台只接受固定Timeline Export worker的最终私有永久视频，核验当前租户/本人、原片SHA链、上传会话、大小与真实探针；普通文件、URL和Inspect收据无效。5秒限制不放宽，配音句尾及口型效果仍须真实试听、逐帧验收。

9.1.2原声桥候选允许使用本人已检查的私有上传音轨，业务冻结参数为 `AudioAssetReference:{AssetReceiptTaskId,ExpectedSha256,InMs,OutMs}`，与原有TTS `AudioReference`二选一。任务号来自固定CPU `InspectPrivateAudio`成功收据，不能填写视频任务号或把普通文件伪装成TTS。入出点必须由网页明确选择并提交整数毫秒，0是合法起点；片段不超过5000ms和当前档位限制，并须位于真实源音频时长内。原子重新核验当前附件权限、原收据及文件SHA，再在既有GPU任务槽内将选段适配为32kHz PCM；不变速、不补静音、不克隆声音。原文件保留，结果的 `OriginalAudioProvenance`记录源检查号、明确选段及派生WAV摘要。原片与提取音轨若有起始偏移，应在项目内显式记录，不能自动推断。源码和CPU测试不等于客户网页、目标模型或严格口型已验收。

## 交付验收与真实状态

正式交付需要分别取得以下证据；客户业务入口保持未配置，直至这些条件满足。

1. 镜像依赖检查与离线模型 SHA。
2. 可信业务准入与结算、TTS 私有音频。
3. S2V 实际口型与共享 GPU 槽释放。
4. CPU 有声成片与跨用户拒绝。

本人状态查询保留SchedulingStatus；仅受保护槽与原任务完整匹配时显示RuntimeStage，“Submitted”表示推理已提交，不虚构GPU进度。分片等待的Pending不一定是等待GPU。已发CLI6.3.0尚不包含本地新增microi_ai动作，可由同源microi_run_engine调用既有Managed入口Action=GetLocalMediaTask；SDK/MCP候选回归不等于npm已发。

## 语气预设候选与兼容

9.0.5独立候选只增加“克制科幻”，首期适用于Vivian中文。自然配音继续使用原调用和请求摘要；新预设通过固定中文指令调整讲述方式，不开放任意风格提示词，也不保证语速、停顿、情绪或固定秒数。Qwen CustomVoice 1.7B的指令能力见[官方实现](https://github.com/QwenLM/Qwen3-TTS/blob/main/qwen_tts/inference/qwen3_tts_model.py)。

网页仅在真实模型目录公开对应能力后提供选项。新图、隔离runner、平台合同和业务字段需要统一批准；已冻结稿件不能改风格后重新投递，须另存新稿。当前这是待发布、待目标GPU试听的候选，不代表在线能力或成片验收。

## 本地纯音乐与真实就绪边界

9.0.5独立候选将ACE-Step 1.5器乐BGM接到同一个GPU队列，首期固定15秒、batch1、无歌词人声指令。它与TTS分开建模：TTS朗读对白，音乐描述控制配乐方向；生成器乐条件不能保证每次音频质量或完全没有人声。音乐模型需要真实业务准入和管理员定价，未接通时入口关闭。

候选由[Comfy官方模板](https://github.com/Comfy-Org/workflow_templates/blob/ea7faae6999fb31338f43408ff4a575bd3f7d9a0/templates/audio_ace_step_1_5_checkpoint.json)派生，采用[官方ACE-Step模型快照](https://huggingface.co/Comfy-Org/ACE-Step-1.5/tree/d84f74778c9389dba94211b51ee4354f7a9e6300)。模型卡标明Apache-2.0；代码仓库MIT许可是另一层，交付需分别保留。图和profile默认关闭，尚未通过目标GPU配乐生成及试听。

模型目录Ready必须先通过批准图SHA及实际loader选项检查；空列表、缺节点或不匹配会显示Blocked，并在入队前与执行前再核。这个检查只能证明文件名已注册，不能证明模型字节SHA或能够推理；正式下载大小/整体SHA、物理加载、音频解码和试听仍分别验收。已提交或状态未知的原任务继续只查原标识，禁止重新生成。

成功配乐沿原私有FLAC和探针/SHA落库，再以本人原生任务强引用进入[CPU剪辑混音](./ai-cpu-timeline.md)。音乐源码、节点存在和音频文件头检查均不等于专业配乐或最终成片验收。
