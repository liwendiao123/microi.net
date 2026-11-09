"""One current raw-person ROI -> existing independent COCO80 S640 phone67 candidate.

This bounded helper It never loads models, invokes a VLM, creates a person or infers use.
The caller must bind current NN people and image to the same signed source/gen/PTS/digest.
"""
import math
import time

import cv2
import numpy as np
from face_locations import FaceLocationError

S640_SHA256 = 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063'
PHONE_CLASS_INDEX = 67
PROTOCOL = 'VisionOriginalPersonPhoneROI/1'


class PhoneROIContractError(ValueError):
    pass


class CurrentDetectorBusy(FaceLocationError):
    """The shared S native slot was denied before any detector work was performed."""
    def __init__(self, reason='CurrentDetectorBusy'):
        super().__init__(429,reason)


def new_source_cursor(source, generation):
    if not isinstance(source, str) or not 1 <= len(source) <= 160 or type(generation) is not int or generation < 0:
        raise PhoneROIContractError('InvalidPhoneROISource')
    return {'source': source, 'generation': generation, 'nextIndex': 0}


def _finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def _box(value):
    if not isinstance(value, dict) or not all(_finite(value.get(key)) for key in ('x', 'y', 'w', 'h')):
        return None
    x, y, w, h = (float(value[key]) for key in ('x', 'y', 'w', 'h'))
    if min(x, y) < 0 or min(w, h) <= 0 or x+w > 1.000001 or y+h > 1.000001:
        return None
    return x, y, w, h


