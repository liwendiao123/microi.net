"""PPE候选正常/拒绝/同帧/取消回归；小合成像素和假模型，不替代真实NN准确率验收。"""
import asyncio
import base64
import copy
import hashlib
import hmac
import json
from pathlib import Path
import sys
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

import cv2
import httpx
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'edge'))
import helmet_candidates as candidate
import helmet_detector as detector
from face_locations import FaceLocationError

KEY = 'unit-only-helmet-fixture-never-production' * 2
PERSON = {'box': {'x': .1, 'y': 0., 'w': .8, 'h': 1.}, 'trackId': 'a'*20}
RAW = [{'label': 0, 'score': .91, 'rawBox': [20., 6., 36., 26.]}]
IMAGE = np.random.default_rng(11).integers(0, 256, (128, 96, 3), dtype=np.uint8)
ENCODED = base64.b64encode(cv2.imencode('.png', IMAGE)[1]).decode()
BIND = {'pixelSha256': hashlib.sha256(memoryview(IMAGE)).hexdigest(), 'width': 96, 'height': 128, 'time': 1.25, 'pts': None, 'timeBase': None}


def signed_body(*, sequence=1, source_changes=None, raw_transform=None):
    source = {'protocol': candidate.SOURCE_PROTOCOL, 'action': 'TrackCurrentFrame', 'displayOnly': True,
              'owner': 'owner', 'tenant': 'tenant', 'session': 'camera-one', 'source': 'camera-source',
              'generation': 1, 'sequence': sequence, 'time': float(sequence)+.25, 'frameId': 'b'*32,
              'imageSha256': hashlib.sha256(ENCODED.encode()).hexdigest(), 'pixelSha256': BIND['pixelSha256'],
              'width': 96, 'height': 128, 'valid': True, 'personCountKnown': True, 'faceCountKnown': True, 'faces': [],
              'wallTimeMs': 100000, 'people': [copy.deepcopy(PERSON)]}
    source.update(source_changes or {})
    # 真实签名可用canonical排序；外层字典顺序不同也必须核原文，不作JSON.stringify等序假设。
    raw = json.dumps(source, sort_keys=True, separators=(',', ':'))
    if raw_transform:
        raw = raw_transform(raw)
    signature = base64.b64encode(hmac.new(KEY.encode(), (candidate.SOURCE_PROTOCOL+'\n'+raw).encode(), hashlib.sha256).digest()).decode()
    return {'image': ENCODED, 'trackingObservation': raw, 'trackingSignature': signature}


class HelmetDetectorTests(unittest.TestCase):
    def test_native_rgb_scale_and_padding_without_resize(self):
        image = np.full((17, 33, 3), [12, 34, 250], np.uint8)
        tensor = detector.prepare(image)
        self.assertEqual(tensor.shape, (1, 3, 32, 64)); self.assertEqual(tensor.dtype, np.float32)
        np.testing.assert_array_equal(tensor[0, :, 0, 0], [250, 34, 12])
        self.assertTrue(np.all(tensor[:, :, 17:, :] == 0)); self.assertTrue(np.all(tensor[:, :, :, 33:] == 0))
        self.assertEqual(image[0, 0].tolist(), [12, 34, 250])

    def test_bad_shape_type_and_4k_rejected_before_ort(self):
        for image in (np.zeros((10, 10, 3), np.uint8), np.zeros((32, 32, 4), np.uint8),
                      np.zeros((32, 32, 3), np.float32), np.zeros((1080, 1921, 3), np.uint8),
                      np.zeros((1920, 1920, 3), np.uint8)):
            with self.assertRaises(ValueError): detector.prepare(image)

    def test_postprocess_strict_threshold_multilabel_and_class_nms(self):
        scores = np.zeros((1, 21, 2), np.float32); boxes = np.zeros((1, 21, 4), np.float32)
        scores[0, 0] = [.9, .8]; scores[0, 1, 0] = .7; scores[0, 2, 0] = .6
        boxes[0, :3] = [0, 0, 20, 20]
        rows = detector.postprocess(scores, boxes, (32, 32))
        self.assertEqual([r['label'] for r in rows], [0, 1]); self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]['rawBox'], [0., 0., 20., 20.])

    def test_equal_scores_stable_and_unclipped_native_boxes_retained(self):
        scores = np.zeros((1, 21, 2), np.float32); boxes = np.zeros((1, 21, 4), np.float32)
        scores[0, :2, 0] = .9; boxes[0, 0] = [-5, -8, 4, 6]; boxes[0, 1] = [20, 20, 40, 40]
        rows = detector.postprocess(scores, boxes, (32, 32))
        self.assertEqual(rows[0]['rawBox'], [-5., -8., 4., 6.]); self.assertEqual(rows[1]['rawBox'], [20., 20., 40., 40.])

    def test_invalid_outputs_are_not_trusted(self):
        scores = np.zeros((1, 21, 2), np.float32); boxes = np.zeros((1, 21, 4), np.float32)
        for bad_scores, bad_boxes in ((scores.astype(np.float64), boxes), (scores[:, :20], boxes),
                (np.full_like(scores, np.nan), boxes), (np.full_like(scores, 1.01), boxes),
                (scores, np.full_like(boxes, np.inf))):
            with self.assertRaisesRegex(ValueError, 'OutputInvalid'): detector.postprocess(bad_scores, bad_boxes, (32, 32))


