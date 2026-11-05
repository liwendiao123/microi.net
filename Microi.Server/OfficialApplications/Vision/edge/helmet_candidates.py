"""安全帽旁路候选：单槽/无队列/同帧签名，任何PPE失败均不得改写body、face或正式统计。"""
import asyncio
import base64
import hashlib
import hmac
import json
import math
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO

import cv2
import numpy as np
from PIL import Image

from face_locations import FaceLocationError
from helmet_detector import MODEL_SHA256, PROFILE, PROTOCOL, roi_candidates

SOURCE_PROTOCOL = 'VisionTrackingFrame/1'
MAX_SOURCE_AGE_MS = 2000
MAX_RESULT_AGE_MS = 4000
DEADLINE_SECONDS = 2.0
MAX_HEADS = 100


def _number(value, low, high):
    return type(value) in (int, float) and math.isfinite(value) and low <= value <= high


def _box(value):
    return (isinstance(value, dict) and set(value) == {'x', 'y', 'w', 'h'}
            and all(_number(x, 0, 1) for x in value.values()) and value['w'] > 0 and value['h'] > 0
            and value['x']+value['w'] <= 1.000001 and value['y']+value['h'] <= 1.000001)


def _intersection(a, b):
    return max(0., min(a['x']+a['w'], b['x']+b['w'])-max(a['x'], b['x'])) * max(0., min(a['y']+a['h'], b['y']+b['h'])-max(a['y'], b['y']))


def _parents(people):
    if not isinstance(people, list) or len(people) > 30:
        raise ValueError('HelmetPersonEvidenceInvalid')
    clean = []
    for item in people:
        if not isinstance(item, dict) or not _box(item.get('box')):
            raise ValueError('HelmetPersonEvidenceInvalid')
        track = item.get('trackId')
        if track is not None and (not isinstance(track, str) or not re.fullmatch('[a-f0-9]{20}', track)):
            raise ValueError('HelmetTrackIdInvalid')
        clean.append({'box': dict(item['box']), 'trackId': track})
    if len({x['trackId'] for x in clean if x['trackId'] is not None}) != sum(x['trackId'] is not None for x in clean):
        raise ValueError('HelmetTrackIdInvalid')
    return clean


def unknown(binding, people, reason):
    return {'protocol': PROTOCOL, 'profile': PROFILE, 'modelSha256': MODEL_SHA256,
            'status': 'Unknown', 'reason': reason, 'binding': dict(binding), 'headCandidates': [],
            'people': [{'personIndex': i, 'trackId': p.get('trackId'), 'state': 'Unknown', 'reason': reason,
                        'headBox': None, 'score': None} for i, p in enumerate(people)],
            'phone': None, 'photo': None, 'displayOnly': True, 'accuracyValidated': False}


