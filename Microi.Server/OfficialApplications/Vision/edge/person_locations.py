"""当前画面人体定位，独立小模型/线程；不排旧视频、不替代签名历史考勤。"""
import hashlib
import pathlib

import cv2
import numpy as np
import onnxruntime as ort

from face_locations import FaceLocations, FaceLocationError, finite

PROTOCOL = 'VisionPersonLocations/1'
# 只登记已冻结来源/许可的权重；训练候选必须先留下独立评测，不接受请求指定的路径/模型。
PERSON_MODELS = {
    'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063': {
        'key': 'yolox-s-coco-0.1.1rc0+current-person-v1', 'size': 640, 'decoded': False,
        'accuracyValidated': False,
    },
    # 既有官方完整80类FP32原版导出，与原生录像通道同SHA；仅显式运维选择，不改640默认。
    'b043286f955262e16f5a7dbf09f35511bf0cecc9591285ee71cfa1d71a956110': {
        'key': 'yolox-s-coco-0.1.1rc0+current-person1280-v1', 'size': 1280, 'decoded': False,
        'accuracyValidated': False,
    },
}


class PersonDetector:
    def __init__(self, path):
        path = pathlib.Path(path)
        with path.open('rb') as weight:
            self.sha256 = hashlib.file_digest(weight, 'sha256').hexdigest()
        if self.sha256 not in PERSON_MODELS:
            raise ValueError('当前人体定位权重未登记，不能加载未验收的训练候选')
        self.spec = PERSON_MODELS[self.sha256]
        self.model = self.spec['key']
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(str(path), sess_options=options, providers=['CPUExecutionProvider'])
        size = self.spec['size']
        if self.session.get_inputs()[0].shape != [1, 3, size, size]:
            raise ValueError('当前人体定位模型输入不匹配')
        if size == 1280:
            inputs, outputs = self.session.get_inputs(), self.session.get_outputs()
            if (len(inputs) != 1 or inputs[0].type != 'tensor(float)' or len(outputs) != 1
                    or outputs[0].shape != [1, 33600, 85] or outputs[0].type != 'tensor(float)'):
                raise ValueError('当前1280人体定位模型须为完整80类FP32 RAW输出')

    def __call__(self, image):
        return self.objects(image)['people']

    def objects(self, image):
        height, width = image.shape[:2]
        size = self.spec['size']
        ratio = min(size/width, size/height)
        tensor = np.full((size, size, 3), 114, np.float32)
        resized = cv2.resize(image, (int(width*ratio), int(height*ratio)))
        tensor[:resized.shape[0], :resized.shape[1]] = resized
        output = self.session.run(None, {self.session.get_inputs()[0].name: tensor.transpose(2, 0, 1)[None]})[0][0].copy()
        if output.ndim != 2 or output.shape[1] < 6 or not np.isfinite(output).all():
            raise FaceLocationError(502, '当前人体定位模型输出无效')
        if not self.spec['decoded']:
            grids = []; strides = []
            for stride in (8, 16, 32):
                y, x = np.meshgrid(np.arange(size//stride), np.arange(size//stride), indexing='ij')
                grids.append(np.stack((x, y), axis=2).reshape(-1, 2))
                strides.extend([stride]*((size//stride)**2))
            stride = np.array(strides)[:, None]
            output[:, :2] = (output[:, :2]+np.concatenate(grids))*stride
            output[:, 2:4] = np.exp(np.clip(output[:, 2:4], -15, 15))*stride
        # 固定person阈值，不为持续出框降低分数。类别0是COCO和单类训练的person。
        result = {'people': [], 'phones': []}
        for label, column, threshold in (('people', 0, .5), ('phones', 67, .3)):
            if output.shape[1] <= column+5:continue
            scores = output[:, 4]*output[:, column+5]
            indices = np.where((scores >= threshold) & (output[:, 5:].argmax(axis=1) == column))[0]
            boxes = []
            for index in indices:
                cx, cy, bw, bh = output[index, :4]/ratio
                boxes.append([float(cx-bw/2), float(cy-bh/2), float(bw), float(bh)])
            keep = cv2.dnn.NMSBoxes(boxes, [float(scores[i]) for i in indices], threshold, .5) if boxes else []
            for selected in np.array(keep).reshape(-1):
                x, y, w, h = boxes[int(selected)]
                x1, y1 = max(0, x)/width, max(0, y)/height
                x2, y2 = min(width, x+w)/width, min(height, y+h)/height
                if x2 > x1 and y2 > y1:
                    result[label].append({'box': {'x': x1, 'y': y1, 'w': x2-x1, 'h': y2-y1}, 'score': float(scores[indices[int(selected)]])})
            result[label] = result[label][:30]
        return result


class PersonLocations(FaceLocations):
    protocol = PROTOCOL
    action = 'LocatePeople'
    max_edge = 1280

    def __init__(self, config, detect, node_version):
        super().__init__(config, detect, node_version)
        self.model = detect.model

    async def locate(self, owner, body):
        if not isinstance(body, dict) or ('behavior' in body and type(body['behavior']) is not bool):
            raise FaceLocationError(400, '当前帧行为开关无效')
        return await super().locate(owner, {key: value for key, value in body.items() if key != 'behavior'})

    def locations(self, image):
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        usable = float(gray.std()) > 2 and cv2.Laplacian(gray, cv2.CV_32F).var() > 3
        objects = self.detect.objects(image) if usable and hasattr(self.detect, 'objects') else {'people': self.detect(image) if usable else [], 'phones': []}
        result = objects['people']
        if not isinstance(result, list) or len(result) > 30:
            raise FaceLocationError(502, '当前人体定位回执无效')
        people = []
        for item in result:
            box = item.get('box') if isinstance(item, dict) else None
            if (not isinstance(box, dict) or set(box) != {'x', 'y', 'w', 'h'}
                    or not all(finite(box[k], 0, 1) for k in box)
                    or box['w'] <= 0 or box['h'] <= 0 or box['x']+box['w'] > 1.000001
                    or box['y']+box['h'] > 1.000001 or not finite(item.get('score'), .5, 1)):
                raise FaceLocationError(502, '当前人体定位回执无效')
            people.append({'box': dict(box), 'score': item['score']})
        phones = objects['phones']
        if not isinstance(phones, list) or len(phones)>30:raise FaceLocationError(502, '当前手机定位回执无效')
        for phone in phones:
            box = phone.get('box') if isinstance(phone, dict) else None
            if not isinstance(box, dict) or set(box)!={'x','y','w','h'} or not all(finite(box[k],0,1) for k in box) or box['w']<=0 or box['h']<=0 or box['x']+box['w']>1.000001 or box['y']+box['h']>1.000001 or not finite(phone.get('score'),.3,1):raise FaceLocationError(502,'当前手机定位回执无效')
        phones=[{'box':dict(phone['box']),'score':phone['score']} for phone in phones]
        return {'people': people, 'phones': phones, 'valid': bool(usable), 'quality': 'Usable' if usable else 'Unusable',
                'width': image.shape[1], 'height': image.shape[0], 'modelSha256': self.detect.sha256}
