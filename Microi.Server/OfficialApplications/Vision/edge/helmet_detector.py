"""固定CPU安全帽候选模型；仅原生头部候选，不推导正式违章、身份或手机行为。"""
import hashlib
import json
import math
import pathlib

import numpy as np
import onnxruntime as ort

MODEL_SHA256 = 'ff2a83c668d520ca0fbd4d7cb420cfdfaf42f8fc8e6e4a33efd0146754f5d4f6'
MODEL_BYTES = 65303296
KERNEL_PROFILE = 'damoyolo-safetyhelmet-native-fp32-ms-013e3f4-v1'
PROFILE = 'damoyolo-safetyhelmet-person-head-roi-v1'
PROTOCOL = 'VisionHelmetCandidates/1'
ROI_POLICY = {'maximumRois': 6, 'maximumRoiPaddedPixels': 262144, 'maximumTotalPaddedPixels': 524288,
              'minimumBodyWidth': 48, 'minimumBodyHeight': 128, 'bodyTopFraction': .4,
              'bodyPaddingX': .1, 'bodyPaddingTop': .05, 'bodyPaddingBottom': .05,
              'minimumFaceEdge': 24, 'facePaddingX': .5, 'facePaddingTop': .9, 'facePaddingBottom': .1,
              'originStride': 32, 'headBoundaryMarginPixels': 2, 'resize': False,
              'faceOnlyPersonAssociation': False, 'coverageSelection': 'signed-sequence-stable-rotation-v1'}
DEFINITION = {'profile': PROFILE, 'weights': MODEL_SHA256, 'input': 'native-RGB-float32-0..255-pad32',
              'maxEdge': 1920, 'maxPaddedPixels': 2097152, 'classes': ['Helmet', 'NoHelmet'],
              'scoreStrictGreater': .6, 'classNmsIou': .7, 'maxRawDetections': 500,
              'roiPolicy': ROI_POLICY, 'displayOnly': True, 'accuracyValidated': False}
