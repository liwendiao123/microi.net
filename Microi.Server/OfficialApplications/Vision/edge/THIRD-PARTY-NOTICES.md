# 本地视频节点的第三方组件

模型不随应用源码、NuGet或浏览器运行包分发。部署时必须保留下载来源附带的许可和通知；模型哈希见 `models.lock.json`。

| 组件/权重 | 许可依据 | 使用范围 |
|---|---|---|
| RF-DETR legacy Large 560 ONNX | [固定导出模型卡](https://huggingface.co/onnx-community/rfdetr_large-ONNX/blob/4988fbacee4aa815e43c2e0666377ab26bddf1e8/README.md)、[同期官方权重许可](https://github.com/roboflow/rf-detr/blob/855cef052661d50557cbbb867147b071f0a12498/README.md#license)（Apache-2.0） | 固定486217143字节、SHA256 `3dded29a94ddaf3835a5c982a243f8f4aec7da22d47a0c8c690ba7d7fb658d6a`；不等同新版Large704 |
| RT-DETR / RT-DETRv2 | https://github.com/lyuwenyu/RT-DETR （Apache-2.0） | 对照候选 |
| YOLOX | https://github.com/Megvii-BaseDetection/YOLOX （Apache-2.0） | 实时人员定位；固定权重另见 bundled-models.lock.json |
| YOLOX-Tiny FOV-v1 派生 FP32 ONNX | [固定上游代码 LICENSE](https://github.com/Megvii-BaseDetection/YOLOX/blob/6ddff4824372906469a7fae2dc3206c7aa4bbaee/LICENSE)（Apache-2.0，保留版权及许可通知）；[官方 Tiny 模型表](https://github.com/Megvii-BaseDetection/YOLOX/blob/6ddff4824372906469a7fae2dc3206c7aa4bbaee/README.md#light-models)及[官方检查点](https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.pth) | 当前原图人员ROI候选；派生20258871B，SHA256 `e5accedc4af35336e992b9383bff6d2ce65ac8ba810824319c7163a5874225d1`。仅人员证据，训练后的phone输出禁用；不随前端、NuGet或应用源码包分发，不在运行时下载 |
| RF-DETR Nano 384 COCO ONNX | [官方权重许可](https://roboflow.com/model-licenses/rf-detr)（Nano/Small/Medium/Large为Apache-2.0）；[原导出作者固定版本](https://huggingface.co/PierreMarieCurie/rf-detr-onnx/tree/94f91976449c187be38e649863e3dadecc312437) | 可选实时主检；107816789字节，SHA256 `3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2`。通过hf-mirror按固定revision取得并核对LFS摘要/大小；未逐tensor核对原PyTorch检查点。运行时不下载，权重不进入应用源码包 |
| ByteTrack | https://github.com/FoundationVision/ByteTrack （MIT） | 人体、脸部独立多目标关联；固定上游与修改记录见 vendor/bytetrack/UPSTREAM.json，随源码保留 LICENSE |
| SciPy | https://github.com/scipy/scipy/blob/v1.16.3/LICENSE.txt （BSD-3-Clause及随轮子分发的第三方通知） | ByteTrack有界线性分配；不引入PyTorch、lap或Cython构建链 |
| YuNet | https://github.com/opencv/opencv_zoo/blob/main/models/face_detection_yunet/LICENSE （MIT） | 人脸检测 |
| SFace | https://github.com/opencv/opencv_zoo/blob/main/models/face_recognition_sface/README.md （Apache-2.0） | 人脸特征 |
| Qwen3-VL-4B-Instruct | https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct （Apache-2.0） | 本地行为复核；实际Ollama模型另核验digest |
| InternVL3-1B-Instruct Q8_0 + Q8_0 projector | [固定GGUF模型卡](https://huggingface.co/ggml-org/InternVL3-1B-Instruct-GGUF/blob/c622c04f3b46dc8ef733ca64ffb25a800c4041cc/README.md)、[原始模型卡](https://huggingface.co/OpenGVLab/InternVL3-1B-Instruct/blob/f91c6391476dbc8fd07674d2589e8168d3ca667f/README.md)（声明Apache-2.0）；[Qwen2.5-0.5B许可](https://huggingface.co/Qwen/Qwen2.5-0.5B/blob/060db6499f32faf8b98477b0a26969ef7d8b9987/LICENSE)、[InternViT-300M来源](https://huggingface.co/OpenGVLab/InternViT-300M-448px-V2_5/blob/8f86a5e87697180b439811ca69fabbfccd38d996/README.md)（声明MIT） | 服务器2轻量CPU候选；仅有独立同人手机证据的phoneUse/photographing，helmet固定未知；不计正式告警 |
| ONNX Runtime | https://github.com/microsoft/onnxruntime/blob/main/LICENSE （MIT） | CPU/CUDA推理 |
| OpenCV | https://github.com/opencv/opencv/blob/4.x/LICENSE （Apache-2.0） | 图像处理 |
| OpenCV contrib / KCF | https://github.com/opencv/opencv_contrib/blob/4.13.0/LICENSE （Apache-2.0；KCF文件保留BSD三条款头） | 兼容原帧检查通道；连续播放采用服务端检测与ByteTrack；保留发行包许可证，不使用额外训练权重 |
| Ollama | https://github.com/ollama/ollama/blob/main/LICENSE （MIT） | 模型服务 |
| MediaMTX | https://github.com/bluenviron/mediamtx/blob/main/LICENSE （MIT） | 本地媒体网关 |
| FFmpeg | https://ffmpeg.org/legal.html | 本节点使用的imageio-ffmpeg构建含GPL组件；交付相应二进制时保留其许可、对应源码获取方式及版权声明 |

CUDA/cuDNN是NVIDIA免费使用的厂商运行库，遵循其分发条款；不能将其表述为开源软件。
该ONNX仓库于2025年3月创建，固定revision模型卡声明Apache-2.0；同期官方配置的Large为DINOv2 base骨干、560输入，README记载Large128M。模型卡没有提供原始PyTorch文件SHA和导出脚本，因此不声称已逐tensor验证原始检查点身份。`tile-small-v2`是小目标分块算法名，不代表Small规格。当前官方Nano/Small/Medium/Large检测模型均声明Apache-2.0，许可不只限Large；训练图片及标注权利仍须另核。
本方案未使用InsightFace非商用预训练权重，也不把第三方数据集的开源代码许可推断为其图片、标注或模型的商用许可。

这些许可允许所述部署路线不另购模型授权，但不代表模型在客户场景已经达到90%，也不替代客户素材和员工模板的授权。

轻量候选固定主GGUF `e87f98e2945c91da1a324034143f2f3bad014dcf6b34d440fcf885c00704378f`（675206560B）及projector `2d92c4d3dd95ae6a5974f48a1e6a77817ef6970b0eb09a48dd63ad95b69ea7e5`（332567840B）；Ollama原生manifest为 `6ed6a824388cb81c0c6a24494fbf12b34dfa01f515e754e0cd850efb6bc544bb`。部署保留各上游许可与通知，GGUF量化文件不进入本应用源码或浏览器包；运行时不下载权重。

## YOLOX-Tiny FOV-v1 派生来源

该派生模型使用 YOLOX 代码提交 `6ddff4824372906469a7fae2dc3206c7aa4bbaee`；
官方 `yolox_tiny.pth` 下载后实算 40755013B、SHA256
`9de513de589ac98bb92d3bca53b5af7b9acfa9b0bacb831f7999d0f7afaee8f0`，不是发布者签名摘要。
V1 在已授权开发录像裁图上完成固定600步/10轮、约227.188秒训练，早期块与全部BN统计
保持冻结；最终检查点20458159B、SHA256
`5914dac4c63083c2a2a485e4195f2f941ef9c70169dab494f5b3775cba494985`。
派生导出为FP32/opset13，输入1×3×416×416、RAW输出1×3549×85；
预处理BGR 0–255、左上对齐114 letterbox、CHW，不做RGB或ImageNet归一化。

训练回执SHA256 `dca9b40703fc589f937cf8c01042757a4736db1b71a87e262540db6282e05b7e`，
导出回执SHA256 `92606357075846dc667e89353d98487a47fc70321b4d651c8d5ffb8d9e7f22b2`。
回执仅证明本次推导链，不将本机torch/ORT数值对齐或速度解释成服务器吞吐或90%准确率。

开发集后来发现21张疑似空背景无法确认，其中train12已参与该V1训练、val9未用于验证
前向或检查点选择。21张已从可靠负例/TN/FP及精度声明中撤回，不能声称这份V1权重已排除它们。
V2重训实验使用不同摘要，不是这份注册权重。上游代码许可、下载检查点来源和开发素材
授权分别记录；不由代码LICENSE推断所有训练图片或标注的权利，也不制造额外许可审批流程。

同检查点的固定 832 FP32 导出为 20258871B，SHA256
`1f86e97430daf8c6f6c3ef7af48b4bcc28bbe897b0e4dab3045ae6b6d7c12159`，
输入1×3×832×832、RAW输出1×14196×85。所有参数张量与上述 V1 检查点一致，
没有再次训练；预处理及完整 COCO80 类别竞争保持一致。零图、随机图与三张实际浏览器
JPEG 的 Torch/ORT 数值对齐只验证导出，不证明检测准确率。该导出沿用相同来源、许可通知、
21张 Unknown 训练历史和独立验收缺口，不随源码或浏览器包分发。

同检查点的固定矩形 FP32 导出为 20258871B，SHA256
`ed1105dc8259c93c5c8358f83fa68f0ff8b661b301fea7ff9195535504504d77`，
输入1×3×640×1088（H×W）、RAW输出1×14280×85；opset13/full80，不内置NMS。
166个浮点参数初始化器与上述832导出按名字、形状、字节完全一致，无重训或检查点选择。
预处理仍为BGR 0–255、CHW、左上114 letterbox；网格分别80×136、40×68、20×34，
保持YOLOX原始xy/wh解码与完整80类竞争。矩形输入仅绑定该固定SHA，不接受请求指定尺寸。
该导出沿用相同上游许可、21张Unknown训练历史与独立准确率缺口；数值对齐、现有录像
改善与本机速度均不代表独立90%准确率。权重单独保存在受信节点，不进入源码/浏览器应用包。

## YOLOX-Tiny HardPositive150 exp02 独立官方重启候选

新416 refiner 从同一官方 Tiny 检查点40755013B、SHA256
`9de513de589ac98bb92d3bca53b5af7b9acfa9b0bacb831f7999d0f7afaee8f0`
重新开始，使用相同 YOLOX 提交 `6ddff4824372906469a7fae2dc3206c7aa4bbaee` 与 Apache-2.0
版权/许可通知；没有继承上述 V1 训练参数，亦没有把21张 Unknown 当作新负例。
本段仅说明新的 refiner，矩形 global 仍是上述 V1 `ed1105dc…`，继续保留 train12/val9
Unknown 历史，不能称整条通道都已排除这段历史。

本候选固定150步、CPU2、每批1张新hard-positive+1张旧净replay，共12张新裁图与78张
排除21张 Unknown 的旧replay。新框由开发过程中的 AI 复核，不是人工 ground truth；
13.1955的两张已AI复核裁图在exp02中加入训练；同录像的后续开发帧不是独立素材，
13.7464已曝光但未用于训练或中途选择检查点。
早期层与全部BN统计冻结，仅导出最后检查点；没有中途验证前向或检查点搜索。
训练回执SHA256 `f3c185fd07faa36e793a69d0acee426fc66e54427c2fc1182fc20c82c41518ba`，
最后检查点20458159B、SHA256 `5dd5e7e67598d0a74ddb9c9298832cabed00113a992276c49624ec800684b8e5`。

FP32/opset13/full80 RAW导出20258871B、SHA256
`07b3da7404d6203e959b0d11a3943bacdf1e303f350d30cc9c6cf00d4850624e`，
输入1×3×416×416、输出1×3549×85，BGR0–255/CHW/左上114 letterbox；无内置NMS。
五组Torch/ORT数值对齐只验证导出，导出回执SHA256
`69e09bb37e3f73f19159251bc492b92ec79e5fdc0971bd8507c14b5d97e6b437`。
该权重仅供当前人员框，`phoneEvidenceEligible=false`、`accuracyValidated=false`；
不降低新生/关联门，不将6f伪装成旧E5。现有开发录像paired ROI改善不证明完整跟随、
真实浏览器吞吐或独立90%准确率。权重仅在受信节点另行安装，不进入源码或浏览器包，
运行时不下载；第三方代码许可不代替素材或员工信息授权。
