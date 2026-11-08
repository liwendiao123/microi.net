"""有界原生ROI和真实坐标回归；假检测器仅测契约，不冒充人脸准确率。"""
from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'edge'))
from visible_faces import VisibleFaces, native_head_rois, MAX_NATIVE_ROIS, MAX_TOTAL_ROI_PIXELS


def face(x, y, width, height, score=.99):
    return [x, y, width, height]+[0]*10+[score]


class ScriptedDetector:
    def __init__(self, outputs):
        self.outputs = list(outputs)
        self.images, self.sizes, self.thresholds = [], [], []

    def setInputSize(self, size):
        self.sizes.append(size)

    def setScoreThreshold(self, value):
        self.thresholds.append(value)

    def detect(self, image):
        self.images.append(image.copy())
        rows = self.outputs.pop(0) if self.outputs else None
        if isinstance(rows, BaseException):
            raise rows
        return None, None if rows is None else np.asarray(rows, np.float32)


def confirmation_rows(rows, bounds, cap):
    x1, y1, x2, y2 = bounds
    scale = min(cap, 640/(x2-x1), 640/(y2-y1))
    return [[*(value*scale for value in row[:4]), *row[4:]] for row in rows]


class VisibleFaceTests(unittest.TestCase):
    def test_independent_global_face_without_any_body_is_preserved(self):
        detector = ScriptedDetector([[face(100, 70, 40, 50)]])
        rows = VisibleFaces(detector).locations(np.zeros((720, 1280, 3), np.uint8))
        self.assertEqual(len(rows), 1); self.assertEqual(len(detector.images), 1)
        self.assertEqual(detector.sizes, [(640, 640)])
        self.assertEqual(rows[0]['box'], {'x': 100/640, 'y': 70/360, 'w': 40/640, 'h': 50/360})
        self.assertNotIn('subjectId', rows[0]); self.assertNotIn('embedding', rows[0])

    def test_native_anchor_pixels_are_preserved_and_only_real_face_is_returned(self):
        image = np.random.default_rng(17).integers(0, 256, (480, 640, 3), dtype=np.uint8)
        person = {'box': {'x': .5, 'y': .25, 'w': .2, 'h': .5}, 'score': .95}
        bounds = (294, 96, 474, 240); raw = [face(50, 32, 40, 44)]
        detector = ScriptedDetector([None, raw, confirmation_rows(raw, bounds, 2), confirmation_rows(raw, bounds, 4)])
        rows = VisibleFaces(detector).locations(image, [person])
        self.assertEqual(native_head_rois(image.shape, [person], []), [(294, 96, 474, 240)])
        np.testing.assert_array_equal(detector.images[1][:144, :180], image[96:240, 294:474])
        self.assertTrue(np.all(detector.images[1][144:] == 0))
        self.assertEqual(detector.sizes, [(640, 640), (192, 160), (384, 288), (640, 512)])
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['box'], {'x': 344/640, 'y': 128/480, 'w': 40/640, 'h': 44/480})

    def test_original_face_pixel_gate_and_missing_confirmations_keep_unknown(self):
        person = {'box': {'x': .1, 'y': .2, 'w': .4, 'h': .7}, 'score': .95}
        detector = ScriptedDetector([None, [face(20, 20, 19, 30), face(70, 20, 30, 30, .89)]])
        rows = VisibleFaces(detector).locations(np.zeros((480, 640, 3), np.uint8), [person])
        self.assertEqual(rows, [])

    def test_global_face_coverage_skips_redundant_roi(self):
        person = {'box': {'x': .1, 'y': .1, 'w': .5, 'h': .8}, 'score': .95}
        detector = ScriptedDetector([[face(100, 70, 40, 40)]])
        rows = VisibleFaces(detector).locations(np.zeros((480, 640, 3), np.uint8), [person])
        self.assertEqual(len(rows), 1); self.assertEqual(len(detector.images), 1)

    def test_edge_rois_map_visible_faces_inside_source_and_reject_padding(self):
        person = {'box': {'x': .92, 'y': .65, 'w': .08, 'h': .35}, 'score': .95}
        bounds = native_head_rois((720, 1280, 3), [person], [])[0]
        x1, y1, x2, y2 = bounds
        self.assertEqual(x2, 1280)
        raw = [face(15, 30, 25, 26), face(x2-x1+2, 20, 30, 30), face(-15, 30, 25, 26)]
        detector = ScriptedDetector([None, raw, confirmation_rows(raw, bounds, 2), confirmation_rows(raw, bounds, 4)])
        rows = VisibleFaces(detector).locations(np.zeros((720, 1280, 3), np.uint8), [person])
        self.assertEqual(len(rows), 1)
        b = rows[0]['box']; self.assertAlmostEqual(b['x'], (x1+15)/1280)
        self.assertAlmostEqual(b['y'], (y1+30)/720)
        self.assertLessEqual(b['x']+b['w'], 1); self.assertLessEqual(b['y']+b['h'], 1)

    def test_overlapping_rois_deduplicate_same_real_face_but_keep_two_faces(self):
        people = [{'box': {'x': x, 'y': .2, 'w': .3, 'h': .6}, 'score': .95} for x in (.2, .22)]
        bounds = native_head_rois((480, 640, 3), people, [])
        first, second = bounds
        source_x, source_y = 200, 150
        raw_first = [face(source_x-first[0], source_y-first[1], 30, 32)]
        raw_second = [face(source_x-second[0], source_y-second[1], 30, 32), face(source_x+45-second[0], source_y-second[1], 30, 32)]
        detector = ScriptedDetector([None, raw_first, confirmation_rows(raw_first, first, 2), confirmation_rows(raw_first, first, 4),
            raw_second, confirmation_rows(raw_second, second, 2), confirmation_rows(raw_second, second, 4)])
        rows = VisibleFaces(detector).locations(np.zeros((480, 640, 3), np.uint8), people)
        self.assertEqual(len(rows), 2)
        self.assertEqual([r['box']['x'] for r in rows], [200/640, 245/640])

    def test_head_rois_are_bounded_and_never_created_from_missing_or_weak_people(self):
        people = [{'box': {'x': (i % 6)/6, 'y': (i//6)/4, 'w': .1, 'h': .2}, 'score': .9} for i in range(24)]
        rois = native_head_rois((720, 1280, 3), people, [])
        self.assertLessEqual(len(rois), MAX_NATIVE_ROIS)
        self.assertLessEqual(sum((x2-x1)*(y2-y1) for x1, y1, x2, y2 in rois), MAX_TOTAL_ROI_PIXELS)
        self.assertEqual(native_head_rois((720, 1280, 3), [], []), [])
        self.assertEqual(native_head_rois((720, 1280, 3), [{**people[0], 'score': .49}], []), [])
        with self.assertRaises(ValueError): native_head_rois((720, 1280, 3), people*2, [])
        with self.assertRaises(ValueError): native_head_rois((720, 1280, 3), [{'box': {'x': -1, 'y': 0, 'w': 1, 'h': 1}, 'score': .95}], [])

    def test_invalid_frame_and_non_finite_nn_outputs_never_invent_faces(self):
        detector = ScriptedDetector([[face(20, 20, 30, 30, float('nan')), face(20, 20, -1, 30)]])
        self.assertEqual(VisibleFaces(detector)(np.zeros((320, 320, 3), np.uint8)), [])
        with self.assertRaises(ValueError): VisibleFaces(detector)(np.zeros((16, 16, 4), np.uint8))
        self.assertEqual(VisibleFaces(None)(np.zeros((320, 320, 3), np.uint8)), [])

    def test_roi_needs_three_matching_real_detections_and_never_inflates_score(self):
        image = np.zeros((480, 640, 3), np.uint8)
        person = {'box': {'x': .5, 'y': .25, 'w': .2, 'h': .5}, 'score': .95}
        bounds = native_head_rois(image.shape, [person], [])[0]
        anchor = [face(50, 32, 40, 44, .7)]
        middle = confirmation_rows([face(50, 32, 40, 44, .86)], bounds, 2)
        large = confirmation_rows([face(50, 32, 40, 44, .9)], bounds, 4)
        detector = ScriptedDetector([None, anchor, middle, large])
        service = VisibleFaces(detector); rows = service.locations(image, [person])
        self.assertEqual(len(rows), 1); self.assertAlmostEqual(rows[0]['score'], .7, places=6)
        self.assertEqual(service.last_calls, 4); self.assertEqual(detector.thresholds, [.9, .6, .85, .85, .9])
        for outputs in ([None, anchor], [None, anchor, middle],
                        [None, anchor, confirmation_rows([face(50, 32, 40, 44, .84)], bounds, 2), large],
                        [None, anchor, middle, confirmation_rows([face(110, 32, 40, 44, .95)], bounds, 4)]):
            self.assertEqual(VisibleFaces(ScriptedDetector(outputs)).locations(image, [person]), [])

    def test_roi_budget_rotates_by_source_sequence_without_old_face_reuse(self):
        people = [{'box': {'x': x/10, 'y': .2, 'w': .08, 'h': .3}, 'score': .95} for x in range(6)]
        first = native_head_rois((720, 1280, 3), people, [], sequence=1)
        second = native_head_rois((720, 1280, 3), people, [], sequence=2)
        self.assertEqual(len(first), 4); self.assertEqual(len(second), 4)
        self.assertNotEqual(first, second); self.assertTrue(any(bounds not in first for bounds in second))
        self.assertEqual(first, native_head_rois((720, 1280, 3), people, [], sequence=1))
        for bad in (0, True, '1'):
            with self.assertRaises(ValueError): native_head_rois((720, 1280, 3), people, [], sequence=bad)

    def test_roi_native_failure_restores_global_detector_threshold(self):
        person = {'box': {'x': .5, 'y': .25, 'w': .2, 'h': .5}, 'score': .95}
        detector = ScriptedDetector([None, RuntimeError('fixture failure')])
        with self.assertRaises(RuntimeError): VisibleFaces(detector).locations(np.zeros((480, 640, 3), np.uint8), [person])
        self.assertEqual(detector.thresholds[-1], .9)

    def test_two_identical_capped_scales_cannot_confirm_a_large_weak_roi(self):
        person = {'box': {'x': .15, 'y': .1, 'w': .5, 'h': .8}, 'score': .95}
        # 此ROI长边448，2x与4x都只能映为640/448；不能重复同一tensor获得确认。
        detector = ScriptedDetector([None, [face(80, 60, 40, 44, .8)]])
        service = VisibleFaces(detector)
        self.assertEqual(service.locations(np.zeros((480, 640, 3), np.uint8), [person]), [])
        self.assertEqual(service.last_calls, 2)

    def test_four_roi_limit_bounds_neural_work_and_all_input_shapes(self):
        image = np.zeros((720, 1280, 3), np.uint8)
        people = [{'box': {'x': x/10, 'y': .2, 'w': .08, 'h': .3}, 'score': .95} for x in range(6)]
        outputs = [None]
        for bounds in native_head_rois(image.shape, people, []):
            raw = [face(25, 30, 25, 26, .95)]
            outputs.extend([raw, confirmation_rows(raw, bounds, 2), confirmation_rows(raw, bounds, 4)])
        detector = ScriptedDetector(outputs); service = VisibleFaces(detector)
        rows = service.locations(image, people)
        self.assertEqual(len(rows), 4); self.assertEqual(service.last_calls, 13)
        for w, h in detector.sizes:
            self.assertLessEqual(max(w, h), 640); self.assertEqual(w % 32, 0); self.assertEqual(h % 32, 0)


if __name__ == '__main__':
    unittest.main()
