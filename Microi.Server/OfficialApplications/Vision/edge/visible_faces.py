"""全局独立脸检与可信人体ROI三次真实检测一致性，仅产生显示候选。"""
import math

import cv2
import numpy as np


MAX_NATIVE_ROIS = 4
MAX_ROI_PIXELS = 262144
MAX_TOTAL_ROI_PIXELS = 524288
MIN_NATIVE_FACE_EDGE = 20
MIN_FACE_SCORE = .9
FACE_PIPELINE = 'yunet-global-and-roi-agreement-v3'


def _box(value):
    return (isinstance(value, dict) and set(value) == {'x', 'y', 'w', 'h'}
            and all(type(x) in (int, float) and math.isfinite(x) and 0 <= x <= 1 for x in value.values())
            and value['w'] > 0 and value['h'] > 0
            and value['x'] + value['w'] <= 1.000001 and value['y'] + value['h'] <= 1.000001)


def _intersection(a, b):
    return max(0., min(a['x']+a['w'], b['x']+b['w'])-max(a['x'], b['x'])) * max(0., min(a['y']+a['h'], b['y']+b['h'])-max(a['y'], b['y']))


def native_head_rois(shape, people, faces, *, sequence=1):
    """只看可信当帧人体及全局脸框；不使用截图坐标、历史框或模型的身份猜测。"""
    height, width = shape[:2]
    if not isinstance(people, (list, tuple)) or len(people) > 30:
        raise ValueError('FaceParentEvidenceInvalid')
    if type(sequence) is not int or not 1 <= sequence <= 2147483647:
        raise ValueError('FaceSequenceInvalid')
    candidates = []
    for index, person in enumerate(people):
        if not isinstance(person, dict) or not _box(person.get('box')):
            raise ValueError('FaceParentEvidenceInvalid')
        score = person.get('score')
        if type(score) not in (int, float) or not math.isfinite(score) or not .5 <= score <= 1:
            continue
        body = person['box']; x, y, bw, bh = body['x']*width, body['y']*height, body['w']*width, body['h']*height
        if bw < 24 or bh < 64:
            continue
        # 已由独立全局脸检覆盖的人体不重复推理，把有限预算用于尚未观察到脸的头部。
        if any(body['x'] <= f['box']['x']+f['box']['w']/2 <= body['x']+body['w']
               and body['y'] <= f['box']['y']+f['box']['h']/2 <= body['y']+.5*body['h']
               and _intersection(body, f['box']) >= .8*f['box']['w']*f['box']['h'] for f in faces):
            continue
        x1, y1 = max(0, math.floor(x-.2*bw)), max(0, math.floor(y-.1*bh))
        x2, y2 = min(width, math.ceil(x+1.2*bw)), min(height, math.ceil(y+.5*bh))
        pixels = (x2-x1)*(y2-y1)
        if min(x2-x1, y2-y1) < 16 or pixels > MAX_ROI_PIXELS:
            continue
        candidates.append((-bw*bh, index, (x1, y1, x2, y2), pixels))
    # 有限ROI不能始终被几个大背身人占住；按受信原帧sequence稳定轮转。
    # 同帧重放不会产生新的选区，未轮到的目标保持未知，不挪用上帧脸框。
    ordered = sorted(candidates)
    if ordered:
        offset = (sequence-1) % len(ordered)
        ordered = ordered[offset:]+ordered[:offset]
    chosen, pixels, seen = [], 0, set()
    for _, _, bounds, size in ordered:
        if bounds in seen or len(chosen) >= MAX_NATIVE_ROIS or pixels+size > MAX_TOTAL_ROI_PIXELS:
            continue
        chosen.append(bounds); seen.add(bounds); pixels += size
    return chosen


def square_context_region(bounds, width, height):
    """仅重新取同一原图上下文；不补像素、不依赖脸位置或历史证据。"""
    x1, y1, x2, y2 = bounds
    side = max(x2-x1, y2-y1)
    if side <= 0 or side > min(width, height):
        return None
    left = max(0, min(width-side, math.floor((x1+x2-side)/2)))
    top = max(0, min(height-side, math.floor((y1+y2-side)/2)))
    return (left, top, left+side, top+side)