def associate(raw, binding, people, *, person_known=True):
    people = _parents(people)
    result = unknown(binding, people, 'NoHeadEvidence')
    if not isinstance(raw, list) or len(raw) > 500:
        raise ValueError('HelmetDetectionInvalid')
    width, height = binding['width'], binding['height']
    heads = []
    for item in raw:
        if (not isinstance(item, dict) or set(item) != {'label', 'score', 'rawBox'}
                or type(item['label']) is not int or item['label'] not in (0, 1)
                or not _number(item['score'], .6, 1) or item['score'] <= .6
                or not isinstance(item['rawBox'], list) or len(item['rawBox']) != 4
                or not all(_number(v, -1e6, 1e6) for v in item['rawBox'])):
            raise ValueError('HelmetDetectionInvalid')
        x1, y1, x2, y2 = item['rawBox']
        # 只裁显示坐标；完全越界/退化框没有可用头部证据，不能变成已戴或未戴。
        x1, y1, x2, y2 = max(0., x1), max(0., y1), min(float(width), x2), min(float(height), y2)
        if x2 <= x1 or y2 <= y1:
            continue
        heads.append({'state': 'Helmet' if item['label'] == 0 else 'NoHelmet',
                      'box': {'x': x1/width, 'y': y1/height, 'w': (x2-x1)/width, 'h': (y2-y1)/height}, 'score': float(item['score'])})
    if len(heads) > MAX_HEADS:
        return unknown(binding, people, 'CandidateOverflow')
    result['headCandidates'] = heads
    if not person_known:
        result['reason'] = 'PersonEvidenceUnknown'
        for row in result['people']:
            row['reason'] = 'PersonEvidenceUnknown'
        return result
    assignments = []
    for head in heads:
        hb = head['box']; cx, cy = hb['x']+hb['w']/2, hb['y']+hb['h']/2
        assignments.append([i for i, p in enumerate(people) if p['box']['x'] <= cx <= p['box']['x']+p['box']['w']
                and p['box']['y'] <= cy <= p['box']['y']+.4*p['box']['h']
                and _intersection(hb, p['box']) >= .8*hb['w']*hb['h']])
    for i, row in enumerate(result['people']):
        indices = [n for n, ids in enumerate(assignments) if i in ids]
        if not indices:
            continue
        if len(indices) != 1 or len(assignments[indices[0]]) != 1:
            row['reason'] = 'AmbiguousHeadAssociation'; continue
        chosen = indices[0]; head = heads[chosen]
        # 类别NMS彼此独立；同一头部的戴帽/裸头相冲突时必须未知，不能选较高分掩盖冲突。
        if any(other['state'] != head['state'] and _intersection(head['box'], other['box']) > .5*min(head['box']['w']*head['box']['h'], other['box']['w']*other['box']['h'])
               for j, other in enumerate(heads) if j != chosen):
            row['reason'] = 'ConflictingHeadClasses'; continue
        row.update(state=head['state'], reason='UniqueHeadAssociation', headBox=dict(head['box']), score=head['score'])
    known = sum(p['state'] != 'Unknown' for p in result['people'])
    if known:
        result.update(status='Candidate', reason='UniqueHeadAssociation' if known == len(people) else 'PartialHeadEvidence')
    elif heads and not people:
        result['reason'] = 'NoPersonAssociation'
    elif any(p['reason'] != 'NoHeadEvidence' for p in result['people']):
        result['reason'] = 'AmbiguousHeadAssociation'
    return result


