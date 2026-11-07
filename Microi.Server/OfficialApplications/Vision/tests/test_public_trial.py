"""公开试用授权/排空的离线测试；合成图、假provider，不执行任何模型或HTTP。"""
import asyncio
import ast
import base64
import hashlib
import hmac
import io
import json
from pathlib import Path
import sys
import shlex
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'edge'))
from public_trial import PublicTrialService, PublicTrialError, REQUEST_PROTOCOL, RESULT_PROTOCOL

KEY = 'fixture-public-trial-key-'*3
MODEL, DIGEST = 'fixture-registered-model', 'a'*64
TRACKING_ALGORITHM = ast.literal_eval(next(n.value for n in ast.parse((Path(__file__).resolve().parents[1]/'edge/tracking.py').read_text('utf-8')).body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='ALGORITHM' for t in n.targets)))


class TrackingFixture:
    model, model_sha = 'fixture-person', 'b'*64
    def __init__(self, wait=None):
        self.wait, self.calls, self.dropped = wait, [], []
        self.lock, self.pool = asyncio.Lock(), ThreadPoolExecutor(max_workers=1)
        self.states = {}
    async def locate(self, owner, body):
        self.calls.append((owner, dict(body)))
        if self.wait: await self.wait.wait()
        self.states[(owner, body['session'])] = True
        with Image.open(io.BytesIO(base64.b64decode(body['image']))) as image:
            width,height=image.size
        anchor = {'sequence': 1, 'time': .2, 'pixelSha256': 'd'*64, 'score': .95, 'model': self.model_sha}
        return {'protocol':'VisionTrackingFrame/1','action':'TrackCurrentFrame','displayOnly':True,
                'owner':owner,'tenant':'iTdos',**{k:body[k] for k in ('session','source','generation','sequence','time')},
                'imageSha256':hashlib.sha256(body['image'].encode()).hexdigest(),'frameId':'c'*32,
                'model':self.model,'modelSha256':self.model_sha,'algorithm':TRACKING_ALGORITHM,
                'width':width,'height':height,'valid':True,'personCountKnown':True,'faceCountKnown':True,
                'personReason':'Detected','faceReason':'Detected','requiresDetection':False,'personAnchor':True,'faceAnchor':True,'elapsedMs':1,
                'people':[{'trackId':'a'*20,'box':{'x':.1,'y':.1,'w':.6,'h':.8},'anchor':anchor,'evidenceKind':'Detection','subjectName':'never-export'}],
                'faces':[{'trackId':'b'*20,'box':{'x':.2,'y':.15,'w':.1,'h':.1},'anchor':anchor,'evidenceKind':'Detection','embedding':[9]}],
                'phones':[], 'phoneEvidenceAvailable':True}
    def _drop(self, key):
        self.dropped.append(key);self.states.pop(key,None)


def jpeg(width=640, height=360):
    stream = io.BytesIO()
    Image.new('RGB', (width, height), (30, 80, 120)).save(stream, format='JPEG')
    return base64.b64encode(stream.getvalue()).decode()


class People:
    def __init__(self, phone=False, wait=None):
        self.phone, self.wait, self.calls = phone, wait, 0

    async def locate(self, owner, body):
        self.calls += 1
        if self.wait:
            await self.wait.wait()
        return {'people': [{'box': {'x': .1, 'y': .1, 'w': .6, 'h': .8}, 'score': .9,
                            'subjectName': 'must-not-leave', 'embedding': [9]}],
                'phones': [{'box': {'x': .3, 'y': .4, 'w': .1, 'h': .1}, 'score': .9}] if self.phone else [],
                'width': 640, 'height': 360, 'valid': True, 'model': 'fixture-person',
                'modelSha256': 'b'*64, 'frameId': 'c'*32, 'imageSha256': hashlib.sha256(body['image'].encode()).hexdigest()}


