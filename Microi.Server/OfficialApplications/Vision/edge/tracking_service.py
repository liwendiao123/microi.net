"""原帧服务端跟踪：匿名显示证据独立签名，不进入考勤、身份、行为或图库。"""
import asyncio
import base64
import hashlib
import hmac
import json
import re
import secrets
import time
from io import BytesIO
from types import SimpleNamespace

import cv2
from PIL import Image

from face_locations import FaceLocations, FaceLocationError, finite, MODEL as FACE_MODEL
from person_locations import PersonLocations, PERSON_MODELS
from tracking import CurrentFrameTracker, TrackingScope, TrackingLimits, TrackingError, ALGORITHM

PROTOCOL = 'VisionTrackingFrame/1'
MAX_SESSIONS = 4
MAX_PIXELS = 1280 * 720
ANCHOR_SECONDS = 2.0
EMPTY_PERSON_RETRY_SECONDS = .5
IDLE_SECONDS = 3.0
FRAME_GAP_SECONDS = .6


class TrackingService(FaceLocations):
    protocol = PROTOCOL
    action = 'TrackCurrentFrame'
    max_edge = 1280

    def __init__(self, config, person_detector, detect_faces, node_version, *, tracker=None, clock=time.monotonic,
                 include_phone_evidence=False):
        if (not isinstance(config.get('tenant'), str) or not config['tenant']
                or not isinstance(config.get('signing_key'), str) or not config['signing_key']
                or getattr(person_detector, 'sha256', None) not in PERSON_MODELS
                or person_detector.model != PERSON_MODELS[person_detector.sha256]['key']):
            raise ValueError('跟踪服务必须使用已登记模型与可信租户签名配置')
        if type(include_phone_evidence) is not bool:
            raise ValueError('手机原帧证据选项须由服务端明确配置')
        super().__init__(dict(config), detect_faces, node_version)
        self.person = person_detector
        self.model = person_detector.model
        self.model_sha = person_detector.sha256
        self.clock = clock
        self.tracker = tracker or CurrentFrameTracker(TrackingLimits(max_sessions=MAX_SESSIONS * 2))
        self.states = {}
        self.reaper = None
        self.include_phone_evidence = include_phone_evidence

    async def start(self):
        if self.closed:
            raise FaceLocationError(503, '跟踪服务正在关闭')
        if self.reaper is None:
            self.reaper = asyncio.create_task(self._reap(), name='vision-tracking-state-expiry')

    async def _reap(self):
        while True:
            await asyncio.sleep(1)
            if not self.lock.locked():
                async with self.lock:
                    self._expire()

    def _expire(self):
        now = self.clock()
        for key, state in list(self.states.items()):
            if now - state['wall'] > IDLE_SECONDS:
                self._drop(key)

    def _drop(self, key):
        state = self.states.pop(key, None)
        if state:
            for scope in state['scopes']:
                self.tracker.clear(scope)

    def locations(self, image):
        # 复用 FaceLocations._infer 的完整图片解码，不在手机做灰度搜索或历史重放。
        return image

    def _image(self, encoded):
        # 长边和总像素分别限制；竖屏720×1280合法，1280×1280不能先解码后缩小绕预算。
        try:
            raw = base64.b64decode(encoded, validate=True)
            with Image.open(BytesIO(raw)) as header:
                if header.width * header.height > MAX_PIXELS:
                    raise ValueError()
        except (ValueError, OSError, Image.DecompressionBombError):
            raise FaceLocationError(400, '跟踪帧尺寸或编码无效') from None
        return super()._infer(encoded)

    def _scope(self, owner, body, kind):
        model = self.model_sha if kind == 'person' else FACE_MODEL
        return TrackingScope(self.config['tenant'], owner, body['session'], str(body['generation']), body['source'], model, kind)

    @staticmethod
    def _tracks(result, kind, scope, body, pixel_sha, width, height):
        # 不把内部对象直接展开到签名响应；再次绑定当前原帧并重建匿名框白名单。
        if (not isinstance(result, dict) or result.get('protocol') != PROTOCOL
                or result.get('sequence') != body['sequence'] or result.get('time') != body['time']
                or result.get('pixelSha256') != pixel_sha or result.get('kind') != kind
                or result.get('width') != width or result.get('height') != height
                or result.get('algorithm') != ALGORITHM or result.get('displayOnly') is not True
                or type(result.get('countKnown')) is not bool or type(result.get('requiresDetection')) is not bool
                or not isinstance(result.get('reason'), str) or not re.fullmatch(r'[A-Za-z]{1,80}', result['reason'])
                or not isinstance(result.get('tracks'), list) or len(result['tracks']) > 6):
            raise FaceLocationError(502, '跟踪回执与当前原帧不一致')
        clean = []
        for item in result['tracks']:
            box = item.get('box') if isinstance(item, dict) else None
            anchor = item.get('anchor') if isinstance(item, dict) else None
            if (not isinstance(box, dict) or set(box) != {'x', 'y', 'w', 'h'}
                    or not all(finite(v, 0, 1) for v in box.values())
                    or box['w'] <= 0 or box['h'] <= 0 or box['x']+box['w'] > 1.000001 or box['y']+box['h'] > 1.000001
                    or not isinstance(item.get('trackId'), str) or not re.fullmatch(r'[a-f0-9]{20}', item['trackId'])
                    or item.get('evidenceKind') not in ('Detection', 'Tracking')
                    or not isinstance(anchor, dict) or anchor.get('model') != scope.model
                    or type(anchor.get('sequence')) is not int or not 1 <= anchor['sequence'] <= body['sequence']
                    or not finite(anchor.get('time'), 0, body['time'])
                    or not isinstance(anchor.get('pixelSha256'), str) or not re.fullmatch(r'[a-f0-9]{64}', anchor['pixelSha256'])
                    or not finite(anchor.get('score'), .5 if kind == 'person' else .9, 1)
                    or not finite(item.get('appearanceCorrelation'), -1, 1)
                    or not finite(item.get('minimumCellCorrelation'), -1, 1)):
                raise FaceLocationError(502, '跟踪显示框无效')
            if item['evidenceKind'] == 'Detection' and (anchor['sequence'] != body['sequence'] or anchor['time'] != body['time'] or anchor['pixelSha256'] != pixel_sha):
                raise FaceLocationError(502, '检测锚点不是当前原帧')
            if item['evidenceKind'] == 'Tracking' and (anchor['sequence'] >= body['sequence'] or anchor['time'] >= body['time']):
                raise FaceLocationError(502, '跟踪锚点顺序无效')
            clean.append({'trackId': item['trackId'], 'box': dict(box), 'evidenceKind': item['evidenceKind'],
                          'anchor': {k: anchor[k] for k in ('sequence', 'time', 'pixelSha256', 'score', 'model')},
                          'appearanceCorrelation': item['appearanceCorrelation'], 'minimumCellCorrelation': item['minimumCellCorrelation']})
        if len({r['trackId'] for r in clean}) != len(clean):
            raise FaceLocationError(502, '跟踪编号重复')
        return clean

    def _work(self, owner, body):
        work_started = time.perf_counter()
        stage_ms = {name: 0. for name in ('decode', 'prepare', 'personDetect', 'faceDetect', 'personCore', 'faceCore',
                                         'personRecoveryDetect', 'faceRecoveryDetect', 'personRecoveryCore', 'faceRecoveryCore')}
        phone_evidence, phone_evidence_available = [], False
        def person_detection():
            nonlocal phone_evidence, phone_evidence_available
            located = PersonLocations.locations(SimpleNamespace(detect=self.person), image)
            if self.include_phone_evidence:
                # 只带走本次已经运行的完整80类检测；不增加推理，也不跨帧保存手机证据。
                phone_evidence = [{'box': dict(row['box']), 'score': row['score']} for row in located['phones']]
                phone_evidence_available = True
            return located['people']
        def elapsed(started):
            return round(max(0., (time.perf_counter()-started)*1000), 3)
        def timed(stage, operation, *args, **values):
            started = time.perf_counter()
            try:
                return operation(*args, **values)
            finally:
                stage_ms[stage] += elapsed(started)
        key = (owner, body['session'])
        self._expire()
        state = self.states.get(key)
        if state and (state['source'] != body['source'] or state['generation'] != body['generation']):
            raise FaceLocationError(409, '换源或换代必须使用新的跟踪会话')
        if state and (body['sequence'] <= state['sequence'] or body['time'] <= state['time']):
            self._drop(key)
            raise FaceLocationError(409, '跟踪帧顺序已失效，请重新采集')
        if state is None and len(self.states) >= MAX_SESSIONS:
            raise FaceLocationError(429, '跟踪会话已达到节点上限')
        try:
            image = timed('decode', self._image, body['image'])
        except Exception:
            self._drop(key)
            raise
        height, width = image.shape[:2]
        kinds = ('person', 'face')
        scopes = [self._scope(owner, body, kind) for kind in kinds]
        now = self.clock()
        # 原帧顺序、时间缺口与尺寸是整条流的连续性约束；其余重检条件各kind独立。
        # 人体超时不能刷新有效脸的锚点/ID，脸丢失也不能反向重置有效人体。
        reset_reason = ('NewSession' if state is None else 'FrameGap' if body['time']-state['time'] > FRAME_GAP_SECONDS
                        else 'SequenceGap' if body['sequence'] != state['sequence']+1
                        else 'ShapeChange' if state['shape'] != image.shape else None)
        previous = [state['kinds'][kind] if state else None for kind in kinds]
        def anchor_due(kind, old):
            if kind == 'person' and old and old.get('emptyDetectWall') is not None:
                # 全空期间仍按真实墙钟限流；跳播/序号缺口后的检测不能绕过预算。
                # core仍检查当前序号/PTS/形状并清旧状态，只有检测准入需要等待。
                if now-old['emptyDetectWall'] < EMPTY_PERSON_RETRY_SECONDS:
                    return 'Tracking'
                return reset_reason or 'EmptyPersonRetry'
            if reset_reason:
                return reset_reason
            if old['anchorTime'] is None:
                return 'NoAcceptedAnchor'
            if old['needsDetection']:
                return 'PreviousFailure'
            if body['time']-old['anchorTime'] >= ANCHOR_SECONDS:
                return 'MediaAnchorAge'
            return 'WallAnchorAge' if now-old['anchorWall'] >= ANCHOR_SECONDS else 'Tracking'
        due_reasons = [anchor_due(kind, old) for kind, old in zip(kinds, previous)]
        anchors = [reason != 'Tracking' for reason in due_reasons]
        recovery_reasons = dict.fromkeys(kinds)
        preparing = time.perf_counter()
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        usable = bool(float(gray.std()) > 2 and cv2.Laplacian(gray, cv2.CV_32F).var() > 3)
        detections = [None, None]
        pixel_sha = hashlib.sha256(memoryview(image)).hexdigest()
        stage_ms['prepare'] = elapsed(preparing)
        failed_reasons = ('TrackingLost', 'AmbiguousTrackingOverlap', 'FrameDiscontinuity',
                          'TrackingDeadlineExceeded', 'UnusableImage')
        try:
            if usable:
                # 只运行该kind确实需要的检测器；两项仍使用原阈值、原图坐标与既有白名单。
                if anchors[0]:
                    detections[0] = timed('personDetect', person_detection)
                if anchors[1]:
                    detections[1] = timed('faceDetect', FaceLocations.locations, SimpleNamespace(detect=self.detect), image)['faces']
            results = []
            for index, (scope, items) in enumerate(zip(scopes, detections)):
                result = timed(scope.kind+'Core', self.tracker.step, scope, image, sequence=body['sequence'], media_time=body['time'], detections=items)
                # 先核验原回执，不能借重新检测掩盖错误帧绑定或无效核心协议。
                self._tracks(result, scope.kind, scope, body, pixel_sha, width, height)
                recoverable = (result['reason'] == 'TrackingLost'
                               or scope.kind == 'face' and result['reason'] == 'TrackingDeadlineExceeded')
                if usable and not anchors[index] and recoverable:
                    # 正常失跟与人脸预算失败可补一次真实检测；人体预算失败留待下一帧。
                    # 人体已超预算时不能在同帧再堆检测+初始化，挤占独立有效脸的吞吐。
                    # core已消费本sequence，须先清本scope再锚定同一原图，绝不继承旧匿名ID。
                    self.tracker.clear(scope)
                    anchors[index] = True
                    recovery_reasons[scope.kind] = result['reason']
                    items = (timed('personRecoveryDetect', person_detection)
                             if scope.kind == 'person' else timed('faceRecoveryDetect', FaceLocations.locations, SimpleNamespace(detect=self.detect), image)['faces'])
                    result = timed(scope.kind+'RecoveryCore', self.tracker.step, scope, image, sequence=body['sequence'], media_time=body['time'], detections=items)
                if result.get('reason') in failed_reasons:
                    # 正常失跟/预算失败只销毁当前kind，保留另一个kind的真实原帧跟踪。
                    # 复锚仍超250ms时保持未知；不重试、不放宽预算、不借旧目标数宣告已知。
                    self.tracker.clear(scope)
                    result = {**result, 'tracks': [], 'countKnown': False, 'requiresDetection': True}
                results.append(result)
            people, faces = [self._tracks(result, scope.kind, scope, body, pixel_sha, width, height) for result, scope in zip(results, scopes)]
        except Exception:
            # 参数/检测器/协议异常仍是整张回执拒绝；沿原安全合同清两kind，不降格为局部成功。
            for scope in scopes:
                self.tracker.clear(scope)
            self.states.pop(key, None)
            raise
        reasons = [result['reason'] for result in results]
        accepted_anchors = [bool(wanted and usable and result['countKnown']) for wanted, result in zip(anchors, results)]
        next_kinds = {}
        for kind, old, result, rows, accepted in zip(kinds, previous, results, (people, faces), accepted_anchors):
            needs = result['reason'] in failed_reasons or bool(old and result['reason'] == 'AwaitingDetection' and old['targets'] > 0)
            # 真正空脸仍按原2秒周期复查；空person按500ms墙钟门重试，均不逐帧重跑。
            next_kinds[kind] = {'needsDetection': needs, 'targets': len(rows),
                                'anchorTime': body['time'] if accepted else old['anchorTime'] if old else None,
                                'anchorWall': self.clock() if accepted else old['anchorWall'] if old else now,
                                'emptyDetectWall': (now if not rows else None) if kind == 'person' and accepted
                                else old.get('emptyDetectWall') if old else None}
        self.states[key] = {'source': body['source'], 'generation': body['generation'], 'sequence': body['sequence'], 'time': body['time'],
                            'shape': image.shape, 'wall': self.clock(), 'scopes': scopes, 'kinds': next_kinds}
        result = {'people': people, 'faces': faces, 'valid': usable, 'quality': 'Usable' if usable else 'Unusable',
                'personCountKnown': results[0]['countKnown'], 'faceCountKnown': results[1]['countKnown'],
                'personReason': reasons[0], 'faceReason': reasons[1],
                'requiresDetection': any(item['needsDetection'] for item in next_kinds.values()),
                'anchor': any(accepted_anchors), 'personAnchor': accepted_anchors[0], 'faceAnchor': accepted_anchors[1],
                'trackingDiagnostics': {'anchorDueReason': dict(zip(kinds, due_reasons)), 'recoveryReason': recovery_reasons,
                                        'stageMs': {**stage_ms, 'total': elapsed(work_started)}},
                'pixelSha256': pixel_sha, 'width': width, 'height': height}
        if self.include_phone_evidence:
            result.update(phones=phone_evidence, phoneEvidenceAvailable=phone_evidence_available)
        return result

    async def locate(self, owner, body):
        if (not isinstance(owner, str) or not 1 <= len(owner) <= 256
                or not isinstance(body, dict) or set(body) != {'session', 'source', 'generation', 'sequence', 'time', 'image'}
                or any(not isinstance(body.get(k), str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', body[k]) for k in ('session', 'source'))
                or any(type(body.get(k)) is not int or not 1 <= body[k] <= 2147483647 for k in ('generation', 'sequence'))
                or not finite(body.get('time'), 0, 1e9) or not isinstance(body.get('image'), str) or not 1 <= len(body['image']) <= 1024*1024):
            raise FaceLocationError(400, '跟踪原帧参数无效')
        # 原帧及绑定在进入异步边界前冻结，后续签名不能读取调用者修改过的字典。
        body = dict(body)
        await self.start()
        if self.lock.locked():
            raise FaceLocationError(429, '上一跟踪帧尚未结束，请采集新帧重试')
        async with self.lock:
            if self.closed:
                raise FaceLocationError(503, '跟踪服务正在关闭')
            started = self.clock()
            future = asyncio.get_running_loop().run_in_executor(self.pool, self._work, owner, dict(body))
            try:
                result = await asyncio.wait_for(asyncio.shield(future), 4)
            except (asyncio.CancelledError, asyncio.TimeoutError) as error:
                # 重复取消不能提前释放 native 准入；失去响应的帧也不能继续作下一帧的锚点。
                while not future.done():
                    try:
                        await asyncio.shield(future)
                    except asyncio.CancelledError:
                        continue
                    except Exception:
                        break
                if future.done() and not future.cancelled():
                    future.exception()
                self._drop((owner, body['session']))
                if isinstance(error, asyncio.CancelledError):
                    raise error
                raise FaceLocationError(504, '本次服务端跟踪超时') from None
            except TrackingError as error:
                raise FaceLocationError(error.status, '跟踪未完成：'+error.reason) from None
            except FaceLocationError:
                raise
            except Exception:
                raise FaceLocationError(502, '跟踪计算未完成') from None
            data = {'protocol': PROTOCOL, 'action': self.action, 'displayOnly': True, 'owner': owner, 'tenant': self.config['tenant'],
                    **{k: body[k] for k in ('session', 'source', 'generation', 'sequence', 'time')},
                    'imageSha256': hashlib.sha256(body['image'].encode()).hexdigest(), 'frameId': secrets.token_hex(16),
                    'wallTimeMs': round(time.time()*1000), 'model': self.model, 'modelSha256': self.model_sha,
                    'faceModel': FACE_MODEL, 'algorithm': ALGORITHM, 'nodeVersion': self.node_version,
                    'elapsedMs': round((self.clock()-started)*1000), **result}
            raw = json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
            signature = base64.b64encode(hmac.new(self.config['signing_key'].encode(), (PROTOCOL+'\n'+raw).encode(), hashlib.sha256).digest()).decode()
            return {**data, 'observation': raw, 'signature': signature}

    async def close(self):
        self.closed = True
        if self.reaper:
            self.reaper.cancel()
            try:
                await self.reaper
            except asyncio.CancelledError:
                pass
            self.reaper = None
        async with self.lock:
            self.states.clear()
            self.tracker.close()
            self.pool.shutdown(wait=False, cancel_futures=True)
