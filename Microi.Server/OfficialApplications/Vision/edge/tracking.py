"""有界服务端像素跟踪；只产生当前原帧的匿名显示框，不产生考勤或身份事实。"""
from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
from itertools import product
import math
import secrets
import threading
import time
from typing import Callable

import cv2
import numpy as np

ALGORITHM = 'OpenCV-KCF+validated-LK-face384-relative-rest640+validated-pixel-NN-reanchor+bounded-local-refinement/9'
PROTOCOL = 'VisionTrackingFrame/1'
WORK_MAX_EDGE = 640
WORK_MAX_PIXELS = 230400
LARGE_ROI_WORK_MAX_EDGE = 384
LARGE_ROI_WORK_MAX_PIXELS = 82944
LARGE_FACE_MIN_AREA_FRACTION = 65536 / (1280 * 720)
LARGE_FACE_MIN_SHORT_FRACTION = 96 / 720
# 与已有定位器一致；跟踪组件不能降低检测门槛来制造持续出框。
DETECTION_MINIMUM = {'person': .5, 'face': .9}


class TrackingError(Exception):
    def __init__(self, status: int, reason: str):
        super().__init__(reason)
        self.status, self.reason = status, reason


@dataclass(frozen=True)
class TrackingScope:
    """由可信路由组装；tenant/owner 不能直接取自请求正文。"""
    tenant: str
    owner: str
    session: str
    generation: str
    source: str
    model: str
    kind: str

    def __post_init__(self):
        for name in ('tenant', 'owner', 'session', 'generation', 'source', 'model'):
            value = getattr(self, name)
            if not isinstance(value, str) or not 1 <= len(value) <= 256:
                raise TrackingError(400, 'InvalidScope')
        if self.kind not in DETECTION_MINIMUM:
            raise TrackingError(400, 'InvalidScopeKind')

    @property
    def stream_key(self):
        # 同一用户的同一流换代、换源或换模型，旧代状态必须销毁。
        return self.tenant, self.owner, self.session, self.kind


@dataclass(frozen=True)
class TrackingLimits:
    max_sessions: int = 4
    max_targets: int = 6
    max_width: int = 1280
    max_height: int = 1280
    max_pixels: int = 1280 * 720
    max_idle_seconds: float = 3.0
    max_frame_gap_seconds: float = .6
    max_anchor_age_seconds: float = 2.5
    max_step_ms: float = 250.0
    appearance_minimum: float = .55
    appearance_cell_minimum: float = .20
    association_iou_minimum: float = .25
    ambiguity_margin: float = .10
    overlap_maximum: float = .65

    def __post_init__(self):
        integers = (self.max_sessions, self.max_targets, self.max_width,
                    self.max_height, self.max_pixels)
        if any(type(v) is not int or v < 1 for v in integers):
            raise ValueError('Tracking limits must be positive integers')
        if self.max_sessions > 16 or self.max_targets > 30:
            raise ValueError('Tracking allocation exceeds hard limits')
        scalars = (self.max_idle_seconds, self.max_frame_gap_seconds,
                   self.max_anchor_age_seconds, self.max_step_ms)
        if any(not math.isfinite(v) or v <= 0 for v in scalars):
            raise ValueError('Tracking time limits must be finite and positive')
        thresholds = (self.appearance_minimum, self.appearance_cell_minimum,
                      self.association_iou_minimum, self.ambiguity_margin,
                      self.overlap_maximum)
        if any(not math.isfinite(v) or not 0 < v <= 1 for v in thresholds):
            raise ValueError('Tracking quality limits must lie in (0, 1]')


@dataclass
class _Track:
    identifier: str
    tracker: object
    box: tuple
    template: np.ndarray | None
    anchor: dict
    correlation: float = 1.0
    cell_correlation: float = 1.0
    flow_points: np.ndarray | None = None
    flow_fallbacks: int = 0


@dataclass
class _Stream:
    scope: TrackingScope
    shape: tuple
    sequence: int = 0
    media_time: float = -1.0
    wall_time: float = 0.0
    tracks: list = field(default_factory=list)
    gray: np.ndarray | None = None


def _iou(a, b):
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    intersection = max(0, min(ax + aw, bx + bw) - max(ax, bx)) * max(0, min(ay + ah, by + bh) - max(ay, by))
    return intersection / max(1e-12, aw * ah + bw * bh - intersection)


