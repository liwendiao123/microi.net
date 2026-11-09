"""Original-JPEG phone ROI cadence; legacy sync and explicit HP07 async reservations."""
import copy
import hashlib
import math
import re
import threading
import time

import cv2
import numpy as np

from current_phone_roi import S640_SHA256, detect_phone_in_person_roi, new_source_cursor

from realtime_profiles import source_profile, HARDPOS_RECT_ALGORITHM

FOV_ALGORITHM = 'RFDETR-N384+FOVTiny416+YOLOX-S640-MotionROI/1'
INTERVAL_SECONDS = 30.
HARDPOS_INTERVAL_SECONDS = 2.
MAX_RAW_BYTES = 512 * 1024
SCOPE_KEYS = {'tenant', 'actor', 'session', 'source'}
FRAME_KEYS = SCOPE_KEYS | {'generation', 'sequence', 'time', 'width', 'height', 'imageSha256'}


def _finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def _box(box):
    return (isinstance(box, dict) and all(_finite(box.get(k)) for k in ('x', 'y', 'w', 'h'))
            and min(box['x'], box['y']) >= 0 and min(box['w'], box['h']) > 0
            and box['x'] + box['w'] <= 1.000001 and box['y'] + box['h'] <= 1.000001)


def _scope(scope):
    return (isinstance(scope, dict) and set(scope) == SCOPE_KEYS
            and all(isinstance(scope[k], str) and 1 <= len(scope[k]) <= 160 for k in SCOPE_KEYS))


def _binding(binding):
    return (isinstance(binding, dict) and set(binding) == FRAME_KEYS and _scope({k: binding[k] for k in SCOPE_KEYS})
            and type(binding['generation']) is int and 1 <= binding['generation'] <= 10000
            and type(binding['sequence']) is int and 1 <= binding['sequence'] <= 100000
            and _finite(binding['time']) and 0 <= binding['time'] <= 1e9
            and all(type(binding[k]) is int and 16 <= binding[k] <= 1920 for k in ('width', 'height'))
            and binding['width'] * binding['height'] <= 1920 * 1080
            and isinstance(binding['imageSha256'], str) and re.fullmatch('[a-f0-9]{64}', binding['imageSha256']) is not None)


def _current_person(row, binding):
    return (isinstance(row, dict) and isinstance(row.get('id'), str) and re.fullmatch('[a-f0-9]{20}', row['id']) is not None
            and row.get('evidenceKind') in ('Detection', 'AssociatedDetection') and _box(row.get('box'))
            and _finite(row.get('score')) and .5 <= row['score'] <= 1
            and row.get('source', binding['source']) == binding['source']
            and row.get('generation', binding['generation']) == binding['generation'])