def detect_phone_in_person_roi(image, current_person_boxes, detector, source_cursor):
    started = time.perf_counter()
    # 固定独立COCO80 S权重；不能让人员专用/训练Tiny的残留phone列成为行为证据。
    if getattr(detector, 'sha256', None) != S640_SHA256 or not callable(getattr(detector, 'objects', None)):
        raise PhoneROIContractError('PhoneROIRequiresFrozenIndependentS640')
    if (not isinstance(image, np.ndarray) or image.dtype != np.uint8 or image.ndim != 3 or image.shape[2] != 3
            or min(image.shape[:2]) < 10 or max(image.shape[:2]) > 1920 or image.shape[0]*image.shape[1] > 1920*1080):
        raise PhoneROIContractError('PhoneROIInvalidOriginalPixels')
    if not isinstance(current_person_boxes, (list, tuple)) or len(current_person_boxes) > 30:
        raise PhoneROIContractError('PhoneROIInvalidCurrentPeople')
    if (not isinstance(source_cursor, dict) or set(source_cursor) != {'source', 'generation', 'nextIndex'}
            or type(source_cursor['nextIndex']) is not int or not 0 <= source_cursor['nextIndex'] < 30):
        raise PhoneROIContractError('PhoneROIInvalidSourceCursor')
    next_cursor = new_source_cursor(source_cursor['source'], source_cursor['generation'])
    next_cursor['nextIndex'] = source_cursor['nextIndex']
    height, width = image.shape[:2]
    base = {'protocol': PROTOCOL, 'source': source_cursor['source'], 'generation': source_cursor['generation'],
            'modelSha256': S640_SHA256, 'phoneClassIndex': PHONE_CLASS_INDEX,
            'phones': [], 'status': 'Unknown', 'reason': 'NoEligibleCurrentPerson',
            'selectedPersonIndex': None, 'nextCursor': next_cursor, 'detectorCalls': 0,
            'phoneUse': None, 'photographing': None, 'formalBehaviorCount': 0, 'accuracyValidated': False}

    def finish():
        base['elapsedMs'] = (time.perf_counter()-started)*1000
        return base

    eligible = []
    for index, person in enumerate(current_person_boxes):
        if not isinstance(person, dict) or not _finite(person.get('score')) or not .5 <= person['score'] <= 1.:
            continue
        # 未标kind的只允许作为调用者直接提供的本帧raw NN行；显式预测/跟踪框不能播种。
        if person.get('evidenceKind', 'Detection') not in ('Detection', 'AssociatedDetection'):
            continue
        if person.get('source', source_cursor['source']) != source_cursor['source'] or person.get('generation', source_cursor['generation']) != source_cursor['generation']:
            continue
        box = _box(person.get('box'))
        if box is None:
            continue
        x, y, w, h = box
        # 向内取整，保证裁图及映回phone仍包含于原人体，不扩大人体几何。
        left, top = math.ceil(x*width), math.ceil(y*height)
        right, bottom = min(width, math.floor((x+w)*width)), min(height, math.floor((y+h)*height))
        if right-left < 10 or bottom-top < 10:
            continue
        identity = person.get('id', person.get('trackId'))
        stable_key = ('0:'+str(identity)) if identity is not None else ('1:'+str(index).zfill(2))
        eligible.append((stable_key, index, left, top, right, bottom))
    if not eligible:
        return finish()
    # 稳定匿名轨迹ID排序仅用于公平轮转；游标完全由本source/gen调用者持有，无跨源全局计数。
    eligible.sort(key=lambda row: row[0])
    slot = source_cursor['nextIndex'] % len(eligible)
    _, selected, left, top, right, bottom = eligible[slot]
    next_cursor['nextIndex'] = (slot+1) % len(eligible)
    crop = image[top:bottom, left:right]
    pad_x, pad_y = round(crop.shape[1]*.1), round(crop.shape[0]*.1)
    padded = cv2.copyMakeBorder(crop, pad_y, pad_y, pad_x, pad_x, cv2.BORDER_CONSTANT, value=(114,114,114))
    base.update(selectedPersonIndex=selected, roiOriginalPixels={'x': left, 'y': top, 'w': right-left, 'h': bottom-top},
                paddingPixels={'x': pad_x, 'y': pad_y}, detectorCalls=1)
    try:
        # 恰好一次已有S.objects；helper不缩小原图，不实例化session，不递归补检。
        located = detector.objects(padded)
    except CurrentDetectorBusy:
        # Admission is zero queue. No NN ran, so do not consume a source turn or cadence.
        base.update(reason='PhoneROIDetectorBusy', detectorCalls=0,
                    nextCursor=dict(source_cursor), selectedPersonIndex=None)
        return finish()
    except Exception:
        base['reason'] = 'PhoneROIDetectorFailure'
        return finish()
    if not isinstance(located, dict) or not isinstance(located.get('phones'), (list, tuple)) or len(located['phones']) > 30:
        base['reason'] = 'PhoneROIInvalidDetectorOutput'
        return finish()
    ph, pw = padded.shape[:2]
    for phone in located['phones']:
        if not isinstance(phone, dict) or not _finite(phone.get('score')) or not .3 <= phone['score'] <= 1.:
            continue
        if phone.get('classId', PHONE_CLASS_INDEX) != PHONE_CLASS_INDEX:
            continue
        box = _box(phone.get('box'))
        if box is None:
            continue
        x, y, w, h = box
        original_x, original_y, bw, bh = x*pw-pad_x, y*ph-pad_y, w*pw, h*ph
        cl, ct = max(0., original_x), max(0., original_y)
        cr, cb = min(float(crop.shape[1]), original_x+bw), min(float(crop.shape[0]), original_y+bh)
        # 只接受真实人体ROI像素，padding幻觉或过度裁断不能充当phone证据。
        if cr <= cl or cb <= ct or (cr-cl)*(cb-ct)/max(1e-9, bw*bh) < .8:
            continue
        if min(cr-cl, cb-ct) < 10.:
            continue
        base['phones'].append({'box': {'x': (left+cl)/width, 'y': (top+ct)/height,
                                      'w': (cr-cl)/width, 'h': (cb-ct)/height},
                               'score': phone['score'], 'sourcePersonIndex': selected,
                               'evidenceKind': 'CurrentNeuralPhoneROI', 'assurance': 'Candidate'})
        if len(base['phones']) == 6:
            break
    base['status'] = 'Candidate' if base['phones'] else 'Unknown'
    base['reason'] = 'PhoneVisibleCandidateOnly' if base['phones'] else 'NoEligiblePhoneDetection'
    return finish()