def _unique(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise ValueError('DuplicateJsonKey')
        value[key] = item
    return value


class HelmetCandidates:
    def __init__(self, config, detector, version, *, clock=time.monotonic, wall=lambda: time.time()*1000, busy=None):
        self.config, self.detector, self.version = dict(config), detector, version
        self.clock, self.wall, self.busy = clock, wall, busy or (lambda: False)
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix='vision-helmet-candidate')
        self.lock, self.closed, self.states = asyncio.Lock(), False, {}
        self.drain = None

    @staticmethod
    def _decode(encoded, source):
        try:
            raw = base64.b64decode(encoded, validate=True)
            with Image.open(BytesIO(raw)) as header:
                if header.format not in ('JPEG', 'PNG') or min(header.size) < 16 or max(header.size) > 1280 or header.width*header.height > 1280*720:
                    raise ValueError()
            image = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
            if image is None or (image.shape[1], image.shape[0]) != (source['width'], source['height']) or hashlib.sha256(memoryview(image)).hexdigest() != source['pixelSha256']:
                raise ValueError()
            return image
        except (ValueError, OSError, Image.DecompressionBombError):
            raise FaceLocationError(403, 'HelmetOriginalPixelsMismatch') from None

    def _source(self, owner, body):
        if (not isinstance(owner, str) or not 1 <= len(owner) <= 256 or not isinstance(body, dict)
                or set(body) != {'image', 'trackingObservation', 'trackingSignature'}
                or not isinstance(body['image'], str) or not 1 <= len(body['image']) <= 1024*1024
                or not isinstance(body['trackingObservation'], str) or not 1 <= len(body['trackingObservation'].encode()) <= 128*1024
                or not isinstance(body['trackingSignature'], str) or not re.fullmatch('[A-Za-z0-9+/]{43}=', body['trackingSignature'])):
            raise FaceLocationError(400, 'HelmetRequestInvalid')
        raw = body['trackingObservation']
        expected = hmac.new(self.config['signing_key'].encode(), (SOURCE_PROTOCOL+'\n'+raw).encode(), hashlib.sha256).digest()
        try:
            signature = base64.b64decode(body['trackingSignature'], validate=True)
            valid = hmac.compare_digest(signature, expected)
            if not valid:
                # 原文尚不可信时不得先解析深层JSON；普通帐号不能用假签名触发递归/CPU负担。
                raise ValueError('InvalidSignature')
            source = json.loads(raw, object_pairs_hook=_unique)
        except (ValueError, TypeError, RecursionError):
            valid, source = False, None
        if (not valid or not isinstance(source, dict) or source.get('protocol') != SOURCE_PROTOCOL
                or source.get('action') != 'TrackCurrentFrame' or source.get('displayOnly') is not True
                or source.get('owner') != owner or str(source.get('tenant', '')).lower() != self.config['tenant'].lower()
                or source.get('imageSha256') != hashlib.sha256(body['image'].encode()).hexdigest()
                or not re.fullmatch('[a-f0-9]{64}', str(source.get('pixelSha256', '')))
                or not re.fullmatch('[a-f0-9]{32}', str(source.get('frameId', '')))
                or any(not isinstance(source.get(k), str) or not re.fullmatch('[A-Za-z0-9_-]{1,80}', source[k]) for k in ('session', 'source'))
                or any(type(source.get(k)) is not int or not 1 <= source[k] <= 2147483647 for k in ('sequence', 'generation'))
                or not _number(source.get('time'), 0, 1e9) or type(source.get('wallTimeMs')) is not int
                or type(source.get('valid')) is not bool or type(source.get('personCountKnown')) is not bool
                or type(source.get('faceCountKnown')) is not bool
                or any(type(source.get(k)) is not int or not 16 <= source[k] <= 1280 for k in ('width', 'height'))
                or source['width']*source['height'] > 1280*720):
            raise FaceLocationError(403, 'HelmetSourceEvidenceRejected')
        try:
            _parents(source.get('people'))
            _parents(source.get('faces'))
        except ValueError:
            raise FaceLocationError(403, 'HelmetSourceEvidenceRejected') from None
        age = self.wall()-source['wallTimeMs']
        if not 0 <= age <= MAX_SOURCE_AGE_MS:
            raise FaceLocationError(409, 'HelmetSourceExpired')
        return source

    @staticmethod
    async def _consume(future):
        while not future.done():
            try:await asyncio.shield(future)
            except asyncio.CancelledError:continue
            except Exception:break
        if future.done() and not future.cancelled():future.exception()

    async def _finish_drain(self, future):
        try:await self._consume(future)
        finally:
            self.lock.release()
            self.drain=None

    async def evaluate(self, image_or_loader, binding, people, *, valid=True, person_known=True, faces=None, sequence=1):
        # 旁路从不等待原RF锁，更不能持RF锁跑慢PPE；已有主任务忙时只影响PPE分项。
        parents = _parents(people)
        face_parents = _parents(faces or [])
        if self.closed:
            return unknown(binding, parents, 'ProviderClosing')
        if self.lock.locked() or self.busy():
            return unknown(binding, parents, 'ProviderBusy')
        if not valid:
            return unknown(binding, parents, 'UnusableImage')
        await self.lock.acquire()
        handed_off=False
        stop=threading.Event()
        try:
            def work():
                image = image_or_loader() if callable(image_or_loader) else image_or_loader
                proposal=roi_candidates(self.detector,image,parents if person_known else [],face_parents,cancelled=stop.is_set,sequence=sequence)
                result=associate(proposal['raw'],binding,parents,person_known=person_known)
                # 太小body不因另一脸ROI而被补成员工结论；较大body可由同帧脸ROI提供唯一头部证据。
                for i,reason in proposal['exclusions'].items():
                    row=result['people'][i]
                    if reason in ('PersonTooSmall','PartialCoverage') or row['state']=='Unknown':row.update(state='Unknown',reason=reason,headBox=None,score=None)
                if proposal['reason'] not in ('Ready','PartialCoverage'):
                    result=unknown(binding,parents,proposal['reason'])
                    for i,reason in proposal['exclusions'].items():result['people'][i]['reason']=reason
                elif not any(row['state']!='Unknown' for row in result['people']):
                    result['status']='Unknown'
                    if result['reason'] in ('UniqueHeadAssociation','PartialHeadEvidence'):result['reason']='PersonAssociationUnknown'
                if proposal['reason']=='PartialCoverage':result['reason']='PartialCoverage'
                return result
            future = asyncio.get_running_loop().run_in_executor(self.pool, work)
            try:
                return await asyncio.wait_for(asyncio.shield(future), DEADLINE_SECONDS)
            except asyncio.TimeoutError:
                # 超时即给Unknown，主画面不等慢PPE；唯一槽和原输入交内部drain持有，绝不回填迟到结果。
                stop.set();handed_off=True
                self.drain=asyncio.create_task(self._finish_drain(future),name='vision-helmet-discard-late-native')
                return unknown(binding, parents, 'CandidateDeadlineExceeded')
            except asyncio.CancelledError:
                # 主动取消仍必须等正在运行的一个ROI真实排空；下一ROI不再启动。
                stop.set();await self._consume(future);raise
            except FaceLocationError:
                raise
            except Exception as error:
                reason = str(error) if isinstance(error, ValueError) and re.fullmatch('[A-Za-z]{1,80}', str(error)) else 'ProviderUnavailable'
                return unknown(binding, parents, reason)
        finally:
            if not handed_off:self.lock.release()

    async def locate(self, owner, body):
        source = self._source(owner, body)
        if self.closed:
            raise FaceLocationError(503, 'HelmetProviderClosing')
        if self.lock.locked() or self.busy():
            raise FaceLocationError(429, 'HelmetProviderBusy')
        now = self.clock()
        self.states = {k: v for k, v in self.states.items() if now-v['wall'] <= 6}
        key = (owner, source['session'])
        previous = self.states.get(key)
        if previous and (source['source'] != previous['source'] or source['generation'] != previous['generation']
                         or source['sequence'] <= previous['sequence'] or source['time'] <= previous['time']):
            raise FaceLocationError(409, 'HelmetFrameOrderRejected')
        if previous is None and len(self.states) >= 4:
            raise FaceLocationError(429, 'HelmetSessionLimit')
        # 原文、JPEG、scope在第一次await前冻结；内存仅保留排序元数据，不保存图或身份。
        encoded = body['image']
        original_observation = body['trackingObservation']
        self.states[key] = {**{k: source[k] for k in ('source', 'generation', 'sequence', 'time')}, 'wall': now}
        binding = {'pixelSha256': source['pixelSha256'], 'width': source['width'], 'height': source['height'],
                   'time': source['time'], 'pts': None, 'timeBase': None}
        value = await self.evaluate(lambda: self._decode(encoded, source), binding, source['people'],
                                    valid=source['valid'], person_known=source['personCountKnown'],
                                    faces=source['faces'] if source['faceCountKnown'] else [], sequence=source['sequence'])
        if self.closed:
            raise FaceLocationError(503, 'HelmetProviderClosing')
        if self.wall()-source['wallTimeMs'] > MAX_RESULT_AGE_MS:
            raise FaceLocationError(409, 'HelmetResultExpired')
        data = {'protocol': PROTOCOL, 'action': 'LocateHelmetCandidates', 'owner': owner,
                'tenant': source['tenant'], **{k: source[k] for k in ('session', 'source', 'generation', 'sequence', 'time', 'frameId', 'imageSha256', 'pixelSha256', 'width', 'height')},
                'sourceObservationSha256': hashlib.sha256(original_observation.encode()).hexdigest(),
                'pts': None, 'timeBase': None, 'wallTimeMs': round(self.wall()),
                'expiresAtWallMs': source['wallTimeMs']+MAX_RESULT_AGE_MS, 'nodeVersion': self.version,
                'displayOnly': True, 'accuracyValidated': False, 'helmetCandidate': value}
        raw = json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
        signature = base64.b64encode(hmac.new(self.config['signing_key'].encode(), (PROTOCOL+'\n'+raw).encode(), hashlib.sha256).digest()).decode()
        return {**data, 'observation': raw, 'signature': signature}

    async def close(self):
        self.closed = True
        if self.drain is not None:await asyncio.shield(self.drain)
        async with self.lock:
            self.states.clear()
            self.pool.shutdown(wait=False, cancel_futures=True)
