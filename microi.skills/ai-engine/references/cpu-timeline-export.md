# 原生CPU有声时间线（9.0.3候选）

此合同需匹配Core/AI/API、AI助手Managed引擎和SaaS结构正式发布。源码、候选包、目录Ready和本地测试不能代替目标租户任务、私有文件、播放与长片性能验收。

- 业务Worker在Microi.AI，复用原生mci_background_task；API只做既有Managed传输。固定CPU Worker __microi_native_ai_timeline_export__ 使用独立共享并发键，当前只开放配置主租户，所有用户CPU并发1。不得调用Comfy POST、free、GPU槽、Docker socket或租户脚本执行FFmpeg。
- 五项候选动作经platform-ai-runtime，对应后端原子为 `V8.AI.GetTimelineExportCapabilities()`、`V8.AI.InspectTimelineSource(param)`、`V8.AI.InspectPrivateAudioAsset(param)`、`V8.AI.QueueTimelineExport(param)`、`V8.AI.GetTimelineExportTask(taskId)`。前端SDK使用同名方法，身份均绑定可信当前租户/用户；本地MCP候选microi_ai对三个入队动作要求confirmExecution等于原非空RequestId。已发CLI6.3.0无这些新增枚举，不能称已发布；匹配服务器与Managed应用上线后沿已有microi_run_engine调用platform-ai-runtime的Action。Code2只是受理。
- 素材统一引用NativeTaskId+OutputIndex+ExpectedSha256，不接受裸URL、路径、供应商句柄、文件所有者或客户端工作流。只能从本人Succeeded的原生本机媒体任务取得Private/Permanent/Microi.HDFS视频/FLAC/WAV音频输出。旧结果缺SHA时，先Inspect读取真实字节、SHA及ffprobe，再以该SHA导出；不能凭客户端自报MIME或时长。
- QueueTimelineExport接收RequestId、Preset和Clips。每镜数值InMs/OutMs，0<OutMs-InMs<=5000；最多1200镜、累计选择<=100分钟且输出<=144000帧。固定24fps，按每镜时间换算整帧，不把16fps来源说成原生24fps。收据保留源探针、OutputFrames、OutputFrameRate和FrameRateConversion；3×5秒应15秒/360帧。受控画幅为landscape720、portrait720、square720，并新增landscape768（1344×768），等比缩放留边，不拉伸；以目标Capabilities.Presets确认新画幅已发布，不把本地源码当在线能力。
- AudioReferences每镜至多一条本人原生音频强引用，附ClipIndex、数值InMs/OutMs/GainDb与Mode(mix/replace)。每段最多5秒、增益-24..12dB；缺音频、SHA/探针/owner不符失败关闭。空列表默认保留源音轨，无源音轨则定长静音并HasAudio=false。中间件H264+48kHz双声道PCM私有MKV，最终仅一次AAC；24fps每帧2000采样，避免逐镜AAC延迟累积。上传音乐用下述受保护FormField检查收据；不接裸路径、URL或自报owner。字幕未实现。TTS/S2V见local-speech-s2v.md，配置开通与实际口型另验。
- 上传音频先走标准已保存本人资产记录的FileUpload字段（EnableRolePermission=true、Limit=true），首检InspectPrivateAudioAsset只接受Source{FormEngineKey,FormDataId,FieldId,SysMenuId,AttachmentId,UploadProof}+RequestId+ExpectedSha256。原上传_UploadProof绑定本人/字段/记录/路径，保存时移除，前端内存保留至首次检查；不得持久化proof或发任意URL。服务端重新核真实菜单/行/字段/附件角色权限与记录UserId本人，路径从字段读取，真实下载SHA/大小/容器/codec/时长检查。每对象<=256MiB/100分钟，允许FLAC、PCM WAV、MP3和Ogg。原成功收据回放不需未过期proof，但始终重新核当前权限和引用。收据ReceiptKind=UploadedPrivateAudioInspection、UsesGpu=false，不冒充模型NativeTaskId。
- 9.1.2候选补充网页提取的`.m4a`：按`audio/mp4`归一化，实际探针必须为纯音频、恰好一条AAC音轨、MP4/MOV容器、8..96kHz及1..2声道；不能仅换后缀把视频登记成音频。仍需原AudioSource字段上传证明与首次实际检查。与旧FLAC/WAV/MP3/Ogg兼容；新能力上线前不可宣称客户端提取文件可直接驱动口型。已检查原声后续可按local-speech-s2v.md的AudioAssetReference选取不超过5秒片段，收据类型仍为CPU上传检查。
- AssetAudioTracks最多16条，引用本人Succeeded检查的AssetReceiptTaskId+ExpectedSha256，数值StartMs为整条时间线位置、InMs/OutMs为原音频范围、GainDb=-36..6默认-18，不循环，全部落在成片范围。每个fence下载每个真实音乐对象一次，预算跨恢复去重；逐镜按48kHz采样重叠裁剪/延迟，与原声/原生配音固定混音。3条逐镜旁白加1条15秒BGM为受支持合同；证明实际输出仍需目标服务器运行。人工创作音乐按真实上传素材标注，不称AI音乐生成。
- 查询/导出/恢复/最终上传都复核已保存附件引用与权限；撤销或更换失败关闭。私有音频原文件不由Worker删除。检查与导出是否收费由产品方案决定，不把源码候选等同客户已开放计费。
- 唯一运行配置为主租户SaaS正式字段sys_osclients.AiTimelineExportRuntime，缺失/空/Enabled=false关闭。预算仅含Enabled、Threads(1..4，默认2)、SegmentTimeoutSeconds(10..300)、FinalizeTimeoutSeconds(60..3600)、MaxInputBytes、MaxOutputBytes、MinimumFreeDiskBytes；配置不能改程序、目录、URL或GPU。不要新增appsettings或环境变量。新结构mci_ai_timeline_receipt由AI助手应用交付，含DDL/PhysicalColumns/DiyTables/DiyFields和NativeTaskId真实唯一索引；默认无菜单、种子或执行记录，普通CRUD拒绝，运行时不执行DDL。
- 生成媒体MaxOutputBytes默认8GiB、硬32GiB，MinimumFreeDiskBytes至少4倍成片预算加1GiB；检查实际累计字节与时长。复用正式PrivateFileUpload/1的16MiB分片、签名清单、分片/整体SHA及永久完成收据。Microi.AI内部适配在每次存储操作核验当前CPU原生task/owner/fence与固定session/服务器文件名；不得走管理员MCP包装器或伪造管理员。合并临时流工厂固定资料盘0600，无通用V8或裸路径入口。普通浏览器上传2GiB与用户上传规则保持；生成媒体使用独立SaaS CPU预算，不临时提高全平台硬上限。
- 正式API镜像须包含/usr/bin/ffmpeg和ffprobe及libx264；固定ArgumentList调用，不经shell、不接受表达式。必须显式挂载8TB资料盘到/app/App_Data/media-export；没有该独立mount拒绝运行，不能创建系统盘fallback。CPU线程、超时、输入/输出真实累计字节和资料盘可用空间分别校验。
- 稳定RequestId冻结选择/来源/摘要；相同请求回放原任务，参数不同冲突。每个归一化片段与最终成片均写本人私有HDFS并完整流式回读SHA；终态先持久收据，再清理本次fence的自有scratch。活跃、取消、Unknown或其它fence目录不扫描删除。归一化HDFS片段保留作恢复资产，尚无自动保留期清理。
- 上传前先持久UploadPending及固定Name/SHA/Size。响应或收据丢失时，原生恢复仅查询同一签名session的最终对象，已存在并完整匹配才补完成收据；缺对象、损坏、取消或绑定变化保持Unknown，不再次上传媒体，不宣称回滚或自动退款。没有任意恢复重上传入口。客户端轮询同一TaskId，只有本人状态可签发临时FileUrl，永久资产保存FilePath+Sha256。恢复成功仍不跨fence清理旧scratch。
- 分层验收：源码编译；真实运行时+Jint/SDK/MCP合同；正式AI/SaaS包及官方字节回读；API镜像依赖和/data挂载；客户实际私有N镜输出与权限；1/10/100分钟负载；PC/手机播放与下载；声音/字幕/口型另验。有限小样通过不承诺100分钟人物或场景一致性。