class SourcePhoneROI:
    """由单个RealtimeFrames源状态拥有；Close只失效结果，原native future仍须真实排空。"""
    def __init__(self, scope):
        if not _scope(scope):
            raise ValueError('PhoneROIScopeInvalid')
        self._scope = dict(scope)
        self._lock = threading.Lock()
        self._epoch = 0
        self._closed = False
        self._inflight = False
        self._last = None
        self._cursor = None
        self._due = -math.inf

    def _clear_locked(self, *, close=False):
        self._epoch += 1
        self._last = self._cursor = None
        # 断帧/seek只清几何上下文，不能借频繁重锚绕过同源固定间隔CPU预算。
        # 真正Close后对象不再复用，才一并丢弃预算标量。
        if close:
            self._due = -math.inf

    def clear(self):
        with self._lock:
            self._clear_locked()

    def close(self):
        with self._lock:
            self._closed = True
            self._clear_locked(close=True)

    def offer(self, image, people, detector, binding, *, body_binding, raw, now, profile, allow_inference=True):
        """必须在原单native worker同步调用；不持有原图、raw、phone候选或跨帧结果。"""
        unknown = {'status': 'Unknown', 'reason': 'PhoneROIUnavailable', 'phones': [],
                   'detectorCalls': 0, 'modelSha256': S640_SHA256, 'binding': None}

        def rejected(reason):
            return {**unknown, 'reason': reason}

        # 此层是可信_runtime_内部合同；来源授权仍须先由原Grant/HMAC路径完成。
        if not source_profile(profile):
            return rejected('PhoneROIProfileDisabled')
        if not _binding(binding) or body_binding != binding or any(binding[k] != self._scope[k] for k in SCOPE_KEYS):
            return rejected('PhoneROIFrameBindingRejected')
        if (not isinstance(raw, bytes) or not 1 <= len(raw) <= MAX_RAW_BYTES or not raw.startswith(b'\xff\xd8')
                or hashlib.sha256(raw).hexdigest() != binding['imageSha256']):
            return rejected('PhoneROIRawBindingRejected')
        if (not isinstance(image, np.ndarray) or image.dtype != np.uint8 or image.shape != (binding['height'], binding['width'], 3)
                or not isinstance(people, (list, tuple)) or len(people) > 30 or not _finite(now) or now < 0
                or type(allow_inference) is not bool):
            return rejected('PhoneROIInputRejected')
        if getattr(detector, 'sha256', None) != S640_SHA256 or not callable(getattr(detector, 'objects', None)):
            return rejected('PhoneROIModelRejected')
        ids = [row.get('id') for row in people if isinstance(row, dict)]
        if len(set(x for x in ids if isinstance(x, str))) != len([x for x in ids if isinstance(x, str)]):
            return rejected('PhoneROIPersonBindingRejected')
        # 保留原索引，不能因先筛弱人而把sourcePersonIndex套到另一行。
        seeds = [row if _current_person(row, binding) else None for row in people]
        with self._lock:
            if self._closed:
                return rejected('PhoneROIClosed')
            if self._inflight:
                return rejected('PhoneROIBusy')
            prior = self._last
            if prior is not None:
                old = prior['binding']
                if binding['generation'] < old['generation']:
                    return rejected('PhoneROIGenerationRejected')
                if binding['generation'] == old['generation'] and binding['sequence'] <= old['sequence']:
                    return rejected('PhoneROISequenceRejected')
                if now < prior['wall']:
                    return rejected('PhoneROIClockRejected')
                discontinuity = (binding['generation'] != old['generation']
                    or binding['sequence'] != old['sequence'] + 1 or binding['time'] <= old['time']
                    or binding['time'] - old['time'] > 3 or now - prior['wall'] > 3
                    or (binding['width'], binding['height']) != (old['width'], old['height']))
                if discontinuity:
                    self._clear_locked()
            self._last = {'binding': dict(binding), 'wall': float(now)}
            if self._cursor is None:
                self._cursor = new_source_cursor(binding['source'], binding['generation'])
            if now < self._due:
                return rejected('PhoneROICooldown')
            if not allow_inference:
                return rejected('PhoneROICurrentBudget')
            if not any(row is not None for row in seeds):
                return rejected('PhoneROINoCurrentStrongPerson')
            old_due, epoch, cursor = self._due, self._epoch, dict(self._cursor)
            self._due = float(now) + (HARDPOS_INTERVAL_SECONDS if profile == HARDPOS_RECT_ALGORITHM else INTERVAL_SECONDS)
            self._inflight = True
        calls, next_cursor, output = 0, None, None
        try:
            # 仅本profile间隔到期时重解同JPEG作像素绑定校验，拒绝“当前SHA+旧像素”；无新模型/网络。
            decoded = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
            if decoded is None or not np.array_equal(decoded, image):
                output = rejected('PhoneROIPixelsRejected')
            else:
                # 进入helper后若意外抛错，无法证明没执行S；保守保留本profile预约，不能盲重投。
                calls, next_cursor = 1, cursor
                result = detect_phone_in_person_roi(image, seeds, detector, cursor)
                calls = result['detectorCalls']
                next_cursor = result['nextCursor']
                selected = result['selectedPersonIndex']
                output = {**result, 'binding': dict(binding), 'modelSha256': S640_SHA256}
                output['selectedPersonId'] = people[selected]['id'] if selected is not None else None
        except Exception:
            # 不能让旁路错误撤销本次body/face；不立刻重试，真实S失败由原helper计一次。
            output = rejected('PhoneROIHelperFailure')
        finally:
            with self._lock:
                self._inflight = False
                if self._closed or epoch != self._epoch:
                    output = rejected('PhoneROIResultInvalidated')
                elif calls:
                    self._cursor = next_cursor
                else:
                    self._due = old_due
        return output