class VisibleFaces:
    def __init__(self, detector):
        self.detector = detector
        self.last_calls = 0
        self._native_raw_empty = None

    def _region(self, image, bounds, *, scale_cap=1., score_threshold=MIN_FACE_SCORE):
        self._native_raw_empty = None
        x0, y0, x2, y2 = bounds; crop = image[y0:y2, x0:x2]
        height, width = image.shape[:2]; rh, rw = crop.shape[:2]
        # 尺度规范化只服务检测器；20px门始终映回原始来源像素，不能把插值当新细节。
        scale = min(scale_cap, 640/rw, 640/rh)
        sw, sh = max(1, round(rw*scale)), max(1, round(rh*scale))
        # 保留旧全局640方形预处理；ROI只补stride32边，不给小头部反复算大块空背景。
        # 所有pass长边仍≤640，原像素门和跨尺度几何门不因padding优化而放宽。
        pw, ph = (640, 640) if bounds == (0, 0, width, height) else ((sw+31)//32*32, (sh+31)//32*32)
        canvas = np.zeros((ph, pw, 3), np.uint8)
        canvas[:sh, :sw] = cv2.resize(crop, (sw, sh))
        self.detector.setInputSize((pw, ph))
        self.detector.setScoreThreshold(score_threshold)
        self.last_calls += 1
        _, found = self.detector.detect(canvas)
        # 仅标记本次原生调用是否真正无raw；20px/分数/非法框被拒绝不等于raw为空。
        self._native_raw_empty = found is None or len(found) == 0
        if found is None:
            return []
        faces = []
        for row in found[:30]:
            if len(row) < 15 or not np.isfinite(row[:15]).all():
                continue
            x, y, bw, bh = map(float, row[:4]); score = float(row[14])
            if not score_threshold <= score <= 1 or bw <= 0 or bh <= 0:
                continue
            left, top, right, bottom = max(0., x), max(0., y), min(float(sw), x+bw), min(float(sh), y+bh)
            if right <= left or bottom <= top or (right-left)*(bottom-top) < .8*bw*bh:
                continue
            if min((right-left)/scale, (bottom-top)/scale) < MIN_NATIVE_FACE_EDGE:
                continue
            faces.append({'box': {'x': (x0+left/scale)/width, 'y': (y0+top/scale)/height,
                                  'w': (right-left)/scale/width, 'h': (bottom-top)/scale/height}, 'score': round(score, 5)})
        return faces

    def __call__(self, image):
        return self.locations(image)

    @staticmethod
    def _iou(a, b):
        common = _intersection(a, b)
        return common/max(1e-12, a['w']*a['h']+b['w']*b['h']-common)

    def _roi_agreement(self, image, bounds, native):
        """原生几何锚必须另有2x/4x真实检测一致；确认阈值与原输出分数规则不变。"""
        longest = max(bounds[2]-bounds[0], bounds[3]-bounds[1])
        if min(4., 640/longest) <= min(2., 640/longest)*1.05:
            return []
        medium = self._region(image, bounds, scale_cap=2., score_threshold=.85)
        if not medium:
            return []
        large = self._region(image, bounds, scale_cap=4., score_threshold=.85)
        agreed = []
        for anchor in native:
            confirmations = [(second, third) for second in medium for third in large
                if self._iou(anchor['box'], second['box']) >= .5
                and self._iou(anchor['box'], third['box']) >= .5
                and self._iou(second['box'], third['box']) >= .5]
            if not confirmations:
                continue
            second, third = max(confirmations, key=lambda pair: min(pair[0]['score'], pair[1]['score']))
            agreed.append({'box': dict(anchor['box']), 'score': min(anchor['score'], second['score'], third['score'])})
        return agreed

    def locations(self, image, people=(), sequence=1):
        if self.detector is None:
            return []
        if (not isinstance(image, np.ndarray) or image.dtype != np.uint8 or image.ndim != 3
                or image.shape[2] != 3 or min(image.shape[:2]) < 16):
            raise ValueError('FaceFrameInvalid')
        height, width = image.shape[:2]; self.last_calls = 0
        self._native_raw_empty = None
        try:
            # 旧全局.9入口保持独立，零人体时仍可检出真实近脸。
            faces = self._region(image, (0, 0, width, height))
            selected = native_head_rois(image.shape, people, faces, sequence=sequence)
            empty = []
            for index, bounds in enumerate(selected):
                # 兼容未提供raw标记的旧_region覆写：未知必须保持未知，不能沿用上次调用标记。
                self._native_raw_empty = None
                native = self._region(image, bounds, score_threshold=.6)
                if not native:
                    if self._native_raw_empty is True:
                        empty.append((index, bounds))
                    continue
                faces.extend(self._roi_agreement(image, bounds, native))
            pixels = sum((b[2]-b[0])*(b[3]-b[1]) for b in selected)
            # 原选区已占4块则不追第5块。仅当前原native真正空的选区可竞争一次面积优先补检。
            # 先预留最坏3次调用与完整square源像素；失败后不继续换其它裁图试到命中。
            if len(selected) < MAX_NATIVE_ROIS:
                for _, bounds in sorted(empty, key=lambda item: -(item[1][2]-item[1][0])*(item[1][3]-item[1][1])):
                    square = square_context_region(bounds, width, height)
                    if square is None or square == bounds or square in selected:
                        continue
                    size = (square[2]-square[0])*(square[3]-square[1])
                    if (size > MAX_ROI_PIXELS or pixels+size > MAX_TOTAL_ROI_PIXELS
                            or self.last_calls+3 > 1+MAX_NATIVE_ROIS*3):
                        continue
                    native = self._region(image, square, score_threshold=.6)
                    if native:
                        faces.extend(self._roi_agreement(image, square, native))
                    break
        finally:
            self._native_raw_empty = None
            self.detector.setScoreThreshold(MIN_FACE_SCORE)
        # 跨ROI只去重真实脸框，绝不以人体上部或历史轨迹补造脸。
        kept = []
        for row in sorted(faces, key=lambda f: -f['score']):
            a = row['box']; area = a['w']*a['h']
            if any(_intersection(a, b['box']) / max(1e-12, area+b['box']['w']*b['box']['h']-_intersection(a, b['box'])) >= .4 for b in kept):
                continue
            kept.append(row)
        return kept[:30]
