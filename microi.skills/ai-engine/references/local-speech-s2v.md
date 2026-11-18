# 原生本地配音与S2V（9.0.3候选）

不得把节点存在、模型元数据、源码编译、本地CPU回归或候选包称为GPU推理成功。只有正式镜像/模型/批准图发布、目标原任务Succeeded、私有输出实测探针/SHA、设备槽归Idle后才可开放。

- Worker仍是Microi.AI的AiLocalMediaTaskRuntime；QueueLocalMedia只接已提交BusinessId，由可信准入Hook冻结Request。V1 中 TTS、S2V、H3、Wan和图像共用一个持久GPU槽、并发1；V2 多工作节点仍为待发行候选，是否启用取决于运行时、资源升级和容量验收。不得新开独立TTS REST或让用户直接提交Comfy prompt/free。
- TTS是唯一审计custom_nodes/microi_qwen_tts，在保留--disable-all-custom-nodes同时只加--whitelist-custom-nodes microi_qwen_tts。节点不在导入/启动时加载GPU，执行时固定离线/opt/qwen-tts/bin/python子进程；独立venv覆盖qwen所需transformers4.57.3，主Comfy与原Torch2.11.0+cu130不变。退出/超时/取消必等待子进程退出，释放其GPU占用。
- 固定CustomVoice模型/models/tts/Qwen3-TTS-12Hz-1.7B-CustomVoice，只允许9个预置VoiceId、10个Language、Prompt≤600、uint32 Seed。音频最长30秒、24kHz单声道、有界codec tokens与180秒超时。无克隆、URL、任意模型/文件路径、反序列化或动态安装参数。
- audio档位Width/Height/Frames均0，不伪装成图像尺寸；Speech字段仅VoiceId/Language，Prompt作为朗读文本。Stock SaveAudio实际输出FLAC，OutputKey=audio；不得使用不存在的SaveAudioWAV。原生输出按真实FLAC STREAMINFO读取采样/时长，保留探针种类FLAC_STREAMINFO与整体SHA，不宣称完整解码；下游ffprobe及CPU真实解码另验。
- 视频输入AudioReference/DrivingVideoReference只接受NativeTaskId+OutputIndex+ExpectedSha256。服务端从当前租户本人Succeeded原生媒体结果解析Private/Permanent/HDFS路径，下载实际大小/SHA/探针；入队前核原生SHA/音频探针收据，避免伪造引用先占GPU；执行前再核真实字节/ffprobe。音频上限由冻结profile.AudioDurationLimitMs约束(1..5000)，S2V当前候选5000ms；驱动视频最多5000ms，错型/超长拒绝。S2V保持官方原生16fps；旧候选77帧约4.8125秒保留历史，新候选profile.Frames=81为采样latent帧，ImageFromBatch固定index0/length80后输出80帧/5000ms。两者不可混写，批准图SHA须匹配；新图尚需物理实测。CPU最终24fps另行转换并记录。S2V节点存在不代表专项权重安装；wav2vec2音频编码器、S2V权重及UMT5/VAE均需精确文件SHA核对。
- API桥接必须独立bind /data/ai/runtime/input/native-media→/app/App_Data/local-media/media-inputs（Comfy现有/workspace/input/native-media可见）。下载临时0600、固定服务器文件名、核SHA后0640原子改名。根目录2770/Comfy组10001、禁symlink，未挂载拒绝，无系统盘fallback。提交/Unknown期间不删除来源；归档后清理尚未自动化。
- DrivingVideoReference另支持本人Succeeded的固定Timeline Export最终收据，不开放普通文件或Inspect任务。形状保持NativeTaskId+OutputIndex0+ExpectedSha256，引用的是裁剪任务及新输出SHA；CPU worker、冻结选段/原片SHA、私有永久上传session/路径与真实Probe均由可信原子核验。最终必须<=120帧/5000ms、严格24/1及与preset相符的尺寸；landscape768固定1344×768，用于原H3 124帧视频裁取120帧。AudioReference仍只接受本人原生音频。此来源兼容不等于口型模型已安装或逐字嘴形同步通过。
- 9.1.2原声桥候选：`AudioAssetReference={AssetReceiptTaskId,ExpectedSha256,InMs,OutMs}` 与旧 `AudioReference` 严格互斥。前者必须来自本人当前仍有权访问的 `InspectPrivateAudio` 固定CPU worker成功收据，不把上传原声冒充TTS/原生GPU结果。业务必须显式提交原素材内整数毫秒入出点（0合法），0<OutMs-InMs<=档位AudioDurationLimitMs<=5000，且不超真实源探针。可信原子核原任务租户/owner/终态、固定封包与源SHA、当前字段权限、字节和探针；持有原GPU槽后仅做32kHz PCM采样适配与精确选段，不变速、不克隆、不补静音。派生收据为OwnedPrivateAudioDerivation/1，结果保留OriginalAudioProvenance；原件不改。音画偏移须明确记录，不能从裁短后的文件暗推原片位置。此候选仍需API/业务引擎/网页真实验收，口型质量另验。
- 图绑定仍使用VoiceId/Language/AudioReference/DrivingVideoReference这四类受控值；原声桥复用AudioReference绑定的服务器派生WAV，不增加任意文件或URL参数。输入名必须服务端生成native-media/task-fence-kind.ext。图仍由正式批准档位冻结SHA，不收客户端节点图。API只用正式Managed薄路由。
- 接入已有声音/口型/剪辑业务表前完整读当前租户元数据和事件，不能凭名字新造替代表。原业务提交/预留/结算须扩展正确能力与audio/flac MIME，并按同一owner/native identity接通；未连接业务和模型时入口保持未配置。
- CPU逐镜有声导出见cpu-timeline-export.md：同一原生私有引用、固定数值、源音轨默认保留、PCM中间件后最终一次AAC；字幕、音乐模型、声音克隆和人物长期一致性不计已完成。