class AsyncSourcePhoneROI(SourcePhoneROI):
    """HP07 only: observe every accepted frame, one reservation, no retained pixels.

    The RealtimeFrames owner keeps the actual concurrent Future and bounded snapshot.
    Clear invalidates a result but never releases native work or resets its cadence.
    """
    def __init__(self, scope):
        super().__init__(scope)
        self._reservation = None

    @staticmethod
    def _unknown(reason, *, calls=0):
        return {'status':'Unknown', 'reason':reason, 'phones':[], 'detectorCalls':calls,
                'modelSha256':S640_SHA256, 'binding':None}

    def observe(self, binding, *, now):
        if (not _binding(binding) or any(binding[k] != self._scope[k] for k in SCOPE_KEYS)
                or not _finite(now) or now < 0):
            return 'PhoneROIFrameBindingRejected'
        with self._lock:
            if self._closed:
                return 'PhoneROIClosed'
            prior = self._last
            if prior is not None:
                old = prior['binding']
                if binding['generation'] < old['generation']:
                    return 'PhoneROIGenerationRejected'
                if binding['generation'] == old['generation'] and binding['sequence'] <= old['sequence']:
                    return 'PhoneROISequenceRejected'
                if now < prior['wall']:
                    return 'PhoneROIClockRejected'
                if (binding['generation'] != old['generation'] or binding['sequence'] != old['sequence']+1
                        or binding['time'] <= old['time'] or binding['time']-old['time'] > 3
                        or now-prior['wall'] > 3
                        or (binding['width'],binding['height']) != (old['width'],old['height'])):
                    self._clear_locked()
            # Busy/cooldown observations are essential: they must not manufacture seq gaps.
            self._last = {'binding':dict(binding), 'wall':float(now)}
            if self._cursor is None:
                self._cursor = new_source_cursor(binding['source'], binding['generation'])
            return None

    def reserve(self, people, binding, *, now, profile, allow_inference=True):
        if profile != HARDPOS_RECT_ALGORITHM:
            return None, self._unknown('PhoneROIProfileDisabled')
        if (not _binding(binding) or not isinstance(people,(list,tuple)) or len(people)>30
                or not _finite(now) or now < 0 or type(allow_inference) is not bool):
            return None, self._unknown('PhoneROIInputRejected')
        ids=[p.get('id') for p in people if isinstance(p,dict)]
        ids=[p for p in ids if isinstance(p,str)]
        if len(ids)!=len(set(ids)):
            return None,self._unknown('PhoneROIPersonBindingRejected')
        with self._lock:
            if self._closed:
                return None,self._unknown('PhoneROIClosed')
            if self._last != {'binding':binding,'wall':float(now)}:
                return None,self._unknown('PhoneROIObservationRequired')
            if self._inflight:
                return None,self._unknown('PhoneROIBusy')
            if now < self._due:
                return None,self._unknown('PhoneROICooldown')
            if not allow_inference:
                return None,self._unknown('PhoneROICurrentBudget')
            if not any(_current_person(p,binding) for p in people):
                return None,self._unknown('PhoneROINoCurrentStrongPerson')
            token={'epoch':self._epoch,'binding':dict(binding),'cursor':dict(self._cursor),
                   'oldDue':self._due,'people':copy.deepcopy(people)}
            self._due=float(now)+HARDPOS_INTERVAL_SECONDS
            self._inflight=True
            self._reservation=token
            return token,None

    def cancel_reservation(self, token):
        """Only submission failure, before native is submitted, may release immediately."""
        return self._complete(token,self._unknown('PhoneROISubmissionFailure'),calls=0,next_cursor=None)

    def _complete(self, token, output, *, calls, next_cursor):
        with self._lock:
            if token is not self._reservation:
                return self._unknown('PhoneROIReservationRejected',calls=calls)
            self._reservation=None
            self._inflight=False
            if not calls:
                self._due=token['oldDue']
            if self._closed or token['epoch'] != self._epoch:
                return self._unknown('PhoneROIResultInvalidated',calls=calls)
            if calls:
                self._cursor=next_cursor
            return output

    def run(self, token, image, detector, *, raw, monotonic=time.monotonic):
        """One private immutable accepted-frame snapshot, decoded/checked on the S worker."""
        calls,next_cursor=0,None
        output=self._unknown('PhoneROIUnavailable')
        binding=token['binding']
        started=monotonic()
        try:
            with self._lock:
                if token is not self._reservation or self._closed or token['epoch'] != self._epoch:
                    return self._complete_unlocked_invalid(token)
            if (not isinstance(raw,bytes) or not 1<=len(raw)<=MAX_RAW_BYTES or not raw.startswith(b'\xff\xd8')
                    or hashlib.sha256(raw).hexdigest()!=binding['imageSha256']):
                output=self._unknown('PhoneROIRawBindingRejected')
            elif (not isinstance(image,np.ndarray) or image.dtype!=np.uint8
                    or image.shape!=(binding['height'],binding['width'],3)):
                output=self._unknown('PhoneROIInputRejected')
            elif getattr(detector,'sha256',None)!=S640_SHA256 or not callable(getattr(detector,'objects',None)):
                output=self._unknown('PhoneROIModelRejected')
            else:
                decoded=cv2.imdecode(np.frombuffer(raw,np.uint8),cv2.IMREAD_COLOR)
                if decoded is None or not np.array_equal(decoded,image):
                    output=self._unknown('PhoneROIPixelsRejected')
                elif monotonic()-started>1.:
                    output=self._unknown('PhoneROICurrentBudget')
                else:
                    seeds=[p if _current_person(p,binding) else None for p in token['people']]
                    calls,next_cursor=1,dict(token['cursor'])
                    result=detect_phone_in_person_roi(image,seeds,detector,token['cursor'])
                    calls,next_cursor=result['detectorCalls'],result['nextCursor']
                    selected=result['selectedPersonIndex']
                    output={**result,'binding':dict(binding),'modelSha256':S640_SHA256,
                            'selectedPersonId':token['people'][selected]['id'] if selected is not None else None}
                    if monotonic()-started>1.:
                        output=self._unknown('PhoneROINativeDeadline',calls=calls)
        except Exception:
            output=self._unknown('PhoneROIHelperFailure',calls=calls)
        return self._complete(token,output,calls=calls,next_cursor=next_cursor)

    def _complete_unlocked_invalid(self, token):
        # Caller holds the lock; retain real slot until this actual native callable returns.
        if token is self._reservation:
            self._reservation=None
            self._inflight=False
            self._due=token['oldDue']
        return self._unknown('PhoneROIResultInvalidated')


