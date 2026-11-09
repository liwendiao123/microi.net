"""当前画面人体定位，独立小模型/线程；不排旧视频、不替代签名历史考勤。"""
import hashlib
import math
import pathlib
import threading

import cv2
import numpy as np
import onnxruntime as ort

from face_locations import FaceLocations, FaceLocationError, finite
from current_phone_roi import CurrentDetectorBusy, S640_SHA256

PROTOCOL = 'VisionPersonLocations/1'
# 只登记已冻结来源/许可的权重；训练候选必须先留下独立评测，不接受请求指定的路径/模型。
PERSON_MODELS = {
    # Official checkpoint restart:150 fixed development steps; current person evidence only.
    '07b3da7404d6203e959b0d11a3943bacdf1e303f350d30cc9c6cf00d4850624e': {
        'key':'yolox-tiny-hardpositive150-official-restart-exp02-candidate', 'size':416, 'decoded':False,
        'bytes':20258871, 'rawShape':[1,3549,85],
        'accuracyValidated':False, 'phoneEvidenceEligible':False,
    },
    'ed1105dc8259c93c5c8358f83fa68f0ff8b661b301fea7ff9195535504504d77': {
        'key':'yolox-tiny-domain80-fov-v1-1088x640-candidate', 'inputShape':[1,3,640,1088], 'decoded':False,
        'bytes':20258871, 'rawShape':[1,14280,85],
        'accuracyValidated':False, 'phoneEvidenceEligible':False,
    },
    '1f86e97430daf8c6f6c3ef7af48b4bcc28bbe897b0e4dab3045ae6b6d7c12159': {
        'key':'yolox-tiny-domain80-fov-v1-832-candidate', 'size':832, 'decoded':False,
        'bytes':20258871, 'rawShape':[1,14196,85],
        'accuracyValidated':False, 'phoneEvidenceEligible':False,
    },
    # Frozen FOV v1 remains Candidate; retain its prior 21-Unknown negative history.
    'e5accedc4af35336e992b9383bff6d2ce65ac8ba810824319c7163a5874225d1': {
        'key':'yolox-tiny-domain80-fov-v1-candidate', 'size':416, 'decoded':False,
        'bytes':20258871, 'rawShape':[1,3549,85],
        'accuracyValidated':False, 'phoneEvidenceEligible':False,
    },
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
    def __init__(self, path, *, allow_spinning=True):
        self._native_slot = None
        if type(allow_spinning) is not bool:raise ValueError('Invalid explicit runtime spinning policy')
        path = pathlib.Path(path)
        with path.open('rb') as weight:
            self.sha256 = hashlib.file_digest(weight, 'sha256').hexdigest()
        if self.sha256 not in PERSON_MODELS:
            raise ValueError('当前人体定位权重未登记，不能加载未验收的训练候选')
        self.spec = PERSON_MODELS[self.sha256]
        self.model = self.spec['key']
        if 'bytes' in self.spec and path.stat().st_size != self.spec['bytes']:
            raise ValueError('Registered FOV model byte size mismatch')
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        if not allow_spinning:
            options.add_session_config_entry('session.intra_op.allow_spinning','0')
            options.add_session_config_entry('session.inter_op.allow_spinning','0')
        self.session = ort.InferenceSession(str(path), sess_options=options, providers=['CPUExecutionProvider'])
        size = self.spec.get('size')
        # Dimensions are an immutable choice of the registered SHA, never a request option.
        input_shape = self.spec.get('inputShape', [1, 3, size, size])
        if (not isinstance(input_shape, (tuple, list)) or len(input_shape)!=4 or list(input_shape[:2])!=[1,3]
                or any(type(value) is not int or value<=0 for value in input_shape)):
            raise ValueError('Registered person model input shape invalid')
        self.input_shape = tuple(input_shape)
        if self.spec.get('rawShape') and len(self.session.get_inputs())!=1:
            raise ValueError('FOV model must have exactly one FP32 input')
        if self.session.get_inputs()[0].shape != list(self.input_shape):
            raise ValueError('当前人体定位模型输入不匹配')
        if self.spec.get('family') == 'rfdetr':
            inputs, outputs = self.session.get_inputs(), self.session.get_outputs()
            if (len(inputs)!=1 or inputs[0].type!='tensor(float)' or len(outputs)!=2
                    or [o.shape for o in outputs]!=[[1,300,4],[1,300,91]]
                    or any(o.type!='tensor(float)' for o in outputs)):
                raise ValueError('当前RF-DETR人体定位模型须为固定COCO91 FP32导出')
        if self.spec.get('rawShape'):
            inputs, outputs = self.session.get_inputs(), self.session.get_outputs()
            if (len(inputs)!=1 or inputs[0].type!='tensor(float)' or len(outputs)!=1
                    or outputs[0].shape!=self.spec['rawShape'] or outputs[0].type!='tensor(float)'):
                raise ValueError('FOV model must match its registered full80 FP32 RAW shape')
        if size == 1280:
            inputs, outputs = self.session.get_inputs(), self.session.get_outputs()
            if (len(inputs) != 1 or inputs[0].type != 'tensor(float)' or len(outputs) != 1
                    or outputs[0].shape != [1, 33600, 85] or outputs[0].type != 'tensor(float)'):
                raise ValueError('当前1280人体定位模型须为完整80类FP32 RAW输出')

    def __call__(self, image):
        return self.objects(image)['people']

    def enable_single_flight(self):
        """Startup-only HP07 opt-in, on the same instance shared by all current-S lanes.

        Model/session/spec stay on this object, including session observation setters.
        Legacy profiles do not call this method and keep their existing execution policy.
        """
        if self.sha256 != S640_SHA256:
            raise ValueError('Shared native admission requires the registered independent S640')
        if getattr(self,'_native_slot',None) is None:
            self._native_slot = threading.Lock()

    def objects(self, image, *, track_candidates=False):
        slot = getattr(self,'_native_slot',None)
        if slot is None:
            return self._objects(image, track_candidates=track_candidates)
        if not slot.acquire(blocking=False):
            raise CurrentDetectorBusy('CurrentDetectorBusy')
        try:
            return self._objects(image, track_candidates=track_candidates)
        finally:
            slot.release()

    def _objects(self, image, *, track_candidates=False):
        if self.spec.get('family') == 'rfdetr':
            return self._rfdetr_objects(image, track_candidates=track_candidates)
        height, width = image.shape[:2]
        input_h, input_w = self.input_shape[2:]
        ratio = min(input_w/width, input_h/height)
        tensor = np.full((input_h, input_w, 3), 114, np.float32)
        resized = cv2.resize(image, (int(width*ratio), int(height*ratio)))
        tensor[:resized.shape[0], :resized.shape[1]] = resized
        raw = self.session.run(None, {self.session.get_inputs()[0].name: tensor.transpose(2, 0, 1)[None]})
        if self.spec.get('rawShape') and (len(raw)!=1 or list(raw[0].shape)!=self.spec['rawShape']
                or raw[0].dtype!=np.float32):
            raise FaceLocationError(502, 'FOV runtime must return its registered full80 FP32 RAW shape')
        output = raw[0][0].copy()
        if output.ndim != 2 or output.shape[1] < 6 or not np.isfinite(output).all():
            raise FaceLocationError(502, '当前人体定位模型输出无效')
        if not self.spec['decoded']:
            grids = []; strides = []
            for stride in (8, 16, 32):
                y, x = np.meshgrid(np.arange(input_h//stride), np.arange(input_w//stride), indexing='ij')
                grids.append(np.stack((x, y), axis=2).reshape(-1, 2))
                strides.extend([stride]*((input_h//stride)*(input_w//stride)))
            stride = np.array(strides)[:, None]
            output[:, :2] = (output[:, :2]+np.concatenate(grids))*stride
            output[:, 2:4] = np.exp(np.clip(output[:, 2:4], -15, 15))*stride
        # 固定person阈值，不为持续出框降低分数。类别0是COCO和单类训练的person。
        result = {'people': [], 'phones': []}
        # 低分框只提供给新 ByteTrack 的第二阶段关联，不改变旧定位接口的 .5 门。
        tasks = [('people', 0, .5)]
        if self.spec.get('phoneEvidenceEligible', True):tasks.append(('phones', 67, .3))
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


def validate_body_y_scale(value):
    if type(value) not in (int,float) or value not in (1.,1.5):
        raise ValueError('Unregistered body association Y scale')
    return float(value)


def decode_body_box(tlwh,width,height,*,y_scale=1.,clip=True):
    """Invert only the association search geometry; never synthesize a detection."""
    scale=validate_body_y_scale(y_scale)
    values=np.asarray(tlwh,dtype=float).reshape(4)
    if width<=0 or height<=0:raise ValueError('Invalid body dimensions')
    if not np.isfinite(values).all() or values[2]<=0 or values[3]<=0:return None
    x,y,w,h=map(float,values);x+=w*.25;w*=.5
    y+=h*(1-1/scale)/2;h/=scale
    left,top,right,bottom=x/width,y/height,(x+w)/width,(y+h)/height
    if clip:left,top,right,bottom=max(0.,left),max(0.,top),min(1.,right),min(1.,bottom)
    if right<=left or bottom<=top:return None
    return {'x':float(left),'y':float(top),'w':float(right-left),'h':float(bottom-top)}


def body_search_iou(a,b,*,vertical_scale=1.):
    # 与RealtimeFrames._rows的人体关联搜索一致：只扩横向搜索窗，不能将扩窗输出。
    # 否则远人移动约半个身宽后，维护预过滤会先丢掉ByteTrack本可接续的本帧真框。
    scale=validate_body_y_scale(vertical_scale)
    def search(box):return {**box,'x':box['x']-box['w']*.5,'w':box['w']*2,
                            'y':box['y']-box['h']*(scale-1)/2,'h':box['h']*scale}
    return box_iou(search(a),search(b))


def adequate_body_detection(prior,row,*,vertical_scale=1.):
    box=row['box']
    # 低分关联不能以省CPU为由把完整身体退化为头/腿小框；明显缩水必须重看当前ROI。
    return (row['score']>=.1 and body_search_iou(prior,box,vertical_scale=vertical_scale)>=.3
            and box['h']>=prior['h']*.7 and box['w']>=prior['w']*.5
            and (not touches_frame_edge(prior) or row['score']>=.5))


def body_associations(previous,rows,*,vertical_scale=1.):
    # 维护的省略条件也必须一对一，不能让横向扩窗中同一个弱框同时遮住两个旧人。
    scale=validate_body_y_scale(vertical_scale)
    pairs=sorted((body_search_iou(prior,row['box'],vertical_scale=scale),row['score'],prior_index,row_index)
                 for prior_index,prior in enumerate(previous[:30]) for row_index,row in enumerate(rows)
                 if adequate_body_detection(prior,row,vertical_scale=scale))
    used_priors,used_rows=set(),set()
    for _,_,prior_index,row_index in reversed(pairs):
        if prior_index in used_priors or row_index in used_rows:continue
        used_priors.add(prior_index);used_rows.add(row_index)
    return used_priors,used_rows


def discovery_regions(width, height):
    """按输入长宽生成全覆盖扫描；不存场景坐标、预设人数或前一帧像素。"""
    if min(width,height)<16:raise ValueError('空间发现输入过小')
    tw,th=max(16,round(width*.6)),max(16,round(height*.6))
    # Nano为方形直接缩放，必须同时裁两轴才能放大远处身体；YOLOX条带虽然省时，
    # 在真实远人上没有足够召回，因此不能让它担任唯一发现入口。
    regions=[(x,y,tw,th) for y in (0,height-th) for x in (0,width-tw)]
    return list(dict.fromkeys(regions))


def discovery_plan(width,height):
    tw,th=max(16,round(width*.4)),max(16,round(height*.4))
    small=list(dict.fromkeys((x,y,tw,th) for y in (0,height-th) for x in (0,width-tw)))
    # 小角块加常量灰边，让原画边缘可见的半身不因框中心落到图外而永远漏掉。
    # 灰边只参与推理上下文，结果必须裁回实际原图；不反射、复制或生成身体像素。
    return [(region,.25) for region in small]+[(region,0) for region in discovery_regions(width,height)]


def edge_discovery_view(rows,width,height):
    # 本次全图弱框只调整一次空间扫描的先后，不是人体证据或降低新建轨迹阈值。
    # 真正贴原图边缘且有身形大小的提议可优先选既有40%灰边视图；中间区域照常轮转。
    views=discovery_plan(width,height)[:4]
    for row in sorted(rows,key=lambda candidate:-candidate['score']):
        box=row['box'];aspect=box['w']*width/max(1e-9,box['h']*height)
        if not (.1<=row['score']<.5 and box['h']>=.12 and box['w']>=.015
                and .2<=aspect<=1 and touches_frame_edge(box)):continue
        for region,padding in views:
            x,y,w,h=region
            if (x<=box['x']*width and y<=box['y']*height
                    and x+w>=(box['x']+box['w'])*width and y+h>=(box['y']+box['h'])*height):
                return region,padding
    return None


def remap_objects(objects, region, width, height):
    """把同一原帧裁剪的实际检测映回原坐标；输出不包含裁剪图或模型内部值。"""
    x,y,w,h=region;result={key:[] for key in ('people','phones','trackCandidates')}
    for key in result:
        for row in objects.get(key,[]):
            box=row['box']
            left=max(0.,min(1.,(x+box['x']*w)/width));top=max(0.,min(1.,(y+box['y']*h)/height))
            right=max(left,min(1.,(x+(box['x']+box['w'])*w)/width))
            bottom=max(top,min(1.,(y+(box['y']+box['h'])*h)/height))
            if right>left and bottom>top:
                result[key].append({'box':{'x':left,'y':top,'w':right-left,'h':bottom-top},'score':row['score']})
    return result


def confirmation_region(box, width, height):
    """候选周围保留上下文；只裁当前图，不将检测框放大后当成人体输出。"""
    edge=min(min(width,height),max(192,math.ceil(max(box['w']*width,box['h']*height)*2.2)))
    cx=(box['x']+box['w']/2)*width;cy=(box['y']+box['h']/2)*height
    return (max(0,min(width-edge,round(cx-edge/2))),max(0,min(height-edge,round(cy-edge/2))),edge,edge)


def touches_frame_edge(box):
    return box['x']<=.01 or box['y']<=.01 or box['x']+box['w']>=.99 or box['y']+box['h']>=.99


def maintenance_region(box,width,height):
    if not touches_frame_edge(box):
        if box['w']*width<48 or box['h']*height<96:
            # 小目标沿用完整包住本帧预测位置的通用发现视图，保持像素尺度与上下文，
            # 不让两个远人的192方框随Kalman细微抖动而分别漂移/重复执行网络。
            mx=max(4,box['w']*width*.25);my=max(4,box['h']*height*.2)
            left=box['x']*width-mx;top=box['y']*height-my
            right=(box['x']+box['w'])*width+mx;bottom=(box['y']+box['h'])*height+my
            options=[region for region,_ in discovery_plan(width,height)
                     if region[0]<=left and region[1]<=top and region[0]+region[2]>=right and region[1]+region[3]>=bottom]
            if options:return min(options,key=lambda region:region[2]*region[3])
        return confirmation_region(box,width,height)
    # 画面外的身体中心不可见，贴得过紧的方形ROI会再次漏掉半身；保留通用边界上下文。
    w=min(width,max(round(width*.4),math.ceil(box['w']*width*1.4)))
    h=min(height,max(round(height*.4),math.ceil(box['h']*height*1.4)))
    cx=(box['x']+box['w']/2)*width;cy=(box['y']+box['h']/2)*height
    return max(0,min(width-w,round(cx-w/2))),max(0,min(height-h,round(cy-h/2))),w,h


def maintenance_padding(region,width,height):
    for fixed,padding in discovery_plan(width,height):
        if fixed==region:return padding
    x,y,w,h=region
    return .25 if x==0 or y==0 or x+w==width or y+h==height else 0


def regional_objects(detector,image,region,padding=0):
    height,width=image.shape[:2];x,y,w,h=region;crop=image[y:y+h,x:x+w]
    pad=round(max(w,h)*padding)
    if not pad:return remap_objects(detector.objects(crop,track_candidates=True),region,width,height)
    padded=cv2.copyMakeBorder(crop,pad,pad,pad,pad,cv2.BORDER_CONSTANT,value=(114,114,114))
    located=detector.objects(padded,track_candidates=True);result={key:[] for key in ('people','phones','trackCandidates')}
    for key in result:
        for row in located.get(key,[]):
            box=row['box'];bw=box['w']*padded.shape[1];bh=box['h']*padded.shape[0]
            left=box['x']*padded.shape[1]-pad;top=box['y']*padded.shape[0]-pad
            l,t=max(0,left),max(0,top);r,b=min(w,left+bw),min(h,top+bh)
            # 至少20%检测面积必须位于真实原图，拒绝只有一点交集的灰区幻觉。
            if r<=l or b<=t or (r-l)*(b-t)/max(1e-9,bw*bh)<.2:continue
            result[key].append({'box':{'x':(x+l)/width,'y':(y+t)/height,'w':(r-l)/width,'h':(b-t)/height},'score':row['score']})
    return result


def grouped_confirmation_regions(boxes,width,height):
    groups=list(dict.fromkeys(maintenance_region(box,width,height) for box in boxes[:30]))
    fixed={region for region,_ in discovery_plan(width,height)}
    def union(a,b):
        left,top=min(a[0],b[0]),min(a[1],b[1]);right,bottom=max(a[0]+a[2],b[0]+b[2]),max(a[1]+a[3],b[1]+b[3])
        return (left,top,right-left,bottom-top)
    while len(groups)>1:
        pairs=[]
        for i,a in enumerate(groups):
            for j,b in enumerate(groups[i+1:],i+1):
                # 两个固定视图不能因相邻而拼成低分辨率大长条；同区已在上面去重。
                if len(groups)<=4 and (a in fixed or b in fixed):continue
                merged=union(a,b);extra=merged[2]*merged[3]/max(a[2]*a[3],b[2]*b[3])
                overlap=max(0,min(a[0]+a[2],b[0]+b[2])-max(a[0],b[0]))*max(0,min(a[1]+a[3],b[1]+b[3])-max(a[1],b[1]))
                if (extra<=1.8 and overlap/max(1,min(a[2]*a[3],b[2]*b[3]))>=.25) or len(groups)>4:pairs.append((extra,i,j,merged))
        if not pairs:break
        _,i,j,merged=min(pairs);groups[i]=merged;groups.pop(j)
    # 拥挤画面最多四个复检区域；超量先合并最近区域，不静默删除某个人的输入。
    return groups


def merge_current_detections(rows, *, preserve_first=False):
    """当前图跨裁剪去重。全帧强人体优先保留完整身框，不能被裁剪半身替换。"""
    result=[]
    source=rows if preserve_first else sorted(rows,key=lambda row:-row['score'])
    for row in source:
        box=row['box'];duplicate=False
        for kept_index,kept in enumerate(result):
            other=kept['box']
            overlap=max(0.,min(box['x']+box['w'],other['x']+other['w'])-max(box['x'],other['x']))*max(0.,min(box['y']+box['h'],other['y']+other['h'])-max(box['y'],other['y']))
            contained=overlap/max(1e-9,min(box['w']*box['h'],other['w']*other['h']))
            centers_close=(abs(box['x']+box['w']/2-other['x']-other['w']/2)<=max(box['w'],other['w'])*.5
                           and abs(box['y']+box['h']/2-other['y']-other['h']/2)<=max(box['h'],other['h'])*.5)
            if box_iou(box,other)>=.45 or contained>=.85 and centers_close:
                # 同一人腿/头的小框有时比全身分数高；全包含且已有真实完整定位时优先
                # 保留该次完整框，不能让.76腿框压住.71全身或把一个人算成两个人。
                if contained>=.85 and box['w']*box['h']>=other['w']*other['h']*1.8 and row['score']>=.5:
                    result[kept_index]={'box':dict(box),'score':row['score']}
                # 未到新轨迹门槛的全帧弱候选不能压住独立确认后的本次强检测。
                elif preserve_first and kept['score']<.6 and row['score']>kept['score']:
                    result[kept_index]={'box':dict(box),'score':row['score']}
                duplicate=True;break
        if not duplicate:result.append({'box':dict(box),'score':row['score']})
        if len(result)>=30:break
    return result


class RealtimePersonDetector:
    """Nano全图与YOLOX有界空间发现；每次输出均有本次原帧检测证据。"""
    algorithm='RFDETR-N384-Tiled+YOLOX-S640+ByteTrack-body-face/3'
    supports_discovery=True

    def __init__(self, primary, fallback,spatial_baseline='nano'):
        if (primary.sha256!='3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2'
                or fallback.sha256!='c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063'):
            raise ValueError('实时补检模型组合未登记')
        if spatial_baseline not in ('nano','yolox'):raise ValueError('实时主检策略未登记')
        self.primary,self.fallback=primary,fallback
        self.spatial_baseline=spatial_baseline
        self.sha256=primary.sha256;self.model=primary.model+('+nano-context-v3+yolox-s-base-v2' if spatial_baseline=='yolox' else '+nano-context-v2+yolox-s-rescue-v1')

    def _global_objects(self,image,previous,*,spatial=False):
        objects=self.primary.objects(image,track_candidates=True)
        candidates=objects['trackCandidates']
        def old(box,score=0):
            for prior in previous:
                if box_iou(box,prior)>=.3:return True
                # 强检测可由同一旧人体的可见局部接续；遮挡后不能要求仍有完整身高。
                overlap=max(0.,min(box['x']+box['w'],prior['x']+prior['w'])-max(box['x'],prior['x']))*max(0.,min(box['y']+box['h'],prior['y']+prior['h'])-max(box['y'],prior['y']))
                if score>=.7 and box['w']*box['h']<prior['w']*prior['h'] and overlap/max(1e-9,box['w']*box['h'])>=.5:return True
            return False
        # 空间通道用放大的当帧条带复检漏掉的旧目标，避免再重复跑无收益的全图缩小补检。
        missing=not spatial and any(not any(p['score']>=.5 and box_iou(box,p['box'])>=.3 for p in candidates) for box in previous)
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

    def track_objects(self,image,previous,discovery_index=None):
        # 兼容旧内部调用；实时服务必须传当前会话自己的游标，不能让多会话共享轮转相位。
        if discovery_index is None:return self._global_objects(image,previous)
        if type(discovery_index) is not int or discovery_index<0:raise ValueError('空间发现游标无效')
        height,width=image.shape[:2];plan=discovery_plan(width,height)
        region_cache={}
        def locate_region(detector,region,padding=0):
            # 同帧同模型同区域的维护、发现、复核可复用；不跨帧缓存检测或私有像素。
            key=(id(detector),tuple(region),padding)
            if key not in region_cache:region_cache[key]=regional_objects(detector,image,region,padding)
            return {label:list(rows) for label,rows in region_cache[key].items()}
        global_proposals=[]
        if self.spatial_baseline=='yolox':
            # 两CPU下近人先用较快YOLOX全图；Nano只承担空间发现和必要的当前ROI。
            objects=dict(self.fallback.objects(image,track_candidates=True))
            original=objects['trackCandidates'];trusted=[row for row in original if row['score']>=.7]
            def covered(row):
                box=row['box'];cx=box['x']+box['w']/2;cy=box['y']+box['h']/2
                return any(prior['x']-prior['w']*.5<=cx<=prior['x']+prior['w']*1.5
                           and prior['y']-prior['h']*.2<=cy<=prior['y']+prior['h']*1.2
                           for prior in previous+[p['box'] for p in trusted])
            _,known_rows=body_associations(previous,original)
            mid=[row for index,row in enumerate(original) if .5<=row['score']<.7 and index not in known_rows]
            # 中分新框需要Nano原帧ROI定位，不直接把腿/器械的高一点物体分数新建成人。
            global_proposals=[row for row in mid if not covered(row)]
            objects['trackCandidates']=[row for row in original if row not in mid]
        else:objects=dict(self._global_objects(image,previous,spatial=True))
        full=objects['trackCandidates'];accepted=[row for row in full if row['score']>=.5]
        weak=[row for row in full if row['score']<.5];phones=list(objects['phones'])
        known_priors,_=body_associations(previous,full)
        missing=[prior for index,prior in enumerate(previous[:30]) if index not in known_priors]
        # 已有轨迹可按ByteTrack第二阶段使用本次真实弱检测；它不能新建人。
        # 只在没有几何足够的当前匹配时补ROI，正常弱框不重复浪费200ms。
        def truncated(row):
            return any(body_search_iou(prior,row['box'])>=.3 and not adequate_body_detection(prior,row) for prior in missing)
        accepted=[row for row in accepted if not truncated(row)]
        weak=[row for row in weak if not truncated(row)]
        # 旧轨迹只决定在哪里重新看本次图。复检没返回真检测便立即消失，不能复制旧框。
        for region in grouped_confirmation_regions(missing,width,height):
            padding=maintenance_padding(region,width,height)
            located=locate_region(self.primary,region,padding)
            phones.extend(located['phones'])
            for row in located['trackCandidates']:
                if any(body_search_iou(row['box'],prior)>=.3 for prior in missing):
                    (accepted if row['score']>=.5 else weak).append(row)
                elif row['score']>=.5 and any(adequate_body_detection(prior,row) for prior in previous):
                    # 同一次ROI也可能把旁边已知人的整身看清：免费采用本帧更完整的真框，
                    # 但不让ROI边缘截出的高分半身盖掉原全局框，也不凭此新建陌生人。
                    accepted.append(row)
        novel=list(global_proposals)
        scan_region,scan_padding=plan[discovery_index%len(plan)]
        if self.spatial_baseline=='yolox' and discovery_index%len(plan)==0:
            # 只借每轮第0槽给本帧边缘弱提议；其余7槽保留，持续假弱框不能霸占所有扫描。
            priority=edge_discovery_view(original,width,height)
            if priority is not None:scan_region,scan_padding=priority
        discovered=locate_region(self.primary,scan_region,scan_padding);phones.extend(discovered['phones'])
        for row in discovered['trackCandidates']:
            if any(known['score']>=.6 and box_iou(row['box'],known['box'])>=.3 for known in accepted):continue
            if any(body_search_iou(row['box'],prior)>=.3 for prior in previous):
                (accepted if row['score']>=.5 else weak).append(row)
            elif row['score']>=.3:novel.append(row)
        # 低分只触发复看，不降低ByteTrack新轨迹.6门槛。两个同原帧上下文均定位
        # 一致且至少一侧达到.6才接纳；一次ROI可确认里面多个真实候选，每帧最多一次。
        reviewed_count=0;border_done=False;yolo_done=False
        # 优先全图YOLOX提出的中分新人体；空间背景候选不能反复挤占近人首次确认预算。
        for row in merge_current_detections(novel,preserve_first=True):
            if any(known['score']>=.6 and box_iou(row['box'],known['box'])>=.3 for known in accepted):continue
            if reviewed_count>=1:break
            region=confirmation_region(row['box'],width,height);x,y,w,h=region
            padding=.25 if x==0 or y==0 or x+w==width or y+h==height else 0
            reviewed=locate_region(self.primary,region,padding);reviewed_count+=1;phones.extend(reviewed['phones'])
            # Nano上下文只有弱person时，最多再用一次独立YOLOX ROI定位。已有近人
            # 在该ROI内的强框不能掩盖旁边尚未确认的焊工等姿态；纯空ROI不额外复核。
            new_strong=any(p['score']>=.6 and not any(known['score']>=.6 and box_iou(p['box'],known['box'])>=.3 for known in accepted)
                           for p in reviewed['trackCandidates'])
            yolo_proposal=any(box_iou(row['box'],proposal['box'])>=.3 for proposal in global_proposals)
            if yolo_proposal and not new_strong and reviewed['trackCandidates'] and not yolo_done:
                other=locate_region(self.fallback,region,padding);yolo_done=True
                phones.extend(other['phones']);reviewed['trackCandidates'].extend(other['trackCandidates'])
            # 新边界半身仍要第二种当前上下文定位；只对真正触原图边缘的候选允许
            # 无灰边同源块复核，不能让内部橙衣/风扇绕过紧ROI的反例拒绝。
            edge_unconfirmed=[p for p in novel if p in discovered['trackCandidates'] and p['score']>=.6
                              and touches_frame_edge(p['box'])
                              and not any(q['score']>=.3 and box_iou(p['box'],q['box'])>=.3 for q in reviewed['trackCandidates'])]
            if edge_unconfirmed and scan_padding and not border_done:
                border=locate_region(self.primary,scan_region,0);border_done=True
                phones.extend(border['phones']);reviewed['trackCandidates'].extend(border['trackCandidates'])
            for candidate in novel:
                matches=[p for p in reviewed['trackCandidates'] if p['score']>=.3
                         and box_iou(candidate['box'],p['box'])>=.3 and max(candidate['score'],p['score'])>=.6]
                if matches:
                    best=max(matches,key=lambda p:p['score'])
                    accepted.append(best if best['score']>candidate['score'] else candidate)
            # ROI本身的强检测是当前真实定位，不要求与粗提议框有高IoU；例如粗框只
            # 指到焊工手部，精检可返回完整身体。后续全图去重防止同人多框。
            accepted.extend(p for p in reviewed['trackCandidates'] if p['score']>=.6)
        objects['trackCandidates']=merge_current_detections(accepted+weak,preserve_first=True)
        objects['people']=[row for row in objects['trackCandidates'] if row['score']>=.5]
        objects['phones']=merge_current_detections(phones)
        objects['nextDiscoveryIndex']=(discovery_index+1)%len(plan)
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