PIPELINE_HASH = hashlib.sha256(json.dumps(DEFINITION, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def prepare(image):
    if (not isinstance(image, np.ndarray) or image.dtype != np.uint8 or image.ndim != 3
            or image.shape[2] != 3 or min(image.shape[:2]) < 16):
        raise ValueError('HelmetFrameInvalid')
    height, width = image.shape[:2]
    ph, pw = (height + 31) // 32 * 32, (width + 31) // 32 * 32
    if max(ph, pw) > 1920 or ph * pw > 2097152:
        # 4K只使PPE未知；不能偷偷缩图改变已冻结的原生预处理。
        raise ValueError('HelmetFrameTooLarge')
    tensor = np.zeros((1, 3, ph, pw), np.float32)
    tensor[0, :, :height, :width] = image[:, :, ::-1].transpose(2, 0, 1)
    return tensor


def postprocess(scores, boxes, padded_shape):
    ph, pw = padded_shape
    anchors = sum((ph // step) * (pw // step) for step in (8, 16, 32))
    if (not isinstance(scores, np.ndarray) or not isinstance(boxes, np.ndarray)
            or scores.dtype != np.float32 or boxes.dtype != np.float32
            or scores.shape != (1, anchors, 2) or boxes.shape != (1, anchors, 4)
            or not np.isfinite(scores).all() or not np.isfinite(boxes).all()
            or np.any(scores < 0) or np.any(scores > 1)):
        raise ValueError('HelmetModelOutputInvalid')
    # 逐类展开而非argmax，复用17图冻结实现；相冲突类别留给关联层判未知。
    anchor, labels = np.where(scores[0] > np.float32(.6))
    bb, ss = boxes[0, anchor], scores[0, anchor, labels]
    keep = _class_nms(bb, ss, labels)
    return [{'label': int(labels[i]), 'score': float(ss[i]), 'rawBox': [float(v) for v in bb[i]]} for i in keep]


def _class_nms(bb, ss, labels):
    keep = []
    for label in (0, 1):
        ids = np.where(labels == label)[0]
        order = ids[np.argsort(-ss[ids], kind='stable')]
        while len(order):
            chosen = int(order[0]); keep.append(chosen)
            if len(order) == 1:
                break
            other = order[1:]
            left, right = np.maximum(bb[chosen, :2], bb[other, :2]), np.minimum(bb[chosen, 2:], bb[other, 2:])
            intersection = np.maximum(0, right-left).prod(axis=1)
            area = np.maximum(0, bb[chosen, 2:]-bb[chosen, :2]).prod()
            others = np.maximum(0, bb[other, 2:]-bb[other, :2]).prod(axis=1)
            iou = intersection / np.maximum(area+others-intersection, np.float32(1e-9))
            order = other[iou <= np.float32(.7)]
    keep = sorted(keep, key=lambda i: -float(ss[i]))[:500]
    return keep


def person_head_rois(shape, people, faces, *, sequence=1):
    """只按可信检测框作一次固定几何选区；不看模型结果/标注选区，也不resize凑预算。"""
    height, width = shape[:2]
    rois, exclusions = [], {}
    def append(kind, index, bounds):
        x1, y1, x2, y2 = bounds
        x1, y1 = max(0, math.floor(x1/32)*32), max(0, math.floor(y1/32)*32)
        x2, y2 = min(width, math.ceil(x2/32)*32), min(height, math.ceil(y2/32)*32)
        pw, ph = (x2-x1+31)//32*32, (y2-y1+31)//32*32
        if min(x2-x1, y2-y1) < 16 or pw*ph > ROI_POLICY['maximumRoiPaddedPixels'] or max(pw,ph)>1920:
            if kind == 'person': exclusions[index] = 'HeadRoiTooLarge'
            return
        rois.append({'kind':kind, 'index':index, 'xyxy':[x1,y1,x2,y2], 'paddedShapeHW':[ph,pw], 'paddedPixels':pw*ph})
    for index, item in enumerate(people):
        b=item['box'];x,y,bw,bh=b['x']*width,b['y']*height,b['w']*width,b['h']*height
        if bw < ROI_POLICY['minimumBodyWidth'] or bh < ROI_POLICY['minimumBodyHeight']:
            exclusions[index]='PersonTooSmall';continue
        append('person',index,(x-.1*bw,y-.05*bh,x+1.1*bw,y+.45*bh))
    for index, item in enumerate(faces):
        b=item['box'];x,y,fw,fh=b['x']*width,b['y']*height,b['w']*width,b['h']*height
        if min(fw,fh)<ROI_POLICY['minimumFaceEdge']:continue
        # 已被body原生ROI覆盖的脸不重复推理；脸only只给未关联头部候选，绝不补造person。
        if any(a<=x and c>=x+fw and d>=y+fh and top<=y for a,top,c,d in (r['xyxy'] for r in rois)):
            continue
        append('face',index,(x-.5*fw,y-.9*fh,x+1.5*fw,y+1.1*fh))
    if not rois:return [],exclusions,'NoTrustedHeadRoi'
    # 预算不足仅使本帧未处理对象未知；按已签sequence确定性轮转，重放同源仍选同一批。
    # 不读取上帧结果、不把历史安全帽状态沿用到当前，也不重排父people行。
    if type(sequence) is not int or sequence<1:raise ValueError('HelmetSequenceInvalid')
    offset=(sequence-1)%len(rois);ordered=rois[offset:]+rois[:offset]
    chosen=[];pixels=0
    for roi in ordered:
        if len(chosen)<ROI_POLICY['maximumRois'] and pixels+roi['paddedPixels']<=ROI_POLICY['maximumTotalPaddedPixels']:
            chosen.append(roi);pixels+=roi['paddedPixels']
        elif roi['kind']=='person':exclusions[roi['index']]='PartialCoverage'
    return chosen,exclusions,'PartialCoverage' if len(chosen)<len(rois) else 'Ready'


def roi_candidates(kernel, image, people, faces, *, cancelled=lambda:False, sequence=1):
    rois, exclusions, reason = person_head_rois(image.shape,people,faces,sequence=sequence)
    raw=[]
    for roi in rois:
        if cancelled(): raise ValueError('HelmetRoiCancelled')
        x1,y1,x2,y2=roi['xyxy'];rows=kernel(image[y1:y2,x1:x2])
        if not isinstance(rows,list) or len(rows)>500:raise ValueError('HelmetDetectionInvalid')
        for row in rows:
            if (not isinstance(row,dict) or set(row)!={'label','score','rawBox'} or row['label'] not in (0,1)
                    or not isinstance(row['rawBox'],list) or len(row['rawBox'])!=4
                    or not all(type(v) in (int,float) and math.isfinite(v) for v in row['rawBox'])
                    or type(row['score']) not in (int,float) or not math.isfinite(row['score']) or not .6<row['score']<=1):
                raise ValueError('HelmetDetectionInvalid')
            a,b,c,d=row['rawBox'];margin=ROI_POLICY['headBoundaryMarginPixels']
            # 不把触边/零padding中未完整观察到的头补成正常；原生像素平移后才跨ROI去重。
            if min(a,b)<margin or c>x2-x1-margin or d>y2-y1-margin or c<=a or d<=b:continue
            raw.append({'label':row['label'],'score':row['score'],'rawBox':[a+x1,b+y1,c+x1,d+y1]})
    if raw:
        boxes=np.array([r['rawBox'] for r in raw],np.float32);scores=np.array([r['score'] for r in raw],np.float32);labels=np.array([r['label'] for r in raw],np.int64)
        raw=[raw[i] for i in _class_nms(boxes,scores,labels)]
    return {'raw':raw,'exclusions':exclusions,'reason':reason,'rois':rois}


class HelmetDetector:
    sha256 = MODEL_SHA256
    profile = PROFILE

    def __init__(self, path):
        path = pathlib.Path(path)
        if not path.is_file() or path.is_symlink() or path.stat().st_size != MODEL_BYTES:
            raise ValueError('HelmetModelFileRejected')
        with path.open('rb') as source:
            if hashlib.file_digest(source, 'sha256').hexdigest() != MODEL_SHA256:
                raise ValueError('HelmetModelHashMismatch')
        options = ort.SessionOptions()
        # PPE只是旁路候选，限制单核避免额外占满已有body/face的CPU预算。
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.enable_mem_pattern = False
        self.session = ort.InferenceSession(str(path), sess_options=options, providers=['CPUExecutionProvider'])
        inputs, outputs = self.session.get_inputs(), self.session.get_outputs()
        if (len(inputs) != 1 or inputs[0].name != 'images' or inputs[0].type != 'tensor(float)'
                or inputs[0].shape != [1, 3, 'height', 'width'] or len(outputs) != 2
                or [(row.name, row.type) for row in outputs] != [('scores', 'tensor(float)'), ('boxes', 'tensor(float)')]):
            raise ValueError('HelmetModelContractMismatch')

    def __call__(self, image):
        tensor = prepare(image)
        scores, boxes = self.session.run(['scores', 'boxes'], {'images': tensor})
        return postprocess(scores, boxes, tensor.shape[2:])
