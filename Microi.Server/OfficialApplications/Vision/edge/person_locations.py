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
    '3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2': {
        'key': 'rf-detr-nano-coco+current-person-v1', 'size': 384,
        'family': 'rfdetr', 'accuracyValidated': False,
    },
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
        if self.spec.get('family') == 'rfdetr':
            inputs, outputs = self.session.get_inputs(), self.session.get_outputs()
            if (len(inputs)!=1 or inputs[0].type!='tensor(float)' or len(outputs)!=2
                    or [o.shape for o in outputs]!=[[1,300,4],[1,300,91]]
                    or any(o.type!='tensor(float)' for o in outputs)):
                raise ValueError('当前RF-DETR人体定位模型须为固定COCO91 FP32导出')
        if size == 1280:
            inputs, outputs = self.session.get_inputs(), self.session.get_outputs()
            if (len(inputs) != 1 or inputs[0].type != 'tensor(float)' or len(outputs) != 1
                    or outputs[0].shape != [1, 33600, 85] or outputs[0].type != 'tensor(float)'):
                raise ValueError('当前1280人体定位模型须为完整80类FP32 RAW输出')

    def __call__(self, image):
        return self.objects(image)['people']

    def objects(self, image, *, track_candidates=False):
        if self.spec.get('family') == 'rfdetr':
            return self._rfdetr_objects(image, track_candidates=track_candidates)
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
        # 低分框只提供给新 ByteTrack 的第二阶段关联，不改变旧定位接口的 .5 门。
        tasks = [('people', 0, .5), ('phones', 67, .3)]
        if track_candidates:
            result['trackCandidates'] = []
            tasks.append(('trackCandidates', 0, .1))
        for label, column, threshold in tasks:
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

    def _rfdetr_objects(self, image, *, track_candidates=False):
        size=self.spec['size']
        rgb=cv2.resize(cv2.cvtColor(image,cv2.COLOR_BGR2RGB),(size,size)).astype(np.float32)/255
        tensor=((rgb.transpose(2,0,1)-np.array([.485,.456,.406],np.float32)[:,None,None])
                /np.array([.229,.224,.225],np.float32)[:,None,None])[None].copy()
        boxes,logits=self.session.run(None,{self.session.get_inputs()[0].name:tensor})
        if (boxes.shape!=(1,300,4) or logits.shape!=(1,300,91)
                or not np.isfinite(boxes).all() or not np.isfinite(logits).all()):
            raise FaceLocationError(502,'当前RF-DETR人体定位模型输出无效')
        probabilities=1/(1+np.exp(-np.clip(logits[0],-60,60)))
        scores=probabilities.max(-1);labels=probabilities.argmax(-1)
        result={'people':[],'phones':[]}
        tasks=[('people',1,.5),('phones',77,.3)]
        if track_candidates:result['trackCandidates']=[];tasks.append(('trackCandidates',1,.1))
        for key,label,threshold in tasks:
            items=[]
            for index in np.where((labels==label)&(scores>threshold))[0]:
                cx,cy,w,h=map(float,boxes[0,index]);left=max(0.,cx-w/2);top=max(0.,cy-h/2)
                right=min(1.,cx+w/2);bottom=min(1.,cy+h/2)
                if right>left and bottom>top:
                    items.append({'box':{'x':left,'y':top,'w':right-left,'h':bottom-top},'score':float(scores[index])})
            # 有界重复框去重，低分仅供既有轨迹关联；不降低新建轨迹的 .6 门槛。
            raw=[[p['box'][k] for k in ('x','y','w','h')] for p in items]
            keep=cv2.dnn.NMSBoxes(raw,[p['score'] for p in items],threshold,.6) if items else []
            result[key]=sorted([items[int(i)] for i in np.asarray(keep).reshape(-1)],key=lambda p:-p['score'])[:30]
        return result


def box_iou(a,b):
    area=max(0.,min(a['x']+a['w'],b['x']+b['w'])-max(a['x'],b['x']))*max(0.,min(a['y']+a['h'],b['y']+b['h'])-max(a['y'],b['y']))
    return area/max(1e-9,a['w']*a['h']+b['w']*b['h']-area)


class RealtimePersonDetector:
    """Nano主检；仅新种子/既有轨迹缺强检测时补检，不按场景坐标或人数放框。"""
    algorithm='RFDETR-N384+YOLOX-S640+ByteTrack-body-face/2'

    def __init__(self, primary, fallback):
        if (primary.sha256!='3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2'
                or fallback.sha256!='c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063'):
            raise ValueError('实时补检模型组合未登记')
        self.primary,self.fallback=primary,fallback
        self.sha256=primary.sha256;self.model=primary.model+'+yolox-s-rescue-v1'

    def track_objects(self,image,previous):
        objects=self.primary.objects(image,track_candidates=True)
        candidates=objects['trackCandidates']
        def old(box,score=0):
            for prior in previous:
                if box_iou(box,prior)>=.3:return True
                # 强检测可由同一旧人体的可见局部接续；遮挡后不能要求仍有完整身高。
                overlap=max(0.,min(box['x']+box['w'],prior['x']+prior['w'])-max(box['x'],prior['x']))*max(0.,min(box['y']+box['h'],prior['y']+prior['h'])-max(box['y'],prior['y']))
                if score>=.7 and box['w']*box['h']<prior['w']*prior['h'] and overlap/max(1e-9,box['w']*box['h'])>=.5:return True
            return False
        missing=any(not any(p['score']>=.5 and box_iou(box,p['box'])>=.3 for p in candidates) for box in previous)
        new=any(p['score']>=.6 and not old(p['box']) for p in candidates)
        if not missing and not new:return objects
        backup=self.fallback.objects(image,track_candidates=True)['trackCandidates']
        # 新目标需两检测器均有原帧证据；已确认轨迹的低分关联保持原规则。
        accepted=[p for p in candidates if p['score']<.6 or old(p['box'])
                  or any(q['score']>=.3 and box_iou(p['box'],q['box'])>=.3 for q in backup)]
        for candidate in backup:
            if candidate['score']<.5:continue
            if not old(candidate['box'],candidate['score']) and not (candidate['score']>=.6 and any(p['score']>=.3 and box_iou(candidate['box'],p['box'])>=.3 for p in candidates)):continue
            overlapping=[p for p in accepted if box_iou(candidate['box'],p['box'])>=.3]
            if any(p['score']>=.5 for p in overlapping):continue
            accepted=[p for p in accepted if p not in overlapping]+[candidate]
        objects['trackCandidates']=sorted(accepted,key=lambda p:-p['score'])[:30]
        objects['people']=[p for p in objects['trackCandidates'] if p['score']>=.5]
        return objects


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
