"""原生录像显示的协议/资源/实际解码回归；合成帧不作为准确率证据。"""
import asyncio
import base64
import hashlib
import hmac
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import patch

import cv2
import imageio_ffmpeg
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'edge'))
from file_frame_detector import FileFrameDetector, MODEL, MODEL_SHA256, PIPELINE, PIPELINE_HASH
from person_locations import PERSON_MODELS
from file_frame_service import FileFrameService, PROTOCOL
from range_bridge import decode_native_via_bridge, native_command, native_metadata
from remote_media import TrustedObject, RangeReader, verify_display_grant, verify_grant, MediaReadError
from timeline_jobs import TimelineError

KEY = 'fixture-only-display-key-never-deploy-this-value'
DATA = b'fixed-range-grant-fixture'
SHA = hashlib.sha256(DATA).hexdigest()
BODY = {'assetId': 'a' * 32, 'session': 'file-one', 'displaySession': 'display-one',
        'displayGeneration': 1, 'sequence': 1, 'requestedTime': 1, 'requestId': 'request-one'}


def sign(raw, domain):
    return base64.b64encode(hmac.new(KEY.encode(), (domain + raw).encode(), hashlib.sha256).digest()).decode()


def grant(body, *, size=len(DATA), digest=SHA):
    binding = {**body, 'objectId': 'object-' + 'b' * 32, 'sourceSha256': digest,
               'sourceRole': 'RegisteredPlaybackNativeFrame', 'pipeline': PIPELINE,
               'pipelineHash': PIPELINE_HASH, 'modelSha256': MODEL_SHA256}
    value = {'schema': 'VisionFileDisplayGrant/1', 'tenant': 'tenant', 'owner': 'owner',
             'assetId': body['assetId'], 'objectId': binding['objectId'], 'storageBindingHash': 'c' * 64,
             'expiresAt': int(time.time()) + 110, 'binding': binding,
             'object': {'origin': 'https://media.example.test:1120', 'path': '/public/fixture.mp4',
                        'size': size, 'sha256': digest, 'blockBytes': 1048576, 'blockHashes': [digest],
                        'duration': 60, 'timelineStartSeconds': 0}}
    raw = json.dumps(value)
    return {'grant': raw, 'signature': sign(raw, 'VisionFileDisplayGrant/1\n'), 'binding': binding}


class Source:
    def __init__(self, data):
        self.data = data

    def fetch(self, start, end):
        return self.data[start:end + 1]