class AssociationTests(unittest.TestCase):
    def test_one_unique_head_candidate_per_person(self):
        result = candidate.associate(RAW, BIND, [PERSON])
        self.assertEqual(result['status'], 'Candidate'); self.assertEqual(result['people'][0]['state'], 'Helmet')
        self.assertEqual(result['people'][0]['trackId'], PERSON['trackId'])
        self.assertIsNone(result['phone']); self.assertIsNone(result['photo']); self.assertFalse(result['accuracyValidated'])

    def test_no_head_is_unknown_not_wearing_or_violation(self):
        result = candidate.associate([], BIND, [PERSON])
        self.assertEqual(result['status'], 'Unknown'); self.assertEqual(result['people'][0]['state'], 'Unknown')
        self.assertIsNone(result['people'][0]['headBox']); self.assertIsNone(result['people'][0]['score'])

    def test_naked_head_is_only_candidate_and_file_track_id_null(self):
        result = candidate.associate([{**RAW[0], 'label': 1}], BIND, [{'box': PERSON['box']}])
        self.assertEqual(result['people'][0]['state'], 'NoHelmet'); self.assertIsNone(result['people'][0]['trackId'])
        self.assertEqual(result['people'][0]['personIndex'], 0); self.assertTrue(result['displayOnly'])

    def test_multiple_people_or_heads_and_conflicting_classes_are_unknown(self):
        for heads, people in ((RAW, [PERSON, {**PERSON, 'trackId': 'c'*20}]),
                (RAW+[{'label': 0, 'score': .88, 'rawBox': [42., 6., 55., 25.]}], [PERSON]),
                (RAW+[{**RAW[0], 'label': 1}], [PERSON])):
            result = candidate.associate(heads, BIND, people)
            self.assertTrue(all(row['state'] == 'Unknown' for row in result['people']))

    def test_head_without_known_person_stays_unassociated(self):
        result = candidate.associate(RAW, BIND, [], person_known=True)
        self.assertEqual(result['status'], 'Unknown'); self.assertEqual(result['reason'], 'NoPersonAssociation')
        result = candidate.associate(RAW, BIND, [PERSON], person_known=False)
        self.assertEqual(result['status'], 'Unknown'); self.assertTrue(result['headCandidates'])
        self.assertEqual(result['people'][0]['state'], 'Unknown')

    def test_low_head_and_outside_head_never_associate(self):
        for box in ([20., 100., 36., 120.], [-100., -100., -20., -20.], [90., 6., 120., 26.]):
            result = candidate.associate([{**RAW[0], 'rawBox': box}], BIND, [PERSON])
            self.assertEqual(result['people'][0]['state'], 'Unknown')

    def test_overflow_invalid_boxes_and_duplicate_track_ids_are_bounded(self):
        self.assertEqual(candidate.associate(RAW*101, BIND, [PERSON])['reason'], 'CandidateOverflow')
        for people in ([{**PERSON, 'box': {'x': 0, 'y': 0, 'w': 2, 'h': 1}}], [PERSON, PERSON]):
            with self.assertRaises(ValueError): candidate.associate(RAW, BIND, people)
        with self.assertRaises(ValueError): candidate.associate([{**RAW[0], 'score': float('nan')}], BIND, [PERSON])


