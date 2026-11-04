"""有限批次合同：真实KCF像素、原签名、共享准入和取消排空；不代表客户90%准确率。"""
import asyncio
import base64
import copy
import hashlib
import hmac
from io import BytesIO
import json
import pathlib
import sys
import threading
import unittest
from unittest.mock import patch

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'edge'))
from face_locations import FaceLocationError
from tracking import CurrentFrameTracker, TrackingLimits
from tracking_service import TrackingService, PROTOCOL as FRAME_PROTOCOL
from tracking_batch import TrackingBatch, PROTOCOL
import tracking_batch
from test_tracking_service import PersonFixture, payload, Clock, CONFIG, FACE


def batch(*frames, discontinuity=False):
    frames = frames or (payload(), payload(2, .2, dx=3), payload(3, .4, dx=6))
    return {**{key: frames[0][key] for key in ('session', 'source', 'generation')},
            'discontinuity': discontinuity,
            'frames': [{key: frame[key] for key in ('sequence', 'time', 'image')} for frame in frames]}


def header(width, height, kind='PNG'):
    output = BytesIO()
    Image.new('RGB', (width, height), (60, 60, 60)).save(output, format=kind)
    return base64.b64encode(output.getvalue()).decode()


class TrackingBatchTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.clock = Clock()
        self.person = PersonFixture()
        self.face_calls = 0
        def faces(_):
            self.face_calls += 1
            return [FACE]
        self.core = CurrentFrameTracker(TrackingLimits(max_sessions=8), clock=self.clock)
        self.service = TrackingService(CONFIG, self.person, faces, 'batch-test', tracker=self.core, clock=self.clock)
        self.wrapper = TrackingBatch(self.service)

    async def asyncTearDown(self):
        await self.service.close()

    async def rejected(self, body, status=400):
        with self.assertRaises(FaceLocationError) as error:
            await self.wrapper.submit('owner-1', body)
        self.assertEqual(error.exception.status, status)

    async def test_real_three_frames_track_without_repeating_detector_and_keep_original_signatures(self):
        request = batch()
        result = await self.wrapper.submit('owner-1', request)
        self.assertEqual(result['protocol'], PROTOCOL)
        self.assertTrue(result['displayOnly'])
        self.assertEqual(len(result['frames']), 3)
        self.assertEqual((self.person.calls, self.face_calls), (1, 1))
        tracks = [frame['people'][0] for frame in result['frames']]
        self.assertEqual([row['evidenceKind'] for row in tracks], ['Detection', 'Tracking', 'Tracking'])
        self.assertEqual(len({row['trackId'] for row in tracks}), 1)
        self.assertGreater(tracks[-1]['box']['x'], tracks[0]['box']['x'])
        for expected, frame in zip(request['frames'], result['frames']):
            self.assertEqual((frame['sequence'], frame['time']), (expected['sequence'], expected['time']))
            signature = base64.b64encode(hmac.new(CONFIG['signing_key'].encode(), (FRAME_PROTOCOL+'\n'+frame['observation']).encode(), hashlib.sha256).digest()).decode()
            self.assertEqual(frame['signature'], signature)
            self.assertEqual(json.loads(frame['observation']), {k:v for k,v in frame.items() if k not in ('signature','observation')})
        self.assertNotIn('image', result)

    async def test_five_frames_are_bounded_and_remain_one_original_detector_anchor(self):
        result = await self.wrapper.submit('owner-1', batch(*(payload(i+1, i*.2, dx=i*3) for i in range(5))))
        self.assertEqual(len(result['frames']), 5)
        self.assertEqual((self.person.calls, self.face_calls), (1, 1))

    async def test_late_invalid_image_is_rejected_before_any_native_work(self):
        request = batch()
        request['frames'][-1]['image'] = 'not-base64'
        await self.rejected(request)
        self.assertEqual((self.person.calls, self.face_calls), (0, 0))
        self.assertEqual(self.service.states, {})

    async def test_oversized_late_header_is_rejected_before_earlier_frames(self):
        request = batch()
        request['frames'][-1]['image'] = header(1281, 16)
        await self.rejected(request)
        self.assertEqual(self.person.calls, 0)

    async def test_total_pixels_cannot_be_bypassed_with_valid_image_header(self):
        request = batch(payload())
        request['frames'][0]['image'] = header(1280, 1280)
        await self.rejected(request)
        self.assertEqual(self.person.calls, 0)

    async def test_portrait_720_by_1280_is_permitted_without_claiming_blank_as_absence(self):
        request = batch(payload())
        request['frames'][0]['image'] = header(720, 1280)
        result = await self.wrapper.submit('owner-1', request)
        self.assertEqual((result['frames'][0]['width'], result['frames'][0]['height']), (720, 1280))
        self.assertFalse(result['frames'][0]['valid'])
        self.assertFalse(result['frames'][0]['personCountKnown'])

    async def test_small_or_webp_or_data_url_or_non_ascii_images_are_rejected(self):
        for image in (header(15, 40), header(32, 32, 'WEBP'), 'data:image/jpeg;base64,'+payload()['image'], '\u4eba\u50cf'):
            with self.subTest(image=image[:20]):
                request = batch(payload()); request['frames'][0]['image'] = image
                await self.rejected(request)
        self.assertEqual(self.person.calls, 0)

    async def test_scope_injection_and_missing_discontinuity_are_rejected(self):
        for key in ('owner', 'tenant', 'model', 'box', 'boxes', 'url'):
            request = batch(); request[key] = 'client-supplied'
            await self.rejected(request)
        request = batch(); request.pop('discontinuity')
        await self.rejected(request)
        self.assertEqual(self.person.calls, 0)

    async def test_scope_metadata_types_are_strict(self):
        for key, value in [('session','bad/id'),('source',''),('generation',True),('generation',0),('generation',2147483648),('discontinuity',1),('discontinuity','true')]:
            with self.subTest(key=key, value=value):
                request = batch(); request[key] = value
                await self.rejected(request)
        self.assertEqual(self.person.calls, 0)

    async def test_empty_six_or_wrong_frame_container_is_rejected(self):
        for frames in ([], [dict(batch()['frames'][0])]*6, {}, 'frames', None):
            request = batch(); request['frames'] = frames
            await self.rejected(request)
        self.assertEqual(self.person.calls, 0)

    async def test_frame_metadata_and_extra_boxes_are_strict(self):
        for key, value in [('sequence',True),('sequence',0),('time',True),('time',float('nan')),('time',float('inf')),('time',-1),('image',None),('box',{})]:
            with self.subTest(key=key):
                request = batch(); request['frames'][1][key] = value
                await self.rejected(request)
        self.assertEqual(self.person.calls, 0)

    async def test_sequence_time_and_point_six_gap_are_not_relaxed(self):
        for key, value in [('sequence',1),('sequence',3),('time',0.),('time',-.1),('time',.601)]:
            request = batch(); request['frames'][1][key] = value
            await self.rejected(request)
        self.assertEqual(self.person.calls, 0)

    async def test_encoded_frame_memory_limit_is_not_bypassed(self):
        request = batch(payload()); request['frames'][0]['image'] = 'A'*(1024*1024+1)
        await self.rejected(request)
        self.assertEqual(self.person.calls, 0)

    async def test_request_snapshot_cannot_change_later_frames_or_scope(self):
        entered, release = threading.Event(), threading.Event()
        self.person.block = lambda:(entered.set(), release.wait(3))
        request = batch(); expected = copy.deepcopy(request)
        task = asyncio.create_task(self.wrapper.submit('owner-1', request))
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait, 1))
            request.update(session='changed', source='changed', generation=10)
            request['frames'][1].update(sequence=90,time=90.,image=payload()['image'])
            request['frames'].clear()
            release.set(); result = await task
            self.assertEqual((result['session'], result['source'], result['generation']), ('session-1','camera-source-1',1))
            self.assertEqual([v['sequence'] for v in result['frames']], [1,2,3])
            self.assertEqual(result['frames'][1]['imageSha256'], hashlib.sha256(expected['frames'][1]['image'].encode()).hexdigest())
        finally:
            release.set()
            if not task.done():await task

    async def test_active_batch_rejects_both_single_and_another_batch_without_clearing_it(self):
        entered, release = threading.Event(), threading.Event()
        self.person.block = lambda:(entered.set(), release.wait(3))
        task = asyncio.create_task(self.wrapper.submit('owner-1', batch()))
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait, 1))
            with patch.object(self.service, '_drop', wraps=self.service._drop) as drop:
                with self.assertRaises(FaceLocationError) as error:
                    await self.wrapper.single('owner-1', payload())
                self.assertEqual(error.exception.status,429)
                await self.rejected(batch(),429)
                drop.assert_not_called()
            release.set(); self.assertEqual(len((await task)['frames']),3)
        finally:
            release.set()
            if not task.done():await task

    async def test_active_single_rejects_batch_without_queue(self):
        entered, release = threading.Event(), threading.Event()
        self.person.block = lambda:(entered.set(), release.wait(3))
        task = asyncio.create_task(self.wrapper.single('owner-1', payload()))
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait,1))
            await self.rejected(batch(),429)
            release.set(); await task
            self.assertEqual(self.person.calls,1)
        finally:
            release.set()
            if not task.done():await task

    async def test_discontinuity_resets_only_current_owner_before_first_frame(self):
        await self.wrapper.single('owner-1',payload())
        await self.wrapper.single('owner-2',payload())
        request = batch(payload()); request.update(source='camera-new',generation=2,discontinuity=True)
        result = await self.wrapper.submit('owner-1',request)
        self.assertTrue(result['frames'][0]['anchor'])
        self.assertEqual(self.service.states[('owner-1','session-1')]['source'],'camera-new')
        self.assertIn(('owner-2','session-1'),self.service.states)

    async def test_failure_after_first_frame_drops_half_batch_and_preserves_other_owner(self):
        await self.wrapper.single('owner-2',payload())
        locate = self.service.locate
        async def fail_second(owner, body):
            result = await locate(owner,body)
            if body['sequence']==2:raise FaceLocationError(502,'fixture failure')
            return result
        with patch.object(self.service,'locate',side_effect=fail_second):
            await self.rejected(batch(),502)
        self.assertNotIn(('owner-1','session-1'),self.service.states)
        self.assertIn(('owner-2','session-1'),self.service.states)

    async def test_wrong_original_receipt_is_rejected_and_state_is_cleared(self):
        locate = self.service.locate
        async def mismatched(owner,body):
            result = await locate(owner,body)
            result['imageSha256']='0'*64
            return result
        with patch.object(self.service,'locate',side_effect=mismatched):
            await self.rejected(batch(),502)
        self.assertEqual(self.service.states,{})
        self.assertEqual(self.core.inspect()['sessions'],0)

    async def test_deadline_waits_for_native_drain_and_drops_scope_before_unlock(self):
        entered, release = threading.Event(), threading.Event()
        self.person.block = lambda:(entered.set(), release.wait(3))
        with patch.object(tracking_batch,'DEADLINE_SECONDS',.03):
            task = asyncio.create_task(self.wrapper.submit('owner-1',batch()))
            try:
                self.assertTrue(await asyncio.to_thread(entered.wait,1))
                await asyncio.sleep(.06)
                self.assertFalse(task.done()); self.assertTrue(self.wrapper.admission.locked())
                await self.rejected(batch(),429)
                release.set()
                with self.assertRaises(FaceLocationError) as error:await task
                self.assertEqual(error.exception.status,504)
                self.assertEqual(self.service.states,{})
                self.assertEqual(self.core.inspect()['sessions'],0)
                self.assertFalse(self.wrapper.admission.locked())
            finally:
                release.set()
                if not task.done():
                    with self.assertRaises(FaceLocationError):await task

    async def test_repeated_http_cancellation_does_not_unlock_or_restore_late_frames(self):
        entered, release = threading.Event(), threading.Event()
        self.person.block = lambda:(entered.set(), release.wait(3))
        task = asyncio.create_task(self.wrapper.submit('owner-1',batch()))
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait,1))
            task.cancel(); await asyncio.sleep(.01); task.cancel(); await asyncio.sleep(.01)
            self.assertFalse(task.done()); self.assertTrue(self.wrapper.admission.locked())
            await self.rejected(batch(),429)
            release.set()
            with self.assertRaises(asyncio.CancelledError):await task
            self.assertEqual(self.service.states,{})
            self.assertEqual(self.core.inspect()['sessions'],0)
            self.assertFalse(self.wrapper.admission.locked())
        finally:
            release.set()
            if not task.done():
                with self.assertRaises(asyncio.CancelledError):await task

    async def test_service_destruction_prevents_partial_batch_success(self):
        entered, release = threading.Event(), threading.Event()
        self.person.block = lambda:(entered.set(), release.wait(3))
        task = asyncio.create_task(self.wrapper.submit('owner-1',batch()))
        closer = None
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait,1))
            closer = asyncio.create_task(self.service.close())
            await asyncio.sleep(.01); release.set()
            with self.assertRaises(FaceLocationError) as error:await task
            self.assertEqual(error.exception.status,503)
            await closer
            self.assertEqual(self.service.states,{})
            self.assertTrue(self.core.inspect()['closed'])
        finally:
            release.set()
            if not task.done():
                with self.assertRaises(FaceLocationError):await task
            if closer:await closer

    async def test_single_failure_also_drops_only_frozen_owner_scope(self):
        await self.wrapper.single('owner-1',payload())
        await self.wrapper.single('owner-2',payload())
        with self.assertRaises(FaceLocationError):
            await self.wrapper.single('owner-1',{**payload(2,.2),'image':'bad'})
        self.assertNotIn(('owner-1','session-1'),self.service.states)
        self.assertIn(('owner-2','session-1'),self.service.states)

    async def test_service_destruction_during_final_frame_cannot_return_late_batch(self):
        entered, release = threading.Event(), threading.Event()
        self.person.block = lambda:(entered.set(), release.wait(3))
        task = asyncio.create_task(self.wrapper.submit('owner-1',batch(payload())))
        closer = None
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait,1))
            closer = asyncio.create_task(self.service.close())
            await asyncio.sleep(.01);release.set()
            with self.assertRaises(FaceLocationError) as error:await task
            self.assertEqual(error.exception.status,503)
            await closer
            self.assertEqual(self.service.states,{})
            self.assertEqual(self.core.inspect()['sessions'],0)
        finally:
            release.set()
            if not task.done():
                with self.assertRaises(FaceLocationError):await task
            if closer:await closer

    async def test_service_destruction_cannot_return_late_single_frame(self):
        entered, release = threading.Event(), threading.Event()
        self.person.block = lambda:(entered.set(), release.wait(3))
        task = asyncio.create_task(self.wrapper.single('owner-1',payload()))
        closer = None
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait,1))
            closer = asyncio.create_task(self.service.close())
            await asyncio.sleep(.01);release.set()
            with self.assertRaises(FaceLocationError) as error:await task
            self.assertEqual(error.exception.status,503)
            await closer
            self.assertEqual(self.service.states,{})
        finally:
            release.set()
            if not task.done():
                with self.assertRaises(FaceLocationError):await task
            if closer:await closer


if __name__=='__main__':unittest.main()