class Contract(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.now = 1000.
        self.people = People()
        self.service = self.make()
        self.next_request = 0

    def make(self, **kwargs):
        return PublicTrialService({'tenant': 'iTdos', 'signing_key': KEY,
            'behavior_model': MODEL, 'behavior_digest': DIGEST}, people=kwargs.pop('people', self.people),
            capabilities=lambda: {'behaviorProfile': 'internvl3-1b-phone-candidate',
                'personLocationsReady': True, 'secret': 'must-not-leave', 'identityModelReady': True},
            clock=lambda: self.now, **kwargs)

    def grant(self, action, payload=None, session='1'*32, **changes):
        self.next_request += 1
        value = {'protocol': REQUEST_PROTOCOL, 'action': action, 'tenant': 'itdos', 'session': session,
                 'requestId': format(self.next_request, '032x'), 'issuedAtMs': round(self.now*1000),
                 'expiresAtMs': round(self.now*1000)+30_000, 'payload': payload or {}}
        value.update(changes)
        raw = json.dumps(value, separators=(',', ':'))
        signature = base64.b64encode(hmac.new(KEY.encode(), (REQUEST_PROTOCOL+'\n'+raw).encode(), hashlib.sha256).digest()).decode()
        return {'request': raw, 'signature': signature}

    def frame(self, **changes):
        payload = {'sequence': 1, 'time': 1.5, 'source': 'camera', 'generation': 1, 'image': jpeg()}
        payload.update(changes)
        return payload

    def result(self, envelope):
        expected = base64.b64encode(hmac.new(KEY.encode(), (RESULT_PROTOCOL+'\n'+envelope['response']).encode(), hashlib.sha256).digest()).decode()
        self.assertEqual(envelope['signature'], expected)
        return json.loads(envelope['response'])['result']

    async def done(self, identifier, service=None):
        service = service or self.service
        await service.jobs[identifier]['task']
        return service.jobs[identifier]

    async def asyncTearDown(self):
        await self.service.close()

    async def test_unsigned_input_never_reaches_provider_or_json_depth(self):
        bad = {'request': '['*100_000, 'signature': 'A'*43+'='}
        with self.assertRaises(PublicTrialError) as error:
            await self.service.handle(bad)
        self.assertEqual(error.exception.status, 403)
        self.assertEqual(self.people.calls, 0)

    async def test_wrong_domain_tenant_expiry_and_private_action_rejected(self):
        cases = [self.grant('Capabilities', protocol='VisionFileDisplayGrant/1'),
                 self.grant('Capabilities', tenant='other'),
                 self.grant('Capabilities', expiresAtMs=999_000), self.grant('People')]
        for grant in cases:
            with self.assertRaises(PublicTrialError):
                await self.service.handle(grant)
        self.assertEqual(self.people.calls, 0)

    async def test_capabilities_are_safe_projection(self):
        result = self.result(await self.service.handle(self.grant('Capabilities')))
        self.assertTrue(result['personLocationsReady'])
        self.assertFalse(result['identityEnabled']); self.assertFalse(result['galleryEnabled'])
        self.assertNotIn('secret', result); self.assertNotIn('identityModelReady', result)

    async def test_oversize_dimension_nonjpeg_and_extra_options_rejected(self):
        for payload in (self.frame(image=jpeg(641, 360)), self.frame(image='A'*700_000),
                        self.frame(image=base64.b64encode(b'not-an-image').decode()), self.frame(model='override')):
            with self.assertRaises(PublicTrialError):
                await self.service.handle(self.grant('Frame', payload))
        self.assertEqual(self.people.calls, 0)

    async def test_bool_and_invalid_sequences_are_rejected(self):
        for changes in ({'sequence': True}, {'generation': 0}, {'time': -1}, {'source': 'https://arbitrary.invalid'}):
            with self.assertRaises(PublicTrialError):
                await self.service.handle(self.grant('Frame', self.frame(**changes)))

    async def test_real_provider_fields_never_export_private_extras(self):
        queued = self.result(await self.service.handle(self.grant('Frame', self.frame())))
        job = await self.done(queued['id'])
        response = self.result(await self.service.handle(self.grant('Read', {'id': job['id']})))
        self.assertEqual(response['status'], 'Completed'); self.assertTrue(response['nativeDrained'])
        self.assertNotIn('subjectName', json.dumps(response)); self.assertNotIn('embedding', json.dumps(response))
        self.assertNotIn('image', job); self.assertEqual(response['sourceTime'], 1.5)

    async def test_no_phone_evidence_skips_reviewer_and_keeps_unknown(self):
        calls = []
        async def reviewer(*args): calls.append(args); raise AssertionError('MustSkip')
        self.service.reviewer = reviewer
        queued = self.result(await self.service.handle(self.grant('Frame', self.frame())))
        job = await self.done(queued['id'])
        self.assertEqual(calls, []); self.assertIsNone(job['result']['people'][0]['phoneUse'])

    async def test_one_phone_candidate_uses_review_lock_and_fixed_model_result(self):
        self.people.phone = True
        async def reviewer(image, detected):
            self.assertTrue(self.service.review_lock.locked())
            self.assertEqual(sum(row['label']=='person' for row in detected['detections']), 1)
            detected['detections'][0].update(phoneUse=True, photographing=False, helmet=True, behaviorScore=.9)
            return {**detected, 'behaviorModel': MODEL, 'behaviorDigest': DIGEST, 'reviewedPeople': 1}
        self.service.reviewer = reviewer
        queued = self.result(await self.service.handle(self.grant('Frame', self.frame())))
        job = await self.done(queued['id'])
        person = job['result']['people'][0]
        self.assertTrue(person['phoneUse']); self.assertFalse(person['photographing']); self.assertIsNone(person['helmet'])

    async def test_model_drift_rejects_result_and_low_confidence_remains_unknown(self):
        for digest in ('f'*64, DIGEST):
            self.people.phone = True
            async def reviewer(image, detected):
                detected['detections'][0].update(phoneUse=False, behaviorScore=.79)
                return {**detected, 'behaviorModel': MODEL, 'behaviorDigest': digest, 'reviewedPeople': 1}
            self.service.reviewer = reviewer
            queued = self.result(await self.service.handle(self.grant('Frame', self.frame(sequence=self.next_request+1))))
            job = await self.done(queued['id'])
            if digest != DIGEST:
                self.assertEqual(job['status'], 'Failed'); self.assertNotIn('result', job)
            else:
                self.assertIsNone(job['result']['people'][0]['phoneUse'])
            self.now += 3

    async def test_cancel_is_not_native_drain_and_new_job_cannot_enter(self):
        gate = asyncio.Event(); self.people.wait = gate
        queued = self.result(await self.service.handle(self.grant('Frame', self.frame())))
        await asyncio.sleep(0)
        cancelled = self.result(await self.service.handle(self.grant('Cancel', {'id': queued['id']})))
        self.assertFalse(cancelled['nativeDrained']); self.assertEqual(cancelled['status'], 'Cancelled')
        with self.assertRaises(PublicTrialError) as error:
            await self.service.handle(self.grant('Frame', self.frame(), session='2'*32))
        self.assertEqual(error.exception.status, 429)
        gate.set(); job = await self.done(queued['id'])
        self.assertEqual(job['status'], 'Cancelled'); self.assertNotIn('result', job); self.assertNotIn('image', job)

    async def test_owner_isolation_and_closed_session_do_not_reopen(self):
        queued = self.result(await self.service.handle(self.grant('Frame', self.frame())))
        await self.done(queued['id'])
        with self.assertRaises(PublicTrialError) as error:
            await self.service.handle(self.grant('Read', {'id': queued['id']}, session='2'*32))
        self.assertEqual(error.exception.status, 404)
        await self.service.handle(self.grant('Close'))
        self.now += 3
        with self.assertRaises(PublicTrialError):
            await self.service.handle(self.grant('Frame', self.frame(sequence=2)))

    async def test_same_request_is_idempotent_and_changed_payload_is_rejected(self):
        grant = self.grant('Frame', self.frame())
        one = self.result(await self.service.handle(grant)); two = self.result(await self.service.handle(grant))
        self.assertEqual(one['id'], two['id']); await self.done(one['id'])
        changed = json.loads(grant['request']); changed['payload']['time'] += 1
        bad = self.grant('Frame', changed['payload'], requestId=changed['requestId'])
        with self.assertRaises(PublicTrialError): await self.service.handle(bad)

    async def test_two_second_wall_cadence_and_sequence_remain_required(self):
        queued = self.result(await self.service.handle(self.grant('Frame', self.frame())))
        await self.done(queued['id'])
        with self.assertRaises(PublicTrialError): await self.service.handle(self.grant('Frame', self.frame(sequence=2, time=99999)))
        self.now += 2.1
        with self.assertRaises(PublicTrialError): await self.service.handle(self.grant('Frame', self.frame()))

    async def test_repeated_close_cancellation_still_waits_for_native(self):
        gate = asyncio.Event(); self.people.wait = gate
        queued = self.result(await self.service.handle(self.grant('Frame', self.frame())))
        await asyncio.sleep(0)
        closing = asyncio.create_task(self.service.close())
        await asyncio.sleep(0); closing.cancel(); await asyncio.sleep(0); closing.cancel(); await asyncio.sleep(0)
        self.assertFalse(closing.done()); self.assertFalse(self.service.active.done())
        gate.set(); await closing
        self.assertEqual(self.service.jobs, {})

    async def test_one_ticket_can_complete_all_thirty_frames_without_retaining_images(self):
        for sequence in range(1, 31):
            queued = self.result(await self.service.handle(self.grant('Frame', self.frame(sequence=sequence, time=sequence/2))))
            job = await self.done(queued['id'])
            self.assertEqual(job['status'], 'Completed')
            self.assertNotIn('image', job)
            self.assertTrue(all('image' not in old for old in self.service.jobs.values()))
            self.now += 2.1
        self.assertEqual(self.people.calls, 30)
        self.assertLessEqual(len(self.service.jobs), 64)

    async def test_prestart_cancel_close_and_expiry_never_start_native(self):
        for action in ('Cancel', 'Close', 'Expire'):
            service = self.make()
            queued = self.result(await service.handle(self.grant('Frame', self.frame())))
            if action == 'Expire':
                self.now += 121
            else:
                await service.handle(self.grant(action, {'id': queued['id']} if action == 'Cancel' else {}))
            job = await self.done(queued['id'], service)
            self.assertEqual(self.people.calls, 0)
            self.assertNotIn('result', job)
            self.assertNotIn('image', job)
            await service.close()

    async def test_phone_native_budget_is_not_reset_by_next_frame(self):
        self.people.phone = True
        calls = []
        async def reviewer(image, detected):
            calls.append(True)
            return {**detected, 'behaviorModel': MODEL, 'behaviorDigest': DIGEST, 'reviewedPeople': 0}
        self.service.reviewer = reviewer
        first = self.result(await self.service.handle(self.grant('Frame', self.frame())))
        await self.done(first['id']); self.now += 2.1
        second = self.result(await self.service.handle(self.grant('Frame', self.frame(sequence=2))))
        job = await self.done(second['id'])
        self.assertEqual(len(calls), 1)
        self.assertEqual(job['result']['phoneReason'], 'TrialReviewLimitReached')

    async def test_helmet_timeout_drain_keeps_global_slot_until_real_future_finishes(self):
        gate = asyncio.Event()
        class Helmet:
            drain = None
            async def evaluate(inner, *args, **kwargs):
                inner.drain = asyncio.create_task(gate.wait())
                return {'status': 'Unknown', 'people': []}
        self.service.helmet = Helmet()
        with patch.dict(sys.modules, {'cv2': SimpleNamespace(), 'numpy': SimpleNamespace()}):
            queued = self.result(await self.service.handle(self.grant('Frame', self.frame())))
            for _ in range(4): await asyncio.sleep(0)
            self.assertFalse(self.service.active.done())
            cancelled = self.result(await self.service.handle(self.grant('Cancel', {'id': queued['id']})))
            self.assertFalse(cancelled['nativeDrained'])
            with self.assertRaises(PublicTrialError):
                await self.service.handle(self.grant('Frame', self.frame(), session='2'*32))
            gate.set(); job = await self.done(queued['id'])
            self.assertEqual(job['status'], 'Cancelled')
            self.assertNotIn('result', job)

    async def test_tracking_uses_same_scope_real_ids_and_unique_face_projection(self):
        tracking=TrackingFixture();self.service= self.make(tracking=tracking,tracking_algorithm=TRACKING_ALGORITHM)
        try:
            first=self.result(await self.service.handle(self.grant('Frame',self.frame(time=.2))))
            job=await self.done(first['id']);person=job['result']['people'][0]
            self.assertEqual(person['id'],'a'*20);self.assertEqual(person['trackId'],'a'*20)
            self.assertEqual(person['faceBox'],{'x':.2,'y':.15,'w':.1,'h':.1})
            self.assertEqual(job['result']['tracking']['algorithm'],TRACKING_ALGORITHM)
            self.assertTrue(job['result']['personCountKnown']);self.assertNotIn('subjectName',json.dumps(job['result']));self.assertNotIn('embedding',json.dumps(job['result']))
            self.assertEqual(self.people.calls,0);self.assertEqual(tracking.dropped,[])
            self.now+=2.1
            second=self.result(await self.service.handle(self.grant('Frame',self.frame(sequence=2,time=.4))))
            await self.done(second['id']);self.assertEqual(tracking.calls[0][0],tracking.calls[1][0]);self.assertEqual(tracking.dropped,[])
            closed=self.result(await self.service.handle(self.grant('Close')))
            self.assertTrue(closed['nativeDrained']);self.assertNotIn(('public-trial-'+'1'*32,'1'*32),tracking.states)
            closed=self.result(await self.service.handle(self.grant('Close')));self.assertTrue(closed['nativeDrained'])
        finally:await self.service.close();tracking.pool.shutdown()

    async def test_cancel_tracking_waits_then_drops_only_own_scope(self):
        gate=asyncio.Event();tracking=TrackingFixture(gate);tracking.states[('private-owner','private-session')]=True
        self.service=self.make(tracking=tracking,tracking_algorithm=TRACKING_ALGORITHM)
        try:
            queued=self.result(await self.service.handle(self.grant('Frame',self.frame(time=.2))))
            await asyncio.sleep(0)
            value=self.result(await self.service.handle(self.grant('Close')))
            self.assertFalse(value['nativeDrained']);self.assertEqual(tracking.dropped,[])
            gate.set();await self.done(queued['id']);self.assertIn(('private-owner','private-session'),tracking.states)
            self.assertNotIn(('public-trial-'+'1'*32,'1'*32),tracking.states)
            value=self.result(await self.service.handle(self.grant('Close')));self.assertTrue(value['nativeDrained'])
        finally:gate.set();await self.service.close();tracking.pool.shutdown()

    async def test_public_tracking_caps_state_limits_and_honest_live_continuity(self):
        tracking=TrackingFixture();self.service=self.make(tracking=tracking,tracking_algorithm=TRACKING_ALGORITHM)
        try:
            caps=self.result(await self.service.handle(self.grant('Capabilities')))
            self.assertTrue(caps['crossFrameTracking']);self.assertEqual(caps['trackingAlgorithm'],TRACKING_ALGORITHM)
            self.assertEqual(caps['trackingExampleStepSeconds'],.2);self.assertFalse(caps['liveContinuity'])
        finally:await self.service.close();tracking.pool.shutdown()

    async def test_tracking_binding_and_ambiguous_face_are_not_guessed(self):
        tracking=TrackingFixture();original=tracking.locate
        async def locate(owner,body):
            value=await original(owner,body)
            if body['sequence']==1:
                value['people'].append({**value['people'][0],'trackId':'e'*20})
            else:value['source']='wrong-source'
            return value
        tracking.locate=locate;self.service=self.make(tracking=tracking,tracking_algorithm=TRACKING_ALGORITHM)
        try:
            queued=self.result(await self.service.handle(self.grant('Frame',self.frame(time=.2))))
            first=await self.done(queued['id']);self.assertTrue(all(p['faceBox'] is None for p in first['result']['people']))
            self.now+=2.1;queued=self.result(await self.service.handle(self.grant('Frame',self.frame(sequence=2,time=.4))))
            failed=await self.done(queued['id']);self.assertEqual(failed['status'],'Failed');self.assertNotIn('result',failed)
            self.assertNotIn(('public-trial-'+'1'*32,'1'*32),tracking.states)
        finally:await self.service.close();tracking.pool.shutdown()

    async def test_completed_job_cancel_drops_only_latest_scope_and_expiry_drops_scope(self):
        tracking=TrackingFixture();self.service=self.make(tracking=tracking,tracking_algorithm=TRACKING_ALGORITHM)
        try:
            first=self.result(await self.service.handle(self.grant('Frame',self.frame(time=.2))))
            await self.done(first['id']);self.now+=2.1
            second=self.result(await self.service.handle(self.grant('Frame',self.frame(sequence=2,time=.4))))
            await self.done(second['id'])
            await self.service.handle(self.grant('Cancel',{'id':first['id']}));self.assertEqual(tracking.dropped,[])
            await self.service.handle(self.grant('Cancel',{'id':second['id']}))
            self.assertNotIn(('public-trial-'+'1'*32,'1'*32),tracking.states)
            self.now+=2.1
            third=self.result(await self.service.handle(self.grant('Frame',self.frame(sequence=3,time=.6))))
            await self.done(third['id']);self.now+=301
            await self.service.handle(self.grant('Capabilities'))
            self.assertNotIn(('public-trial-'+'1'*32,'1'*32),tracking.states)
        finally:await self.service.close();tracking.pool.shutdown()

    async def test_pending_scope_drop_keeps_public_native_slot_unavailable(self):
        tracking=TrackingFixture();self.service=self.make(tracking=tracking,tracking_algorithm=TRACKING_ALGORITHM)
        started,release=threading.Event(),threading.Event();original=tracking._drop
        def drop(key):started.set();release.wait(5);original(key)
        tracking._drop=drop
        try:
            queued=self.result(await self.service.handle(self.grant('Frame',self.frame(time=.2))))
            await self.done(queued['id']);closing=asyncio.create_task(self.service.handle(self.grant('Close')))
            for _ in range(100):
                if started.is_set():break
                await asyncio.sleep(.01)
            self.assertTrue(started.is_set())
            with self.assertRaises(PublicTrialError) as error:
                await self.service.handle(self.grant('Frame',self.frame(),session='2'*32))
            self.assertEqual(str(error.exception),'TrialNativeBusy')
            self.assertFalse(closing.done());release.set();self.assertTrue(self.result(await closing)['nativeDrained'])
        finally:release.set();await self.service.close();tracking.pool.shutdown()

    async def test_example_1280_landscape_portrait_and_pixel_boundary_preserve_one_tracking_call(self):
        for width,height in ((1280,720),(720,1280),(960,960)):
            tracking=TrackingFixture();service=self.make(tracking=tracking,tracking_algorithm=TRACKING_ALGORITHM)
            try:
                queued=self.result(await service.handle(self.grant('Frame',self.frame(source='a'*32,time=.2,image=jpeg(width,height)))))
                job=await self.done(queued['id'],service)
                self.assertEqual(job['status'],'Completed');self.assertEqual((job['result']['width'],job['result']['height']),(width,height))
                self.assertEqual((job['width'],job['height']),(width,height));self.assertEqual(len(tracking.calls),1);self.assertEqual(self.people.calls,0)
                self.assertEqual(job['result']['people'][0]['trackId'],'a'*20);self.assertIsNone(job['result']['people'][0]['phoneUse'])
                self.assertTrue(self.result(await service.handle(self.grant('Close')))['nativeDrained'])
            finally:await service.close();tracking.pool.shutdown()

    async def test_example_pixel_long_edge_and_unknown_source_fail_before_provider(self):
        for changes in ({'source':'a'*32,'image':jpeg(1281,719)}, {'source':'a'*32,'image':jpeg(1280,721)},
                        {'source':'a'*32,'image':jpeg(1280,1280)}, {'source':'a'*32,'image':jpeg(961,960)},
                        {'source':'a'*32,'image':jpeg(1280,15)}, {'source':'camera','image':jpeg(641,360)},
                        {'source':'not-a-known-source'}, {'source':'A'*32}):
            with self.assertRaises(PublicTrialError):await self.service.handle(self.grant('Frame',self.frame(**changes)))
        self.assertEqual(self.people.calls,0)

    async def test_public_capabilities_publish_separate_example_and_camera_pixel_limits(self):
        caps=self.result(await self.service.handle(self.grant('Capabilities')))
        self.assertEqual({k:caps.get(k) for k in ('maxLongEdge','maxPixels','cameraMaxLongEdge','cameraMaxPixels','maxImageBytes','minimumIntervalMs')},
                         {'maxLongEdge':1280,'maxPixels':921600,'cameraMaxLongEdge':640,'cameraMaxPixels':409600,'maxImageBytes':524288,'minimumIntervalMs':2000})

    async def test_raw_512kib_boundary_is_not_only_base64_length(self):
        raw=base64.b64decode(jpeg(1280,720));raw+=b'\0'*(512*1024-len(raw))
        tracking=TrackingFixture();self.service=self.make(tracking=tracking,tracking_algorithm=TRACKING_ALGORITHM)
        try:
            queued=self.result(await self.service.handle(self.grant('Frame',self.frame(source='a'*32,time=.2,image=base64.b64encode(raw).decode()))))
            job=await self.done(queued['id']);self.assertEqual(job['status'],'Completed');self.assertEqual(len(tracking.calls),1)
            self.now+=2.1
            with self.assertRaises(PublicTrialError):await self.service.handle(self.grant('Frame',self.frame(sequence=2,source='a'*32,time=.4,image=base64.b64encode(raw+b'\0').decode())))
            self.assertEqual(len(tracking.calls),1)
        finally:await self.service.close();tracking.pool.shutdown()

    async def test_tracking_dimensions_must_equal_frozen_original_header(self):
        for dims in ((640,360),(1280,721),(1280,1280)):
            tracking=TrackingFixture();original=tracking.locate
            async def locate(owner,body):
                value=await original(owner,body);value.update(width=dims[0],height=dims[1]);return value
            tracking.locate=locate;service=self.make(tracking=tracking,tracking_algorithm=TRACKING_ALGORITHM)
            try:
                queued=self.result(await service.handle(self.grant('Frame',self.frame(source='a'*32,time=.2,image=jpeg(1280,720)))))
                job=await self.done(queued['id'],service);self.assertEqual(job['status'],'Failed');self.assertNotIn('result',job)
                self.assertEqual(len(tracking.calls),1);self.assertFalse(tracking.states)
            finally:await service.close();tracking.pool.shutdown()


class TrackingPhoneEvidence(unittest.IsolatedAsyncioTestCase):
    async def test_optional_evidence_is_current_detection_only_and_default_shape_unchanged(self):
        # Fixed detector fixture never constructs an ORT session; no local model/runtime install.
        with patch.dict(sys.modules,{'onnxruntime':SimpleNamespace()}):
            from test_tracking_service import PersonFixture,Clock,payload,CONFIG,FACE
            from tracking import CurrentFrameTracker,TrackingLimits
            from tracking_service import TrackingService
        clock=Clock();person=PersonFixture();original=person.objects
        def objects(image):return {**original(image),'phones':[{'box':{'x':.35,'y':.45,'w':.04,'h':.08},'score':.9}]}
        person.objects=objects
        service=TrackingService(CONFIG,person,lambda image:[FACE],'fixture',tracker=CurrentFrameTracker(TrackingLimits(max_sessions=8),clock=clock),clock=clock,include_phone_evidence=True)
        try:
            first=await service.locate('owner',payload());self.assertTrue(first['phoneEvidenceAvailable']);self.assertEqual(len(first['phones']),1)
            clock.advance(.2);second=await service.locate('owner',payload(2,.2,dx=3));self.assertFalse(second['phoneEvidenceAvailable']);self.assertEqual(second['phones'],[]);self.assertEqual(person.calls,1)
            service.include_phone_evidence=False;clock.advance(2.1);third=await service.locate('owner',payload(3,.4,dx=4));self.assertNotIn('phones',third);self.assertNotIn('phoneEvidenceAvailable',third)
        finally:await service.close()


class Packaging(unittest.TestCase):
    def check_copy_closure(self, name):
        edge = Path(__file__).resolve().parents[1]/'edge'
        text = (edge/name).read_text('utf-8').replace('\\\n', ' ')
        copied = set()
        for line in text.splitlines():
            if line.strip().startswith('COPY '):
                parts = shlex.split(line.strip())
                copied.update(parts[1:-1])
        self.assertIn('public_trial.py', copied)
        tree = ast.parse((edge/'server.py').read_text('utf-8'))
        local = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module:
                local.add(node.module.split('.')[0]+'.py')
            if isinstance(node, ast.Import):
                local.update(item.name.split('.')[0]+'.py' for item in node.names)
        for filename in local:
            if (edge/filename).is_file():
                self.assertIn(filename, copied, name+':'+filename)

    def test_cpu_image_copies_all_local_server_imports_including_public_trial(self):
        self.check_copy_closure('Dockerfile')

    def test_cuda_image_copies_all_local_server_imports_including_public_trial(self):
        self.check_copy_closure('Dockerfile.cuda')


if __name__ == '__main__':
    unittest.main()
