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
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'edge'))
from public_trial import PublicTrialService, PublicTrialError, REQUEST_PROTOCOL, RESULT_PROTOCOL

KEY = 'fixture-public-trial-key-'*3
MODEL, DIGEST = 'fixture-registered-model', 'a'*64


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
