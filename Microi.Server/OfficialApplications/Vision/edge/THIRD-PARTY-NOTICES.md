# 本地视频节点的第三方组件

模型不随应用源码、NuGet或浏览器运行包分发。部署时必须保留下载来源附带的许可和通知；模型哈希见 `models.lock.json`。

| 组件/权重 | 许可依据 | 使用范围 |
|---|---|---|
| RF-DETR Large | https://github.com/roboflow/rf-detr （Apache-2.0） | 本工程锁定的Large规格；不包括其它PML规格 |
| RT-DETR / RT-DETRv2 | https://github.com/lyuwenyu/RT-DETR （Apache-2.0） | 对照候选 |
| YOLOX | https://github.com/Megvii-BaseDetection/YOLOX （Apache-2.0） | 兼容旧节点 |
| YuNet | https://github.com/opencv/opencv_zoo/blob/main/models/face_detection_yunet/LICENSE （MIT） | 人脸检测 |
| SFace | https://github.com/opencv/opencv_zoo/blob/main/models/face_recognition_sface/README.md （Apache-2.0） | 人脸特征 |
| Qwen3-VL-4B-Instruct | https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct （Apache-2.0） | 本地行为复核；实际Ollama模型另核验digest |
| ONNX Runtime | https://github.com/microsoft/onnxruntime/blob/main/LICENSE （MIT） | CPU/CUDA推理 |
| OpenCV | https://github.com/opencv/opencv/blob/4.x/LICENSE （Apache-2.0） | 图像处理 |
| Ollama | https://github.com/ollama/ollama/blob/main/LICENSE （MIT） | 模型服务 |
| MediaMTX | https://github.com/bluenviron/mediamtx/blob/main/LICENSE （MIT） | 本地媒体网关 |
| FFmpeg | https://ffmpeg.org/legal.html | 本节点使用的imageio-ffmpeg构建含GPL组件；交付相应二进制时保留其许可、对应源码获取方式及版权声明 |

CUDA/cuDNN是NVIDIA免费使用的厂商运行库，遵循其分发条款；不能将其表述为开源软件。
本方案未使用InsightFace非商用预训练权重，也不把第三方数据集的开源代码许可推断为其图片、标注或模型的商用许可。

这些许可允许所述部署路线不另购模型授权，但不代表模型在客户场景已经达到90%，也不替代客户素材和员工模板的授权。
