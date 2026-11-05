# 本地视频节点的第三方组件

模型不随应用源码、NuGet或浏览器运行包分发。部署时必须保留下载来源附带的许可和通知；模型哈希见 `models.lock.json`。

| 组件/权重 | 许可依据 | 使用范围 |
|---|---|---|
| RF-DETR legacy Large 560 ONNX | [固定导出模型卡](https://huggingface.co/onnx-community/rfdetr_large-ONNX/blob/4988fbacee4aa815e43c2e0666377ab26bddf1e8/README.md)、[同期官方权重许可](https://github.com/roboflow/rf-detr/blob/855cef052661d50557cbbb867147b071f0a12498/README.md#license)（Apache-2.0） | 固定486217143字节、SHA256 `3dded29a94ddaf3835a5c982a243f8f4aec7da22d47a0c8c690ba7d7fb658d6a`；不等同新版Large704 |
| RT-DETR / RT-DETRv2 | https://github.com/lyuwenyu/RT-DETR （Apache-2.0） | 对照候选 |
| YOLOX | https://github.com/Megvii-BaseDetection/YOLOX （Apache-2.0） | 兼容旧节点 |
| YuNet | https://github.com/opencv/opencv_zoo/blob/main/models/face_detection_yunet/LICENSE （MIT） | 人脸检测 |
| SFace | https://github.com/opencv/opencv_zoo/blob/main/models/face_recognition_sface/README.md （Apache-2.0） | 人脸特征 |
| Qwen3-VL-4B-Instruct | https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct （Apache-2.0） | 本地行为复核；实际Ollama模型另核验digest |
| ONNX Runtime | https://github.com/microsoft/onnxruntime/blob/main/LICENSE （MIT） | CPU/CUDA推理 |
| OpenCV | https://github.com/opencv/opencv/blob/4.x/LICENSE （Apache-2.0） | 图像处理 |
| OpenCV contrib / KCF | https://github.com/opencv/opencv_contrib/blob/4.13.0/LICENSE （Apache-2.0；KCF文件保留BSD三条款头） | 当前原帧匿名跟踪；保留发行包许可证，不使用额外训练权重；仅安装contrib-headless，不与另一cv2包双装 |
| Ollama | https://github.com/ollama/ollama/blob/main/LICENSE （MIT） | 模型服务 |
| MediaMTX | https://github.com/bluenviron/mediamtx/blob/main/LICENSE （MIT） | 本地媒体网关 |
| FFmpeg | https://ffmpeg.org/legal.html | 本节点使用的imageio-ffmpeg构建含GPL组件；交付相应二进制时保留其许可、对应源码获取方式及版权声明 |

CUDA/cuDNN是NVIDIA免费使用的厂商运行库，遵循其分发条款；不能将其表述为开源软件。
该ONNX仓库于2025年3月创建，固定revision模型卡声明Apache-2.0；同期官方配置的Large为DINOv2 base骨干、560输入，README记载Large128M。模型卡没有提供原始PyTorch文件SHA和导出脚本，因此不声称已逐tensor验证原始检查点身份。`tile-small-v2`是小目标分块算法名，不代表Small规格。当前官方Nano/Small/Medium/Large检测模型均声明Apache-2.0，许可不只限Large；训练图片及标注权利仍须另核。
本方案未使用InsightFace非商用预训练权重，也不把第三方数据集的开源代码许可推断为其图片、标注或模型的商用许可。

这些许可允许所述部署路线不另购模型授权，但不代表模型在客户场景已经达到90%，也不替代客户素材和员工模板的授权。