正式四同步：AI助手Managed应用和SaaS结构候选、官网本文对应说明、此Skill及嵌入副本、MCP/SDK精确类型和测试。903统一发布前必须合并母版最新身份，禁止把本地候选当商城已发布。

- 状态查询保留SchedulingStatus（后台分片间可能Pending）；只有本人任务的冻结runtime/profile/request摘要和受保护槽TaskKey/PromptId/ResourceId/fence匹配时，投影RuntimeStage=Preparing/Submitted/Finalizing。Submitted仅“推理已提交”，不表示已证实物理GPU进度；不返回其它任务或Comfy队列，不伪报百分比。查询使用原冻结配置，后续配置升版不阻断旧任务结果。CLI6.3.0尚无本地新增microi_ai枚举，当前正式可用同源microi_run_engine调用platform-ai-runtime的GetLocalMediaTask；候选SDK/MCP源码测试与npm正式发布分层。

## H3 原生音画与已授权原声（平台9.1.4既有原子）

- H3 支持原生音画与对白嘴型；先查实际批准图、输入绑定和网页入口，不能默认把静音H3加MuseTalk当唯一方案。Muse等是已有镜头的可选修复，是否使用由真实逐镜质量决定；单条试片不证明全片或逐音素完美。
- `AudioAssetReference` 可复用本人成功的固定CPU检查收据。业务原声须当前仍为 Owned/Licensed 且本人可访问；网页明确选择毫秒入出点，0可用、区间大于0且不超过5000ms/档位限制/原探针时长。Managed在Quote、Prepare及首次Load/Claim重核当前owner、许可、receipt和SHA，冻结四键；不接受客户端路径、URL或自造原生任务。
- 原子以CPU重采样到32kHz并按样本边界裁片，保留 `OwnedPrivateAudioDerivation/1` 和 `OriginalAudioProvenance`。这不是TTS、声音克隆或变速；最终AAC编码和重采样不能称逐样本无损。分别记录视频帧时长和真实音轨时长，不能把124/24秒与5秒混为一谈；短音频后的嘴部和尾段须真实预览。
- 定制实验档位仅属于对应租户的Managed/批准图/Studio交付，不是平台9.1.4自动启用的通用菜单。公共Skill不收客户Key、域名或项目资产。普通平台原子、租户包安装、配置Ready、真实网页音画与最终影片分别报告。
- 继续使用原BusinessId/NativeTaskId；分片Pending、超时或停止等待不证明GPU尚未提交。未知只查询原单，不换号重投、重复复制或自动声称失败退款。现有标准MCP发布/回读已覆盖这些资源，无需临时Controller或新的任意生成工具。

