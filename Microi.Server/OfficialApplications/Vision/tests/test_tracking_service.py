"""真实 KCF 像素/服务合同测试；检测器为固定夹具，不加载权重或访问服务。"""
import asyncio
import base64
import hashlib
import hmac
import json
import math
import pathlib
import sys
import threading
import unittest
from unittest.mock import patch

import cv2
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'edge'))
from face_locations import FaceLocationError
from person_locations import PERSON_MODELS
from tracking import CurrentFrameTracker, TrackingLimits
from tracking_service import TrackingService, PROTOCOL

cv2.setNumThreads(1)
MODEL_SHA = next(iter(PERSON_MODELS))
CONFIG = {'tenant': 'tracking-fixture', 'signing_key': 'tracking-fixture-key-only'}
BODY = {'box': {'x': 100/320, 'y': 80/240, 'w': 60/320, 'h': 100/240}, 'score': .95}
FACE = {'box': {'x': 110/320, 'y': 90/240, 'w': 24/320, 'h': 24/240}, 'score': .98}
TEXTURE = np.random.default_rng(51).integers(0, 255, (100, 60, 3), dtype=np.uint8)


def payload(sequence=1, time=0., *, dx=0, width=320, height=240, usable=True, **values):
    pixels = np.full((height, width, 3), 65, np.uint8)
    if usable:
        pixels[80:180, 100+dx:160+dx] = TEXTURE
    _, encoded = cv2.imencode('.jpg', pixels, [cv2.IMWRITE_JPEG_QUALITY, 90])
    return {'session': 'session-1', 'source': 'camera-source-1', 'generation': 1, 'sequence': sequence, 'time': time,
            'image': base64.b64encode(encoded).decode(), **values}


class Clock:
    def __init__(self):
        self.value = 100.
    def __call__(self):
        return self.value
    def advance(self, delta):
        self.value += delta


class PersonFixture:
    sha256 = MODEL_SHA
    model = PERSON_MODELS[MODEL_SHA]['key']
    def __init__(self):
        self.calls = 0
        self.rows = [BODY]
        self.block = None
    def objects(self, image):
        self.calls += 1
        if self.block:
            self.block()
        return {'people': [{**row, 'embedding': ['private'], 'subjectId': 'private-identity'} for row in self.rows],
                'phones': []}


class TrackingServiceTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.clock = Clock()
        self.person = PersonFixture()
        self.face_calls = 0
        self.face_rows = [FACE]
        def detect_faces(image):
            self.face_calls += 1
            return [{**row, 'cropBase64': 'private-crop', 'gallerySubjectName': 'private-name'} for row in self.face_rows]
        self.core = CurrentFrameTracker(TrackingLimits(max_sessions=8), clock=self.clock)
        self.service = TrackingService(CONFIG, self.person, detect_faces, 'candidate', tracker=self.core, clock=self.clock)

    async def asyncTearDown(self):
        await self.service.close()

    async def test_same_frame_two_kinds_independent_signature_and_private_whitelist(self):
        request = payload()
        result = await self.service.locate('owner-1', request)
        self.assertEqual((len(result['people']), len(result['faces'])), (1, 1))
        self.assertTrue(result['anchor']); self.assertTrue(result['personCountKnown']); self.assertTrue(result['displayOnly'])
        self.assertEqual((result['source'], result['generation'], result['sequence'], result['time']), ('camera-source-1', 1, 1, 0.))
        self.assertEqual(result['imageSha256'], hashlib.sha256(request['image'].encode()).hexdigest())
        self.assertEqual(result['people'][0]['anchor']['pixelSha256'], result['faces'][0]['anchor']['pixelSha256'])
        self.assertEqual(result['pixelSha256'], result['people'][0]['anchor']['pixelSha256'])
        raw = result['observation']
        expected = base64.b64encode(hmac.new(CONFIG['signing_key'].encode(), (PROTOCOL+'\n'+raw).encode(), hashlib.sha256).digest()).decode()
        self.assertEqual(result['signature'], expected)
        self.assertEqual(json.loads(raw), {k: v for k, v in result.items() if k not in ('signature', 'observation')})
        for name in ('embedding', 'cropBase64', 'subjectId', 'gallerySubjectName', 'attendance', '__backend', 'personCount', 'phones'):
            self.assertNotIn('"'+name+'"', raw)

    async def test_real_pixels_move_without_detector_on_intermediate_frame(self):
        first = await self.service.locate('owner-1', payload())
        self.clock.advance(.2)
        second = await self.service.locate('owner-1', payload(2, .2, dx=3))
        self.assertEqual((self.person.calls, self.face_calls), (1, 1))
        self.assertFalse(second['anchor']); self.assertFalse(second['personCountKnown'])
        self.assertEqual(second['people'][0]['trackId'], first['people'][0]['trackId'])
        self.assertEqual(second['people'][0]['evidenceKind'], 'Tracking')
        self.assertGreater(second['people'][0]['box']['x'], first['people'][0]['box']['x'])
        self.assertLess(abs(second['people'][0]['box']['x']*320-103), 4)
        self.assertNotEqual(second['pixelSha256'], first['pixelSha256'])
        self.assertEqual(second['people'][0]['anchor']['sequence'], 1)
        self.assertEqual(second['trackingDiagnostics']['anchorDueReason'], {'person': 'Tracking', 'face': 'Tracking'})

    async def test_diagnostics_are_signed_bounded_timings_and_contain_no_sensitive_data(self):
        result = await self.service.locate('owner-1', payload())
        diagnostics = result['trackingDiagnostics']
        self.assertEqual(set(diagnostics), {'anchorDueReason', 'recoveryReason', 'stageMs'})
        self.assertEqual(diagnostics['anchorDueReason'], {'person': 'NewSession', 'face': 'NewSession'})
        self.assertEqual(diagnostics['recoveryReason'], {'person': None, 'face': None})
        self.assertEqual(set(diagnostics['stageMs']), {'decode', 'prepare', 'personDetect', 'faceDetect',
                         'personCore', 'faceCore', 'personRecoveryDetect', 'faceRecoveryDetect',
                         'personRecoveryCore', 'faceRecoveryCore', 'total'})
        self.assertTrue(all(type(value) in (int, float) and math.isfinite(value) and value >= 0
                            for value in diagnostics['stageMs'].values()))
        self.assertGreaterEqual(diagnostics['stageMs']['total']+.01,
                                sum(value for key, value in diagnostics['stageMs'].items() if key != 'total'))
        encoded = json.dumps(diagnostics)
        for forbidden in ('owner-1', 'session-1', 'camera-source-1', 'tracking-fixture-key-only', 'image', 'box',
                          'private', 'subjectId', 'model', 'embedding'):
            self.assertNotIn(forbidden, encoded)
        self.assertEqual(json.loads(result['observation'])['trackingDiagnostics'], diagnostics)

    async def test_diagnostic_clock_only_measures_stages_without_changing_media_or_ttl_clock(self):
        ticks = iter(range(1000))
        with patch('tracking_service.time.perf_counter', side_effect=lambda: next(ticks)/1000):
            result = await self.service.locate('owner-1', payload())
        stages = result['trackingDiagnostics']['stageMs']
        for name in ('decode', 'prepare', 'personDetect', 'faceDetect', 'personCore', 'faceCore'):
            self.assertEqual(stages[name], 1.)
        for name in ('personRecoveryDetect', 'faceRecoveryDetect', 'personRecoveryCore', 'faceRecoveryCore'):
            self.assertEqual(stages[name], 0.)
        self.assertEqual(stages['total'], 13.)
        self.assertEqual(result['time'], 0.)
        self.assertEqual(result['elapsedMs'], 0)
        self.assertEqual(self.service.states[('owner-1', 'session-1')]['kinds']['face']['anchorWall'], 100.)

    def _fail_one_kind(self, kind, reason):
        """只注入一种失败回执；另一种仍走真实KCF，不用假框冒充跟随。"""
        original = self.core.step
        def step(scope, image, **values):
            result = original(scope, image, **values)
            if scope.kind == kind and values['sequence'] == 2 and values.get('detections') is None:
                self.core.clear(scope)
                return {**result, 'tracks': [], 'countKnown': False, 'reason': reason, 'requiresDetection': True}
            return result
        return patch.object(self.core, 'step', side_effect=step)

    def _shift_detector_fixtures(self, dx=6, width=320, height=240):
        self.person.rows = [{**BODY, 'box': {'x': (100+dx)/width, 'y': 80/height, 'w': 60/width, 'h': 100/height}}]
        self.face_rows = [{**FACE, 'box': {'x': (110+dx)/width, 'y': 90/height, 'w': 24/width, 'h': 24/height}}]

    async def _isolated_kind_failure(self, kind, reason):
        first = await self.service.locate('owner-1', payload())
        other = 'face' if kind == 'person' else 'person'
        failed_rows = 'people' if kind == 'person' else 'faces'
        other_rows = 'faces' if kind == 'person' else 'people'
        with self._fail_one_kind(kind, reason):
            self._shift_detector_fixtures(dx=3)
            self.clock.advance(.2)
            second = await self.service.locate('owner-1', payload(2, .2, dx=3))
            self._shift_detector_fixtures()
            self.clock.advance(.2)
            third = await self.service.locate('owner-1', payload(3, .4, dx=6))
        # 仅失败kind同帧复检，另一kind仍使用初始锚；失跟后不强行继承旧匿名ID。
        self.assertEqual((self.person.calls, self.face_calls), (2, 1) if kind == 'person' else (1, 2))
        self.assertEqual(second[failed_rows][0]['evidenceKind'], 'Detection')
        self.assertTrue(second[kind+'CountKnown']); self.assertTrue(second[kind+'Anchor'])
        self.assertEqual(second[kind+'Reason'], 'DetectionAnchor')
        self.assertEqual(second['trackingDiagnostics']['anchorDueReason'], {'person': 'Tracking', 'face': 'Tracking'})
        self.assertEqual(second['trackingDiagnostics']['recoveryReason'][kind], reason)
        self.assertIsNone(second['trackingDiagnostics']['recoveryReason'][other])
        self.assertEqual(second['trackingDiagnostics']['stageMs'][other+'RecoveryDetect'], 0.)
        self.assertEqual(second['trackingDiagnostics']['stageMs'][other+'RecoveryCore'], 0.)
        self.assertNotEqual(second[failed_rows][0]['trackId'], first[failed_rows][0]['trackId'])
        self.assertEqual(second[failed_rows][0]['anchor']['sequence'], 2)
        self.assertEqual(second[failed_rows][0]['anchor']['pixelSha256'], second['pixelSha256'])
        self.assertEqual(second[other_rows][0]['evidenceKind'], 'Tracking')
        self.assertEqual(third[other_rows][0]['evidenceKind'], 'Tracking')
        self.assertEqual(third[other_rows][0]['trackId'], first[other_rows][0]['trackId'])
        self.assertEqual(third[other_rows][0]['anchor']['sequence'], 1)
        self.assertEqual(third[other_rows][0]['anchor']['pixelSha256'], first['pixelSha256'])
        self.assertEqual(third[failed_rows][0]['evidenceKind'], 'Tracking')
        self.assertEqual(third[failed_rows][0]['trackId'], second[failed_rows][0]['trackId'])
        self.assertFalse(third['anchor']); self.assertFalse(third[other+'CountKnown'])
        raw = json.loads(second['observation'])
        self.assertEqual(raw[kind+'Anchor'], True); self.assertEqual(raw[other+'Anchor'], False)

    async def test_person_lost_does_not_reset_valid_face_anchor(self):
        await self._isolated_kind_failure('person', 'TrackingLost')

    async def test_face_lost_does_not_reset_valid_person_anchor(self):
        await self._isolated_kind_failure('face', 'TrackingLost')

    async def test_person_deadline_does_not_reset_valid_face_anchor(self):
        first = await self.service.locate('owner-1', payload())
        with self._fail_one_kind('person', 'TrackingDeadlineExceeded'):
            self.clock.advance(.2)
            second = await self.service.locate('owner-1', payload(2, .2, dx=3))
            # 已耗尽人体核心预算时，本帧不再追加昂贵人体检测；绝不拿空列表宣告无人。
            self.assertEqual((self.person.calls, self.face_calls), (1, 1))
            self.assertEqual(second['people'], [])
            self.assertTrue(second['valid']); self.assertFalse(second['personCountKnown'])
            self.assertEqual(second['personReason'], 'TrackingDeadlineExceeded')
            self.assertFalse(second['personAnchor']); self.assertTrue(second['requiresDetection'])
            self.assertEqual(second['faces'][0]['evidenceKind'], 'Tracking')
            self.assertEqual(second['faces'][0]['trackId'], first['faces'][0]['trackId'])
            self.assertEqual(second['faces'][0]['anchor']['sequence'], 1)
            diagnostics = second['trackingDiagnostics']
            self.assertIsNone(diagnostics['recoveryReason']['person'])
            self.assertEqual(diagnostics['stageMs']['personRecoveryDetect'], 0.)
            self.assertEqual(diagnostics['stageMs']['personRecoveryCore'], 0.)
            signed = json.loads(second['observation'])
            self.assertFalse(signed['personCountKnown']); self.assertEqual(signed['people'], [])
            self.assertEqual(signed['personReason'], 'TrackingDeadlineExceeded')
            self._shift_detector_fixtures(dx=6)
            self.clock.advance(.2)
            third = await self.service.locate('owner-1', payload(3, .4, dx=6))
        # 下一帧仍须运行原登记检测器重锚，不能冻结上一次人体框；有效脸不跟着重置。
        self.assertEqual((self.person.calls, self.face_calls), (2, 1))
        self.assertEqual(third['people'][0]['evidenceKind'], 'Detection')
        self.assertNotEqual(third['people'][0]['trackId'], first['people'][0]['trackId'])
        self.assertEqual(third['people'][0]['anchor']['sequence'], 3)
        self.assertEqual(third['people'][0]['anchor']['pixelSha256'], third['pixelSha256'])
        self.assertTrue(third['personCountKnown']); self.assertTrue(third['personAnchor'])
        self.assertEqual(third['trackingDiagnostics']['anchorDueReason']['person'], 'PreviousFailure')
        self.assertEqual(third['faces'][0]['trackId'], first['faces'][0]['trackId'])
        self.assertEqual(third['faces'][0]['evidenceKind'], 'Tracking')
        self.assertFalse(third['faceAnchor'])

    async def test_face_deadline_does_not_reset_valid_person_anchor(self):
        await self._isolated_kind_failure('face', 'TrackingDeadlineExceeded')

    async def test_same_frame_recovery_without_detection_clears_old_face_instead_of_reusing_box(self):
        first = await self.service.locate('owner-1', payload())
        self.face_rows = []
        with self._fail_one_kind('face', 'TrackingLost'):
            second = await self.service.locate('owner-1', payload(2, .2, dx=3))
        self.assertEqual(second['faces'], [])
        self.assertTrue(second['faceCountKnown']); self.assertTrue(second['faceAnchor'])
        self.assertEqual(second['faceReason'], 'DetectionAnchor')
        self.assertFalse(second['requiresDetection'])
        self.assertEqual((self.person.calls, self.face_calls), (1, 2))
        self.assertEqual(second['people'][0]['trackId'], first['people'][0]['trackId'])
        self.assertEqual(second['people'][0]['evidenceKind'], 'Tracking')

    async def test_empty_person_recovery_retries_at_half_second_without_reviving_old_id(self):
        first = await self.service.locate('owner-1', payload())
        self.person.rows = []
        with self._fail_one_kind('person', 'TrackingLost'):
            self.clock.value = 100.2
            empty = await self.service.locate('owner-1', payload(2, .2))
        self.assertEqual(empty['people'], [])
        self.assertTrue(empty['personAnchor']); self.assertTrue(empty['personCountKnown'])
        self.assertEqual(empty['trackingDiagnostics']['recoveryReason']['person'], 'TrackingLost')
        self.person.rows = [BODY]
        for sequence, at in ((3, .4), (4, .699999)):
            self.clock.value = 100+at
            waiting = await self.service.locate('owner-1', payload(sequence, at))
            self.assertEqual(waiting['people'], [])
            self.assertFalse(waiting['personCountKnown'])
            self.assertEqual(self.person.calls, 2)
        self.clock.value = 100.7
        recovered = await self.service.locate('owner-1', payload(5, .7))
        self.assertEqual((self.person.calls, self.face_calls), (3, 1))
        self.assertEqual(recovered['trackingDiagnostics']['anchorDueReason']['person'], 'EmptyPersonRetry')
        self.assertEqual(recovered['people'][0]['evidenceKind'], 'Detection')
        self.assertNotEqual(recovered['people'][0]['trackId'], first['people'][0]['trackId'])
        self.assertEqual(recovered['people'][0]['anchor']['sequence'], 5)
        self.assertEqual(recovered['people'][0]['anchor']['pixelSha256'], recovered['pixelSha256'])
        self.assertEqual(recovered['faces'][0]['trackId'], first['faces'][0]['trackId'])
        self.assertEqual(recovered['faces'][0]['anchor']['sequence'], 1)
        self.assertEqual(json.loads(recovered['observation'])['people'], recovered['people'])

    async def test_empty_person_retry_never_exceeds_two_hz_and_empty_faces_keep_two_second_period(self):
        self.person.rows = []; self.face_rows = []
        attempts = []
        original = self.person.objects
        def detect(image):
            attempts.append(self.clock())
            return original(image)
        with patch.object(self.person, 'objects', side_effect=detect):
            for sequence in range(1, 102):
                wall = (sequence-1)*.1
                self.clock.value = 100+wall
                result = await self.service.locate('owner-1', payload(sequence, wall/2))
                self.assertEqual((result['people'], result['faces']), ([], []))
        self.assertEqual(len(attempts), 21)
        self.assertTrue(all(b-a >= .5-1e-10 for a, b in zip(attempts, attempts[1:])))
        self.assertEqual(self.face_calls, 6)

    async def test_fast_source_pts_cannot_bypass_empty_person_wall_retry_budget(self):
        self.person.rows = []; self.face_rows = []
        await self.service.locate('owner-1', payload())
        for sequence in range(2, 6):
            self.clock.value = 100+(sequence-1)*.1
            waiting = await self.service.locate('owner-1', payload(sequence, (sequence-1)*.5))
            self.assertEqual(waiting['people'], [])
            self.assertFalse(waiting['personCountKnown'])
            self.assertEqual(self.person.calls, 1)
        self.clock.value = 100.5
        retried = await self.service.locate('owner-1', payload(6, 2.5))
        self.assertEqual(self.person.calls, 2)
        self.assertTrue(retried['personAnchor']); self.assertEqual(retried['people'], [])
        self.assertEqual(retried['trackingDiagnostics']['anchorDueReason']['person'], 'EmptyPersonRetry')

    async def test_source_discontinuities_clear_empty_state_without_bypassing_retry_budget(self):
        self.person.rows = []; self.face_rows = []
        await self.service.locate('owner-1', payload())
        for sequence in range(2, 6):
            self.clock.value = 100+(sequence-1)*.1
            waiting = await self.service.locate('owner-1', payload(sequence, float(sequence-1)))
            self.assertEqual(waiting['people'], [])
            self.assertFalse(waiting['personCountKnown'])
            self.assertEqual(self.person.calls, 1)
        self.clock.value = 100.5
        retried = await self.service.locate('owner-1', payload(6, 5.))
        self.assertEqual(self.person.calls, 2)
        self.assertTrue(retried['personAnchor']); self.assertEqual(retried['people'], [])
        self.assertEqual(retried['trackingDiagnostics']['anchorDueReason']['person'], 'FrameGap')

    async def test_same_frame_reanchor_deadline_stays_unknown_and_is_not_retried_again(self):
        first = await self.service.locate('owner-1', payload())
        original = self.core.step
        attempts = []
        def repeated_failure(scope, image, **values):
            result = original(scope, image, **values)
            if scope.kind == 'face' and values['sequence'] == 2:
                attempts.append(values.get('detections') is not None)
                return {**result, 'tracks': [], 'countKnown': False, 'reason': 'TrackingDeadlineExceeded', 'requiresDetection': True}
            return result
        with patch.object(self.core, 'step', side_effect=repeated_failure):
            second = await self.service.locate('owner-1', payload(2, .2, dx=3))
        self.assertEqual(attempts, [False, True])
        self.assertEqual((self.person.calls, self.face_calls), (1, 2))
        self.assertEqual(second['faces'], []); self.assertFalse(second['faceCountKnown'])
        self.assertFalse(second['faceAnchor']); self.assertTrue(second['requiresDetection'])
        self.assertEqual(second['faceReason'], 'TrackingDeadlineExceeded')
        self.assertEqual(second['people'][0]['trackId'], first['people'][0]['trackId'])
        self.assertEqual(self.core.inspect()['sessions'], 1)

    async def test_initial_detector_anchor_deadline_does_not_run_detector_twice(self):
        original = self.core.step
        def anchor_failure(scope, image, **values):
            result = original(scope, image, **values)
            if scope.kind == 'face':
                return {**result, 'tracks': [], 'countKnown': False, 'reason': 'TrackingDeadlineExceeded', 'requiresDetection': True}
            return result
        with patch.object(self.core, 'step', side_effect=anchor_failure):
            first = await self.service.locate('owner-1', payload())
        self.assertEqual((self.person.calls, self.face_calls), (1, 1))
        self.assertEqual(first['faces'], []); self.assertFalse(first['faceCountKnown'])
        self.assertTrue(first['personCountKnown'])

    async def test_nonrecoverable_overlap_is_unknown_without_running_another_detector(self):
        first = await self.service.locate('owner-1', payload())
        with self._fail_one_kind('face', 'AmbiguousTrackingOverlap'):
            second = await self.service.locate('owner-1', payload(2, .2, dx=3))
        self.assertEqual((self.person.calls, self.face_calls), (1, 1))
        self.assertEqual(second['faces'], []); self.assertFalse(second['faceCountKnown'])
        self.assertTrue(second['requiresDetection'])
        self.assertEqual(second['people'][0]['trackId'], first['people'][0]['trackId'])

    async def test_invalid_frame_receipt_is_not_hidden_by_same_frame_redetection(self):
        await self.service.locate('owner-1', payload())
        original = self.core.step
        def wrong_failure(scope, image, **values):
            result = original(scope, image, **values)
            if scope.kind == 'face' and values['sequence'] == 2:
                return {**result, 'tracks': [], 'pixelSha256': '0'*64, 'countKnown': False, 'reason': 'TrackingLost', 'requiresDetection': True}
            return result
        with patch.object(self.core, 'step', side_effect=wrong_failure):
            with self.assertRaises(FaceLocationError) as error:
                await self.service.locate('owner-1', payload(2, .2))
        self.assertEqual(error.exception.status, 502)
        self.assertEqual((self.person.calls, self.face_calls), (1, 1))
        self.assertEqual(self.service.states, {}); self.assertEqual(self.core.inspect()['sessions'], 0)

    async def test_same_frame_detector_error_rejects_frame_and_clears_both_scopes(self):
        await self.service.locate('owner-1', payload())
        def broken(image):
            raise RuntimeError('private-same-frame-detector-detail')
        with self._fail_one_kind('face', 'TrackingLost'), patch.object(self.service, 'detect', side_effect=broken):
            with self.assertRaises(FaceLocationError) as error:
                await self.service.locate('owner-1', payload(2, .2))
        self.assertEqual(error.exception.status, 502)
        self.assertNotIn('private-same-frame', str(error.exception))
        self.assertEqual(self.service.states, {}); self.assertEqual(self.core.inspect()['sessions'], 0)

    async def test_cancel_during_same_frame_detector_drains_and_discards_both_scopes(self):
        await self.service.locate('owner-1', payload())
        entered, release = threading.Event(), threading.Event()
        self.person.block = lambda: (entered.set(), release.wait(3))
        task = None
        try:
            with self._fail_one_kind('person', 'TrackingLost'):
                task = asyncio.create_task(self.service.locate('owner-1', payload(2, .2)))
                self.assertTrue(await asyncio.to_thread(entered.wait, 1))
                task.cancel(); await asyncio.sleep(.01); task.cancel(); await asyncio.sleep(.01)
                self.assertTrue(self.service.lock.locked()); self.assertFalse(task.done())
                with self.assertRaises(FaceLocationError) as busy:
                    await self.service.locate('owner-2', payload())
                self.assertEqual(busy.exception.status, 429)
                release.set()
                with self.assertRaises(asyncio.CancelledError):
                    await task
            self.assertEqual(self.person.calls, 2)
            self.assertEqual(self.service.states, {}); self.assertEqual(self.core.inspect()['sessions'], 0)
        finally:
            release.set()
            if task and not task.done():
                try:
                    await task
                except asyncio.CancelledError:
                    pass

    async def test_global_pts_gap_reanchors_both_after_one_kind_loss(self):
        first = await self.service.locate('owner-1', payload())
        with self._fail_one_kind('person', 'TrackingLost'):
            self.clock.advance(.2)
            await self.service.locate('owner-1', payload(2, .2))
            self.clock.advance(.8)
            third = await self.service.locate('owner-1', payload(3, 1.))
        self.assertEqual((self.person.calls, self.face_calls), (3, 2))
        self.assertTrue(third['personAnchor']); self.assertTrue(third['faceAnchor'])
        self.assertEqual(third['trackingDiagnostics']['anchorDueReason'], {'person': 'FrameGap', 'face': 'FrameGap'})
        self.assertNotEqual(first['faces'][0]['trackId'], third['faces'][0]['trackId'])

    async def test_global_shape_change_reanchors_both_after_one_kind_loss(self):
        await self.service.locate('owner-1', payload())
        with self._fail_one_kind('face', 'TrackingLost'):
            self.clock.advance(.2)
            await self.service.locate('owner-1', payload(2, .2))
            self._shift_detector_fixtures(dx=0, width=640, height=480)
            self.clock.advance(.2)
            third = await self.service.locate('owner-1', payload(3, .4, width=640, height=480))
        self.assertEqual((self.person.calls, self.face_calls), (2, 3))
        self.assertTrue(third['personAnchor']); self.assertTrue(third['faceAnchor'])
        self.assertEqual(third['trackingDiagnostics']['anchorDueReason'], {'person': 'ShapeChange', 'face': 'ShapeChange'})
        self.assertEqual((third['width'], third['height']), (640, 480))

    async def test_periodic_two_second_detection_is_independent_after_person_recovery(self):
        await self.service.locate('owner-1', payload())
        with self._fail_one_kind('person', 'TrackingLost'):
            self.clock.advance(.2)
            await self.service.locate('owner-1', payload(2, .2, dx=3))
            self._shift_detector_fixtures()
            self.clock.advance(.2)
            await self.service.locate('owner-1', payload(3, .4, dx=6))
        for seq in range(4, 12):
            at = (seq-1)*.2; self.clock.value = 100+at
            result = await self.service.locate('owner-1', payload(seq, at, dx=6))
        self.assertEqual((self.person.calls, self.face_calls), (2, 2))
        self.assertFalse(result['personAnchor']); self.assertTrue(result['faceAnchor'])
        self.assertEqual(result['trackingDiagnostics']['anchorDueReason'], {'person': 'Tracking', 'face': 'MediaAnchorAge'})
        self.clock.value = 102.1
        await self.service.locate('owner-1', payload(12, 2.1, dx=6))
        self.clock.value = 102.21
        result = await self.service.locate('owner-1', payload(13, 2.21, dx=6))
        self.assertEqual((self.person.calls, self.face_calls), (3, 2))
        self.assertTrue(result['personAnchor']); self.assertFalse(result['faceAnchor'])
        self.assertEqual(result['trackingDiagnostics']['anchorDueReason'], {'person': 'MediaAnchorAge', 'face': 'Tracking'})

    async def test_empty_face_does_not_redetect_when_only_person_needs_recovery(self):
        self.face_rows = []
        await self.service.locate('owner-1', payload())
        with self._fail_one_kind('person', 'TrackingLost'):
            self.clock.advance(.2)
            await self.service.locate('owner-1', payload(2, .2))
            self.clock.advance(.2)
            third = await self.service.locate('owner-1', payload(3, .4))
        self.assertEqual((self.person.calls, self.face_calls), (2, 1))
        self.assertEqual(third['faces'], []); self.assertFalse(third['faceCountKnown'])
        self.assertFalse(third['faceAnchor'])

    async def test_wall_clock_two_second_refresh_is_also_independent(self):
        await self.service.locate('owner-1', payload())
        with self._fail_one_kind('person', 'TrackingLost'):
            self.clock.value = 100.05
            await self.service.locate('owner-1', payload(2, .05))
            self.clock.value = 100.1
            await self.service.locate('owner-1', payload(3, .1))
        # 媒体时间尚未到2秒，但脸的原墙钟锚已到期，不能跟随人体刷新时间延后。
        self.clock.value = 102.
        fourth = await self.service.locate('owner-1', payload(4, .2))
        self.assertEqual((self.person.calls, self.face_calls), (2, 2))
        self.assertFalse(fourth['personAnchor']); self.assertTrue(fourth['faceAnchor'])
        self.assertEqual(fourth['trackingDiagnostics']['anchorDueReason'], {'person': 'Tracking', 'face': 'WallAnchorAge'})
        self.clock.value = 102.11
        fifth = await self.service.locate('owner-1', payload(5, .3))
        self.assertEqual((self.person.calls, self.face_calls), (3, 2))
        self.assertTrue(fifth['personAnchor']); self.assertFalse(fifth['faceAnchor'])
        self.assertEqual(fifth['trackingDiagnostics']['anchorDueReason'], {'person': 'WallAnchorAge', 'face': 'Tracking'})

    async def test_no_face_does_not_force_models_every_frame_and_periodic_anchor_remains(self):
        self.face_rows = []
        for sequence in range(1, 12):
            self.clock.value = 100+(sequence-1)*.2
            await self.service.locate('owner-1', payload(sequence, (sequence-1)*.2))
        self.assertEqual((self.person.calls, self.face_calls), (2, 2))

    async def test_unusable_frame_clears_both_and_is_unknown_without_running_models(self):
        await self.service.locate('owner-1', payload())
        blank = await self.service.locate('owner-1', payload(2, .2, usable=False))
        self.assertFalse(blank['valid']); self.assertFalse(blank['personCountKnown'])
        self.assertEqual((blank['people'], blank['faces']), ([], []))
        self.assertEqual((self.person.calls, self.face_calls), (1, 1))
        recovered = await self.service.locate('owner-1', payload(3, .4))
        self.assertTrue(recovered['anchor']); self.assertEqual(self.person.calls, 2)

    async def test_usable_occluded_pixels_redetect_empty_and_clear_old_boxes_same_frame(self):
        await self.service.locate('owner-1', payload())
        request = payload(2, .2)
        pixels = np.full((240, 320, 3), 65, np.uint8)
        # 另一处真实纹理使整帧仍可用；原目标区域已经完全被遮挡。
        pixels[10:70, 230:290] = np.random.default_rng(89).integers(0, 255, (60, 60, 3), dtype=np.uint8)
        _, encoded = cv2.imencode('.jpg', pixels)
        request['image'] = base64.b64encode(encoded).decode()
        self.person.rows = []; self.face_rows = []
        hidden = await self.service.locate('owner-1', request)
        self.assertTrue(hidden['valid'])
        self.assertEqual((hidden['people'], hidden['faces']), ([], []))
        self.assertFalse(hidden['requiresDetection'])
        self.assertTrue(hidden['personCountKnown']); self.assertTrue(hidden['faceCountKnown'])
        self.assertEqual((self.person.calls, self.face_calls), (2, 2))

    async def test_input_injection_and_boolean_orders_rejected_before_models(self):
        for change in ({'owner': 'attacker'}, {'tenant': 'other'}, {'detections': [BODY]}, {'model': 'x'}, {'image': 'broken'},
                       {'source': 'https://other/'}, {'generation': True}, {'sequence': True}, {'time': float('nan')},
                       {'session': '../escape'}, {'image': 'a'*(1024*1024+1)}):
            with self.subTest(fields=list(change)):
                with self.assertRaises(FaceLocationError) as error:
                    await self.service.locate('owner-1', {**payload(), **change})
                self.assertEqual(error.exception.status, 400)
        self.assertEqual((self.person.calls, self.face_calls), (0, 0))

    async def test_total_pixels_checked_before_detector_and_portrait_permitted(self):
        with self.assertRaises(FaceLocationError) as error:
            await self.service.locate('owner-1', payload(width=1280, height=1280))
        self.assertEqual(error.exception.status, 400); self.assertEqual(self.person.calls, 0)
        self.person.rows = []; self.face_rows = []
        portrait = await self.service.locate('owner-1', payload(width=720, height=1280))
        self.assertEqual((portrait['width'], portrait['height']), (720, 1280))

    async def test_owner_scope_isolation_and_same_session_source_generation_binding(self):
        one = await self.service.locate('owner-1', payload())
        two = await self.service.locate('owner-2', payload())
        self.assertNotEqual(one['people'][0]['trackId'], two['people'][0]['trackId'])
        for change in ({'source': 'different-source'}, {'generation': 2}):
            with self.assertRaises(FaceLocationError) as error:
                await self.service.locate('owner-1', {**payload(2, .2), **change})
            self.assertEqual(error.exception.status, 409)

    async def test_out_of_order_clears_only_own_scope_and_reanchors(self):
        old = await self.service.locate('owner-1', payload())
        await self.service.locate('owner-2', payload())
        with self.assertRaises(FaceLocationError) as error:
            await self.service.locate('owner-1', payload())
        self.assertEqual(error.exception.status, 409)
        self.assertIn(('owner-2', 'session-1'), self.service.states)
        new = await self.service.locate('owner-1', payload(2, .2))
        self.assertTrue(new['anchor']); self.assertNotEqual(new['people'][0]['trackId'], old['people'][0]['trackId'])

    async def test_source_gap_and_sequence_gap_force_new_detection(self):
        await self.service.locate('owner-1', payload())
        second = await self.service.locate('owner-1', payload(2, 1.))
        third = await self.service.locate('owner-1', payload(4, 1.2))
        self.assertTrue(second['anchor']); self.assertTrue(third['anchor']); self.assertEqual(self.person.calls, 3)

    async def test_four_sessions_admission_and_idle_reaper_releases_state(self):
        for i in range(4):
            await self.service.locate('owner-'+str(i), payload())
        with self.assertRaises(FaceLocationError) as busy:
            await self.service.locate('owner-other', payload())
        self.assertEqual(busy.exception.status, 429); self.assertEqual(self.person.calls, 4)
        self.clock.advance(3.1)
        await asyncio.sleep(1.05)
        self.assertEqual(self.service.states, {}); self.assertEqual(self.core.inspect()['sessions'], 0)

    async def test_double_cancel_retains_native_admission_and_discards_completed_state(self):
        entered, release = threading.Event(), threading.Event()
        self.person.block = lambda: (entered.set(), release.wait(3))
        task = asyncio.create_task(self.service.locate('owner-1', payload()))
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait, 1))
            task.cancel(); await asyncio.sleep(.01); task.cancel(); await asyncio.sleep(.01)
            self.assertFalse(task.done()); self.assertTrue(self.service.lock.locked())
            with self.assertRaises(FaceLocationError) as busy:
                await self.service.locate('owner-2', payload())
            self.assertEqual(busy.exception.status, 429); self.assertEqual(self.person.calls, 1)
            release.set()
            with self.assertRaises(asyncio.CancelledError):
                await task
            self.assertEqual(self.core.inspect()['sessions'], 0); self.assertEqual(self.service.states, {})
        finally:
            release.set()
            if not task.done():
                try:
                    await task
                except asyncio.CancelledError:
                    pass

    async def test_timeout_returns_504_only_after_native_drain_and_no_old_state(self):
        entered, release = threading.Event(), threading.Event()
        self.person.block = lambda: (entered.set(), release.wait(3))
        original = asyncio.wait_for
        async def short_wait(awaitable, timeout):
            self.assertEqual(timeout, 4)
            return await original(awaitable, .02)
        try:
            with patch('tracking_service.asyncio.wait_for', short_wait):
                task = asyncio.create_task(self.service.locate('owner-1', payload()))
                self.assertTrue(await asyncio.to_thread(entered.wait, 1))
                await asyncio.sleep(.05)
                self.assertTrue(self.service.lock.locked()); self.assertFalse(task.done())
                release.set()
                with self.assertRaises(FaceLocationError) as timeout:
                    await task
                self.assertEqual(timeout.exception.status, 504)
            self.assertEqual(self.service.states, {}); self.assertEqual(self.core.inspect()['sessions'], 0)
        finally:
            release.set()

    async def test_closed_service_rejects_new_work_and_cleans_workers(self):
        await self.service.locate('owner-1', payload())
        await self.service.close()
        self.assertTrue(self.core.inspect()['closed']); self.assertIsNone(self.service.reaper)
        with self.assertRaises(FaceLocationError) as error:
            await self.service.locate('owner-1', payload(2, .2))
        self.assertEqual(error.exception.status, 503)

    async def test_wrong_model_is_not_loaded_from_request_or_unregistered_detector(self):
        person = PersonFixture(); person.sha256 = '0'*64
        with self.assertRaises(ValueError):
            TrackingService(CONFIG, person, lambda _: [], 'candidate')

    async def test_detector_failure_drops_old_anchor_and_sanitizes_exception(self):
        await self.service.locate('owner-1', payload())
        def broken(image):
            raise RuntimeError('private-model-implementation-detail')
        with patch.object(self.person, 'objects', broken):
            with self.assertRaises(FaceLocationError) as error:
                await self.service.locate('owner-1', payload(2, 2.))
        self.assertEqual(error.exception.status, 502)
        self.assertNotIn('private-model', str(error.exception))
        self.assertEqual(self.core.inspect()['sessions'], 0)
        self.assertEqual(self.service.states, {})
        recovered = await self.service.locate('owner-1', payload(3, 2.2))
        self.assertTrue(recovered['anchor'])

    async def test_request_snapshot_cannot_change_signed_frame_while_worker_is_running(self):
        entered, release = threading.Event(), threading.Event()
        self.person.block = lambda: (entered.set(), release.wait(3))
        request = payload()
        original_sha = hashlib.sha256(request['image'].encode()).hexdigest()
        task = asyncio.create_task(self.service.locate('owner-1', request))
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait, 1))
            request.update(session='different-session', source='changed-source', generation=99, sequence=99, time=99., image=payload(2, .2, dx=3)['image'])
            release.set()
            result = await task
            self.assertEqual((result['session'], result['source'], result['generation'], result['sequence'], result['time']),
                             ('session-1', 'camera-source-1', 1, 1, 0.))
            self.assertEqual(result['imageSha256'], original_sha)
            self.assertIn(('owner-1', 'session-1'), self.service.states)
        finally:
            release.set()
            if not task.done():
                await task

    async def test_core_wrong_frame_is_rejected_and_both_kinds_cleared(self):
        original = self.core.step
        def wrong_frame(*args, **kwargs):
            result = original(*args, **kwargs)
            if result['kind'] == 'face':
                result['pixelSha256'] = '0'*64
            return result
        with patch.object(self.core, 'step', wrong_frame):
            with self.assertRaises(FaceLocationError) as error:
                await self.service.locate('owner-1', payload())
        self.assertEqual(error.exception.status, 502)
        self.assertEqual(self.core.inspect()['sessions'], 0)
        self.assertEqual(self.service.states, {})

    async def test_close_waits_for_native_and_rejects_new_admission(self):
        entered, release = threading.Event(), threading.Event()
        self.person.block = lambda: (entered.set(), release.wait(3))
        task = asyncio.create_task(self.service.locate('owner-1', payload()))
        closer = None
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait, 1))
            closer = asyncio.create_task(self.service.close())
            await asyncio.sleep(.02)
            self.assertFalse(closer.done())
            with self.assertRaises(FaceLocationError) as error:
                await self.service.locate('owner-2', payload())
            self.assertEqual(error.exception.status, 503)
            release.set()
            await task
            await closer
            self.assertEqual(self.core.inspect()['sessions'], 0)
            self.assertTrue(self.core.inspect()['closed'])
        finally:
            release.set()
            await task
            if closer:
                await closer


if __name__ == '__main__':
    unittest.main()
