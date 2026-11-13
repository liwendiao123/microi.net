"""仅登记录像原生帧的固定1280检测器；不改变已有640当前帧协议。"""
import hashlib
import json
import pathlib

import cv2
import numpy as np
import onnxruntime as ort

from person_locations import PersonDetector

MODEL_SHA256 = 'b043286f955262e16f5a7dbf09f35511bf0cecc9591285ee71cfa1d71a956110'
MODEL = 'yolox-s-coco-0.1.1rc0+native1280-v1'
PIPELINE = 'yolox-s-coco-native1280-v1'
DEFINITION = {'pipeline': PIPELINE, 'weights': MODEL_SHA256, 'input': 1280,
              'classes': 80, 'personThreshold': .5, 'nms': .5, 'tiles': False,
              'source': 'native-bgr24', 'displayOnly': True}
PIPELINE_HASH = hashlib.sha256(json.dumps(DEFINITION, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


class FileFrameDetector(PersonDetector):
    """复用经过回归的YOLOX预后处理，严格固定完整80类1280 FP32导出。"""
    def __init__(self, path):
        path = pathlib.Path(path)
        with path.open('rb') as source:
            self.sha256 = hashlib.file_digest(source, 'sha256').hexdigest()
        if self.sha256 != MODEL_SHA256:
            raise ValueError('原生录像检测权重SHA-256不匹配')
        self.spec = {'key': MODEL, 'size': 1280, 'decoded': False, 'accuracyValidated': False}
        self.model = MODEL
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(str(path), sess_options=options, providers=['CPUExecutionProvider'])
        inputs, outputs = self.session.get_inputs(), self.session.get_outputs()
        if (len(inputs) != 1 or inputs[0].shape != [1, 3, 1280, 1280]
                or inputs[0].type != 'tensor(float)' or len(outputs) != 1
                or outputs[0].shape != [1, 33600, 85] or outputs[0].type != 'tensor(float)'):
            raise ValueError('原生录像检测模型协议不匹配')
        # 父类预处理读取固定输入尺寸；只在完整1280导出验证通过后初始化。
        self.input_shape = (1, 3, 1280, 1280)

    def locate_native(self, image):
        if (not isinstance(image, np.ndarray) or image.dtype != np.uint8 or image.ndim != 3
                or image.shape[2] != 3 or min(image.shape[:2]) < 16
                or image.shape[0] * image.shape[1] > 8294400):
            raise ValueError('NativeFramePixelsInvalid')
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        usable = float(gray.std()) > 2 and cv2.Laplacian(gray, cv2.CV_32F).var() > 3
        # 空白/损坏画面是未知，不将缺乏有效观测解释为无人。
        return {'people': self(image) if usable else [], 'valid': bool(usable),
                'coverage': 'Full' if usable else 'Unknown'}