## 有界语气预设（9.0.5独立候选，未部署）

Speech.StylePreset省略/null/空串沿用自然路径，服务器冻结JSON继续只写VoiceId/Language，旧请求摘要不变。非空只接受SciFiRestrained，首期仅Vivian+Chinese，映射固定中文instruct；不允许自由指令、速度参数或任意模型。自然调用不追加instruct，旧graph v1仍可运行自然请求。

新预设必须单独批准qwen-customvoice-style-v2.api.json的真实SHA与StylePreset绑定；Catalog.StylePresets只从当前批准图字节/绑定投影，旧图仅自然，不依据前端常量或包版本臆测。父节点保留隔离子进程和标准库PCM读取，runner只接受旧五字段或新增受限StylePreset；模型/torch/超时/最长30秒不变。

业务记录新增StylePreset字段，CreateDraft读取本人真实字段并冻结，Quote/Prepare重新核当前Catalog能力；已绑定TaskId不可改稿或换风格，只能另建take。字段与事件、Managed调用、SDK和共享UI均须同批受审。自然/预设样音需分开真实试听验收；固定instruct不保证时长、节奏或情绪达标。候选没有修改当前镜像/配置或调用模型。

## 本地器乐 BGM 与批准图就绪检查（9.0.5独立候选）

ACE-Step 1.5 首期仅固定15秒纯器乐：Typed Music={DurationSeconds:15,Instrumental:true}，Prompt用于器乐描述，Seed为uint32；Speech为空，画布/帧数/引用均0，不假装TTS。批准图固定batch1、[Instrumental]歌词标记、15秒latent、SaveAudio FLAC；只绑定tags和两处seed，拒绝其它图绑定。仍以真实BusinessId经过原可信准入/信用事务和同一个GPU槽/队列，不能直接提交Comfy图；音乐业务字段/定价/dispatch未接通时不开放入口。

正式图由Comfy-Org模板commit ea7faae6999fb31338f43408ff4a575bd3f7d9a0派生，模型参考Comfy-Org/ACE-Step-1.5 commit d84f74778c9389dba94211b51ee4354f7a9e6300 的ace_step_1.5_turbo_aio.safetensors；模型卡Apache-2.0，代码仓库MIT不是模型许可。候选默认关闭；图SHA、官方模型整体SHA/长度、真实加载和目标GPU音频质量分别验收，纯器乐条件也不能保证生成绝无人声。

Catalog、入队持久化前以及确定尚未POST的Preparing阶段，对批准图实际使用的固定loader读取object_info，兼容严格V1数组和V3 COMBO/options格式；缺节点/输入、空列表、未知格式或文件名不匹配均Blocked/拒绝。支持CheckpointLoaderSimple/UNETLoader/CLIPLoader/DualCLIPLoader/VAELoader/AudioEncoderLoader，不冒称覆盖所有节点内部校验。ModelBytesVerification=OperatorInventoryRequired明确表示仅核选项注册；Loader列名不能当权重SHA或成功推理。模型长度/完整SHA由主机正式安装inventory独立核验。Submitted/Unknown/Finalizing只按原冻结任务续查，不因新选项变化重投、退款或取消。

音频沿原私有HDFS/FLAC输出与真实SHA/STREAMINFO探针链，现有边界支持15秒双声道；它不等于完整解码或试听通过。独立CPU时间线使用本人成功原生输出强引用混音。未实际生成、解码、试听且设备槽归Idle前不得称已交付音乐成片。