def _phone(row, binding):
    return (isinstance(row, dict) and _box(row.get('box')) and _finite(row.get('score')) and .3 <= row['score'] <= 1
            and row.get('classId', 67) == 67 and row['box']['w'] * binding['width'] >= 10
            and row['box']['h'] * binding['height'] >= 10)


def _inside(phone, person):
    p, b = phone['box'], person['box']
    return b['x'] <= p['x'] and b['y'] <= p['y'] and p['x'] + p['w'] <= b['x'] + b['w'] and p['y'] + p['h'] <= b['y'] + b['h']


def _iou(a, b):
    aa, bb = a['box'], b['box']
    overlap = max(0., min(aa['x']+aa['w'], bb['x']+bb['w'])-max(aa['x'], bb['x'])) * max(0., min(aa['y']+aa['h'], bb['y']+bb['h'])-max(aa['y'], bb['y']))
    return overlap / max(1e-12, aa['w']*aa['h']+bb['w']*bb['h']-overlap)


def project_current_phone_evidence(people, global_evidence, roi, binding):
    """只投影既有phoneCandidate和私有phoneEvidence；不增加公开字段，不推断行为。"""
    if not _binding(binding) or not isinstance(people, (list, tuple)) or len(people) > 30:
        raise ValueError('PhoneProjectionFrameInvalid')
    if any(not isinstance(person, dict) for person in people):
        raise ValueError('PhoneProjectionPeopleInvalid')
    rows = copy.deepcopy(people)
    for person in rows:
        person.pop('phoneCandidate', None)
        person.update(phoneUse=None, photographing=None)
    globals_ = []
    if (isinstance(global_evidence, dict) and global_evidence.get('binding') == binding
            and isinstance(global_evidence.get('phones'), (list, tuple)) and len(global_evidence['phones']) <= 30):
        globals_ = [p for p in global_evidence['phones'] if _phone(p, binding)]
    selected = None
    roi_phones = []
    if (isinstance(roi, dict) and roi.get('binding') == binding and roi.get('modelSha256') == S640_SHA256
            and roi.get('status') == 'Candidate' and type(roi.get('selectedPersonIndex')) is int
            and 0 <= roi['selectedPersonIndex'] < len(rows) and isinstance(roi.get('phones'), (list, tuple)) and len(roi['phones']) <= 6):
        index = roi['selectedPersonIndex']
        if _current_person(rows[index], binding) and roi.get('selectedPersonId') == rows[index]['id']:
            selected = index
            roi_phones = [p for p in roi['phones'] if isinstance(p, dict) and p.get('sourcePersonIndex') == index and _phone(p, binding)]
    first_id, evidence = None, []
    for index, person in enumerate(rows):
        if not _current_person(person, binding):
            continue
        phones = sorted((p for p in globals_ + (roi_phones if index == selected else []) if _inside(p, person)), key=lambda p: -p['score'])
        unique = []
        for phone in phones:
            if not any(_iou(phone, prior) >= .5 for prior in unique):
                # 必须成对保留同一真实检测的框和原分数，不向另一框转移高分。
                unique.append({'box': dict(phone['box']), 'score': phone['score']})
            if len(unique) == 6:
                break
        if unique:
            person['phoneCandidate'] = {'state': 'PhoneVisible', 'score': unique[0]['score'], 'sourceTime': binding['time']}
            if first_id is None:
                first_id, evidence = person['id'], unique
    # 原_offer_phone仍选第一位当前score>=.5且有候选的人，输入恰好属于此人，公开返回前原路径pop。
    return {'people': rows, 'phoneEvidence': evidence, 'reviewPersonId': first_id}