class _BoundedKCF:
    """仅缩小 KCF 的工作图；外观复核、摘要和显示框仍属于原始完整图片。

    KCF 对大近景 ROI 的 FFT 成本可超过有效期。初始化时固定缩放和坐标变换，
    不能每张图改变比例；一旦尺寸不连续就拒绝。不会保留原图或修改检测门槛。
    """
    def __init__(self, image, box=None, kind='person'):
        self.source_shape = image.shape
        height, width = image.shape[:2]
        # 大近景脸 ROI 压低 FFT 工作量；人体纹理/小远景仍保留640档，避免细节退化。
        # 档位由锚点ROI的相对面积/短边决定；同画面等比640/1280采样不能反向切回更大工作图。
        # 这只是计算档位，不是识别阈值；整条轨迹固定，不随当前跟踪框动态跳档。
        self.large_roi = (kind == 'face' and box is not None
                          and box[2] * box[3] / (width * height) >= LARGE_FACE_MIN_AREA_FRACTION
                          and min(box[2:]) / min(width, height) >= LARGE_FACE_MIN_SHORT_FRACTION)
        edge = LARGE_ROI_WORK_MAX_EDGE if self.large_roi else WORK_MAX_EDGE
        pixels = LARGE_ROI_WORK_MAX_PIXELS if self.large_roi else WORK_MAX_PIXELS
        scale = min(1., edge / max(width, height), math.sqrt(pixels / (width * height)))
        self.work_size = max(1, math.floor(width * scale)), max(1, math.floor(height * scale))
        self.sx, self.sy = self.work_size[0] / width, self.work_size[1] / height
        self.native = cv2.TrackerKCF_create()

    def _image(self, image):
        if image.shape != self.source_shape:
            raise cv2.error('KCF source dimensions changed')
        return image if self.work_size == (image.shape[1], image.shape[0]) else cv2.resize(image, self.work_size, interpolation=cv2.INTER_AREA)

    def init(self, image, box):
        x, y, w, h = box
        left, top = round(x * self.sx), round(y * self.sy)
        right, bottom = round((x + w) * self.sx), round((y + h) * self.sy)
        if (right - left < 8 or bottom - top < 8 or left < 0 or top < 0
                or right > self.work_size[0] or bottom > self.work_size[1]):
            return False
        return self.native.init(self._image(image), (left, top, right - left, bottom - top))

    def update(self, image):
        ok, box = self.native.update(self._image(image))
        if not ok:
            return False, (0., 0., 0., 0.)
        x, y, w, h = box
        return True, (x / self.sx, y / self.sy, w / self.sx, h / self.sy)


