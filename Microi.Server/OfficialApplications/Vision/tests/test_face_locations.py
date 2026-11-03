"""快定位协议与原生线程生命周期；不加载模型或访问网络。"""
import asyncio
import base64
import hashlib
import hmac
import importlib.util
import json
import pathlib
import sys
import threading
import unittest
from unittest.mock import patch, AsyncMock

import cv2
import httpx
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'edge'))
from face_locations import FaceLocations, FaceLocationError, PROTOCOL

spec = importlib.util.spec_from_file_location('edge_fast_face_test', ROOT/'edge/server.py')
edge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(edge)


def payload(width=128, height=128, usable=True):
    pixels = np.zeros((height, width, 3), np.uint8)
    if usable:
        pixels[::2] = 255
    _, jpeg = cv2.imencode('.jpg', pixels)
    return {'session': 'session-test', 'sequence': 1, 'time': 12.25,
            'image': base64.b64encode(jpeg).decode()}


FACE = {'box': {'x': .1, 'y': .1, 'w': .3, 'h': .4}, 'score': .98}
CONFIG = {'tenant': 'tenant-test', 'signing_key': 'fixture-signing-key-only'}


class FaceLocationTests(unittest.IsolatedAsyncioTestCase):
    async def test_original_frame_binding_and_separate_domain_no_private_payload(self):
        service = FaceLocations(CONFIG, lambda image: [{**FACE, 'embedding': [1], 'cropBase64': 'private', 'subjectId': 'employee'}], 'candidate')
        try:
            body = payload()
            result = await service.locate('owner', body)
            self.assertEqual(result['faces'], [FACE])
            self.assertEqual(result['imageSha256'], hashlib.sha256(body['image'].encode()).hexdigest())
            self.assertEqual((result['time'], result['sequence'], result['session']), (12.25, 1, 'session-test'))
            self.assertEqual(result['action'], 'LocateFaces')
            self.assertEqual(len(result['frameId']), 32)
            raw = result['observation']
            expected = base64.b64encode(hmac.new(CONFIG['signing_key'].encode(), (PROTOCOL+'\n'+raw).encode(), hashlib.sha256).digest()).decode()
            self.assertEqual(result['signature'], expected)
            for forbidden in ('embedding', 'cropBase64', 'subjectId', 'detections', 'personCount', 'attendance'):
                self.assertNotIn(forbidden, json.dumps(result))
        finally:
            await service.close()

    async def test_unusable_frame_unknown_and_no_face_is_not_no_person(self):
        called = []
        service = FaceLocations(CONFIG, lambda image: called.append(True) or [], 'candidate')
        try:
            blank = await service.locate('owner', payload(usable=False))
            self.assertFalse(blank['valid']); self.assertEqual(blank['faces'], []); self.assertEqual(called, [])
            visible = await service.locate('owner', payload())
            self.assertTrue(visible['valid']); self.assertEqual(visible['faces'], [])
            self.assertNotIn('presence', visible)
        finally:
            await service.close()

    async def test_strict_input_and_dimensions_not_post_resize(self):
        service = FaceLocations(CONFIG, lambda image: [FACE], 'candidate')
        try:
            for change in ({'sequence': True}, {'time': float('nan')}, {'session': '../x'}, {'identity': True}, {'image': 'broken'}):
                with self.subTest(change=list(change)):
                    with self.assertRaises(FaceLocationError) as error:
                        await service.locate('owner', {**payload(), **change})
                    self.assertEqual(error.exception.status, 400)
            with self.assertRaises(FaceLocationError):
                await service.locate('owner', payload(641, 128))
        finally:
            await service.close()

    async def test_second_cancel_does_not_release_native_slot_or_queue_another_frame(self):
        entered = threading.Event(); release = threading.Event(); calls = []
        def detect(image):
            calls.append(True); entered.set(); release.wait(2); return [FACE]
        service = FaceLocations(CONFIG, detect, 'candidate')
        task = asyncio.create_task(service.locate('owner', payload()))
        try:
            await asyncio.to_thread(entered.wait, 1)
            task.cancel(); await asyncio.sleep(.01); task.cancel(); await asyncio.sleep(.01)
            self.assertFalse(task.done()); self.assertTrue(service.lock.locked())
            with self.assertRaises(FaceLocationError) as error:
                await service.locate('other-owner', payload())
            self.assertEqual(error.exception.status, 429); self.assertEqual(len(calls), 1)
            release.set()
            with self.assertRaises(asyncio.CancelledError):
                await task
            self.assertFalse(service.lock.locked())
        finally:
            release.set(); await service.close()

    async def test_invalid_detector_box_fails_closed(self):
        service = FaceLocations(CONFIG, lambda image: [{**FACE, 'box': {**FACE['box'], 'x': .99}}], 'candidate')
        try:
            with self.assertRaises(FaceLocationError) as error:
                await service.locate('owner', payload())
            self.assertEqual(error.exception.status, 502)
        finally:
            await service.close()

    async def test_timeout_keeps_native_slot_until_thread_finishes_then_returns_504(self):
        entered = threading.Event(); release = threading.Event()
        def detect(image):
            entered.set(); release.wait(2); return [FACE]
        service = FaceLocations(CONFIG, detect, 'candidate')
        original_wait_for = asyncio.wait_for
        async def short_wait(awaitable, timeout):
            self.assertEqual(timeout, 4)
            return await original_wait_for(awaitable, .02)
        try:
            with patch('face_locations.asyncio.wait_for', short_wait):
                task = asyncio.create_task(service.locate('owner', payload()))
                self.assertTrue(await asyncio.to_thread(entered.wait, 1))
                await asyncio.sleep(.04)
                self.assertFalse(task.done()); self.assertTrue(service.lock.locked())
                with self.assertRaises(FaceLocationError) as busy:
                    await service.locate('other-owner', payload())
                self.assertEqual(busy.exception.status, 429)
                release.set()
                with self.assertRaises(FaceLocationError) as timed_out:
                    await task
                self.assertEqual(timed_out.exception.status, 504)
                self.assertFalse(service.lock.locked())
        finally:
            release.set(); await service.close()

    async def test_route_requires_real_identity_and_does_not_wait_for_person_lock(self):
        service = FaceLocations(CONFIG, lambda image: [FACE], 'candidate')
        person_lock = asyncio.Lock()
        await person_lock.acquire()
        auth = AsyncMock(return_value='owner')
        try:
            with patch.object(edge, 'FACE_LOCATIONS', service), patch.object(edge, 'INFER_LOCK', person_lock), patch.object(edge, 'identity', auth):
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=edge.app), base_url='http://test') as client:
                    response = await client.post('/face-locations', json=payload())
                    self.assertEqual(response.status_code, 200); self.assertEqual(response.headers['cache-control'], 'no-store')
                    auth.assert_awaited_once(); self.assertTrue(person_lock.locked())
            with patch.object(edge, 'FACE_LOCATIONS', service), patch.object(edge, 'identity', AsyncMock(side_effect=edge.HTTPException(401, 'invalid'))):
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=edge.app), base_url='http://test') as client:
                    response = await client.post('/face-locations', json=payload())
                    self.assertEqual(response.status_code, 401)
        finally:
            person_lock.release(); await service.close()

    async def test_closed_service_cannot_accept_new_work(self):
        service = FaceLocations(CONFIG, lambda image: [FACE], 'candidate')
        await service.close()
        with self.assertRaises(FaceLocationError) as error:
            await service.locate('owner', payload())
        self.assertEqual(error.exception.status, 503)
