# 可信录像时间轴（v1.9.11）

公开对象登记最低依赖 API 8.8.8 的可信已完成上传证明，时间轴/独立快脸需要节点1.9.8和应用1.9.11接口字段。当前商城发布链未投影ServerMinVersion安装门禁；必须核验实际版本与能力，不能把文档版本要求当成已强制安装限制。

本节约束新路径；生效前须分别完成应用、接口/表字段、节点镜像与目标部署验收。旧节点本地媒体和中继兼容保留，不能仅升级页面就称新时间轴已部署。

## 来源与有界计算

- 正式示例播放文件属于租户明确授权的 FileServerBak 公开对象；浏览器播放零起点 H264 MP4。H265 原片另行保管，不能将原片可下载当作浏览器可解码。节点 `/data` 仅是有界计算缓存，不长期复制整片或把临时媒体目录当正式对象存储。
- 管理员通过 `platform-vision-media.RegisterObject`，从 `V8.Method.GetCompletedPublicUploadProof` 获取 Completed、公有回读通过的对象Id、存储绑定、完整SHA、大小和私有上传manifest分块SHA。URL和块摘要不能来自浏览器自行声明。目录、游标与逐帧投影分别用固定域封存。
- 节点只在固定API、当前DiyToken及 `VisionMediaGrant/1` 专用签名请求通过后使用 `VisionRemoteObject/1` 授权；绑定tenant/owner/object/session/generation/sequence/rules/model。首版 `timelineTransport=direct`，不经中继转运用户Token。
- Range固定HTTPS来源与规范ASCII路径；校验全公网DNS、TLS主机并固定连接IP，无重定向/任意URL。服务器可信1MiB或16MiB块逐块验SHA，32MiB缓存、64MiB作业总读取预算；失败保持明确错误，不能静默下载全片。
- 既有FFmpeg只访问本进程127.0.0.1随机路径桥；限定mov/dref关闭，桥无公开端口、无Docker服务、无任意代理。取消必须等待本次原生操作退出才释放共享推理锁，finally关闭本次桥与进程。

## 原时刻与展示

- 默认单帧窗口、一个在途请求，按0/1/2秒固定媒体游标连续分析，不按播放时钟跳点；协议最多8帧不是弱CPU应请求8帧。Grant约110秒、作业120秒，超时不延旧框；已Accept的帧仍通过ReadWindow权威回读。
- 准确率优先模式默认等待已接受、显示窗口已回读的连续区段；可显式切换流畅预览，未知不计入有效统计。无效但已分析的帧可观看，不变成有效观测；最后不足一秒按实际覆盖报告。手动暂停撤销播放意图，等待门不得用晚回执重开。seek仅切显示与ReadWindow，不重置分析游标；单在途回读只保留最新定位意图，最多3次退避，空回执不是成功。
- TimelineFrame包含实际PTS、requestedTime、frameId、imageSha256和完整来源绑定。平台逐序号CAS保存OriginalFrame/Result/State，不把前瞻统计写到当前session.ResultJson。浏览器只在原PTS到达时显示相应统计；实际解码帧回调建立纹理锚点，遮挡/断流/过期清除，不能把旧框硬贴当前画面。
- 准确优先暂停等待时也要投影已回读窗口：若视频仍停在同一已解码原时刻，采集该帧的灰度纹理后再恢复播放，不能只依赖播放中的帧回调。原时刻短窗口可直接绘制可信框；短窗口之外必须通过当前纹理跟随，不扩大旧框容差或修改考勤。
- 手机只用一个视频解码器、小灰度纹理缓冲与有界轮询，不下载神经网络。脸框独立验证；可跟踪同帧真实人体来辅助脸位移，但不能补造未检测到的脸、身体或身份。
- 切服务前固定原作业连接快照，取消不能请求新节点。倒退清未来行为候选；历史通过ReadSummary只读查看，不猜分析代次或继续旧考勤。恢复识别关闭本人的旧Active会话并新建，导出按权威历史摘要标明分析范围与覆盖率；ThroughTime以前最近已接受帧的累计摘要不等于完整事件清单，行为只含该最新帧复核。

## 独立快脸定位

节点1.9.8的 `/face-locations` 只接受已登记HTTPS直连与现有DiyToken。独立YuNet实例、单线程执行器和单并发锁，不排RF队列、不积压旧帧；最大640像素/1MiB。响应使用VisionFaceLocations/1独立签名域，绑定当前租户/用户/会话/原时刻/原图SHA，只输出真实脸框与质量；无身体、向量、裁剪、图库或员工身份。