class NativeGrantTests(unittest.TestCase):
    def test_display_signature_and_old_timeline_domains_never_interchange(self):
        packet = grant(BODY)
        obj = verify_display_grant(packet['grant'], packet['signature'], tenant='tenant', owner='owner', key=KEY, binding=packet['binding'])
        self.assertEqual(obj.sha256, SHA)
        for domain in ('VisionRemoteObject/1\n', 'VisionMediaGrant/1\n', ''):
            with self.assertRaises(MediaReadError):
                verify_display_grant(packet['grant'], sign(packet['grant'], domain), tenant='tenant', owner='owner', key=KEY, binding=packet['binding'])
        with self.assertRaises(MediaReadError):
            verify_grant(packet['grant'], packet['signature'], tenant='tenant', owner='owner', key=KEY)

    def test_authoritative_scope_object_path_expiry_and_digest_required(self):
        for change in ({'owner': 'other'}, {'tenant': 'other'}, {'expiresAt': time.time() - 1},
                       {'expiresAt': time.time() + 121}, {'objectId': 'wrong-object-123456'}, {'storageBindingHash': 'invalid'}):
            packet = grant(BODY)
            value = {**json.loads(packet['grant']), **change}
            raw = json.dumps(value)
            with self.assertRaises(MediaReadError):
                verify_display_grant(raw, sign(raw, 'VisionFileDisplayGrant/1\n'), tenant='tenant', owner='owner', key=KEY, binding=packet['binding'])
        for change in ({'path': '/public/../secret'}, {'path': '/public/%2fsecret'}, {'origin': 'http://media.example.test'},
                       {'sha256': 'e' * 64}, {'blockHashes': []}, {'timelineStartSeconds': .01}, {'size': 2**31 + 1}):
            packet = grant(BODY)
            value = json.loads(packet['grant']); value['object'].update(change)
            raw = json.dumps(value)
            with self.assertRaises(MediaReadError):
                verify_display_grant(raw, sign(raw, 'VisionFileDisplayGrant/1\n'), tenant='tenant', owner='owner', key=KEY, binding=packet['binding'])

    def test_native_command_has_no_scale_jpeg_or_external_protocol_and_metadata_strict(self):
        args = native_command('ffmpeg', 'http://127.0.0.1:1234/' + 'a' * 64 + '.mp4', 1.01)
        self.assertEqual(args[args.index('-vf') + 1], 'format=bgr24,showinfo')
        self.assertIn('-noautorotate', args); self.assertNotIn('mjpeg', args)
        log = b'Video: h264\nconfig in time_base: 1/90000\nn: 0 pts: 307122000 pts_time:3412.47 fmt:bgr24 sar:1/1 s:1920x1080'
        self.assertEqual(native_metadata(log)['pts'], 307122000)
        self.assertAlmostEqual(native_metadata(log)['time'], 3412.466666666667, places=10)
        for changed in (log.replace(b'sar:1/1', b'sar:2/1'), log.replace(b'1920x1080', b'9999x9999'),
                        log.replace(b'Video: h264', b'Video: hevc'), log.replace(b'fmt:bgr24', b'fmt:rgb24'),
                        log + b'\nrotation of 90.00 degrees'):
            with self.assertRaises(MediaReadError): native_metadata(changed)

    def test_actual_ffmpeg_original_dimensions_pixels_and_precise_seek(self):
        ff = imageio_ffmpeg.get_ffmpeg_exe()
        with tempfile.TemporaryDirectory(prefix='microi-native-frame-fixture-') as folder:
            video = Path(folder) / 'fixture.mp4'
            made = subprocess.run([ff, '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
                '-i', 'testsrc2=size=1920x1080:rate=25', '-t', '2', '-c:v', 'libx264', '-preset', 'ultrafast',
                '-threads', '1', '-g', '25', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(video)], capture_output=True, timeout=20)
            self.assertEqual(made.returncode, 0, made.stderr[-200:])
            data = video.read_bytes(); block = 1048576
            obj = TrustedObject('tenant', 'owner', 'a' * 32, 'https://example.test', '/fixture.mp4', len(data),
                hashlib.sha256(data).hexdigest(), block,
                tuple(hashlib.sha256(data[i:i + block]).hexdigest() for i in range(0, len(data), block)), 2, time.time() + 90)
            reader = RangeReader(obj, Source(data))
            decoded = decode_native_via_bridge(ff, reader, 1.01)
            reference = subprocess.run([ff, '-nostdin', '-hide_banner', '-loglevel', 'error', '-ss', '1.01',
                '-noautorotate', '-i', str(video), '-map', '0:v:0', '-frames:v', '1', '-an', '-sn', '-dn',
                '-vf', 'format=bgr24', '-f', 'rawvideo', '-pix_fmt', 'bgr24', 'pipe:1'], capture_output=True, timeout=20)
            self.assertEqual(reference.returncode, 0)
            self.assertEqual((decoded['width'], decoded['height']), (1920, 1080))
            self.assertEqual(len(decoded['bgr']), 1920 * 1080 * 3)
            self.assertEqual(decoded['bgr'], reference.stdout)
            self.assertEqual(decoded['time'], decoded['pts'] * decoded['timeBase']['num'] / decoded['timeBase']['den'])
            self.assertAlmostEqual(decoded['time'], 1.04, places=8)
            self.assertTrue(reader.closed)

    def test_wrong_weight_rejected_without_constructing_session(self):
        with tempfile.TemporaryDirectory(prefix='vision-native-model-contract-') as folder:
            file = Path(folder) / 'wrong.onnx'; file.write_bytes(b'not-a-model')
            with patch('file_frame_detector.ort.InferenceSession') as session:
                with self.assertRaisesRegex(ValueError, 'SHA-256'): FileFrameDetector(file)
                session.assert_not_called()

    def test_native_export_shape_is_fixed_and_does_not_relax_old_640_registration(self):
        # 原版1280现允许显式current-person候选；缺省仍是原640，不能等同提高准确率验收。
        from builtin_models import MODEL_SPECS
        self.assertEqual(PERSON_MODELS[MODEL_SHA256]['size'], 1280)
        self.assertFalse(PERSON_MODELS[MODEL_SHA256]['accuracyValidated'])
        default = MODEL_SPECS['current_person_model']['sha256']
        self.assertEqual(default, 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063')
        self.assertEqual(PERSON_MODELS[default]['size'], 640)
        with tempfile.TemporaryDirectory(prefix='vision-native-shape-contract-') as folder:
            file = Path(folder) / 'fixture-only.onnx'; file.write_bytes(b'shape-unit-fixture-not-real-model')
            fake = SimpleNamespace(get_inputs=lambda: [SimpleNamespace(shape=[1, 3, 1280, 1280], type='tensor(float)')],
                    get_outputs=lambda: [SimpleNamespace(shape=[1, 33600, 85], type='tensor(float)')])
            with patch('file_frame_detector.hashlib.file_digest', return_value=SimpleNamespace(hexdigest=lambda: MODEL_SHA256)), \
                 patch('file_frame_detector.ort.InferenceSession', return_value=fake) as create:
                native = FileFrameDetector(file)
                self.assertEqual(native.spec['size'], 1280); self.assertFalse(native.spec['accuracyValidated'])
                self.assertEqual(create.call_args.kwargs['providers'], ['CPUExecutionProvider'])
                fake.get_outputs = lambda: [SimpleNamespace(shape=[1, 33600, 6], type='tensor(float)')]
                with self.assertRaisesRegex(ValueError, '模型协议'): FileFrameDetector(file)


class FakeDetector:
    sha256, model = MODEL_SHA256, MODEL
    def locate_native(self, image):
        return {'people': [{'box': {'x': .1, 'y': .1, 'w': .3, 'h': .7}, 'score': .9,
                            'subjectName': 'never expose', 'embedding': [1]}], 'valid': True, 'coverage': 'Full'}


class NativeServiceTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.calls, self.contexts, self.readers = [], [], []
        self.revoked, self.object_changed = False, False
        self.now = [10.]
        async def platform(context, payload):
            self.contexts.append(context); self.calls.append(payload)
            self.assertEqual(payload['Action'], 'GrantDisplayFrame')
            self.assertTrue(context['authorization'].startswith('Bearer '))
            raw = payload['NodeRequest']
            self.assertEqual(payload['Signature'], sign(raw, 'VisionFileDisplayGrantRequest/1\n'))
            request = json.loads(raw)
            self.assertEqual(request['modelSha256'], MODEL_SHA256)
            if self.revoked: raise TimelineError(403, 'FileDisplayAuthorizationRejected')
            return grant({key: request[key] for key in BODY}, digest='d' * 64 if self.object_changed else SHA)
        def decoder(ff, reader, requested, **kwargs):
            self.assertEqual(reader.read(2), DATA[:2]); self.readers.append(reader)
            return {'width': 16, 'height': 16, 'bgr': np.arange(16 * 16 * 3, dtype=np.uint8).tobytes(),
                    'pts': 26, 'timeBase': {'num': 1, 'den': 25}, 'time': 1.04,
                    'assetId': reader.obj.asset_id, 'objectId': reader.obj.object_id, 'sourceSha256': reader.obj.sha256}
        self.service = FileFrameService({'tenant': 'tenant', 'signing_key': KEY, 'api': 'https://api.example.test'},
                FakeDetector(), 'candidate', platform_call=platform, decoder=decoder,
                transport=lambda obj: Source(DATA), clock=lambda: self.now[0])
        await self.service.start()

    async def asyncTearDown(self):
        await self.service.close()

    async def finished(self, job):
        await self.service.records[job['id']]['task']
        return self.service.records[job['id']]

    async def test_same_native_pixels_jpeg_boxes_pts_signed_and_no_business_writes(self):
        submitted = await self.service.submit('owner', BODY, 'Bearer fixture-token')
        self.assertEqual(submitted['status'], 'Queued')
        job = await self.finished(submitted)
        self.assertEqual(job['status'], 'Completed', job['error'])
        result = await self.service.read('owner', job['id'], 'Bearer fresh-token')
        frame = result['frame']; jpeg = base64.b64decode(frame['jpeg'], validate=True)
        self.assertEqual(frame['displayJpegSha256'], hashlib.sha256(jpeg).hexdigest())
        self.assertEqual(frame['sourcePixelSha256'], hashlib.sha256(np.arange(16 * 16 * 3, dtype=np.uint8).tobytes()).hexdigest())
        self.assertNotEqual(frame['displayJpegSha256'], hashlib.sha256(frame['jpeg'].encode()).hexdigest())
        self.assertEqual(frame['signature'], sign(frame['observation'], PROTOCOL + '\n'))
        self.assertEqual(json.loads(frame['observation']), {k: v for k, v in frame.items() if k not in ('observation', 'signature', 'jpeg')})
        self.assertEqual(frame['actualTime'], 1.04); self.assertFalse(frame['faceKnown'])
        self.assertEqual(frame['people'], [{'box': {'x': .1, 'y': .1, 'w': .3, 'h': .7}, 'score': .9}])
        self.assertNotIn('fixture-token', json.dumps(result)); self.assertNotIn('embedding', json.dumps(result))
        self.assertEqual([call['Action'] for call in self.calls], ['GrantDisplayFrame'] * 3)
        self.assertTrue(all(reader.closed for reader in self.readers)); self.assertTrue(all(not context for context in self.contexts))

    async def test_exact_replay_conflicting_request_id_and_strict_body(self):
        submitted = await self.service.submit('owner', BODY, 'Bearer fixture')
        replay = await self.service.submit('owner', BODY, 'Bearer fixture')
        self.assertEqual(replay['id'], submitted['id'])
        with self.assertRaisesRegex(TimelineError, 'FileDisplayRequestConflict'):
            await self.service.submit('owner', {**BODY, 'requestedTime': 2}, 'Bearer fixture')
        for mutation in ({'url': 'https://evil'}, {'modelPath': '/evil'}, {'displayGeneration': True},
                         {'sequence': 0}, {'requestedTime': float('nan')}, {'requestId': 'x\n'}):
            with self.assertRaises(TimelineError): await self.service.submit('owner', {**BODY, **mutation}, 'Bearer fixture')
        await self.finished(submitted)
        with self.assertRaisesRegex(TimelineError, 'FileDisplayNotFound'):
            await self.service.read('other', submitted['id'], 'Bearer other')

    async def test_revoked_or_replaced_object_not_returned_from_completed_cache(self):
        submitted = await self.service.submit('owner', BODY, 'Bearer fixture'); job = await self.finished(submitted)
        self.revoked = True
        # POST重放仅幂等作业元信息，禁止借fresh identity绕过GET的当前媒体权限核验。
        replay = await self.service.submit('owner', BODY, 'Bearer fresh')
        self.assertEqual(replay['id'], submitted['id']); self.assertIsNone(replay['frame'])
        with self.assertRaisesRegex(TimelineError, 'FileDisplayAuthorizationRejected'):
            await self.service.read('owner', submitted['id'], 'Bearer fresh')
        self.assertIsNone(job['frame'])
        self.revoked = False; self.object_changed = True
        with self.assertRaisesRegex(TimelineError, 'FileDisplaySourceChanged'):
            await self.service.read('owner', submitted['id'], 'Bearer fresh')

    async def test_expired_jpeg_removed_and_bounded_small_record_cache(self):
        submitted = await self.service.submit('owner', BODY, 'Bearer fixture'); job = await self.finished(submitted)
        self.now[0] += 16; self.service._expire()
        self.assertEqual(job['status'], 'Expired'); self.assertIsNone(job['frame'])
        for index in range(10):
            body = {**BODY, 'requestId': 'request-' + str(index), 'sequence': index + 2}
            next_job = await self.service.submit('owner', body, 'Bearer fixture'); await self.finished(next_job)
        self.assertLessEqual(len(self.service.records), 8)
        self.assertEqual(sum(job['frame'] is not None for job in self.service.records.values()), 1)

    async def test_repeated_cancellation_drains_native_and_keeps_single_slot(self):
        entered, release = threading.Event(), threading.Event()
        original = self.service.decoder
        def wait(*args, **kwargs):
            entered.set(); release.wait(3); return original(*args, **kwargs)
        self.service.decoder = wait
        submitted = await self.service.submit('owner', BODY, 'Bearer fixture')
        for _ in range(100):
            if entered.is_set(): break
            await asyncio.sleep(.01)
        self.assertTrue(entered.is_set())
        cancelled = await self.service.cancel('owner', submitted['id'])
        self.assertEqual(cancelled['status'], 'Cancelled'); self.assertFalse(cancelled['nativeDrained'])
        self.service.active.cancel()
        with self.assertRaisesRegex(TimelineError, 'FileDisplayBusy'):
            await self.service.submit('owner', {**BODY, 'requestId': 'next'}, 'Bearer fixture')
        release.set(); job = await self.finished(submitted)
        self.assertTrue(job['nativeDrained']); self.assertEqual(job['context'], {}); self.assertIsNone(job['frame'])

    async def test_cancel_before_coroutine_runs_still_clears_token(self):
        submitted = await self.service.submit('owner', BODY, 'Bearer sensitive-fixture')
        job = self.service.records[submitted['id']]
        await self.service.cancel('owner', submitted['id'])
        await asyncio.gather(job['task'], return_exceptions=True); await asyncio.sleep(0)
        self.assertEqual(job['context'], {}); self.assertTrue(job['nativeDrained'])

    async def test_deadline_expiry_cancels_native_but_does_not_release_slot_early(self):
        entered, release = threading.Event(), threading.Event()
        original = self.service.decoder
        def wait(*args, **kwargs):
            entered.set(); release.wait(3); return original(*args, **kwargs)
        self.service.decoder = wait
        submitted = await self.service.submit('owner', BODY, 'Bearer fixture')
        for _ in range(100):
            if entered.is_set(): break
            await asyncio.sleep(.01)
        self.assertTrue(entered.is_set())
        self.now[0] += 121; self.service._expire()
        self.assertEqual(self.service.records[submitted['id']]['status'], 'Expired')
        with self.assertRaisesRegex(TimelineError, 'FileDisplayBusy'):
            await self.service.submit('owner', {**BODY, 'requestId': 'next'}, 'Bearer fixture')
        release.set(); job = await self.finished(submitted)
        self.assertEqual(job['status'], 'Expired'); self.assertTrue(job['nativeDrained']); self.assertIsNone(job['frame'])

    async def test_invalid_pixels_timestamp_binding_and_box_never_publish_a_frame(self):
        original = self.service.decoder
        for index, change in enumerate(({'assetId': 'f' * 32}, {'sourceSha256': 'e' * 64},
                {'pts': True}, {'time': 1.039}, {'bgr': b'not-pixels'}, {'timeBase': {'num': 0, 'den': 25}})):
            self.service.decoder = lambda *args, change=change, **kwargs: {**original(*args, **kwargs), **change}
            submitted = await self.service.submit('owner', {**BODY, 'requestId': 'invalid-' + str(index)}, 'Bearer fixture')
            job = await self.finished(submitted)
            self.assertEqual(job['status'], 'Failed'); self.assertIsNone(job['frame'])
        self.service.decoder = original
        with patch.object(self.service.detector, 'locate_native', return_value={
                'people': [{'box': {'x': .9, 'y': .1, 'w': .3, 'h': .5}, 'score': .9}], 'valid': True, 'coverage': 'Full'}):
            submitted = await self.service.submit('owner', {**BODY, 'requestId': 'invalid-box'}, 'Bearer fixture')
            job = await self.finished(submitted)
            self.assertEqual(job['status'], 'Failed'); self.assertIsNone(job['frame'])

    async def test_face_known_requires_configured_detector_and_valid_pixels(self):
        self.service.faces = lambda image: [{'box': {'x': .3, 'y': .2, 'w': .2, 'h': .2}, 'score': .98,
                                           'embedding': [1], 'subjectId': 'private'}]
        submitted = await self.service.submit('owner', BODY, 'Bearer fixture'); job = await self.finished(submitted)
        self.assertTrue(job['frame']['faceKnown']); self.assertEqual(len(job['frame']['faces']), 1)
        self.assertNotIn('embedding', json.dumps(job['frame'])); self.assertNotIn('subjectId', json.dumps(job['frame']))
        with patch.object(self.service.detector, 'locate_native', return_value={'people': [], 'valid': False, 'coverage': 'Unknown'}):
            submitted = await self.service.submit('owner', {**BODY, 'requestId': 'invalid-frame'}, 'Bearer fixture')
            job = await self.finished(submitted)
            self.assertFalse(job['frame']['faceKnown']); self.assertEqual(job['frame']['coverage'], 'Unknown')
            self.assertEqual(job['frame']['faces'], [])

    async def test_actual_asgi_direct_routes_require_fresh_auth_owner_and_bounded_json(self):
        import server, httpx
        from fastapi import HTTPException
        calls = []
        async def identity(request):
            calls.append(request.headers.get('authorization'))
            if not request.headers.get('authorization'): raise HTTPException(401, 'login')
            return 'other' if request.headers['authorization'] == 'Bearer other' else 'owner'
        with patch.object(server, 'FILE_FRAME_SERVICE', self.service), patch.object(server, 'identity', identity):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=server.app), base_url='http://test') as client:
                self.assertEqual((await client.post('/file-frame-jobs', json=BODY)).status_code, 401)
                posted = await client.post('/file-frame-jobs', json=BODY, headers={'authorization': 'Bearer fixture'})
                self.assertEqual(posted.status_code, 202); self.assertEqual(posted.headers['cache-control'], 'no-store')
                await self.finished(posted.json()); path = '/file-frame-jobs/' + posted.json()['id']
                self.assertEqual((await client.get(path, headers={'authorization': 'Bearer other'})).status_code, 404)
                self.assertEqual((await client.get(path, headers={'authorization': 'Bearer fixture'})).json()['status'], 'Completed')
                self.assertEqual((await client.delete(path, headers={'authorization': 'Bearer fixture'})).status_code, 200)
                self.assertEqual((await client.post('/file-frame-jobs', content=b'x' * 4097, headers={'authorization': 'Bearer fixture'})).status_code, 413)
            self.assertEqual(len(calls), 6)
            async def relay(scope, receive, send):
                scope['vision_relay_actor'] = {'Id': 'owner'}; await server.app(scope, receive, send)
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=relay), base_url='http://test') as client:
                self.assertEqual((await client.post('/file-frame-jobs', json=BODY, headers={'authorization': 'Bearer fixture'})).status_code, 409)

    async def test_platform_pool_reuses_only_transport_rejects_cookies_and_bounds_stream(self):
        import httpx
        seen = []
        async def handle(request):
            seen.append({'url': str(request.url), 'authorization': request.headers.get('authorization'),
                         'cookie': request.headers.get('cookie')})
            return httpx.Response(200, json={'Code': 1, 'Data': {'ok': True}},
                    headers={'set-cookie': 'session=forbidden; Path=/', 'authorization': request.headers['authorization'] + '-renewed'})
        service = FileFrameService({'tenant': 'tenant', 'signing_key': KEY, 'api': 'https://api.example.test/v2'},
                FakeDetector(), 'candidate', platform_transport=httpx.MockTransport(handle))
        await service.start(); client = service.client
        try:
            first, second = {'authorization': 'Bearer first'}, {'authorization': 'Bearer second'}
            await asyncio.gather(service._platform(first, {'Action': 'GrantDisplayFrame'}),
                                 service._platform(second, {'Action': 'GrantDisplayFrame'}))
            self.assertEqual({item['authorization'] for item in seen}, {'Bearer first', 'Bearer second'})
            self.assertTrue(all(item['cookie'] is None for item in seen))
            self.assertTrue(all(item['url'] == 'https://api.example.test/v2/apiengine/platform-vision-media' for item in seen))
            self.assertEqual(first['authorization'], 'Bearer first-renewed'); self.assertEqual(second['authorization'], 'Bearer second-renewed')
            self.assertEqual(list(client.cookies.jar), []); self.assertIs(service.client, client)
            self.assertNotIn('authorization', client.headers)
        finally:
            await service.close()
        self.assertTrue(client.is_closed); self.assertIsNone(service.client)
        for status in (302, 401):
            async def bad(_request, status=status):
                return httpx.Response(status, headers={'location': 'https://other.example/'})
            rejected = FileFrameService({'tenant': 'tenant', 'signing_key': KEY, 'api': 'https://api.example.test'},
                    FakeDetector(), 'candidate', platform_transport=httpx.MockTransport(bad))
            await rejected.start()
            try:
                with self.assertRaises(TimelineError): await rejected._platform({'authorization': 'Bearer fixture'}, {})
            finally: await rejected.close()
        async def large(_request): return httpx.Response(200, content=b'x' * (512 * 1024 + 1))
        bounded = FileFrameService({'tenant': 'tenant', 'signing_key': KEY, 'api': 'https://api.example.test'},
                FakeDetector(), 'candidate', platform_transport=httpx.MockTransport(large))
        await bounded.start()
        try:
            with self.assertRaisesRegex(TimelineError, 'ResponseExceeded'):
                await bounded._platform({'authorization': 'Bearer fixture'}, {})
        finally: await bounded.close()

    async def test_outer_lifespan_start_failure_closes_new_display_pool(self):
        import server
        class FakeIdentity:
            def __init__(self, *args): self.closed = False
            async def start(self): pass
            async def aclose(self): self.closed = True
        identity = FakeIdentity(); client = self.service.client
        @asynccontextmanager
        async def failing(_app):
            server.FILE_FRAME_SERVICE = self.service
            raise RuntimeError('later-node-startup-failure')
            yield
        with patch.object(server, 'CONFIG', {'tenant': 'tenant', 'api': 'https://api.example.test'}), \
             patch.object(server, 'IdentityPool', return_value=identity), \
             patch.object(server, 'FILE_FRAME_SERVICE', None), \
             patch.object(server, 'FILE_FRAME_FACE_DETECTOR', None), \
             patch.object(server, 'node_lifespan', failing):
            with self.assertRaisesRegex(RuntimeError, 'later-node-startup-failure'):
                async with server.lifespan(server.app): pass
            self.assertIsNone(server.FILE_FRAME_SERVICE)
            self.assertTrue(self.service.closed); self.assertTrue(client.is_closed); self.assertTrue(identity.closed)


if __name__ == '__main__':
    unittest.main()