class RoiPolicyTests(unittest.TestCase):
    def test_person_roi_is_stride_aligned_native_pixels_without_resize(self):
        image = np.random.default_rng(4).integers(0,256,(480,640,3),dtype=np.uint8)
        person = {'box':{'x':.5,'y':.25,'w':.2,'h':.5}}
        captured=[]
        def kernel(roi):captured.append(roi.copy());return [{'label':0,'score':.9,'rawBox':[40.,32.,72.,64.]}]
        result=detector.roi_candidates(kernel,image,[person],[])
        self.assertEqual(result['rois'][0]['xyxy'],[288,96,480,256])
        np.testing.assert_array_equal(captured[0],image[96:256,288:480])
        self.assertEqual(result['raw'][0]['rawBox'],[328.,128.,360.,160.])
        self.assertEqual(result['rois'][0]['paddedShapeHW'],[160,192])

    def test_no_body_or_face_never_runs_full_background_model(self):
        called=[];result=detector.roi_candidates(lambda roi:called.append(1),IMAGE,[],[])
        self.assertEqual(called,[]);self.assertEqual(result['raw'],[]);self.assertEqual(result['reason'],'NoTrustedHeadRoi')

    def test_face_only_head_roi_does_not_create_person(self):
        face={'box':{'x':.2,'y':.2,'w':.3,'h':.3}}
        result=detector.roi_candidates(lambda roi:RAW,IMAGE,[],[face])
        self.assertEqual(result['rois'][0]['kind'],'face');self.assertEqual(len(result['raw']),1)
        payload=candidate.associate(result['raw'],BIND,[])
        self.assertEqual(payload['people'],[]);self.assertEqual(payload['status'],'Unknown');self.assertTrue(payload['headCandidates'])

    def test_small_people_unknown_and_large_groups_keep_bounded_partial_coverage(self):
        rois,_,reason=detector.person_head_rois(IMAGE.shape,[{'box':{'x':0.,'y':0.,'w':.1,'h':.1}}],[])
        self.assertEqual(rois,[]);self.assertEqual(reason,'NoTrustedHeadRoi')
        rois,excluded,reason=detector.person_head_rois(IMAGE.shape,[PERSON]*7,[])
        self.assertEqual(len(rois),6);self.assertEqual(reason,'PartialCoverage');self.assertEqual(excluded,{6:'PartialCoverage'})
        rois,excluded,reason=detector.person_head_rois((1080,1920,3),[{'box':{'x':x,'y':0.,'w':.2,'h':.8}} for x in (0.,.3,.6)],[])
        self.assertTrue(rois);self.assertLessEqual(sum(r['paddedPixels'] for r in rois),524288)
        self.assertEqual(reason,'PartialCoverage');self.assertTrue(excluded)

    def test_signed_sequence_rotation_is_deterministic_and_does_not_reorder_parents(self):
        people=[copy.deepcopy(PERSON) for _ in range(7)]
        first=detector.person_head_rois(IMAGE.shape,people,[],sequence=1)
        self.assertEqual(first,detector.person_head_rois(IMAGE.shape,people,[],sequence=1))
        self.assertEqual([r['index'] for r in first[0]],list(range(6)))
        second=detector.person_head_rois(IMAGE.shape,people,[],sequence=2)
        self.assertEqual([r['index'] for r in second[0]],list(range(1,7)))
        self.assertEqual(second[1],{0:'PartialCoverage'});self.assertEqual(people,[PERSON]*7)

    def test_body_covers_face_so_it_is_not_evaluated_twice(self):
        face={'box':{'x':.2,'y':.05,'w':.3,'h':.3}}
        rois,_,reason=detector.person_head_rois(IMAGE.shape,[PERSON],[face])
        self.assertEqual(reason,'Ready');self.assertEqual(len(rois),1);self.assertEqual(rois[0]['kind'],'person')

    def test_touching_roi_boundary_and_late_next_roi_are_discarded(self):
        result=detector.roi_candidates(lambda roi:[{**RAW[0],'rawBox':[0.,0.,10.,10.]}],IMAGE,[PERSON],[])
        self.assertEqual(result['raw'],[])
        with self.assertRaisesRegex(ValueError,'RoiCancelled'):
            detector.roi_candidates(lambda roi:self.fail('Cancelled should not infer'),IMAGE,[PERSON],[],cancelled=lambda:True)


class HelmetServiceTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.wall = [100100.]
        self.service = candidate.HelmetCandidates({'tenant': 'tenant', 'signing_key': KEY}, lambda image: copy.deepcopy(RAW), 'test', wall=lambda: self.wall[0])
        self.addAsyncCleanup(self.service.close)

    async def test_canonical_tracking_original_is_accepted_and_result_exactly_signed(self):
        body = signed_body(); result = await self.service.locate('owner', body)
        observed = json.loads(result['observation'])
        self.assertEqual(observed, {k: v for k, v in result.items() if k not in ('observation', 'signature')})
        self.assertEqual(result['sourceObservationSha256'], hashlib.sha256(body['trackingObservation'].encode()).hexdigest())
        expected = hmac.new(KEY.encode(), (candidate.PROTOCOL+'\n'+result['observation']).encode(), hashlib.sha256).digest()
        self.assertEqual(base64.b64decode(result['signature']), expected)
        self.assertEqual(result['helmetCandidate']['binding']['pixelSha256'], BIND['pixelSha256'])
        self.assertEqual(result['frameId'], 'b'*32); self.assertEqual(result['sequence'], 1)
        self.assertIsNone(result['pts']); self.assertIsNone(result['timeBase'])

    async def test_tenant_scope_preserves_exact_signed_case(self):
        result = await self.service.locate('owner', signed_body(source_changes={'tenant': 'TeNaNt'}))
        self.assertEqual(result['tenant'], 'TeNaNt')

    async def test_owner_tenant_signature_domain_and_image_mismatch_reject_before_model(self):
        called = []
        self.service.detector = lambda image: called.append(1) or RAW
        bodies = [signed_body(source_changes={'owner': 'other'}), signed_body(source_changes={'tenant': 'other'}),
                  {**signed_body(), 'trackingSignature': 'a'*43+'='}, {**signed_body(), 'image': ENCODED[:-4]+'AAAA'}]
        raw = signed_body()['trackingObservation']; bodies.append({**signed_body(), 'trackingSignature': base64.b64encode(hmac.new(KEY.encode(), (candidate.PROTOCOL+'\n'+raw).encode(), hashlib.sha256).digest()).decode()})
        for body in bodies:
            with self.assertRaises(FaceLocationError) as error: await self.service.locate('owner', body)
            self.assertEqual(error.exception.status, 403)
        self.assertEqual(called, [])

    async def test_invalid_signature_rejects_deep_json_before_parser(self):
        body = {**signed_body(), 'trackingObservation': '['*4000+']'*4000}
        with patch.object(candidate.json, 'loads', side_effect=AssertionError('Unauthenticated original must not parse')):
            with self.assertRaises(FaceLocationError) as error: await self.service.locate('owner', body)
        self.assertEqual(error.exception.status, 403)

    async def test_stale_future_duplicate_json_and_malformed_parameters_reject(self):
        for body in (signed_body(source_changes={'wallTimeMs': 97000}), signed_body(source_changes={'wallTimeMs': 100101}),
                     signed_body(source_changes={'sequence': True}), signed_body(source_changes={'width': 1920}),
                     signed_body(raw_transform=lambda raw: raw[:-1]+',"sequence":2}')):
            with self.assertRaises(FaceLocationError): await self.service.locate('owner', body)
        for body in ({}, {**signed_body(), 'url': 'https://invalid.example'}, {**signed_body(), 'image': 'x'*(1024*1024+1)}):
            with self.assertRaises(FaceLocationError) as error: await self.service.locate('owner', body)
            self.assertEqual(error.exception.status, 400)

    async def test_replay_mixed_sequence_time_source_generation_reject(self):
        await self.service.locate('owner', signed_body())
        for body in (signed_body(), signed_body(sequence=2, source_changes={'time': .25}),
                     signed_body(sequence=2, source_changes={'source': 'switched'}), signed_body(sequence=2, source_changes={'generation': 2})):
            with self.assertRaises(FaceLocationError) as error: await self.service.locate('owner', body)
            self.assertEqual(error.exception.status, 409)
        result = await self.service.locate('owner', signed_body(sequence=2))
        self.assertEqual(result['sequence'], 2)

    async def test_signed_wrong_pixels_reject_and_never_infer(self):
        self.service.detector = lambda image: self.fail('Pixel mismatch must reject before detector')
        with self.assertRaises(FaceLocationError) as error:
            await self.service.locate('owner', signed_body(source_changes={'pixelSha256': '0'*64}))
        self.assertEqual(error.exception.status, 403)

    async def test_invalid_quality_is_unknown_with_empty_heads_and_no_model(self):
        self.service.detector = lambda image: self.fail('Invalid quality must not call detector')
        result = await self.service.locate('owner', signed_body(source_changes={'valid': False}))
        self.assertEqual(result['helmetCandidate']['status'], 'Unknown'); self.assertEqual(result['helmetCandidate']['headCandidates'], [])
        self.assertEqual(result['helmetCandidate']['people'][0]['state'], 'Unknown')

    async def test_oversize_and_provider_error_only_produce_unknown(self):
        for fail in (ValueError('HelmetFrameTooLarge'), RuntimeError('private path must not leak')):
            self.service.detector = lambda image, error=fail: (_ for _ in ()).throw(error)
            result = await self.service.evaluate(IMAGE, BIND, [PERSON])
            self.assertEqual(result['status'], 'Unknown'); self.assertNotIn('private', json.dumps(result))

    async def test_busy_has_no_queue_or_previous_frame_result(self):
        self.service.busy = lambda: True
        with self.assertRaises(FaceLocationError) as error: await self.service.locate('owner', signed_body())
        self.assertEqual(error.exception.status, 429)
        result = await self.service.evaluate(IMAGE, BIND, [PERSON]); self.assertEqual(result['reason'], 'ProviderBusy')
        self.assertEqual(result['headCandidates'], [])

    async def test_repeated_cancel_keeps_single_slot_until_native_drains(self):
        started, release = threading.Event(), threading.Event()
        def detect(image):
            started.set(); release.wait(2); return RAW
        self.service.detector = detect
        task = asyncio.create_task(self.service.locate('owner', signed_body()))
        try:
            for _ in range(100):
                if started.is_set(): break
                await asyncio.sleep(.002)
            self.assertTrue(started.is_set()); task.cancel(); await asyncio.sleep(.01); task.cancel(); await asyncio.sleep(.01)
            self.assertTrue(self.service.lock.locked()); self.assertFalse(task.done())
            with self.assertRaises(FaceLocationError) as error: await self.service.locate('owner', signed_body(sequence=2))
            self.assertEqual(error.exception.status, 429)
        finally: release.set()
        with self.assertRaises(asyncio.CancelledError): await task
        self.assertFalse(self.service.lock.locked())

    async def test_timeout_drains_and_discards_late_result(self):
        release=threading.Event()
        def detect(image):release.wait(2);return RAW
        self.service.detector=detect
        try:
            with patch.object(candidate, 'DEADLINE_SECONDS', .005):
                result = await asyncio.wait_for(self.service.evaluate(IMAGE, BIND, [PERSON]),.5)
            self.assertFalse(release.is_set());self.assertEqual(result['reason'], 'CandidateDeadlineExceeded');self.assertEqual(result['headCandidates'], [])
            self.assertTrue(self.service.lock.locked())
            busy=await self.service.evaluate(IMAGE,BIND,[PERSON]);self.assertEqual(busy['reason'],'ProviderBusy')
        finally:release.set()
        if self.service.drain:await self.service.drain
        self.assertFalse(self.service.lock.locked())

    async def test_close_waits_real_timeout_drain_and_discards_late_heads(self):
        release=threading.Event()
        def detect(image):release.wait(2);return RAW
        self.service.detector=detect
        close=None
        try:
            with patch.object(candidate,'DEADLINE_SECONDS',.005):result=await self.service.evaluate(IMAGE,BIND,[PERSON])
            close=asyncio.create_task(self.service.close());await asyncio.sleep(.01)
            self.assertFalse(close.done());self.assertTrue(self.service.lock.locked())
            self.assertEqual(result['headCandidates'],[])
        finally:release.set()
        if close:await close
        self.assertFalse(self.service.lock.locked());self.assertEqual(result['headCandidates'],[])

    async def test_face_only_source_uses_signed_same_frame_face_without_person(self):
        face={'box':{'x':.2,'y':.2,'w':.3,'h':.3},'trackId':'c'*20}
        result=await self.service.locate('owner',signed_body(source_changes={'people':[],'faces':[face]}))
        self.assertEqual(result['helmetCandidate']['status'],'Unknown');self.assertEqual(result['helmetCandidate']['people'],[])
        self.assertTrue(result['helmetCandidate']['headCandidates'])

    async def test_partial_budget_never_marks_unprocessed_person_as_wearing(self):
        people=[{**copy.deepcopy(PERSON),'trackId':format(i,'020x')} for i in range(7)]
        calls=[];self.service.detector=lambda image:calls.append(image.shape) or RAW
        result=await self.service.evaluate(IMAGE,BIND,people,sequence=1)
        self.assertEqual(len(calls),6);self.assertEqual(result['reason'],'PartialCoverage')
        self.assertEqual([r['trackId'] for r in result['people']],[p['trackId'] for p in people])
        self.assertEqual(result['people'][6]['state'],'Unknown');self.assertEqual(result['people'][6]['reason'],'PartialCoverage')
        self.assertIsNone(result['people'][6]['headBox']);self.assertIsNone(result['people'][6]['score'])

    async def test_scope_and_observation_are_frozen_before_await(self):
        body = signed_body(); original = body['trackingObservation']
        started, release = threading.Event(), threading.Event()
        self.service.detector = lambda image: started.set() or release.wait(2) or RAW
        # Event.wait返回bool，明确返回原候选而非把其作为检测输出。
        def detect(image): started.set(); release.wait(2); return RAW
        self.service.detector = detect
        task = asyncio.create_task(self.service.locate('owner', body))
        try:
            while not started.is_set(): await asyncio.sleep(.002)
            body.update(trackingObservation='{}', image='changed')
        finally: release.set()
        result = await task
        self.assertEqual(result['sourceObservationSha256'], hashlib.sha256(original.encode()).hexdigest())
        self.assertEqual(result['imageSha256'], hashlib.sha256(ENCODED.encode()).hexdigest())

    async def test_late_completion_expired_instead_of_current_state(self):
        def detect(image): self.wall[0] = 104001; return RAW
        self.service.detector = detect
        with self.assertRaises(FaceLocationError) as error: await self.service.locate('owner', signed_body())
        self.assertEqual(error.exception.status, 409)

    async def test_closed_rejects_and_clears_only_ephemeral_metadata(self):
        await self.service.locate('owner', signed_body()); self.assertEqual(len(self.service.states), 1)
        await self.service.close(); self.assertEqual(self.service.states, {})
        with self.assertRaises(FaceLocationError) as error: await self.service.locate('owner', signed_body(sequence=2))
        self.assertEqual(error.exception.status, 503)

    async def test_actual_route_always_fresh_identity_and_no_store(self):
        import server
        identity = AsyncMock(return_value='owner')
        with patch.object(server, 'identity', identity), patch.object(server, 'HELMET_CANDIDATES', self.service):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=server.app), base_url='http://fixture') as client:
                response = await client.post('/helmet-candidates', json=signed_body())
                self.assertEqual(response.status_code, 200); self.assertEqual(response.headers['cache-control'], 'no-store')
                identity.side_effect = server.HTTPException(401, 'invalid')
                denied = await client.post('/helmet-candidates', json=signed_body(sequence=2))
                self.assertEqual(denied.status_code, 401); self.assertEqual(identity.await_count, 2)
        identity = AsyncMock(side_effect=server.HTTPException(401, 'invalid'))
        with patch.object(server, 'identity', identity), patch.object(server, 'HELMET_CANDIDATES', None):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=server.app), base_url='http://fixture') as client:
                self.assertEqual((await client.post('/helmet-candidates', json={})).status_code, 401)


class HelmetFileIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        from test_file_frame import NativeServiceTests
        self.native = NativeServiceTests('runTest')
        await self.native.asyncSetUp()
        self.service = self.native.service
        old_decode=self.service.decoder
        def decode(*args,**kwargs):
            value=old_decode(*args,**kwargs);value.update(width=192,height=256,bgr=np.arange(256*192*3,dtype=np.uint8).tobytes());return value
        self.service.decoder=decode
        self.provider = candidate.HelmetCandidates(self.service.config,
                lambda image: [{'label': 1, 'score': .92, 'rawBox': [24., 30., 40., 46.]}], 'test')
        self.service.helmet = self.provider

    async def asyncTearDown(self):
        await self.native.asyncTearDown()
        await self.provider.close()

    async def finish(self):
        from test_file_frame import BODY
        job = await self.service.submit('owner', BODY, 'Bearer fixture-not-real')
        await self.native.finished(job)
        row = await self.service.read('owner', job['id'], 'Bearer fresh-fixture')
        self.assertEqual(row['status'], 'Completed', row['error'])
        return row['frame']

    async def test_same_native_pixels_pts_signed_parent_and_no_formal_side_effects(self):
        observed = []
        def detect(image):
            observed.append(image.copy())
            self.assertFalse(self.service.infer_lock.locked(), 'PPE cannot hold RF main inference lock')
            return [{'label': 1, 'score': .92, 'rawBox': [24., 30., 40., 46.]}]
        self.provider.detector = detect
        frame = await self.finish(); payload = frame['helmetCandidate']; binding = payload['binding']
        self.assertEqual(len(observed),1);np.testing.assert_array_equal(observed[0],np.arange(256*192*3,dtype=np.uint8).reshape(256,192,3)[:128,:96])
        self.assertEqual(binding['pixelSha256'], frame['sourcePixelSha256'])
        self.assertEqual(binding['pts'], frame['pts']); self.assertEqual(binding['timeBase'], frame['timeBase'])
        self.assertEqual(binding['time'], frame['actualTime']); self.assertEqual((binding['width'], binding['height']), (frame['nativeWidth'], frame['nativeHeight']))
        self.assertEqual(payload['people'][0]['state'], 'NoHelmet'); self.assertIsNone(payload['people'][0]['trackId'])
        self.assertEqual(json.loads(frame['observation'])['helmetCandidate'], payload)
        from test_file_frame import sign
        self.assertEqual(frame['signature'], sign(frame['observation'], 'VisionFileDisplayFrame/1\n'))
        self.assertTrue(frame['people']); self.assertTrue(all(x['Action'] == 'GrantDisplayFrame' for x in self.native.calls))

    async def test_operational_failure_is_only_ppe_unknown_body_still_ready(self):
        self.provider.detector = lambda image: (_ for _ in ()).throw(RuntimeError('private provider location'))
        frame = await self.finish()
        self.assertTrue(frame['valid']); self.assertTrue(frame['people']); self.assertTrue(frame['jpeg'])
        self.assertEqual(frame['helmetCandidate']['status'], 'Unknown'); self.assertNotIn('private provider', json.dumps(frame))

    async def test_native_over1920_still_uses_small_original_pixel_roi(self):
        original = self.service.decoder
        def decode(*args, **kwargs):
            value = original(*args, **kwargs)
            value.update(width=1921, bgr=np.arange(256*1921*3, dtype=np.uint8).tobytes())
            return value
        seen=[]
        self.service.decoder = decode; self.provider.detector = lambda roi:seen.append(roi.shape) or []
        frame = await self.finish()
        self.assertEqual(frame['nativeWidth'], 1921); self.assertTrue(frame['valid']); self.assertTrue(frame['people'])
        self.assertEqual(len(seen),1);self.assertLess(seen[0][0]*seen[0][1],262144)
        self.assertEqual(frame['helmetCandidate']['status'],'Unknown')

    async def test_optional_provider_absent_keeps_old_file_contract(self):
        self.service.helmet = None
        frame = await self.finish()
        self.assertNotIn('helmetCandidate', frame); self.assertTrue(frame['people'])

    async def test_invalid_parent_does_not_run_ppe_or_emit_raw_heads(self):
        old = self.service.detector.locate_native
        self.service.detector.locate_native = lambda image: {**old(image), 'valid': False, 'coverage': 'Unknown'}
        self.provider.detector = lambda image: self.fail('Invalid parent must not execute PPE')
        frame = await self.finish()
        self.assertFalse(frame['valid']); self.assertEqual(frame['helmetCandidate']['headCandidates'], [])
        self.assertTrue(all(p['state'] == 'Unknown' for p in frame['helmetCandidate']['people']))

    async def test_file_delete_during_ppe_repeated_cancel_really_drains_native(self):
        from test_file_frame import BODY
        started, release = threading.Event(), threading.Event()
        def detect(image): started.set(); release.wait(2); return []
        self.provider.detector = detect
        job = await self.service.submit('owner', BODY, 'Bearer fixture')
        try:
            for _ in range(100):
                if started.is_set(): break
                await asyncio.sleep(.002)
            self.assertTrue(started.is_set())
            cancelled = await self.service.cancel('owner', job['id']); self.assertFalse(cancelled['nativeDrained'])
            await asyncio.sleep(.01); self.service.records[job['id']]['task'].cancel(); await asyncio.sleep(.01)
            self.assertFalse(self.service.records[job['id']]['nativeDrained'])
            from timeline_jobs import TimelineError
            with self.assertRaises(TimelineError) as error:
                await self.service.submit('owner', {**BODY, 'requestId': 'next-ppe-frame'}, 'Bearer fixture')
            self.assertEqual(error.exception.status, 429)
        finally: release.set()
        await self.native.finished(job)
        self.assertTrue(self.service.records[job['id']]['nativeDrained']); self.assertIsNone(self.service.records[job['id']]['frame'])

    async def test_file_body_jpeg_return_before_slow_optional_ppe_native_drain(self):
        release=threading.Event()
        def detect(image):release.wait(2);return [{'label':1,'score':.92,'rawBox':[24.,30.,40.,46.]}]
        self.provider.detector=detect
        try:
            with patch.object(candidate,'DEADLINE_SECONDS',.005):frame=await asyncio.wait_for(self.finish(),.5)
            self.assertFalse(release.is_set());self.assertTrue(frame['people']);self.assertTrue(frame['jpeg'])
            self.assertEqual(frame['helmetCandidate']['reason'],'CandidateDeadlineExceeded');self.assertEqual(frame['helmetCandidate']['headCandidates'],[])
            self.assertTrue(self.provider.lock.locked())
            # 已签名原帧不得被迟到NoHelmet回填；晚结果只释放PPE槽。
            original=frame['observation'];release.set()
            if self.provider.drain:await self.provider.drain
            self.assertEqual(frame['observation'],original);self.assertEqual(frame['helmetCandidate']['headCandidates'],[])
        finally:release.set()


if __name__ == '__main__': unittest.main()
