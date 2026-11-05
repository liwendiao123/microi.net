"""使用真实 KCF 和确定性图片的跟踪测试；不调用人员模型，不代表客户准确率。"""
import dataclasses
import hashlib
import json
import pathlib
import sys
import time
import unittest

ROOT = pathlib.Path(__file__).resolve().parent
EDGE = ROOT.parent / 'edge'
if EDGE.is_dir():
    sys.path.insert(0, str(EDGE))
import cv2
import numpy as np
from tracking import CurrentFrameTracker, TrackingError, TrackingLimits, TrackingScope, _BoundedKCF, _iou

cv2.setNumThreads(1)


class Clock:
    def __init__(self):
        self.value = 100.
    def __call__(self):
        return self.value
    def advance(self, seconds):
        self.value += seconds


def scope(**values):
    return dataclasses.replace(TrackingScope('itdos', 'ordinary-user', 'camera-1', 'generation-1',
                                             'camera-source', 'registered-detector-sha', 'person'), **values)


def texture(seed=1, width=60, height=100):
    # 真正的像素纹理，不向跟踪器传入期望位移或下一帧位置。
    return np.random.default_rng(seed).integers(0, 255, (height, width, 3), dtype=np.uint8)


def scene(objects=(), *, width=320, height=240):
    frame = np.full((height, width, 3), 65, np.uint8)
    for y in range(0, height, 20):
        cv2.line(frame, (0, y), (width - 1, y), (70, 70, 70), 1)
    for patch, x, y in objects:
        h, w = patch.shape[:2]
        x0, y0, x1, y1 = max(0, x), max(0, y), min(width, x + w), min(height, y + h)
        if x1 > x0 and y1 > y0:
            frame[y0:y1, x0:x1] = patch[y0 - y:y1 - y, x0 - x:x1 - x]
    return frame


def detection(x=100, y=80, w=60, h=100, *, width=320, height=240, score=.95, **extra):
    return {'box': {'x': x / width, 'y': y / height, 'w': w / width, 'h': h / height},
            'score': score, **extra}


def pixels(row, width=320, height=240):
    b = row['box']
    return b['x'] * width, b['y'] * height, b['w'] * width, b['h'] * height


