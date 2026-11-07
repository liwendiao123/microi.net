"""使用真实 KCF 和确定性图片的跟踪测试；不调用人员模型，不代表客户准确率。"""
import dataclasses
import contextlib
import hashlib
import json
import pathlib
import sys
import time
import unittest
from unittest.mock import patch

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

    def force_kcf_failure_after_bootstrap(self):
        """只使KCF失败；位移和LK前后向/几何/外观仍全部来自实际像素。"""
        class FailingKcf:
            def __init__(self, *args):
                self.native = _BoundedKCF(*args)
                self.calls = 0
            def init(self, *args):
                return self.native.init(*args)
            def update(self, image):
                self.calls += 1
                return self.native.update(image) if self.calls == 1 else (False, (0., 0., 0., 0.))
        return patch('tracking._BoundedKCF', FailingKcf)

    def test_validated_lk_tracks_real_motion_after_kcf_failure_without_renewing_detection_anchor(self):
        with self.force_kcf_failure_after_bootstrap():
            first = self.anchor()['tracks'][0]
            for seq in range(2, 13):
                x = 100+3*(seq-1)
                result = self.step(seq, scene([(self.patch, x, 80)]))
                self.assertEqual(len(result['tracks']), 1, result)
                row = result['tracks'][0]
                self.assertEqual(row['trackId'], first['trackId'])
                self.assertEqual(row['evidenceKind'], 'Tracking')
                self.assertEqual(row['anchor'], first['anchor'])
                self.assertGreater(_iou(pixels(row), (x, 80, 60, 100)), .90)
                self.assertGreaterEqual(row['appearanceCorrelation'], .55)
                self.assertGreaterEqual(row['minimumCellCorrelation'], .20)
                self.assertFalse(result['countKnown'])
            self.assertGreater(self.tracker.inspect()['flowFallbacks'], 0)
            self.step(13, scene([(self.patch, 136, 80)]))
            expired = self.step(14, scene([(self.patch, 139, 80)]))
            self.assertEqual(expired['tracks'], [])
            self.assertEqual(self.tracker.inspect()['retainedFrames'], 0)

    def test_valid_lk_pixels_cannot_bypass_the_original_core_time_budget(self):
        with self.force_kcf_failure_after_bootstrap():
            self.anchor()
            original = self.tracker._flow_box
            def delayed(*args):
                result = original(*args)
                self.clock.advance(.251)
                return result
            with patch.object(self.tracker, '_flow_box', side_effect=delayed):
                late = self.step(2, scene([(self.patch, 103, 80)]))
        self.assertEqual(late['reason'], 'TrackingDeadlineExceeded')
        self.assertEqual(late['tracks'], [])
        self.assertFalse(late['countKnown'])
        self.assertEqual(self.tracker.inspect()['retainedFrames'], 0)

    def test_lk_fallback_cannot_keep_occluded_exited_replaced_or_large_zoom_targets(self):
        covered = self.first.copy()
        covered[80:130, 100:160] = texture(77, height=50)
        zoom = cv2.resize(self.patch, (84, 140))
        negatives = {'partial-occlusion': covered, 'exit': scene(),
                     'same-colors-different-texture': scene([(self.patch[::-1, ::-1], 100, 80)]),
                     'large-zoom': scene([(zoom, 88, 60)])}
        for name, image in negatives.items():
            with self.subTest(name=name), self.force_kcf_failure_after_bootstrap():
                self.tracker.clear()
                initial = self.anchor()['tracks'][0]['trackId']
                lost = self.step(2, image)
                self.assertEqual(lost['tracks'], [], lost)
                self.assertFalse(lost['countKnown'])
                self.assertEqual(self.tracker.inspect()['retainedFrames'], 0)
                again = self.step(3, self.first, [detection()])
                self.assertNotEqual(again['tracks'][0]['trackId'], initial)

    def test_lk_needs_spatially_distributed_texture_and_never_enables_face_fallback(self):
        clustered = np.full((100, 60, 3), 65, np.uint8)
        clustered[:24, :24] = texture(9, width=24, height=24)
        for name, tex in (('uniform', np.full((100, 60, 3), 130, np.uint8)), ('clustered', clustered)):
            with self.subTest(name=name), self.force_kcf_failure_after_bootstrap():
                self.tracker.clear()
                self.step(1, scene([(tex, 100, 80)]), [detection()])
                self.assertEqual(self.step(2, scene([(tex, 103, 80)]))['tracks'], [])
        self.tracker.clear(); self.scope = scope(kind='face')
        with self.force_kcf_failure_after_bootstrap():
            self.anchor()
            self.assertEqual(self.step(2, scene([(self.patch, 103, 80)]))['tracks'], [])

    def test_lk_does_not_cross_discontinuities_and_its_gray_cache_is_released(self):
        with self.force_kcf_failure_after_bootstrap():
            self.anchor()
            self.assertEqual(self.tracker.inspect()['retainedFrames'], 1)
            self.assertLessEqual(self.tracker.inspect()['retainedGrayBytes'], 230400)
            with patch('tracking.cv2.calcOpticalFlowPyrLK', wraps=cv2.calcOpticalFlowPyrLK) as flow:
                discontinuous = self.step(3, scene([(self.patch, 103, 80)]))
                self.assertEqual(discontinuous['tracks'], [])
                self.assertEqual(flow.call_count, 0)
            self.assertEqual(self.tracker.inspect()['retainedFrames'], 0)
            self.tracker.clear(); self.anchor(); self.tracker.clear(self.scope)
            self.assertEqual(self.tracker.inspect()['retainedGrayBytes'], 0)
            self.assertEqual(self.tracker.inspect()['flowPointBytes'], 0)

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
        # 两个新框与旧框IoU均为5/7，低于V7严格.8门：不产生可关联边，故不是关联歧义。
        # 原有数量与拒绝旧ID的行为不变；真正多候选的防御门由StrictNnReanchorTests单独覆盖。
        self.assertEqual(result['reason'], 'DetectionAnchor')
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

    def test_retained_gray_and_features_are_bounded_and_no_original_frames_are_retained(self):
        self.anchor()
        for seq in range(2, 10):
            self.step(seq, self.first)
        stats = self.tracker.inspect()
        self.assertEqual(stats['retainedFrames'], 1)
        self.assertEqual(stats['retainedOriginalFrames'], 0)
        self.assertLessEqual(stats['retainedGrayBytes'], 230400)
        self.assertLessEqual(stats['flowPointBytes'], 48*2*4)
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