- 驱动视频复用可引用本人成功的固定CPU Export最终输出，仍为NativeTaskId+OutputIndex（必须0）+ExpectedSha256；NativeTaskId指CPU裁剪任务，不冒充原GPU任务。可信桥核任务tenant/owner/worker/终态、冻结请求与源SHA链、唯一最终PrivateFileUpload/1私有永久对象、服务器派生session/文件名及Probe。只接受<=120帧、<=5000ms、24/1、匹配受控画幅的H264/AAC48kHz视频，<=256MiB；执行前再下载校验真实大小/SHA/ffprobe。Inspect、普通任务、私有上传文件、URL或客户端路径不能代替Export收据。原H3的124帧版本保留，以landscape768取0..5000ms输出120帧，不降低到720p；对白完整度与目标口型效果仍需独立验收。

- 9.0.5候选：已严格归一化为24fps的MKV片段在最终MP4使用固定video_track_timescale=24，保持H264码流复制与最终一次AAC。最终探针仍须精确24/1、预期帧数/时长及48kHz音轨；不得为MKV毫秒时基偏差放宽校验。Stage=FinalProbe明确最终校验失败，不改原失败收据、不自动重投。真实本地sample-table/PTS/码流/解码回归不等于客户Linux/长片验收。


## 整剧项目、镜头复用与默认双字幕

一个项目可包含多个镜头、候选和一次最终合成输出；项目制作DAG与每次推理的Comfy节点图分别展示。已验收镜头引用原任务与真实SHA，不为合成再次生成，也不把每段预览登记成独立最终电影。

每镜最多5秒以实际帧和音轨为准。原生124帧/24fps约5.17秒的原件保留，选择120帧版本后仍须核实完整句尾与自然结束。12个互异、通过实际裁切验收的120帧镜头才是1440帧/24fps的一分钟；缺镜保持Pending，不用静图、复制片段、循环或拉伸凑时长。

默认电影字幕中文在上、英文在下，英文为经审阅的翻译而非英文配音。字幕台词、译文、逐句入出点及布局分别验收；白字深色描边、足够字号和底部安全区，按目标画布排布。ASR仅作辅助，不能自动覆盖客户已确认台词或抹去识别分歧。

当前原生导出能力仍声明`SupportsSubtitles=false`，不要向现合同添加未支持字幕字段。可把已完成并核实SHA的原生合并输出作为输入，在同一项目用受控本地CPU工具烧录ASS/SRT，保留输入与派生SHA并经正常资产流程归档；该后处理不冒充原生Worker已实现字幕。正式原生字幕能力需另交Core/Managed/SDK/MCP合同、安全预算、恢复及目标运行验收。
