"""现有BYTE的纯数据合同；不加载模型、不执行NN。"""
import copy
import ast
import json
import pathlib
import sys
import unittest

import numpy as np

sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
from body_relative_faces import BodyRelativeFaces
from realtime_frames import RealtimeFrames


def factory(): return RealtimeFrames._tracker('face')
def adapter(tracker, faces, width, height, session): return RealtimeFrames._rows(tracker, faces, width, height, session, 'face')
def body(key='a'*20, x=.2, y=.2, w=.2, h=.5, score=.9): return {'id': key, 'box': {'x': x, 'y': y, 'w': w, 'h': h}, 'score': score}
def face(parent, rx=.3, ry=.1, rw=.2, rh=.15, score=.8):
    b = parent['box']
    return {'box': {'x': b['x']+rx*b['w'], 'y': b['y']+ry*b['h'], 'w': rw*b['w'], 'h': rh*b['h']}, 'score': score}


class Tests(unittest.TestCase):
    def make(self): return BodyRelativeFaces(factory, adapter)

    def test_cpu_and_cuda_images_include_required_parent_module(self):
        edge=pathlib.Path(__file__).resolve().parents[1]/'edge'
        for name in ('Dockerfile','Dockerfile.cuda'):
            with self.subTest(image=name):
                lines=(edge/name).read_text(encoding='utf-8').splitlines()
                self.assertTrue(any(line.startswith('COPY ') and
                    'body_relative_faces.py' in line.split()[1:-1] and line.endswith(' /app/') for line in lines))

    def test_deployment_bundle_includes_required_parent_module(self):
        app=pathlib.Path(__file__).resolve().parents[1]
        bundle=app.parents[2]/'Microi.Server/tools/vision-deployment/build_bundle.py'
        tree=ast.parse(bundle.read_text(encoding='utf-8'))
        names={node.value for node in ast.walk(tree) if isinstance(node,ast.Constant) and isinstance(node.value,str)}
        self.assertIn('body_relative_faces.py',names)

    def test_explicit_geometry_body_policy_does_not_change_face_or_numeric_gates(self):
        geometry=RealtimeFrames._tracker('body',score_fusion=False)
        legacy=RealtimeFrames._tracker('body')
        face_tracker=RealtimeFrames._tracker('face')
        self.assertTrue(geometry.args.mot20)
        self.assertFalse(legacy.args.mot20)
        self.assertFalse(face_tracker.args.mot20)
        for tracker in (geometry,legacy):
            self.assertEqual(tracker.args.track_thresh,.5)
            self.assertEqual(tracker.args.match_thresh,.8)
            self.assertEqual(tracker.weak_match_thresh,.7)
            self.assertEqual(tracker.weak_relaxed_min_score,.2)
            self.assertEqual(tracker.det_thresh,.6)
        with self.assertRaises(ValueError):RealtimeFrames._tracker('face',score_fusion=False)
        with self.assertRaises(ValueError):RealtimeFrames._tracker('body',score_fusion=1)

    def test_real_seq11_12_relative_id_stable_while_original_world_adapter_reassigns(self):
        fixture = json.loads((pathlib.Path(__file__).parent / 'fixtures' / 'face-association.json').read_text(encoding='utf-8'))
        tracker = self.make(); original = factory(); grouped_ids = []; global_ids = []
        for frame in fixture['frames']:
            before = copy.deepcopy(frame)
            result = tracker.update(frame['faces'], frame['people'], 1920, 1080, 'recorded-seq11-12', frame['sourceTime'])
            legacy = adapter(original, frame['faces'], 1920, 1080, 'recorded-seq11-12')
            self.assertEqual(frame, before); self.assertEqual(len(result), 1); self.assertEqual(len(legacy), 1)
            self.assertEqual(result[0]['box'], frame['faces'][0]['box']); self.assertEqual(result[0]['score'], frame['faces'][0]['score'])
            grouped_ids.append(result[0]['id']); global_ids.append(legacy[0]['id'])
        self.assertEqual(len(set(grouped_ids)), 1); self.assertEqual(len(set(global_ids)), 2)

    def test_two_current_body_groups_cross_world_positions_without_cross_parent_comparison(self):
        tracker = self.make(); first = [body('a'*20, x=.1), body('b'*20, x=.6)]
        rows1 = tracker.update([face(p) for p in first], first, 1920, 1080, 'cross', 0)
        ids1 = {round(row['box']['x'], 3): row['id'] for row in rows1}
        second = [body('a'*20, x=.6), body('b'*20, x=.1)]
        rows2 = tracker.update([face(p) for p in second], second, 1920, 1080, 'cross', .5)
        ids2 = {round(row['box']['x'], 3): row['id'] for row in rows2}
        self.assertEqual(ids1[.16], ids2[.66]); self.assertEqual(ids1[.66], ids2[.16]); self.assertEqual(len(tracker.groups), 2)

    def test_empty_current_face_frame_never_outputs_old_box_or_prediction(self):
        tracker = self.make(); p = body(); self.assertEqual(len(tracker.update([face(p)], [p], 1920, 1080, 'empty', 0)), 1)
        self.assertEqual(tracker.update([], [p], 1920, 1080, 'empty', .5), [])

    def test_weak_current_body_falls_back_to_existing_global_adapter(self):
        tracker = self.make(); p = body(score=.49); f = face(p)
        rows = tracker.update([f], [p], 1920, 1080, 'weak-body', 0)
        self.assertEqual(len(rows), 1); self.assertEqual(tracker.groups, {})
        self.assertEqual(rows[0]['box'], f['box']); self.assertEqual(rows[0]['score'], f['score'])

    def test_overlapping_or_duplicate_parent_evidence_cannot_force_parent_binding(self):
        for people in ([body('a'*20), body('b'*20)], [body('a'*20), body('b'*20, score=.1)], [body('a'*20), body('a'*20, x=.6)]):
            with self.subTest(people=people):
                tracker = self.make(); rows = tracker.update([face(people[0])], people, 1920, 1080, 'ambiguous', 0)
                self.assertEqual(len(rows), 1); self.assertEqual(tracker.groups, {})

    def test_current_original_score_and_box_unchanged_in_weak_face_association(self):
        tracker = self.make(); p = body(); tracker.update([face(p)], [p], 1920, 1080, 'actual-only', 0)
        candidate = face(p, score=.4); before = copy.deepcopy(candidate)
        rows = tracker.update([candidate], [p], 1920, 1080, 'actual-only', .5)
        self.assertEqual(len(rows), 1); self.assertEqual(rows[0]['box'], candidate['box']); self.assertEqual(rows[0]['score'], .4)
        self.assertEqual(candidate, before); self.assertNotIn('subjectId', rows[0])

    def test_capacity30_and_source6s_cleanup_with_global_fallback(self):
        tracker = self.make()
        people = [body(f'{i+1:020x}', x=.02+(i%5)*.19, y=.02+(i//5)*.15, w=.12, h=.12) for i in range(30)]
        self.assertEqual(len(tracker.update([face(p) for p in people], people, 1920, 1080, 'capacity', 0)), 30)
        extra = body('f'*20)
        self.assertEqual(len(tracker.update([face(extra)], [extra], 1920, 1080, 'capacity', 1)), 1)
        self.assertEqual(len(tracker.groups), 30); self.assertNotIn('f'*20, tracker.groups)
        tracker.update([face(extra)], [extra], 1920, 1080, 'capacity', 6.001)
        self.assertEqual(set(tracker.groups), {'f'*20})

    def test_session_fence_clear_close_and_reconstruction_drop_all_old_groups(self):
        tracker = self.make(); p = body(); first = tracker.update([face(p)], [p], 1920, 1080, 'old', 0)[0]['id']
        with self.assertRaises(ValueError): tracker.update([face(p)], [p], 1920, 1080, 'other', .5)
        tracker.clear(); self.assertEqual(tracker.groups, {})
        second = tracker.update([face(p)], [p], 1920, 1080, 'other', .5)[0]['id']; self.assertNotEqual(first, second)
        tracker.close(); self.assertEqual(tracker.groups, {})
        with self.assertRaises(RuntimeError): tracker.update([face(p)], [p], 1920, 1080, 'other', 1)
        fresh = self.make(); self.assertEqual(fresh.update([], [p], 1920, 1080, 'fresh', 0), [])

    def test_unmatched_injected_old_prediction_cannot_become_current_output(self):
        class Track:
            frame_id = 1; score = .8; track_id = 1; tracklet_len = 1
            last_detection_tlwh = np.asarray([.7, .7, .2, .2])
        class WrongTracker:
            frame_id = 0; removed_stracks = []; tracked_stracks = []
            def update(self, values, info, size): self.frame_id += 1; self.tracked_stracks = [Track()]
        tracker = BodyRelativeFaces(WrongTracker, lambda *args: [])
        p = body(); self.assertEqual(tracker.update([face(p)], [p], 1920, 1080, 'prediction', 0), [])

    def test_unmatched_global_adapter_old_row_is_also_discarded(self):
        wrong = {'id': '0'*20, 'box': {'x': .01, 'y': .01, 'w': .02, 'h': .02}, 'score': .8, 'evidenceKind': 'Detection'}
        tracker = BodyRelativeFaces(factory, lambda *args: [wrong])
        self.assertEqual(tracker.update([face(body())], [], 1920, 1080, 'global-old', 0), [])


if __name__ == '__main__': unittest.main()