# V7仅在真实NN Detection刷新template/锚；纯Tracking、face、TTL和预算仍保持原约束。
# 这是匿名ID关联策略变化：新NN裁剪raw NCC可低，但本帧已验证ROI原NCC必须合格，另叠加严格几何/唯一门。
class StrictNnReanchorTests(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.core = CurrentFrameTracker(clock=self.clock)
        self.scope = TrackingScope('fixture', 'fixture', 'fixture', '1', 'source', 'model', 'person')
        rng = np.random.default_rng(8217)
        self.image = np.full((240, 320, 3), 18, np.uint8)
        patch = rng.integers(25, 230, (112, 80, 3), dtype=np.uint8)
        self.image[60:172, 100:180] = cv2.GaussianBlur(patch, (3, 3), 0)
        self.initial = (100, 60, 80, 112)

    def tearDown(self):
        self.core.close()

    def detection(self, box=None):
        box = box or self.initial
        return [{'box': dict(zip(('x', 'y', 'w', 'h'), (box[0]/320, box[1]/240, box[2]/320, box[3]/240))), 'score': .8}]

    def step(self, sequence, media_time, detections=None, image=None):
        return self.core.step(self.scope, self.image if image is None else image, sequence=sequence,
                              media_time=media_time, detections=detections)

    def seed(self):
        result = self.step(1, 0, self.detection())
        self.assertEqual(len(result['tracks']), 1)
        return result['tracks'][0]['trackId']

    def test_current_verified_pixels_and_strict_nn_overlap_can_reanchor_despite_crop_ncc(self):
        old = self.seed()
        # 同像素仅模拟真实NN裁剪抖动，单元夹具不计连续性/模型准确率。
        result = self.step(2, .2, self.detection((100, 60, 89, 112)))
        self.assertEqual(result['tracks'][0]['trackId'], old)
        self.assertEqual(result['tracks'][0]['evidenceKind'], 'Detection')
        self.assertEqual(result['tracks'][0]['anchor']['sequence'], 2)
        trace = self.core.association_diagnostics[0]
        self.assertTrue(trace['eligibleBeforeUniqueness'])
        self.assertTrue(trace['rawNewNnCropOverall'] < .55 or min(trace['rawNewNnCropCells']) < .20)

    def test_tracking_never_refreshes_template_or_anchor(self):
        old = self.seed()
        track = next(iter(self.core._streams.values())).tracks[0]
        template = track.template.copy()
        result = self.step(2, .2)
        current = next(iter(self.core._streams.values())).tracks[0]
        self.assertEqual(result['tracks'][0]['trackId'], old)
        self.assertEqual(result['tracks'][0]['anchor']['sequence'], 1)
        self.assertTrue(np.array_equal(template, current.template))

    def test_multiple_verified_candidates_for_one_nn_box_cannot_reuse_either_id(self):
        old = self.seed()
        # 内部匹配器的防御夹具：外层重叠清框之前已另测；这里显式给同一NN框两个已验证候选。
        # 使用真实锚的像素template，不伪称模型推理或真实多人遮挡通过。
        track = next(iter(self.core._streams.values())).tracks[0]
        duplicate = dataclasses.replace(track, identifier='d' * 20)
        image_sha = hashlib.sha256(memoryview(self.image)).hexdigest()
        matched, ambiguous = self.core._associate([track, duplicate],
            [{'box': self.initial, 'score': .8}], self.image, 2, .2, image_sha,
            self.clock.value, 'model', 'person')
        self.assertTrue(ambiguous)
        self.assertEqual(len(matched), 1)
        self.assertNotIn(matched[0].identifier, {old, duplicate.identifier})
        self.assertTrue(all(row['eligibleBeforeUniqueness'] for row in self.core.association_diagnostics))

    def test_real_nn_reanchor_replaces_template_with_that_current_nn_roi(self):
        self.seed()
        result = self.step(2, .2, self.detection((100, 60, 89, 112)))
        track = next(iter(self.core._streams.values())).tracks[0]
        self.assertTrue(np.array_equal(track.template, self.core._template(self.image, (100, 60, 89, 112))))
        self.assertEqual(track.anchor['pixelSha256'], hashlib.sha256(memoryview(self.image)).hexdigest())

    def test_same_color_different_texture_replacement_never_keeps_old_id(self):
        old = self.seed()
        replacement = self.image.copy()
        patch = np.random.default_rng(443).integers(25, 230, (112, 80, 3), dtype=np.uint8)
        replacement[60:172, 100:180] = cv2.GaussianBlur(patch, (3, 3), 0)
        result = self.step(2, .2, self.detection(), replacement)
        self.assertNotIn(old, {t['trackId'] for t in result['tracks']})

    def test_far_nn_jump_does_not_keep_verified_old_id(self):
        old = self.seed()
        result = self.step(2, .2, self.detection((210, 60, 80, 112)))
        self.assertNotIn(old, {t['trackId'] for t in result['tracks']})

    def test_ratio_beyond_bound_rejects_even_high_iou(self):
        old = self.seed()
        result = self.step(2, .2, self.detection((100, 60, 97, 112)))
        self.assertNotIn(old, {t['trackId'] for t in result['tracks']})

    def test_overlapping_nn_detections_clear_ambiguous_state(self):
        self.seed()
        detections = self.detection()+self.detection((102, 61, 80, 112))
        result = self.step(2, .2, detections)
        self.assertEqual(result['tracks'], [])
        self.assertEqual(result['reason'], 'AmbiguousDetections')

    def test_empty_detector_keeps_v6_clear_separate_from_partial_experiment(self):
        self.seed()
        result = self.step(2, .2, [])
        self.assertEqual(result['tracks'], [])

    def test_source_expired_anchor_cannot_be_reused_by_new_detection(self):
        old = self.seed()
        for sequence in range(2, 7):
            self.step(sequence, (sequence-1)*.5)
        result = self.step(7, 3.0, self.detection())
        self.assertNotIn(old, {t['trackId'] for t in result['tracks']})

    def test_new_association_does_not_bypass_original_core_deadline(self):
        self.seed()
        original = self.core._associate
        def slow(*args, **kwargs):
            result = original(*args, **kwargs)
            self.clock.value += .251
            return result
        self.core._associate = slow
        result = self.step(2, .2, self.detection())
        self.assertEqual(result['tracks'], [])
        self.assertEqual(result['reason'], 'TrackingDeadlineExceeded')


# V9：仅当前真实像素的有界局部纠正，所有原阈值/TTL仍生效。合成合同不代表模型精度。
class RefinementProposal:
    def __init__(self,box,ok=True,callback=None):self.box,self.ok,self.callback=box,ok,callback
    def update(self,image):
        if self.callback:self.callback()
        return self.ok,self.box

class LocalRefinementTests(unittest.TestCase):
    def setUp(self):
        self.clock=Clock();self.core=CurrentFrameTracker(clock=self.clock)
        self.scope=TrackingScope('fixture','fixture','fixture','1','source','model','person')
        self.box=(100,60,42,112)
        self.patch=self.texture(8217)
        self.image=self.scene(self.patch)
    def tearDown(self):self.core.close()
    def texture(self,seed):
        rng=np.random.default_rng(seed);return cv2.GaussianBlur(rng.integers(25,230,(112,42,3),np.uint8),(3,3),0)
    def scene(self,body,x=100):
        image=np.full((240,320,3),18,np.uint8);image[60:172,x:x+42]=body;return image
    def detected(self):return [{'box':dict(zip(('x','y','w','h'),(100/320,60/240,42/320,112/240))),'score':.95}]
    def step(self,seq=2,at=.2,image=None,detected=None):
        return self.core.step(self.scope,self.image if image is None else image,sequence=seq,media_time=at,detections=detected)
    def seed(self):
        result=self.step(1,0,detected=self.detected());self.assertEqual(len(result['tracks']),1,result)
        return result['tracks'][0]['trackId']
    def track(self):return next(iter(self.core._streams.values())).tracks[0]
    def bad(self,box=(98,60,42,112),ok=True,callback=None):self.track().tracker=RefinementProposal(box,ok,callback)
    def spy(self):
        return patch.object(self.core,'_refine_box',wraps=self.core._refine_box) if hasattr(self.core,'_refine_box') else contextlib.nullcontext(None)
    def test_two_pixel_current_pixel_correction_preserves_id_template_anchor_and_ttl(self):
        old=self.seed();track=self.track();template,anchor=track.template,track.anchor
        self.bad()
        # 仅隔离原LK不可用路径；真实NCC/ROI计算与新KCF初始化不mock。不是新的原生精度证据。
        with patch.object(self.core,'_flow_box',return_value=None):result=self.step()
        self.assertEqual(len(result['tracks']),1,result)
        self.assertEqual(result['tracks'][0]['trackId'],old);self.assertEqual(self.track().box,self.box)
        self.assertIs(self.track().template,template);self.assertIs(self.track().anchor,anchor)
        self.assertEqual(self.track().anchor['sequence'],1);self.assertEqual(self.track().anchor['_wall'],100.)
        self.assertEqual(result['tracks'][0]['evidenceKind'],'Tracking');self.assertFalse(result['countKnown'])
    def test_full_partial_occlusion_replacement_and_same_color_other_texture_are_rejected(self):
        for kind in ('full','partial','replacement','same-color-texture','flat'):
            with self.subTest(kind=kind):
                self.core.clear();self.seed();self.bad()
                body=self.patch.copy()
                if kind=='full':body[:]=np.random.default_rng(1).integers(0,255,body.shape,np.uint8)
                elif kind=='partial':body[56:]=np.random.default_rng(2).integers(0,255,body[56:].shape,np.uint8)
                elif kind=='replacement':body=self.texture(55)
                elif kind=='same-color-texture':body=np.flip(self.patch,axis=1).copy()
                else:body[:]=120
                with patch.object(self.core,'_flow_box',return_value=None):result=self.step(image=self.scene(body))
                self.assertEqual(result['tracks'],[],result);self.assertFalse(result['countKnown'])
    def test_native_false_invalid_outside_and_far_motion_are_not_rescued_by_grid(self):
        for box,ok,image in (((98,60,42,112),False,self.image),((-1,60,42,112),True,self.image),
                            ((300,60,42,112),True,self.image),((148,60,42,112),True,self.scene(self.patch,x=150))):
            with self.subTest(box=box,ok=ok):
                self.core.clear();self.seed();self.bad(box,ok)
                with patch.object(self.core,'_flow_box',return_value=None):result=self.step(image=image)
                self.assertEqual(result['tracks'],[],result)
    def test_face_does_not_enter_local_refinement(self):
        self.scope=dataclasses.replace(self.scope,kind='face');self.seed();self.bad()
        with self.spy() as spy:result=self.step()
        self.assertEqual(result['tracks'],[])
        if spy:spy.assert_not_called()
    def test_original_successful_kcf_does_not_enter_grid(self):
        self.seed();self.bad(self.box)
        with self.spy() as spy:result=self.step()
        self.assertEqual(len(result['tracks']),1)
        if spy:spy.assert_not_called()
    def test_source_sequence_and_generation_do_not_allow_local_id_reuse(self):
        for change,seq in (({'source':'new'},2),({'generation':'2'},2),({},3)):
            self.core.clear();old=self.seed();self.bad();original=self.scope;self.scope=dataclasses.replace(original,**change)
            with self.spy() as spy:result=self.step(seq)
            self.assertEqual(result['tracks'],[]);self.assertNotIn(old,[r['trackId'] for r in result['tracks']])
            if spy:spy.assert_not_called()
            self.scope=original
    def test_expired_source_anchor_is_not_refreshed_by_local_pixels(self):
        self.seed()
        for seq in range(2,7):
            self.clock.value=100+(seq-1)*.5;self.step(seq,(seq-1)*.5)
        self.bad();self.clock.value=102.5001
        with self.spy() as spy:result=self.step(7,2.5001)
        self.assertEqual(result['tracks'],[])
        if spy:spy.assert_not_called()
    def test_nn_empty_still_clears_and_cannot_resurrect_old_id(self):
        old=self.seed();self.bad()
        with self.spy() as spy,patch.object(self.core,'_flow_box',return_value=None):result=self.step(detected=[])
        self.assertEqual(result['tracks'],[]);self.assertTrue(result['countKnown'])
        if spy:spy.assert_not_called()
        fresh=self.step(3,.4,detected=self.detected());self.assertNotEqual(fresh['tracks'][0]['trackId'],old)
    def test_fixed_candidate_count_excludes_original_and_has_no_expanding_search(self):
        if not hasattr(self.core,'_refine_box'):self.skipTest('V9 helper absent in V7 baseline')
        self.seed();seen=[]
        def reject(initial,image,box):seen.append(tuple(box));return None
        with patch.object(self.core,'_appearance',side_effect=reject):
            result=self.core._refine_box(self.track().template,self.image,(98,60,42,112),self.box,self.clock())
        self.assertIsNone(result);self.assertEqual(len(seen),80);self.assertEqual(len(set(seen)),80)
        self.assertNotIn((98,60,42,112),seen)
        self.assertTrue(all(all(abs(a-b)<=2 for a,b in zip(box,(98,60,42,112))) for box in seen))
    def test_all_passing_spatially_distinct_solutions_are_rejected_before_ranking(self):
        if not hasattr(self.core,'_refine_box'):self.skipTest('V9 helper absent in V7 baseline')
        self.seed()
        def quality(initial,image,box):return (.9,.9) if tuple(box) in ((96,60,10,20),(100,60,10,20)) else None
        with patch.object(self.core,'_appearance',side_effect=quality):result=self.core._refine_box(self.track().template,self.image,(98,60,10,20),(100,60,10,20),self.clock())
        self.assertIsNone(result)
    def test_rank_is_minimum_perturbation_then_cell_whole_and_coordinates(self):
        if not hasattr(self.core,'_refine_box'):self.skipTest('V9 helper absent in V7 baseline')
        self.seed();base=(98,60,42,112)
        for values,expected in (({(100,60,42,112):(.6,.3),(100,60,44,112):(.99,.99)},(100,60,42,112)),
                                ({(100,60,42,112):(.9,.4),(98,60,42,114):(.7,.5)},(98,60,42,114)),
                                ({(96,60,42,112):(.7,.5),(100,60,42,112):(.7,.5)},(96,60,42,112))):
            with patch.object(self.core,'_appearance',side_effect=lambda initial,image,box:values.get(tuple(box))):
                self.assertEqual(self.core._refine_box(self.track().template,self.image,base,self.box,self.clock())[0],expected)
    def test_deadline_before_search_and_after_last_candidate_returns_no_old_frame(self):
        for when in ('before','last'):
            if when=='last' and not hasattr(self.core,'_refine_box'):continue
            with self.subTest(when=when):
                self.core.clear();self.clock.value=100;self.seed();self.bad(callback=(lambda:setattr(self.clock,'value',100.251)) if when=='before' else None)
                calls=[];original=self.core._appearance
                def measured(initial,image,box):
                    calls.append(tuple(box));result=original(initial,image,box)
                    if when=='last' and len(calls)==81:self.clock.value=100.251
                    return result
                with patch.object(self.core,'_appearance',side_effect=measured),patch.object(self.core,'_flow_box',return_value=None):result=self.step()
                self.assertEqual(result['tracks'],[]);self.assertEqual(result['reason'],'TrackingDeadlineExceeded')
                self.assertEqual(self.core.inspect()['retainedGrayBytes'],0)
                if hasattr(self.core,'_refine_box') and when=='last':self.assertEqual(len(calls),81)
    def test_winning_kcf_init_failure_or_deadline_never_emits_refined_frame(self):
        if not hasattr(self.core,'_refine_box'):self.skipTest('V9 helper absent in V7 baseline')
        for failure in ('init-failed','deadline'):
            self.core.clear();self.clock.value=100;self.seed();self.bad();original=self.core._new_tracker
            def initialize(*args):
                if failure=='init-failed':return None
                result=original(*args);self.clock.value=100.251;return result
            with patch.object(self.core,'_new_tracker',side_effect=initialize) as init,patch.object(self.core,'_flow_box',return_value=None) as flow:result=self.step()
            self.assertEqual(result['tracks'],[]);self.assertEqual(init.call_count,1);flow.assert_not_called()
            self.assertEqual(result['reason'],'TrackingDeadlineExceeded' if failure=='deadline' else 'TrackingLost')

    def test_real_native_cv2_initialization_error_is_unknown_not_refined_success(self):
        if not hasattr(self.core,'_refine_box'):self.skipTest('V9 helper absent in V7 baseline')
        self.seed();self.bad()
        # 真实_new_tracker的既有cv2.error捕获路径：不是直接mock该方法返回None。
        with patch.object(cv2,'TrackerKCF_create',side_effect=cv2.error('synthetic native init failure')),patch.object(self.core,'_flow_box',return_value=None) as flow:
            result=self.step()
        self.assertEqual(result['tracks'],[]);self.assertEqual(result['reason'],'TrackingLost');flow.assert_not_called()
        self.assertEqual(self.core.inspect()['targets'],0);self.assertEqual(self.core.inspect()['retainedGrayBytes'],0)

    def test_unexpected_core_initialization_error_uses_existing_service_both_kind_cleanup(self):
        if not hasattr(self.core,'_refine_box'):self.skipTest('V9 helper absent in V7 baseline')
        import asyncio
        from tracking_service import TrackingService
        class Person:
            sha256='c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063'
            model='yolox-s-coco-0.1.1rc0+current-person-v1'
            def objects(inner,image):return {'people':self.detected(),'phones':[]}
        faces=lambda image:[{'box':{'x':.32,'y':.27,'w':.1,'h':.18},'score':.99}]
        service=TrackingService({'tenant':'fixture','signing_key':'fixture-key'},Person(),faces,'fixture',tracker=self.core,clock=self.clock)
        request={'session':'fixture-service','source':'source','generation':1,'sequence':1,'time':0,'image':'fixture'}
        try:
            with patch.object(service,'_image',return_value=self.image):
                service._work('fixture-owner',request)
                self.assertEqual(self.core.inspect()['sessions'],2)
                person=next(s.tracks[0] for s in self.core._streams.values() if s.scope.kind=='person')
                person.tracker=RefinementProposal((98,60,42,112))
                # 异常core回调若越过自身native捕获，不返回签名成功；沿既有service except清两kind。
                with patch.object(self.core,'_new_tracker',side_effect=cv2.error('synthetic unexpected callback')):
                    with self.assertRaises(cv2.error):service._work('fixture-owner',{**request,'sequence':2,'time':.2})
            self.assertEqual(self.core.inspect()['sessions'],0);self.assertEqual(self.core.inspect()['retainedGrayBytes'],0)
            self.assertEqual(service.states,{})
        finally:asyncio.run(service.close())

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
