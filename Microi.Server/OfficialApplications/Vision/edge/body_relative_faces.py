"""隔离候选：当前唯一人体内相对坐标只用于BYTE关联；输出仍是本帧原脸框/分数。"""
import hashlib
import math
import re

import numpy as np


def _box(box):
    return (isinstance(box, dict) and set(box) == {'x', 'y', 'w', 'h'}
        and all(type(box[k]) in (int, float) and math.isfinite(box[k]) and 0 <= box[k] <= 1 for k in box)
        and box['w'] > 0 and box['h'] > 0 and box['x'] + box['w'] <= 1.000001 and box['y'] + box['h'] <= 1.000001)


def _parent(face, people):
    box = face['box']; cx, cy = box['x'] + box['w']/2, box['y'] + box['h']/2
    possible = []
    for person in people:
        body = person.get('box')
        if not _box(body): continue
        common = max(0., min(body['x']+body['w'], box['x']+box['w'])-max(body['x'], box['x'])) * max(0., min(body['y']+body['h'], box['y']+box['h'])-max(body['y'], box['y']))
        if body['x'] <= cx <= body['x']+body['w'] and body['y'] <= cy <= body['y']+.5*body['h'] and common >= .8*box['w']*box['h']:
            possible.append(person)
    if len(possible) != 1: return None
    parent = possible[0]; score = parent.get('score'); key = parent.get('id')
    # 弱人体不能授予parent；重叠时也不忽略弱框强行选人，只回原global通道。
    if (not isinstance(key, str) or not re.fullmatch('[a-f0-9]{20}', key)
        or sum(p.get('id') == key for p in people) != 1
        or type(score) not in (int, float) or not math.isfinite(score) or not .5 <= score <= 1): return None
    return parent


class BodyRelativeFaces:
    max_groups = 30
    inactive_source_seconds = 6.

    def __init__(self, tracker_factory, global_row_adapter, *, global_tracker=None):
        self.factory, self.global_rows = tracker_factory, global_row_adapter
        self.global_tracker = global_tracker if global_tracker is not None else tracker_factory()
        self.groups = {}; self.session = None; self.last_time = -math.inf; self.closed = False

    def clear(self):
        if self.closed: raise RuntimeError('FaceParentTrackerClosed')
        self.groups.clear(); self.global_tracker = self.factory(); self.session = None; self.last_time = -math.inf

    def close(self):
        self.groups.clear(); self.global_tracker = None; self.session = None; self.closed = True

    def update(self, faces, people, width, height, session, source_time):
        if self.closed: raise RuntimeError('FaceParentTrackerClosed')
        if (not isinstance(faces, (list, tuple)) or len(faces) > 30 or not isinstance(people, (list, tuple)) or len(people) > 30
            or not isinstance(session, str) or not 1 <= len(session) <= 80
            or type(source_time) not in (int, float) or not math.isfinite(source_time) or not 0 <= source_time <= 1e9
            or source_time < self.last_time or self.session not in (None, session)):
            raise ValueError('FaceParentScopeInvalid')
        for face in faces:
            if (not isinstance(face, dict) or not _box(face.get('box')) or type(face.get('score')) not in (int, float)
                or not math.isfinite(face['score']) or not 0 <= face['score'] <= 1): raise ValueError('FaceParentCandidateInvalid')
        if any(not isinstance(person, dict) for person in people): raise ValueError('FaceParentPeopleInvalid')
        self.session, self.last_time = session, source_time
        for key in list(self.groups):
            if source_time - self.groups[key]['active'] > self.inactive_source_seconds: self.groups.pop(key)
        assigned, fallback = {}, []
        for face in faces:
            parent = _parent(face, people)
            if parent is None or parent['id'] not in self.groups and len(self.groups) >= self.max_groups:
                fallback.append(face); continue
            key = parent['id']
            if key not in self.groups: self.groups[key] = {'tracker': self.factory(), 'active': source_time}
            self.groups[key]['active'] = source_time
            assigned.setdefault(key, []).append((face, parent['box']))
        output = []
        for key, group in self.groups.items():
            current = assigned.get(key, [])
            values = []
            for face, body in current:
                box = face['box']; x = (box['x']-body['x'])/body['w']; y = (box['y']-body['y'])/body['h']
                w, h = box['w']/body['w'], box['h']/body['h']
                # 保留原face bridge 1.5倍搜索窗；仅将单位变成当前body，绝不输出此搜索窗。
                values.append([x-w*.25, y-h*.25, x+w*1.25, y+h*1.25, face['score']])
            array = np.asarray(values, dtype=float).reshape(-1, 5)
            tracker = group['tracker']; tracker.update(array, (1, 1), (1, 1))
            tracker.removed_stracks = tracker.removed_stracks[-64:]
            used = set()
            for track in tracker.tracked_stracks:
                if track.frame_id != tracker.frame_id: continue
                actual = np.asarray(track.last_detection_tlwh, dtype=float)
                matches = []
                for i, candidate in enumerate(array):
                    xywh = np.asarray([candidate[0], candidate[1], candidate[2]-candidate[0], candidate[3]-candidate[1]])
                    if i not in used and np.max(np.abs(actual-xywh)) <= 1e-9 and abs(float(track.score)-current[i][0]['score']) <= 1e-6: matches.append(i)
                if not matches: continue  # 预测或旧框不能匹回当前候选时，保持空而非造脸。
                i = matches[0]; used.add(i); face = current[i][0]; track.is_activated = True
                output.append({'id': hashlib.sha256((session+':face-body:'+key+':'+str(track.track_id)).encode()).hexdigest()[:20],
                    'box': dict(face['box']), 'score': face['score'],
                    'evidenceKind': 'Detection' if track.tracklet_len == 0 else 'AssociatedDetection'})
        # 原global适配器仍处理无唯一parent/弱人体/容量降级，亦只允许一对一当前原候选输出。
        used = set()
        for row in self.global_rows(self.global_tracker, fallback, width, height, session):
            matches = [i for i, face in enumerate(fallback) if i not in used
                and abs(row['score']-face['score']) <= 1e-6 and all(abs(row['box'][k]-face['box'][k]) <= 1e-9 for k in ('x', 'y', 'w', 'h'))]
            if not matches: continue
            i = matches[0]; used.add(i); face = fallback[i]
            output.append({'id': row['id'], 'box': dict(face['box']), 'score': face['score'], 'evidenceKind': row['evidenceKind']})
        return sorted(output, key=lambda row: -row['score'])[:30]