前端最多单在途、最高2Hz，隐藏/暂停/换源取消，原图灰度纹理有界跟随。快脸叠层不得修改人数、无人、身份、行为或考勤；未检出脸不是无人。单模型70ms不能当作鉴权网络和RF并发后的端到端时延，需另测P95与物理手机温控。

## 当前画面人体定位与服务器跟踪

录像默认连续播放时，历史分析从零逐秒推进不能承担当前画面的唯一定位来源。播放、相机与监控均应自动开启独立当前帧通道；它不能按播放时钟跳过历史考勤，也不能把位置框转成员工身份。

当前行为候选应使用节点缓存的原帧引用（用户/租户/会话/序号/时刻/图片摘要绑定），不能接受浏览器自报框。结果保留原采样时刻与 Candidate/Unvalidated，不提交正式考勤或行为数量。小目标 DetailInsufficient 与模型 ReviewTimedOut 必须显式保留；模型已配置不等于完成复核或准确率达标。Linux MPEG-TS 回归必须在实际交付镜像执行，不能以 Windows 同用例通过替代。

节点源码候选 1.9.9 的 `/person-locations` 使用 `VisionPersonLocations/1` 独立签名域，绑定当前登录用户、租户、会话、原采样序号/时刻/图像摘要和模型摘要。只有目标 capabilities 实际声明并且普通帐号真实推理通过，才能称已接通；发布页面不等于部署节点。未验收基线、未知区域、局部人体、模型置信度和训练集命中都不能证明 90%。

慢检测需要跟踪时，应评测真实当前像素的服务器跟踪，分别限制原帧缓存、原生线程、重放年龄、目标数和 CPU。KCF/CSRT 的 `update=true` 本身不是当前人仍存在的证据：必须测试遮挡、换景、纹理相似物和人员消失，验证当前外观并清除失效框。手机继续禁止连续神经网络推理；服务器跟踪的效果、丢框率、NAS P95 和物理温控需独立验收。

## 身份、图库与候选

- Grant由会话明确 `enableIdentity && identityConsent` 决定identityPolicy；capturePolicy同时要求runtime.CanCaptureFaces和会话captureFaces未关闭。变更开关新建会话，不能沿用旧授权。
- Node同一JPEG复用私有MatchFaces/CaptureFaces；SFace只在已授权时运行。身份使用opencv-sface-2021dec，图库独立opencv-sface-2021dec-gallery-v1；图像/向量/__backend不进入公开作业或帧表。
- captureStatus为Disabled/NoEligibleFace/Completed/Unavailable，samplesAdded0..1；只有可信Operational故障可Unavailable。签名/权限/未知故障硬拒绝。CaptureFaces与AcceptFrame不是同事务；后者失败不意味着前者已回滚。
- 平台按权威人员/邀请目录重算准入，后台改名只覆盖当前显示名，不改历史封存；可变名字不能触发同序号全JSON冲突，身份Id/box/PTS/统计仍不可改变。没有录像发生时间时邀请时段保持Unknown，不用观看时间兜底。
- 已接受原帧后最多30秒一次低频行为候选，使用同JPEG和原PTS。共享单并发作业，最多600秒生命周期；ReviewTimeline绑定originalObservationSha256、behaviorJobId及原身份shape，仅追加Review投影，Candidate/Unvalidated与formalBehaviorCount0不变，不能改正式考勤。

## 许可与验收

固定旧权重来源是 onnx-community/rfdetr_large-ONNX@4988fbacee4aa815e43c2e0666377ab26bddf1e8（560输入）。`tile-small-v2`指小目标补充分块算法，不证明权重为Small。模型卡及当时官方COCO权重声明Apache-2.0；HF导出缺原始PT摘要与完整导出脚本，不能声称已证明每个张量溯源，也不能把其它代次规格自动归同一许可。逐模型保留来源/SHA/第三方通知。

协议/单测通过不等于目标NAS吞吐、手机温控、海康兼容或90%准确率通过。实际推理时延、解码Range预算、播放覆盖率、边框精度、行为分项正反样本、身份误接受/误拒绝分别验收。没有独立真值则保留未验收，不能用模型置信度或人工诊断少量图替代。