class CurrentFrameTracker:
    """单次同步调用处理一张真实原帧；路由须等待 native 工作排空后释放请求锁。

    无录像帧列表、无外观搜索回放、无身份/向量库。person每流保留一张最多
    230400字节灰度图、每目标最多48角点；原始图片不留存。总灰度上限为
    max_sessions*230400字节，总角点为max_sessions*max_targets*48*2*4字节。
    繁忙直接429，不积压旧画面。
    """
    def __init__(self, limits: TrackingLimits | None = None, *, clock: Callable = time.monotonic):
        self.limits = limits or TrackingLimits()
        self.clock = clock
        self._streams = {}
        self._lock = threading.Lock()
        self._closed = False
        if not callable(getattr(cv2, 'TrackerKCF_create', None)):
            raise RuntimeError('A single OpenCV contrib-headless installation with KCF is required')

    def clear(self, scope: TrackingScope | None = None):
        """调用者取消/隐藏/换源后清状态；锁繁忙时拒绝，不能与 native 并发清理。"""
        if not self._lock.acquire(blocking=False):
            raise TrackingError(429, 'TrackerBusy')
        try:
            if scope is None:
                self._streams.clear()
            else:
                self._streams.pop(scope, None)
        finally:
            self._lock.release()

    def close(self):
        # 服务关闭时由线程外 await executor 排空后调用，禁止强杀 OpenCV 工作线程。
        with self._lock:
            self._closed = True
            self._streams.clear()

    def inspect(self):
        """仅返回资源计数；不含用户、来源、图片或检测框。"""
        with self._lock:
            return {'sessions': len(self._streams),
                    'targets': sum(len(s.tracks) for s in self._streams.values()),
                    'templateBytes': sum(t.template.nbytes for s in self._streams.values() for t in s.tracks if t.template is not None),
                    'retainedFrames': sum(s.gray is not None for s in self._streams.values()),
                    'retainedOriginalFrames': 0,
                    'retainedGrayBytes': sum(s.gray.nbytes for s in self._streams.values() if s.gray is not None),
                    'flowPointBytes': sum(t.flow_points.nbytes for s in self._streams.values() for t in s.tracks if t.flow_points is not None),
                    'flowFallbacks': sum(t.flow_fallbacks for s in self._streams.values() for t in s.tracks),
                    'closed': self._closed}

    def step(self, scope: TrackingScope, image: np.ndarray, *, sequence: int,
             media_time: float, detections: list | None = None):
        """detections=None 表示只有像素跟踪；[] 表示原阈值检测器确实返回零目标。

        传入检测框沿用已有 normalized xywh + score 协议。检测与此 image 必须为
        同一帧；迟到锚点不能在此处套用到新图。HTTP/HMAC/原始 PTS 绑定由外层负责。
        """
        if not self._lock.acquire(blocking=False):
            raise TrackingError(429, 'TrackerBusy')
        try:
            return self._step(scope, image, sequence, media_time, detections)
        finally:
            self._lock.release()

    def _step(self, scope, image, sequence, media_time, detections):
        if self._closed:
            raise TrackingError(503, 'TrackerClosed')
        if not isinstance(scope, TrackingScope):
            raise TrackingError(400, 'InvalidScope')
        if (type(sequence) is not int or not 1 <= sequence <= 2147483647
                or type(media_time) not in (int, float) or not math.isfinite(media_time)
                or not 0 <= media_time <= 1e9):
            self._streams.pop(scope, None)
            raise TrackingError(400, 'InvalidFrameOrder')
        if (not isinstance(image, np.ndarray) or image.dtype != np.uint8
                or image.ndim != 3 or image.shape[2] != 3
                or min(image.shape[:2]) < 16 or image.shape[1] > self.limits.max_width
                or image.shape[0] > self.limits.max_height
                or image.shape[0] * image.shape[1] > self.limits.max_pixels
                or not image.flags.c_contiguous):
            self._streams.pop(scope, None)
            raise TrackingError(400, 'InvalidFrameImage')
        started = self.clock()
        for key in list(self._streams):
            if started - self._streams[key].wall_time > self.limits.max_idle_seconds:
                del self._streams[key]
        for key in list(self._streams):
            if key != scope and key.stream_key == scope.stream_key:
                del self._streams[key]
        state = self._streams.get(scope)
        if state and (sequence <= state.sequence or media_time <= state.media_time):
            del self._streams[scope]
            raise TrackingError(409, 'OutOfOrderFrameCleared')
        reason = None
        if state and (sequence != state.sequence + 1
                      or media_time - state.media_time > self.limits.max_frame_gap_seconds
                      or image.shape != state.shape):
            reason = 'FrameDiscontinuity'
            state.tracks.clear()
            state.gray = None
        if state is None:
            if len(self._streams) >= self.limits.max_sessions:
                raise TrackingError(429, 'TrackerSessionLimit')
            state = _Stream(scope=scope, shape=image.shape)
            self._streams[scope] = state
        last_pixel_wall = state.wall_time
        previous_gray, state.gray = state.gray, None
        state.sequence, state.media_time, state.wall_time, state.shape = sequence, media_time, started, image.shape
        pixel_sha = hashlib.sha256(memoryview(image)).hexdigest()
        base = {'protocol': PROTOCOL, 'sequence': sequence, 'time': media_time,
                'pixelSha256': pixel_sha, 'width': image.shape[1], 'height': image.shape[0],
                'algorithm': ALGORITHM, 'kind': scope.kind, 'displayOnly': True}
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        if float(gray.std()) <= 2 or float(cv2.Laplacian(gray, cv2.CV_32F).var()) <= 3:
            state.tracks.clear()
            return self._result(base, state, False, 'UnusableImage')
        parsed = None
        if detections is not None:
            try:
                parsed = self._detections(detections, image, scope.kind)
            except TrackingError:
                state.tracks.clear()
                raise
            if len(parsed) > self.limits.max_targets:
                state.tracks.clear()
                return self._result(base, state, False, 'TargetBudgetExceeded')
            if self._overlapping([item['box'] for item in parsed]):
                state.tracks.clear()
                return self._result(base, state, False, 'AmbiguousDetections')
        previous, lost = state.tracks, False
        flow_gray = self._flow_gray(gray) if scope.kind == 'person' and (previous or parsed) else None
        moved = []
        for track in previous:
            if track.template is None:
                lost = True
                continue
            if self._expired(track, started, media_time):
                # 当前原帧有新检测时，允许最近有效像素参与匿名关联；旧框不能直接续期。
                # 仍需下方当前 KCF、原始外观以及 _associate 的 IoU/一对一检查，
                # 最终框/摘要来自本帧检测。无新检测、源锚过期或最近像素过期仍拒绝。
                fresh_anchor_association = (bool(parsed)
                    and 0 <= media_time - track.anchor['time'] <= self.limits.max_anchor_age_seconds
                    and 0 <= started - last_pixel_wall <= self.limits.max_anchor_age_seconds)
                if not fresh_anchor_association:
                    lost = True
                    continue
            kcf_box = None
            refinement_init_failed = False
            try:
                ok, box = track.tracker.update(image) if track.tracker is not None else (False, None)
                kcf_box = box if ok and self._valid_box(box, image) else None
                quality = self._appearance(track.template, image, box) if kcf_box is not None else None
            except cv2.error:
                quality = None
            if (quality is None and scope.kind == 'person' and kcf_box is not None
                    and parsed != [] and not self._over_budget(started)):
                refined = self._refine_box(track.template, image, kcf_box, track.box, started)
                if refined is not None and not self._over_budget(started):
                    proposed, refined_quality = refined
                    replacement = self._new_tracker(image, proposed, scope.kind)
                    refinement_init_failed = replacement is None
                    if replacement is not None and not self._over_budget(started):
                        box, quality, track.tracker = proposed, refined_quality, replacement
                        # 仅当前像素box/flow更新；template、anchor/_wall、ID仍来自原真实NN。
            if (quality is None and scope.kind == 'person' and not refinement_init_failed
                    and not self._over_budget(started)):
                proposal = self._flow_box(previous_gray, flow_gray, track.flow_points, track.box, image)
                quality = self._appearance(track.template, image, proposal) if proposal is not None else None
                if self._over_budget(started):
                    state.tracks.clear()
                    return self._result(base, state, False, 'TrackingDeadlineExceeded')
                if quality is not None:
                    box = proposal
                    # LK只提出当前真实像素ROI；原initial外观门通过后才重建KCF。
                    # 检测锚/TTL/ID不刷新，不伪造本帧Detection。
                    track.tracker = self._new_tracker(image, box, scope.kind)
                    track.flow_fallbacks += 1
            if quality is None:
                lost = True
            else:
                track.box, track.correlation, track.cell_correlation = tuple(box), *quality
                track.flow_points = self._flow_features(flow_gray, box, image) if scope.kind == 'person' else None
                moved.append(track)
            if self._over_budget(started):
                state.tracks.clear()
                return self._result(base, state, False, 'TrackingDeadlineExceeded')
        if self._overlapping([t.box for t in moved]):
            # 两个跟踪器锁在同一对象或交叉歧义时，不把旧轨迹身份传给新位置。
            moved = []
            lost = True
            reason = 'AmbiguousTrackingOverlap'
        if parsed is not None:
            tracks, ambiguous = self._associate(moved, parsed, image, sequence, media_time, pixel_sha, started, scope.model, scope.kind, flow_gray)
            state.tracks = tracks
            if self._over_budget(started):
                state.tracks.clear()
                return self._result(base, state, False, 'TrackingDeadlineExceeded')
            state.gray = flow_gray if any(t.flow_points is not None for t in tracks) else None
            return self._result(base, state, True, 'DetectionAnchorAnonymousIdsReset' if ambiguous else 'DetectionAnchor', detection=True)
        state.tracks = moved
        if self._over_budget(started):
            state.tracks.clear()
            return self._result(base, state, False, 'TrackingDeadlineExceeded')
        state.gray = flow_gray if any(t.flow_points is not None for t in moved) else None
        # 只有检测锚点可知完整目标数；逐像素跟踪不能证明此时没有新人员进入。
        return self._result(base, state, False, reason or ('TrackingLost' if lost else ('Tracking' if moved else 'AwaitingDetection')))

    def _expired(self, track, wall, media_time):
        return (media_time - track.anchor['time'] > self.limits.max_anchor_age_seconds
                or wall - track.anchor['_wall'] > self.limits.max_anchor_age_seconds)

    def _over_budget(self, started):
        return (self.clock() - started) * 1000 > self.limits.max_step_ms

    def _detections(self, values, image, kind):
        if not isinstance(values, list) or len(values) > 30:
            raise TrackingError(502, 'InvalidDetections')
        result = []
        height, width = image.shape[:2]
        for item in values:
            box = item.get('box') if isinstance(item, dict) else None
            score = item.get('score') if isinstance(item, dict) else None
            if (not isinstance(box, dict) or set(box) != {'x', 'y', 'w', 'h'}
                    or any(type(v) not in (int, float) or not math.isfinite(v) or not 0 <= v <= 1 for v in box.values())
                    or box['w'] <= 0 or box['h'] <= 0 or box['x'] + box['w'] > 1.000001
                    or box['y'] + box['h'] > 1.000001 or type(score) not in (int, float)
                    or not math.isfinite(score) or not DETECTION_MINIMUM[kind] <= score <= 1):
                raise TrackingError(502, 'InvalidDetections')
            pixels = tuple(int(round(v)) for v in (box['x'] * width, box['y'] * height, box['w'] * width, box['h'] * height))
            if not self._valid_box(pixels, image):
                raise TrackingError(502, 'DetectionBoxTooSmallOrOutside')
            # 重建严格白名单：检测器意外带来的 name/personId/embedding 不进入轨迹。
            result.append({'box': pixels, 'score': float(score)})
        return result

    @staticmethod
    def _valid_box(box, image):
        if len(box) != 4 or any(not math.isfinite(v) for v in box):
            return False
        x, y, w, h = box
        height, width = image.shape[:2]
        return w >= 8 and h >= 8 and x >= 0 and y >= 0 and x + w <= width and y + h <= height

    @staticmethod
    def _template(image, box):
        x, y, w, h = (int(round(v)) for v in box)
        patch = image[y:y + h, x:x + w]
        if not patch.size:
            return None
        gray = cv2.resize(cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY), (48, 64), interpolation=cv2.INTER_AREA).astype(np.float32)
        if float(gray.std()) < 6:
            return None
        return gray

    @staticmethod
    def _correlation(left, right):
        # float32 同图点积可得到 1.000001，既不符合数学域也会破坏严格签名投影。
        # 用 float64 计算并仅钳制舍入误差；这不放宽任何外观或检测门槛。
        left, right = left.astype(np.float64), right.astype(np.float64)
        a, b = left - left.mean(), right - right.mean()
        denominator = float(np.linalg.norm(a)) * float(np.linalg.norm(b))
        return max(-1., min(1., float(np.sum(a * b)) / denominator)) if denominator > 1e-6 else -1.0

    def _appearance(self, initial, image, box):
        if initial is None:
            return None
        current = self._template(image, box)
        if current is None:
            return None
        overall = self._correlation(initial, current)
        cells = [self._correlation(initial[y:y + 32, x:x + 24], current[y:y + 32, x:x + 24])
                 for y in (0, 32) for x in (0, 24)]
        # 只看整体相关性会让半边身体被遮挡的旧框继续存在，故每个分块都独立复核。
        minimum = min(cells)
        if overall < self.limits.appearance_minimum or minimum < self.limits.appearance_cell_minimum:
            return None
        return overall, minimum

    @staticmethod
    def _refinement_motion(previous, candidate, image):
        # 只约束新增局部搜索，原KCF/LK成功路径不变；按原LK的640工作尺度核位移。
        if not CurrentFrameTracker._valid_box(candidate, image):
            return False
        x, y, w, h = previous
        cx, cy, cw, ch = candidate
        if not .9 <= cw/w <= 1.1 or not .9 <= ch/h <= 1.1:
            return False
        height, width = image.shape[:2]
        scale = min(1., WORK_MAX_EDGE/max(width, height), math.sqrt(WORK_MAX_PIXELS/(width*height)))
        sx, sy = max(1, math.floor(width*scale))/width, max(1, math.floor(height*scale))/height
        motion = math.hypot((cx+cw/2-x-w/2)*sx, (cy+ch/2-y-h/2)*sy)
        return motion <= max(4., min(32., .5*max(w*sx, h*sy)))

    def _refine_box(self, initial, image, proposal, previous, started):
        if self._over_budget(started) or not self._refinement_motion(previous, proposal, image):
            return None
        passing = []
        for delta in product((-2, 0, 2), repeat=4):
            if delta == (0, 0, 0, 0):
                continue
            if self._over_budget(started):
                return None
            box = tuple(value+offset for value, offset in zip(proposal, delta))
            if not self._refinement_motion(previous, box, image):
                continue
            quality = self._appearance(initial, image, box)
            if self._over_budget(started):
                return None
            if quality is not None:
                passing.append((sum(abs(value) for value in delta), box, quality))
        if self._over_budget(started) or not passing:
            return None
        # 先核完整局部通过集，不能只挑高分掩盖另一个空间分离的纹理解。
        if any(_iou(a[1], b[1]) <= self.limits.overlap_maximum
               for index, a in enumerate(passing) for b in passing[index+1:]):
            return None
        selected = min(passing, key=lambda item: (item[0], -item[2][1], -item[2][0], *item[1]))
        return selected[1], selected[2]

    @staticmethod
    def _flow_gray(gray):
        h, w = gray.shape
        scale = min(1., WORK_MAX_EDGE/max(w, h), math.sqrt(WORK_MAX_PIXELS/(w*h)))
        size = max(1, math.floor(w*scale)), max(1, math.floor(h*scale))
        return np.ascontiguousarray(gray if size == (w, h) else cv2.resize(gray, size, interpolation=cv2.INTER_AREA))

    @staticmethod
    def _distributed(points, box):
        if points is None or len(points) < 12:
            return False
        xy = points.reshape(-1, 2)
        x, y, w, h = box
        relative = (xy-np.array([x, y]))/np.array([w, h])
        if not np.isfinite(relative).all() or np.any(relative < 0) or np.any(relative > 1):
            return False
        spans = np.ptp(relative, axis=0)
        cells = {(min(1, int(a*2)), min(2, int(b*3))) for a, b in relative}
        return spans[0] >= .35 and spans[1] >= .45 and len(cells) >= 4

    def _flow_features(self, gray, box, image):
        if gray is None:
            return None
        sx, sy = gray.shape[1]/image.shape[1], gray.shape[0]/image.shape[0]
        x, y, w, h = box[0]*sx, box[1]*sy, box[2]*sx, box[3]*sy
        margin = max(1., .05*min(w, h))
        left, top = math.ceil(x+margin), math.ceil(y+margin)
        right, bottom = math.floor(x+w-margin), math.floor(y+h-margin)
        if right-left < 8 or bottom-top < 8:
            return None
        mask = np.zeros_like(gray)
        mask[max(0, top):min(gray.shape[0], bottom), max(0, left):min(gray.shape[1], right)] = 255
        points = cv2.goodFeaturesToTrack(gray, maxCorners=48, qualityLevel=.01, minDistance=3,
                                        mask=mask, blockSize=3, useHarrisDetector=False)
        return np.ascontiguousarray(points, dtype=np.float32) if self._distributed(points, (x, y, w, h)) else None

    def _flow_box(self, previous, current, points, box, image):
        if previous is None or current is None or previous.shape != current.shape or points is None or not 12 <= len(points) <= 48:
            return None
        try:
            options = {'winSize': (15, 15), 'maxLevel': 2,
                       'criteria': (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 24, .01), 'minEigThreshold': 1e-4}
            forward, status, _ = cv2.calcOpticalFlowPyrLK(previous, current, points, None, **options)
            if forward is None or status is None:
                return None
            backward, reverse, _ = cv2.calcOpticalFlowPyrLK(current, previous, forward, None, **options)
            if backward is None or reverse is None:
                return None
            valid = ((status.reshape(-1) == 1) & (reverse.reshape(-1) == 1)
                     & np.isfinite(forward).all(axis=(1, 2)) & np.isfinite(backward).all(axis=(1, 2))
                     & (np.linalg.norm(backward-points, axis=2).reshape(-1) <= .75))
            required = max(12, math.ceil(.8*len(points)))
            if int(valid.sum()) < required:
                return None
            a, b = points[valid].reshape(-1, 2), forward[valid].reshape(-1, 2)
            matrix, inliers = cv2.estimateAffinePartial2D(a, b, method=cv2.RANSAC, ransacReprojThreshold=.75,
                                                         maxIters=1000, confidence=.99, refineIters=10)
            if matrix is None or inliers is None or not np.isfinite(matrix).all() or int(inliers.sum()) < required:
                return None
            scale = math.hypot(matrix[0, 0], matrix[1, 0])
            rotation = abs(math.degrees(math.atan2(matrix[1, 0], matrix[0, 0])))
            if not .9 <= scale <= 1.1 or rotation > 15:
                return None
            sx, sy = current.shape[1]/image.shape[1], current.shape[0]/image.shape[0]
            x, y, w, h = box[0]*sx, box[1]*sy, box[2]*sx, box[3]*sy
            selected = inliers.reshape(-1).astype(bool)
            if not self._distributed(a[selected], (x, y, w, h)):
                return None
            predicted = a[selected] @ matrix[:, :2].T+matrix[:, 2]
            residual = np.linalg.norm(predicted-b[selected], axis=1)
            if float(np.median(residual)) > .5 or float(np.max(residual)) > .750001:
                return None
            corners = np.array([[x, y], [x+w, y], [x, y+h], [x+w, y+h]]) @ matrix[:, :2].T+matrix[:, 2]
            left, top = corners.min(axis=0); width, height = np.ptp(corners, axis=0)
            if math.hypot(left+width/2-x-w/2, top+height/2-y-h/2) > max(4., min(32., .5*max(w, h))):
                return None
            if not self._distributed(b[selected], (left, top, width, height)):
                return None
            proposal = (float(left/sx), float(top/sy), float(width/sx), float(height/sy))
            return proposal if self._valid_box(proposal, image) else None
        except (cv2.error, ValueError, TypeError):
            return None

    @staticmethod
    def _new_tracker(image, box, kind):
        try:
            tracker = _BoundedKCF(image, box, kind)
            if tracker.init(image, tuple(box)) is False:
                return None
            bootstrapped, _ = tracker.update(image)
            return tracker if bootstrapped else None
        except cv2.error:
            return None

    def _overlapping(self, boxes):
        return any(_iou(a, b) > self.limits.overlap_maximum for i, a in enumerate(boxes) for b in boxes[i + 1:])

    def _associate(self, tracks, detections, image, sequence, media_time, pixel_sha, wall, model, kind, flow_gray=None):
        if kind != 'person':
            return self._associate_v6(tracks, detections, image, sequence, media_time, pixel_sha, wall, model, kind, flow_gray)
        # V7实验：tracks只来自本帧已通过原KCF/LK、整体/四格外观和TTL的moved列表。
        # 新NN框的裁剪抖动NCC可以低，但不能把低值伪装成合格；另记raw诊断。
        # 匿名续接要求更严格的当前ROI证据、高IoU/比例和双向唯一，绝不靠置信分续命。
        edges = []
        self.association_diagnostics = []
        fresh_templates = [self._template(image, item['box']) for item in detections]
        for ti, track in enumerate(tracks):
            for di, item in enumerate(detections):
                box = item['box']
                overlap = _iou(track.box, box)
                width_ratio, height_ratio = box[2]/track.box[2], box[3]/track.box[3]
                current_valid = (track.correlation >= self.limits.appearance_minimum
                                 and track.cell_correlation >= self.limits.appearance_cell_minimum
                                 and 0 <= media_time-track.anchor['time'] <= self.limits.max_anchor_age_seconds
                                 and track.anchor['sequence'] < sequence)
                current = fresh_templates[di]
                raw_overall = self._correlation(track.template, current) if current is not None else None
                raw_cells = ([self._correlation(track.template[y:y+32, x:x+24], current[y:y+32, x:x+24])
                              for y in (0, 32) for x in (0, 24)] if current is not None else None)
                eligible = (current_valid and current is not None and overlap >= .8
                            and .8 <= width_ratio <= 1.2 and .8 <= height_ratio <= 1.2)
                self.association_diagnostics.append({'oldId': track.identifier, 'newDetectionIndex': di,
                    'iou': overlap, 'widthRatio': width_ratio, 'heightRatio': height_ratio,
                    'validatedCurrentRoiOverall': track.correlation,
                    'validatedCurrentRoiMinimumCell': track.cell_correlation,
                    'rawNewNnCropOverall': raw_overall, 'rawNewNnCropCells': raw_cells,
                    'sourceAnchorAgeSeconds': media_time-track.anchor['time'], 'eligibleBeforeUniqueness': eligible})
                if eligible:
                    edges.append((ti, di))
        by_track = {ti: [di for old, di in edges if old == ti] for ti in range(len(tracks))}
        by_detection = {di: [ti for ti, new in edges if new == di] for di in range(len(detections))}
        matched = {di: tracks[ti] for ti, di in edges if len(by_track[ti]) == 1 and len(by_detection[di]) == 1}
        ambiguous = any(len(v) > 1 for v in (*by_track.values(), *by_detection.values()))
        result = []
        for di, item in enumerate(detections):
            box, template = item['box'], fresh_templates[di]
            old = matched.get(di)
            # 只有真实NN Detection才建立新template和新锚，纯Tracking代码逐字保持V6。
            # 检测相似度是新锚对本帧自身，不等于上面raw旧template到新NN裁剪的低NCC。
            tracker = self._new_tracker(image, box, kind) if template is not None else None
            anchor = {'sequence': sequence, 'time': media_time, 'pixelSha256': pixel_sha,
                      'score': item['score'], 'model': model, '_wall': wall}
            result.append(_Track(old.identifier if old else secrets.token_hex(10), tracker, box, template, anchor,
                                 flow_points=self._flow_features(flow_gray, box, image),
                                 flow_fallbacks=old.flow_fallbacks if old else 0))
        return result, ambiguous

    def _associate_v6(self, tracks, detections, image, sequence, media_time, pixel_sha, wall, model, kind, flow_gray=None):
        # 边界与初始外观同时满足才关联。双向候选若接近则重建匿名 ID，避免多人交叉错继承。
        edges = []
        for ti, track in enumerate(tracks):
            for di, item in enumerate(detections):
                overlap = _iou(track.box, item['box'])
                appearance = self._appearance(track.template, image, item['box'])
                if overlap >= self.limits.association_iou_minimum and appearance is not None:
                    edges.append((.7 * overlap + .3 * appearance[0], ti, di))
        ambiguous_tracks, ambiguous_detections = set(), set()
        for index, group in ((1, tracks), (2, detections)):
            for i in range(len(group)):
                candidates = sorted((e for e in edges if e[index] == i), reverse=True)
                if len(candidates) > 1 and candidates[0][0] - candidates[1][0] <= self.limits.ambiguity_margin:
                    ambiguous_tracks.update(e[1] for e in candidates)
                    ambiguous_detections.update(e[2] for e in candidates)
        matched, used_tracks = {}, set()
        for _, ti, di in sorted(edges, reverse=True):
            if ti in ambiguous_tracks or di in ambiguous_detections or ti in used_tracks or di in matched:
                continue
            used_tracks.add(ti)
            matched[di] = tracks[ti]
        result = []
        for di, item in enumerate(detections):
            box = item['box']
            old = matched.get(di)
            template = old.template if old else self._template(image, box)
            # 纹理不足也显示本帧检测，但不给它无法复核的跨帧跟随资格。
            # KCF第一次update仍在锚点原图完成，不把下一帧移动当成初始化。
            tracker = self._new_tracker(image, box, kind) if template is not None else None
            anchor = {'sequence': sequence, 'time': media_time, 'pixelSha256': pixel_sha,
                      'score': item['score'], 'model': model, '_wall': wall}
            result.append(_Track(old.identifier if old else secrets.token_hex(10), tracker, box, template, anchor,
                                 flow_points=self._flow_features(flow_gray, box, image) if kind == 'person' else None,
                                 flow_fallbacks=old.flow_fallbacks if old else 0))
        return result, bool(ambiguous_tracks or ambiguous_detections)

    @staticmethod
    def _result(base, state, count_known, reason, detection=False):
        width, height = base['width'], base['height']
        rows = []
        for track in state.tracks:
            x, y, w, h = track.box
            anchor = {k: v for k, v in track.anchor.items() if not k.startswith('_')}
            rows.append({'trackId': track.identifier,
                         'box': {'x': x / width, 'y': y / height, 'w': w / width, 'h': h / height},
                         'evidenceKind': 'Detection' if detection else 'Tracking', 'anchor': anchor,
                         'appearanceCorrelation': track.correlation,
                         'minimumCellCorrelation': track.cell_correlation})
        return {**base, 'tracks': rows, 'countKnown': bool(count_known), 'reason': reason,
                'requiresDetection': not rows or not count_known and reason != 'Tracking',
                'observedTrackCount': len(rows)}