class PixelTrackingTests(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.tracker = CurrentFrameTracker(clock=self.clock)
        self.patch = texture()
        self.scope = scope()
        self.first = scene([(self.patch, 100, 80)])
    def tearDown(self):
        self.tracker.close()
    def step(self, seq, image, detections=None, at=None, **kwargs):
        self.clock.advance(.2)
        return self.tracker.step(self.scope, image, sequence=seq,
                                 media_time=(seq - 1) * .2 if at is None else at,
                                 detections=detections, **kwargs)
    def anchor(self):
        return self.step(1, self.first, [detection()])

    def test_real_pixels_move_and_redetection_keeps_anonymous_id(self):
        first = self.anchor()['tracks'][0]
        overlaps = []
        for seq in range(2, 13):
            x, y = 100 + 3 * (seq - 1), 80 + (seq - 1)
            result = self.step(seq, scene([(self.patch, x, y)]), [detection(x, y)] if seq == 7 else None)
            self.assertEqual(len(result['tracks']), 1, result)
            row = result['tracks'][0]
            self.assertEqual(row['trackId'], first['trackId'])
            overlaps.append(_iou(pixels(row), (x, y, 60, 100)))
            self.assertEqual(row['anchor']['sequence'], 7 if seq >= 7 else 1)
            self.assertNotIn('score', row)
            self.assertNotIn('confidence', row)
        self.assertGreater(min(overlaps), .90)

    def test_two_people_one_to_one_reassociation_ignores_detection_order(self):
        patch2 = texture(2)
        first = scene([(self.patch, 35, 80), (patch2, 205, 80)])
        a = self.step(1, first, [detection(35), detection(205)])
        moved = scene([(self.patch, 40, 80), (patch2, 200, 80)])
        b = self.step(2, moved, [detection(200), detection(40)])
        self.assertEqual([r['trackId'] for r in b['tracks']],
                         list(reversed([r['trackId'] for r in a['tracks']])))
        self.assertEqual(len({r['trackId'] for r in b['tracks']}), 2)

    def test_equal_appearance_association_ambiguity_does_not_reuse_id(self):
        tile = texture(19, width=10, height=20)
        repeated = np.tile(tile, (5, 8, 1))
        image = scene([(repeated, 90, 80)])
        initial = self.step(1, image, [detection(100)])
        result = self.step(2, image, [detection(90), detection(110)])
        self.assertEqual(len(result['tracks']), 2, result)
        self.assertEqual(result['reason'], 'DetectionAnchorAnonymousIdsReset')
        self.assertNotIn(initial['tracks'][0]['trackId'], [r['trackId'] for r in result['tracks']])

    def test_full_occlusion_removes_all_old_boxes(self):
        self.anchor()
        result = self.step(2, np.random.default_rng(77).integers(0, 255, self.first.shape, dtype=np.uint8))
        self.assertEqual(result['tracks'], [])
        self.assertFalse(result['countKnown'])
        self.assertTrue(result['requiresDetection'])

    def test_partial_occlusion_removes_the_old_box(self):
        self.anchor()
        current = self.first.copy()
        current[80:130, 100:160] = np.random.default_rng(77).integers(0, 255, (50, 60, 3), dtype=np.uint8)
        result = self.step(2, current)
        self.assertEqual(result['tracks'], [], result)
        self.assertEqual(result['reason'], 'TrackingLost')

    def test_exit_and_reentry_do_not_reuse_old_id(self):
        first = self.anchor()['tracks'][0]['trackId']
        vanished = self.step(2, scene())
        self.assertEqual(vanished['tracks'], [])
        reentered = self.step(3, self.first, [detection()])
        self.assertNotEqual(reentered['tracks'][0]['trackId'], first)

    def test_real_camera_translation_tracks_current_pixels(self):
        self.anchor()
        matrix = np.float32([[1, 0, 5], [0, 1, 3]])
        translated = cv2.warpAffine(self.first, matrix, (320, 240), borderMode=cv2.BORDER_REFLECT)
        result = self.step(2, translated)
        self.assertEqual(len(result['tracks']), 1, result)
        self.assertGreater(_iou(pixels(result['tracks'][0]), (105, 83, 60, 100)), .90)

    def test_unsupported_scale_jump_clears_instead_of_reusing_stale_box(self):
        self.anchor()
        changed = cv2.resize(self.patch, (84, 140), interpolation=cv2.INTER_LINEAR)
        result = self.step(2, scene([(changed, 88, 60)]))
        self.assertEqual(result['tracks'], [], result)
        reacquired = self.step(3, scene([(changed, 88, 60)]), [detection(88, 60, 84, 140)])
        self.assertEqual(len(reacquired['tracks']), 1)

    def test_crossing_and_overlap_clear_identity_then_new_detection_starts_new_ids(self):
        patch2 = texture(2)
        initial = self.step(1, scene([(self.patch, 50, 80), (patch2, 200, 80)]), [detection(50), detection(200)])
        crossing = scene([(self.patch, 115, 80), (patch2, 120, 80)])
        result = self.step(2, crossing, [detection(115), detection(120)])
        self.assertFalse(result['countKnown'])
        self.assertEqual(result['tracks'], [])
        self.assertEqual(result['reason'], 'AmbiguousDetections')
        separated = self.step(3, scene([(self.patch, 55, 80), (patch2, 195, 80)]), [detection(55), detection(195)])
        self.assertTrue(set(r['trackId'] for r in initial['tracks']).isdisjoint(r['trackId'] for r in separated['tracks']))

    def test_detector_zero_is_known_zero_tracking_loss_is_unknown(self):
        self.anchor()
        empty = np.random.default_rng(88).integers(45, 85, self.first.shape, dtype=np.uint8)
        zero = self.step(2, empty, [])
        self.assertTrue(zero['countKnown'])
        self.assertEqual(zero['tracks'], [])
        next_frame = self.step(3, empty)
        self.assertFalse(next_frame['countKnown'])
        self.assertEqual(next_frame['reason'], 'AwaitingDetection')

    def test_face_tracker_independent_from_person_and_clears_covered_face(self):
        body = self.anchor()
        face_scope = scope(kind='face', model='yunet-registered')
        face_image = scene([(self.patch, 100, 80)])
        initial_face = self.tracker.step(face_scope, face_image, sequence=1, media_time=0, detections=[detection(score=.99)])
        face_result = self.tracker.step(face_scope, scene(), sequence=2, media_time=.2)
        self.assertEqual(face_result['tracks'], [])
        self.assertEqual(len(self.step(2, self.first)['tracks']), 1)
        self.assertNotEqual(body['tracks'][0]['trackId'], initial_face['tracks'][0]['trackId'])

    def test_low_texture_detection_displays_only_actual_detection_frame(self):
        plain = scene([(np.full((100, 60, 3), 200, np.uint8), 100, 80)])
        first = self.step(1, plain, [detection()])
        self.assertEqual(len(first['tracks']), 1)
        self.assertEqual(first['tracks'][0]['evidenceKind'], 'Detection')
        self.assertEqual(self.step(2, plain)['tracks'], [])

    def test_identity_fields_from_detector_never_escape(self):
        result = self.step(1, self.first, [detection(name='Employee', personId='secret-person', embedding=[1, 2])])
        raw = json.dumps(result)
        self.assertNotIn('Employee', raw)
        self.assertNotIn('secret-person', raw)
        self.assertNotIn('embedding', raw)
        self.assertNotIn('owner', raw)

    def test_blank_frame_clears_and_does_not_claim_nobody(self):
        self.anchor()
        result = self.step(2, np.zeros_like(self.first))
        self.assertEqual(result['tracks'], [])
        self.assertFalse(result['countKnown'])
        self.assertEqual(result['reason'], 'UnusableImage')

    def test_sequence_gap_discards_old_state(self):
        self.anchor()
        result = self.step(3, self.first)
        self.assertEqual(result['tracks'], [])
        self.assertEqual(result['reason'], 'FrameDiscontinuity')

    def test_media_time_gap_discards_old_state(self):
        self.anchor()
        result = self.step(2, self.first, at=.8)
        self.assertEqual(result['tracks'], [])

    def test_duplicate_or_out_of_order_clears_before_reject(self):
        self.anchor()
        with self.assertRaises(TrackingError) as caught:
            self.step(1, self.first)
        self.assertEqual(caught.exception.status, 409)
        self.assertEqual(self.tracker.inspect()['targets'], 0)

    def test_dimension_change_without_new_anchor_clears(self):
        self.anchor()
        resized = cv2.resize(self.first, (320, 224))
        self.assertEqual(self.step(2, resized)['tracks'], [])

    def test_generation_source_and_model_change_do_not_inherit_tracks(self):
        for field in ('generation', 'source', 'model'):
            self.tracker.clear()
            initial = self.anchor()
            changed = dataclasses.replace(self.scope, **{field: field + '-2'})
            result = self.tracker.step(changed, self.first, sequence=1, media_time=0)
            self.assertEqual(result['tracks'], [])
            self.assertEqual(self.tracker.inspect()['sessions'], 1)
            created = self.tracker.step(changed, self.first, sequence=2, media_time=.2, detections=[detection()])
            self.assertNotEqual(created['tracks'][0]['trackId'], initial['tracks'][0]['trackId'])

    def test_owner_and_tenant_do_not_share_same_session_state(self):
        initial = self.anchor()
        for field in ('owner', 'tenant'):
            changed = dataclasses.replace(self.scope, **{field: 'other-' + field})
            no_anchor = self.tracker.step(changed, self.first, sequence=1, media_time=0)
            self.assertEqual(no_anchor['tracks'], [])
        self.assertEqual(self.tracker.inspect()['sessions'], 3)
        self.assertEqual(self.step(2, self.first)['tracks'][0]['trackId'], initial['tracks'][0]['trackId'])

    def test_wall_expiry_does_not_extend_old_box(self):
        self.anchor()
        self.clock.advance(3.1)
        result = self.step(2, self.first)
        self.assertEqual(result['tracks'], [])

    def test_anchor_maximum_age_requires_new_detection(self):
        self.anchor()
        for seq in range(2, 14):
            self.step(seq, self.first)
        expired = self.step(14, self.first)
        self.assertEqual(expired['tracks'], [])
        self.assertTrue(expired['requiresDetection'])

    def test_session_capacity_has_no_silent_eviction_of_other_users(self):
        self.anchor()
        for index in range(3):
            self.tracker.step(scope(owner='owner-' + str(index)), self.first, sequence=1, media_time=0)
        with self.assertRaises(TrackingError) as caught:
            self.tracker.step(scope(owner='excess-owner'), self.first, sequence=1, media_time=0)
        self.assertEqual(caught.exception.status, 429)
        self.assertEqual(self.tracker.inspect()['sessions'], 4)

    def test_target_capacity_clears_instead_of_silently_truncating(self):
        boxes = [detection(8 + 42 * i, 80, 20, 60) for i in range(7)]
        result = self.step(1, self.first, boxes)
        self.assertEqual(result['tracks'], [])
        self.assertFalse(result['countKnown'])
        self.assertEqual(result['reason'], 'TargetBudgetExceeded')

    def test_detector_thresholds_unchanged(self):
        for kind, score in (('person', .499), ('face', .899)):
            with self.assertRaises(TrackingError) as caught:
                self.tracker.step(scope(kind=kind), self.first, sequence=1, media_time=0, detections=[detection(score=score)])
            self.assertEqual(caught.exception.reason, 'InvalidDetections')

    def test_bad_detection_clears_state(self):
        self.anchor()
        with self.assertRaises(TrackingError):
            self.step(2, self.first, [{'box': {'x': 0., 'y': 0., 'w': float('nan'), 'h': .5}, 'score': .99}])
        self.assertEqual(self.tracker.inspect()['targets'], 0)

    def test_input_image_budget_and_dtype_are_strict(self):
        self.anchor()
        for invalid in (np.zeros((240, 320, 3), np.float32), np.zeros((2000, 2000, 3), np.uint8), self.first[:, ::-1]):
            with self.assertRaises(TrackingError):
                self.step(2, invalid)
        self.assertEqual(self.tracker.inspect()['targets'], 0)

    def test_no_frame_retention_and_bounded_small_templates(self):
        self.anchor()
        for seq in range(2, 10):
            self.step(seq, self.first)
        stats = self.tracker.inspect()
        self.assertEqual(stats['retainedFrames'], 0)
        self.assertEqual(stats['templateBytes'], 48 * 64 * 4)

    def test_real_same_image_correlations_stay_in_mathematical_range(self):
        for seed in range(64):
            patch = np.random.default_rng(seed).integers(0, 255, (64, 48), dtype=np.uint8).astype(np.float32)
            value = self.tracker._correlation(patch, patch)
            self.assertLessEqual(value, 1.)
            self.assertGreaterEqual(value, -1.)
        self.anchor()
        tracked = self.step(2, self.first)
        for row in tracked['tracks']:
            for key in ('appearanceCorrelation', 'minimumCellCorrelation'):
                self.assertTrue(-1. <= row[key] <= 1.)

    def test_large_portrait_roi_moves_in_original_coordinates_with_bounded_work_pixels(self):
        patch = cv2.resize(texture(37, width=75, height=100), (297, 397), interpolation=cv2.INTER_LINEAR)
        image = scene([(patch, 209, 408)], width=720, height=1280)
        first = self.step(1, image, [detection(209, 408, 297, 397, width=720, height=1280)])
        self.assertEqual(len(first['tracks']), 1, first)
        identity = first['tracks'][0]['trackId']
        for seq in range(2, 7):
            x = 209 + (seq - 1) * 6
            current = scene([(patch, x, 408)], width=720, height=1280)
            result = self.step(seq, current)
            self.assertEqual(len(result['tracks']), 1, result)
            self.assertEqual(result['tracks'][0]['evidenceKind'], 'Tracking')
            self.assertEqual(result['tracks'][0]['trackId'], identity)
            self.assertGreater(_iou(pixels(result['tracks'][0], 720, 1280), (x, 408, 297, 397)), .95)
            self.assertEqual(result['pixelSha256'], hashlib.sha256(memoryview(current)).hexdigest())
            self.assertEqual((result['width'], result['height']), (720, 1280))

    def test_work_budget_holds_for_portrait_landscape_square_and_never_upscales(self):
        for height, width in ((1280, 720), (720, 1280), (960, 960), (240, 320)):
            image = np.zeros((height, width, 3), np.uint8)
            tracker = _BoundedKCF(image)
            ww, wh = tracker.work_size
            self.assertLessEqual(max(ww, wh), 640)
            self.assertLessEqual(ww * wh, 230400)
            self.assertLessEqual(ww, width)
            self.assertLessEqual(wh, height)

    def test_large_roi_partial_occlusion_still_clears_at_original_resolution(self):
        patch = cv2.resize(texture(37, width=75, height=100), (297, 397), interpolation=cv2.INTER_LINEAR)
        image = scene([(patch, 209, 408)], width=720, height=1280)
        self.step(1, image, [detection(209, 408, 297, 397, width=720, height=1280)])
        occluded = image.copy()
        occluded[408:608, 209:506] = np.random.default_rng(499).integers(0, 255, (200, 297, 3), dtype=np.uint8)
        result = self.step(2, occluded)
        self.assertEqual(result['tracks'], [], result)
        self.assertFalse(result['countKnown'])
        self.assertTrue(result['requiresDetection'])

    def test_large_face_uses_384_but_small_faces_and_people_keep_640(self):
        image = np.zeros((1280, 720, 3), np.uint8)
        large_face = _BoundedKCF(image, (209, 408, 297, 397), 'face')
        self.assertEqual(large_face.work_size, (216, 384))
        self.assertLessEqual(large_face.work_size[0] * large_face.work_size[1], 82944)
        for box, kind in (((209, 408, 297, 397), 'person'), ((209, 408, 16, 32), 'face')):
            retained = _BoundedKCF(image, box, kind)
            self.assertEqual(retained.work_size, (360, 640))
            self.assertFalse(retained.large_roi)

    def test_large_face_384_tracks_original_pixels_then_clears_partial_occlusion(self):
        self.scope = dataclasses.replace(self.scope, kind='face')
        patch = cv2.GaussianBlur(cv2.resize(texture(37, width=75, height=100), (297, 397)), (9, 9), 0)
        image = scene([(patch, 209, 408)], width=720, height=1280)
        initial = self.step(1, image, [detection(209, 408, 297, 397, width=720, height=1280)])
        identity = initial['tracks'][0]['trackId']
        for seq in range(2, 7):
            x = 209 + (seq - 1) * 6
            current = scene([(patch, x, 408)], width=720, height=1280)
            result = self.step(seq, current)
            self.assertEqual(len(result['tracks']), 1, result)
            row = result['tracks'][0]
            self.assertEqual((row['trackId'], row['evidenceKind']), (identity, 'Tracking'))
            self.assertGreater(_iou(pixels(row, 720, 1280), (x, 408, 297, 397)), .90)
            self.assertEqual(result['pixelSha256'], hashlib.sha256(memoryview(current)).hexdigest())
        current[408:608, x:x + 297] = np.random.default_rng(499).integers(0, 255, (200, 297, 3), dtype=np.uint8)
        lost = self.step(7, current)
        self.assertEqual(lost['tracks'], [], lost)
        self.assertTrue(lost['requiresDetection'])

    def test_face_work_profile_is_invariant_to_proportional_source_resolution(self):
        for divisor in (1, 2):
            image = np.zeros((1280 // divisor, 720 // divisor, 3), np.uint8)
            face_box = tuple(v / divisor for v in (209, 408, 297, 397))
            large = _BoundedKCF(image, face_box, 'face')
            self.assertTrue(large.large_roi)
            self.assertEqual(large.work_size, (216, 384))
            body = _BoundedKCF(image, face_box, 'person')
            self.assertFalse(body.large_roi)
            self.assertEqual(body.work_size, (360, 640))
            small = _BoundedKCF(image, tuple(v / divisor for v in (209, 408, 16, 32)), 'face')
            self.assertFalse(small.large_roi)
            self.assertEqual(small.work_size, (360, 640))

    def test_face_source640_and1280_anchor_relative_boxes_and_original_hashes(self):
        # 只验证锚点坐标尺度，不能从等工作图推断降采样后跟踪精度相等。
        patch = cv2.GaussianBlur(cv2.resize(texture(37, width=75, height=100), (297, 397)), (9, 9), 0)
        results = []
        for divisor in (1, 2):
            active_scope = dataclasses.replace(self.scope, session='resolution-' + str(divisor), kind='face')
            full = scene([(patch, 209, 408)], width=720, height=1280)
            image = full if divisor == 1 else cv2.resize(full, (360, 640), interpolation=cv2.INTER_AREA)
            result = self.tracker.step(active_scope, image, sequence=1, media_time=0,
                detections=[detection(209, 408, 297, 397, width=720, height=1280)])
            self.assertEqual(len(result['tracks']), 1, result)
            self.assertEqual(result['pixelSha256'], hashlib.sha256(memoryview(image)).hexdigest())
            row = result['tracks'][0]
            self.assertGreater(_iou(pixels(row, 720, 1280), (209, 408, 297, 397)), .98)
            results.append(row)
        for key in ('x', 'y', 'w', 'h'):
            self.assertLessEqual(abs(results[0]['box'][key] - results[1]['box'][key]), 1 / 360)

    def test_downsampled_high_frequency_patch_drift_is_unknown_and_requires_detection(self):
        # 这是保留的支持限制，不是持续跟踪通过：此纹理在半分辨率第三帧 KCF 漂移。
        # 原六帧 positive 失败回执另行保留；用独立 NCC 证明漂移框低于原 .55 门槛。
        # 不改变跟踪器、原图、门槛或 native 输出来获得清框结果。
        self.scope = dataclasses.replace(self.scope, kind='face')
        patch = cv2.GaussianBlur(cv2.resize(texture(37, width=75, height=100), (297, 397)), (9, 9), 0)
        original_appearance = self.tracker._appearance
        observed_quality = []
        def measured(initial, image, box):
            current = self.tracker._template(image, box)
            if current is not None:
                a, b = initial.astype(np.float64), current.astype(np.float64)
                a, b = a - a.mean(), b - b.mean()
                observed_quality.append(float(np.sum(a * b)) / (np.linalg.norm(a) * np.linalg.norm(b)))
            return original_appearance(initial, image, box)
        self.tracker._appearance = measured
        for seq in range(1, 4):
            full = scene([(patch, 209 + (seq - 1) * 6, 408)], width=720, height=1280)
            image = cv2.resize(full, (360, 640), interpolation=cv2.INTER_AREA)
            result = self.step(seq, image, [detection(209, 408, 297, 397, width=720, height=1280)] if seq == 1 else None)
        self.assertTrue(observed_quality)
        self.assertLess(observed_quality[-1], .55)
        self.assertEqual(result['reason'], 'TrackingLost')
        self.assertEqual(result['tracks'], [])
        self.assertFalse(result['countKnown'])
        self.assertTrue(result['requiresDetection'])

    def _wall_pixel_replay(self, walls, detections, times=None, replacement_at=None):
        self.scope = dataclasses.replace(self.scope, kind='face')
        patch = texture(1)
        rows = []
        for seq, wall in enumerate(walls, 1):
            self.clock.value = wall
            x = 100 + (seq - 1) * 2
            current = texture(499) if seq == replacement_at else patch
            image = scene([(current, x, 80)])
            result = self.tracker.step(self.scope, image, sequence=seq,
                media_time=(seq - 1) * .5 if times is None else times[seq - 1],
                detections=[detection(x)] if seq in detections else None)
            rows.append(result)
        return rows

    def test_fresh_detector_renews_anonymous_association_after_wall_anchor_age_only(self):
        rows = self._wall_pixel_replay([100, 101.2, 102.6, 103.8, 105.2], {1, 3, 5})
        identity = rows[0]['tracks'][0]['trackId']
        for seq, result in enumerate(rows, 1):
            self.assertEqual(len(result['tracks']), 1, result)
            self.assertEqual(result['tracks'][0]['trackId'], identity)
            if seq in (1, 3, 5):
                row = result['tracks'][0]
                self.assertEqual(row['evidenceKind'], 'Detection')
                self.assertEqual(row['box'], detection(100 + (seq - 1) * 2)['box'])
                self.assertEqual(row['anchor']['sequence'], seq)
                self.assertEqual(row['anchor']['pixelSha256'], result['pixelSha256'])

    def test_exact_wall_one_point_two_alternating_detection_control_is_stable(self):
        rows = self._wall_pixel_replay([100 + i * 1.2 for i in range(6)], {1, 3, 5})
        self.assertTrue(all(row['tracks'] for row in rows))
        self.assertEqual(len({row['tracks'][0]['trackId'] for row in rows}), 1)

    def test_wall_expired_kcf_only_still_clears_with_recent_previous_pixels(self):
        result = self._wall_pixel_replay([100, 101.2, 102.6], {1})[-1]
        self.assertEqual(result['reason'], 'TrackingLost')
        self.assertEqual(result['tracks'], [])
        self.assertFalse(result['countKnown'])
        self.assertTrue(result['requiresDetection'])

    def test_fresh_detector_cannot_renew_stale_pixels_idle_gap_or_source_anchor_age(self):
        scenarios = (([100, 100.2, 102.8], [0, .5, 1.]),
                     ([100, 101.2, 104.3], [0, .5, 1.]),
                     ([100, 101.2, 102.4], [0, .5, 1.2]),
                     ([100 + i * .2 for i in range(7)], [i * .5 for i in range(7)]))
        for index, (walls, times) in enumerate(scenarios):
            self.scope = dataclasses.replace(self.scope, session='expiry-' + str(index))
            rows = self._wall_pixel_replay(walls, {1, len(walls)}, times=times)
            self.assertTrue(rows[0]['tracks'])
            self.assertTrue(rows[-1]['tracks'])
            self.assertNotEqual(rows[0]['tracks'][0]['trackId'], rows[-1]['tracks'][0]['trackId'])

    def test_fresh_detector_does_not_transfer_expired_id_to_replacement_appearance(self):
        rows = self._wall_pixel_replay([100, 101.2, 102.6], {1, 3}, replacement_at=3)
        self.assertTrue(rows[-1]['tracks'])
        self.assertNotEqual(rows[0]['tracks'][0]['trackId'], rows[-1]['tracks'][0]['trackId'])
        self.assertEqual(rows[-1]['tracks'][0]['box'], detection(104)['box'])

    def test_fresh_detector_zero_still_clears_instead_of_retaining_expired_id(self):
        rows = self._wall_pixel_replay([100, 101.2], {1})
        self.clock.value = 102.6
        current = scene([(texture(1), 104, 80)])
        result = self.tracker.step(self.scope, current, sequence=3, media_time=1., detections=[])
        self.assertEqual(result['tracks'], [])
        self.assertTrue(result['countKnown'])
        self.assertEqual(result['reason'], 'DetectionAnchor')

    def test_busy_is_nonblocking_and_clear_does_not_mutate_inflight_state(self):
        self.anchor()
        self.tracker._lock.acquire()
        try:
            for call in (lambda: self.tracker.step(self.scope, self.first, sequence=2, media_time=.2),
                         lambda: self.tracker.clear(self.scope)):
                with self.assertRaises(TrackingError) as caught:
                    call()
                self.assertEqual(caught.exception.status, 429)
        finally:
            self.tracker._lock.release()
        self.assertEqual(self.tracker.inspect()['targets'], 1)

    def test_deadline_exceeded_returns_no_old_boxes(self):
        first = self.anchor()
        ticking = iter([100., 101., 101., 101., 101.])
        self.tracker.clock = lambda: next(ticking, 101.)
        result = self.tracker.step(self.scope, self.first, sequence=2, media_time=.2)
        self.assertEqual(result['tracks'], [])
        self.assertEqual(result['reason'], 'TrackingDeadlineExceeded')
        self.assertFalse(result['countKnown'])

    def test_close_prevents_reuse(self):
        self.anchor()
        self.tracker.close()
        with self.assertRaises(TrackingError) as caught:
            self.step(2, self.first)
        self.assertEqual(caught.exception.status, 503)


if __name__ == '__main__':
    started = time.perf_counter()
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(PixelTrackingTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    report = {'opencvVersion': cv2.__version__, 'opencvModulePath': cv2.__file__,
              'tests': result.testsRun, 'failures': len(result.failures), 'errors': len(result.errors),
              'elapsedSeconds': time.perf_counter() - started, 'pixelTestsUseRealKcf': True,
              'detectorExecuted': False, 'accuracy90Established': False,
              'productionChanged': False}
    (ROOT / 'pixel-test-report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    sys.exit(0 if result.wasSuccessful() else 1)
