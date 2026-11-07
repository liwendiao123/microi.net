"""Candidate job lifecycle, security and bounded-resource regression; no AI calls."""
import asyncio
import base64
import hashlib
import hmac
import importlib.util
import json
from pathlib import Path
import tempfile
import time
import unittest

spec = importlib.util.spec_from_file_location('behavior_jobs', Path(__file__).parents[1] / 'edge/behavior_jobs.py')
jobs_module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(jobs_module)


class BehaviorJobTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='microi-behavior-test-')
        self.config = {'tenant': 'tenant', 'signing_key': 'synthetic-key-' * 4,
                       'ollama': 'http://behavior:11434', 'behavior_model': jobs_module.MODEL_ALIAS,
                       'behavior_digest': 'a' * 64, 'behavior_mode': 'candidate'}
        self.release = asyncio.Event()
        self.started = asyncio.Event()
        self.active = self.maximum = 0
        self.failure = None
        async def review(image, result):
            self.active += 1
            self.maximum = max(self.maximum, self.active)
            self.started.set()
            try:
                await self.release.wait()
                if self.failure:
                    raise self.failure
                return dict(result, behaviorModel=self.config['behavior_model'], behaviorDigest=self.config['behavior_digest'])
            finally:
                self.active -= 1
        self.db = Path(self.temp.name) / 'jobs.sqlite'
        self.jobs = jobs_module.BehaviorJobs(self.config, self.db, review, {})
        await self.jobs.start()

    async def asyncTearDown(self):
        await self.jobs.close()
        self.temp.cleanup()

    def body(self, sequence=1, owner='alice', session='session1', image='ZmFrZS1pbWFnZQ==', **patch):
        frame = {'owner': owner, 'tenant': 'tenant', 'session': session, 'sequence': sequence,
                 'time': 12.5, 'wallTimeMs': round(time.time() * 1000), 'valid': True,
                 'detections': [{'label': 'person', 'score': .9, 'box': {'x': .2, 'y': .1, 'w': .3, 'h': .8}}],
                 'imageSha256': hashlib.sha256(image.encode()).hexdigest()}
        frame.update(patch)
        original = json.dumps(frame)
        signature = base64.b64encode(hmac.new(self.config['signing_key'].encode(), original.encode(), hashlib.sha256).digest()).decode()
        return {'observation': original, 'signature': signature, 'image': image}

    async def terminal(self, owner, identifier):
        for _ in range(150):
            result = self.jobs.read(owner, identifier)
            if result['status'] in jobs_module.TERMINAL:
                return result
            await asyncio.sleep(.005)
        self.fail('job did not finish')

    async def test_returns_immediately_and_signs_original_time_as_candidate(self):
        body = self.body()
        response = self.jobs.submit('alice', body)
        self.assertEqual(response['status'], 'Queued')
        await self.started.wait()
        self.assertEqual(self.jobs.read('alice', response['id'])['status'], 'Running')
        self.release.set()
        done = await self.terminal('alice', response['id'])
        frame = json.loads(done['result']['observation'])
        self.assertEqual((frame['time'], frame['sequence'], frame['behaviorAssurance']), (12.5, 1, 'Candidate'))
        self.assertEqual(frame['sourceCapturedAt'], json.loads(body['observation'])['wallTimeMs'])
        self.assertEqual(frame['validationStatus'], 'Unvalidated')
        expected = base64.b64encode(hmac.new(self.config['signing_key'].encode(), done['result']['observation'].encode(), hashlib.sha256).digest()).decode()
        self.assertEqual(done['result']['signature'], expected)
        self.assertEqual(self.jobs._images, {})
        self.assertNotIn(body['image'].encode(), self.db.read_bytes())

    async def test_same_frame_is_idempotent_and_different_frame_content_conflicts(self):
        body = self.body()
        first = self.jobs.submit('alice', body)
        self.assertEqual(self.jobs.submit('alice', body)['id'], first['id'])
        with self.assertRaises(jobs_module.BehaviorJobError) as caught:
            self.jobs.submit('alice', self.body(time=14))
        self.assertEqual(caught.exception.status_code, 409)

    async def test_cross_owner_and_tenant_cannot_read_cancel_or_submit(self):
        first = self.jobs.submit('alice', self.body())
        for method in (self.jobs.read, self.jobs.cancel):
            with self.assertRaises(jobs_module.BehaviorJobError):
                method('bob', first['id'])
        for body in (self.body(owner='bob'), self.body(tenant='other')):
            with self.assertRaises(jobs_module.BehaviorJobError):
                self.jobs.submit('alice', body)
        self.config['tenant'] = 'other'
        with self.assertRaises(jobs_module.BehaviorJobError):
            self.jobs.read('alice', first['id'])

    async def test_signature_image_and_freshness_are_required(self):
        bodies = [self.body(wallTimeMs=1), self.body(action='Review'), self.body(time=float('nan'))]
        tampered = self.body(); tampered['signature'] = 'bad'; bodies.append(tampered)
        tampered = self.body(); tampered['image'] = 'different'; bodies.append(tampered)
        for body in bodies:
            with self.subTest(body=body['signature'][:4]), self.assertRaises(jobs_module.BehaviorJobError):
                self.jobs.submit('alice', body)
        self.assertEqual(self.jobs._images, {})

    async def test_single_worker_and_bounded_queue(self):
        first = self.jobs.submit('alice', self.body())
        await self.started.wait()
        self.jobs.submit('bob', self.body(owner='bob'))
        self.jobs.submit('charlie', self.body(owner='charlie'))
        with self.assertRaises(jobs_module.BehaviorJobError) as caught:
            self.jobs.submit('dave', self.body(owner='dave'))
        self.assertEqual(caught.exception.status_code, 429)
        self.release.set()
        await self.terminal('alice', first['id'])
        await asyncio.sleep(.04)
        self.assertEqual(self.maximum, 1)

    async def test_running_cancel_prevents_late_result_and_releases_image(self):
        first = self.jobs.submit('alice', self.body())
        await self.started.wait()
        cancelled = self.jobs.cancel('alice', first['id'])
        self.assertEqual(cancelled['status'], 'Cancelled')
        self.release.set()
        await asyncio.sleep(.02)
        self.assertNotIn('result', self.jobs.read('alice', first['id']))
        self.assertEqual(self.jobs._images, {})

    async def test_timeout_expires_without_leaking_error_or_image(self):
        self.jobs.timeout = .02
        first = self.jobs.submit('alice', self.body())
        done = await self.terminal('alice', first['id'])
        self.assertEqual((done['status'], done['errorCode']), ('Expired', 'ReviewTimedOut'))
        self.assertEqual(self.jobs._images, {})

    async def test_queued_ttl_expires_and_cannot_execute(self):
        first = self.jobs.submit('alice', self.body())
        self.jobs._write('UPDATE behavior_jobs SET expires=? WHERE id=?', (time.time() - 1, first['id']))
        result = self.jobs.read('alice', first['id'])
        self.assertEqual(result['status'], 'Expired')
        self.assertEqual(self.jobs._images, {})
        self.assertFalse(self.started.is_set())

    async def test_callback_error_is_sanitized(self):
        self.failure = RuntimeError('https://private?password=synthetic-secret')
        first = self.jobs.submit('alice', self.body())
        self.release.set()
        done = await self.terminal('alice', first['id'])
        self.assertEqual(done['errorCode'], 'ReviewFailed')
        self.assertNotIn('password', json.dumps(done))

    async def test_fixed_alias_and_digest_required_and_validated_flag_cannot_upgrade(self):
        for key, value in (('behavior_model', 'qwen3-vl:4b'), ('behavior_digest', '')):
            old = self.config[key]; self.config[key] = value
            with self.assertRaises(jobs_module.BehaviorJobError):
                self.jobs.submit('alice', self.body())
            self.config[key] = old
        self.config['behavior_mode'] = 'validated'
        response = self.jobs.submit('alice', self.body())
        self.assertEqual(response['assurance'], 'Candidate')

    async def test_restart_marks_unfinished_failed_without_source_replay(self):
        first = self.jobs.submit('alice', self.body())
        await self.jobs.close()
        self.jobs._write("UPDATE behavior_jobs SET status='Running',finished=NULL WHERE id=?", (first['id'],))
        await self.jobs.start()
        recovered = self.jobs.read('alice', first['id'])
        self.assertEqual((recovered['status'], recovered['errorCode']), ('Failed', 'NodeRestarted'))
        self.assertEqual(self.jobs._images, {})

    async def test_total_memory_and_single_session_backpressure(self):
        self.jobs.max_total_bytes = 5
        with self.assertRaises(jobs_module.BehaviorJobError):
            self.jobs.submit('alice', self.body())
        self.jobs.max_total_bytes = 10000
        self.jobs.submit('alice', self.body())
        with self.assertRaises(jobs_module.BehaviorJobError):
            self.jobs.submit('alice', self.body(sequence=2))

    async def test_empty_or_invalid_frame_never_enters_queue(self):
        for body in (self.body(detections=[]), self.body(valid=False), self.body(detections=[{'label': 'cell phone'}])):
            with self.assertRaises(jobs_module.BehaviorJobError) as caught:
                self.jobs.submit('alice', body)
            self.assertEqual(caught.exception.status_code, 422)
        self.assertEqual(self.jobs._images, {})

    async def test_timeline_candidate_keeps_original_fingerprint_pts_and_generation(self):
        binding={'action':'TimelineFrame','assetId':'a'*32,'objectId':'object-'+'b'*32,
            'sourceSha256':'c'*64,'rulesSha256':'d'*64,'generation':2,'requestedTime':12.48,'model':'fixed-person-model'}
        body=self.body(**binding);first=self.jobs.submit('alice',body);self.release.set()
        done=await self.terminal('alice',first['id']);review=json.loads(done['result']['observation'])
        self.assertEqual(review['action'],'ReviewTimeline');self.assertEqual(review['generation'],2)
        self.assertEqual(review['originalObservationSha256'],hashlib.sha256(body['observation'].encode()).hexdigest())
        self.assertEqual(review['imageSha256'],json.loads(body['observation'])['imageSha256'])
        self.assertEqual(done['sourceModel'],'fixed-person-model');self.assertEqual(done['generation'],2)
        second=self.jobs.submit('alice',self.body(**{**binding,'generation':3}))
        self.assertNotEqual(second['id'],first['id']);self.assertEqual(second['generation'],3)
        await self.terminal('alice',second['id'])

    async def test_timeline_missing_binding_and_fake_review_are_rejected(self):
        for patch in ({'action':'TimelineFrame'}, {'action':'ReviewTimeline'}):
            with self.assertRaises(jobs_module.BehaviorJobError):self.jobs.submit('alice',self.body(**patch))

    async def test_light_profile_registers_only_exact_native_alias_digest_and_candidate(self):
        self.config.update(behavior_model='microi-internvl3:1b-instruct-hf',
            behavior_digest='6ed6a824388cb81c0c6a24494fbf12b34dfa01f515e754e0cd850efb6bc544bb')
        first=self.jobs.submit('alice',self.body());self.release.set()
        done=await self.terminal('alice',first['id'])
        self.assertEqual(done['status'],'Completed');self.assertEqual(done['assurance'],'Candidate')
        self.assertEqual(done['model'],self.config['behavior_model'])
        self.assertEqual(done['modelDigest'],self.config['behavior_digest'])
        self.assertEqual(json.loads(done['result']['observation'])['validationStatus'],'Unvalidated')

    async def test_light_wrong_digest_validated_or_gpu_override_never_enters_queue(self):
        fixed={'behavior_model':'microi-internvl3:1b-instruct-hf',
               'behavior_digest':'6ed6a824388cb81c0c6a24494fbf12b34dfa01f515e754e0cd850efb6bc544bb',
               'behavior_mode':'candidate','behavior_gpu_layers':None}
        for changes in ({'behavior_digest':'b'*64},{'behavior_mode':'validated'},
                        *({'behavior_gpu_layers':value} for value in (1,-1,True,False,'0'))):
            with self.subTest(changes=changes):
                self.config.update(fixed,**changes)
                with self.assertRaises(jobs_module.BehaviorJobError):self.jobs.submit('alice',self.body())
                self.assertEqual(self.jobs._images,{})
        self.config.update(fixed,behavior_gpu_layers=0)
        self.assertEqual(self.jobs.submit('alice',self.body())['status'],'Queued')

    async def test_request_cannot_supply_model_digest_options_or_runtime_profile(self):
        for key,value in (('model','other-model'),('options',{'num_gpu':1}),
                          ('behavior_model','other-model'),('behavior_digest','b'*64),
                          ('behavior_gpu_layers',1),('behavior_mode','validated')):
            with self.subTest(key=key),self.assertRaises(jobs_module.BehaviorJobError):
                self.jobs.submit('alice',{**self.body(),key:value})
        self.assertEqual(self.jobs._images,{})


if __name__ == '__main__':
    unittest.main()
