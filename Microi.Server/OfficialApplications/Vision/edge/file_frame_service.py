"""登记录像原生帧的有界只读显示通道；与正式考勤/身份/行为写链分离。"""
import asyncio
import base64
import copy
import hashlib
import hmac
import http.cookiejar
import json
import math
import re
import secrets
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import cv2
import httpx
import imageio_ffmpeg
import numpy as np

from file_frame_detector import PIPELINE, PIPELINE_HASH, MODEL, MODEL_SHA256
from identity_pool import RejectAllCookies, _identity_url
from range_bridge import decode_native_via_bridge
from remote_media import verify_display_grant, RangeReader, HttpsRangeTransport, MediaReadError
from timeline_jobs import TimelineError
from helmet_candidates import unknown as helmet_unknown

PROTOCOL = 'VisionFileDisplayFrame/1'
BODY_KEYS = {'assetId', 'session', 'displaySession', 'displayGeneration', 'sequence', 'requestedTime', 'requestId'}


def validate_body(body):
    if (not isinstance(body, dict) or set(body) != BODY_KEYS
            or not isinstance(body['assetId'], str) or not re.fullmatch(r'[a-f0-9]{32}', body['assetId'])
            or any(not isinstance(body[name], str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', body[name])
                   for name in ('session', 'displaySession', 'requestId'))
            or any(type(body[name]) is not int or not 1 <= body[name] <= 2**31 - 1
                   for name in ('displayGeneration', 'sequence'))
            or type(body['requestedTime']) not in (int, float) or not math.isfinite(body['requestedTime'])
            or not 0 <= body['requestedTime'] < 86400):
        raise TimelineError(400, 'FileDisplayRequestInvalid')
    return dict(body)


class FileFrameService:
    def __init__(self, config, detector, version, *, faces=None, platform_call=None,
                 decoder=decode_native_via_bridge, transport=HttpsRangeTransport, clock=time.monotonic, infer_lock=None,
                 platform_transport=None, helmet=None):
        if detector.sha256 != MODEL_SHA256 or detector.model != MODEL:
            raise ValueError('FileDisplayDetectorUnregistered')
        self.config, self.detector, self.version, self.faces = config, detector, version, faces
        self.helmet = helmet
        self.platform_call, self.decoder, self.transport = platform_call or self._platform, decoder, transport
        # 固定平台路径与身份端点沿用同一严格URL规范，不复用其身份HTTP方法/结果。
        self.platform_url = _identity_url(config['api']).rsplit('/', 1)[0] + '/platform-vision-media'
        self.platform_transport, self.client, self.loop = platform_transport, None, None
        self.clock, self.records, self.closed = clock, {}, False
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix='vision-file-native')
        self.submit_lock = asyncio.Lock()
        self.infer_lock = infer_lock or asyncio.Lock()
        self.active = self.maintenance = None

    def signed(self, value, prefix):
        raw = json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
        signature = base64.b64encode(hmac.new(self.config['signing_key'].encode(),
                (prefix + raw).encode(), hashlib.sha256).digest()).decode()
        return raw, signature

    async def _platform(self, context, payload):
        # 节点配置持有唯一平台地址；不接受浏览器URL，不跟随跳转，不写Token日志。
        if self.closed or self.client is None or self.loop is not asyncio.get_running_loop():
            raise TimelineError(503, 'FileDisplayPlatformPoolUnavailable')
        self._authorization(context['authorization'])
        async with self.client.stream('POST', self.platform_url,
                    headers={'Authorization': context['authorization'], 'osclient': self.config['tenant'], 'apiengine': '1'},
                    json=payload) as response:
                if response.status_code in (401, 403):
                    raise TimelineError(response.status_code, 'FileDisplayAuthorizationRejected')
                if response.status_code != 200:
                    raise TimelineError(502, 'FileDisplayPlatformUnavailable')
                data = bytearray()
                async for block in response.aiter_bytes():
                    data.extend(block)
                    if len(data) > 512 * 1024:
                        raise TimelineError(502, 'FileDisplayPlatformResponseExceeded')
                try:
                    value = json.loads(data)
                except ValueError:
                    raise TimelineError(502, 'FileDisplayPlatformInvalid') from None
                if (not isinstance(value, dict) or type(value.get('Code')) is not int or value['Code'] != 1
                        or not isinstance(value.get('Data'), dict)):
                    raise TimelineError(403, 'FileDisplayAuthorizationRejected')
                renewed = response.headers.get('authorization')
                if renewed:
                    context['authorization'] = renewed
                return value['Data']

    @staticmethod
    def _authorization(value):
        if (not isinstance(value, str) or not value.lower().startswith('bearer ')
                or not 8 <= len(value) <= 16384 or not value[7:].strip()
                or any(ord(c) < 32 or ord(c) > 126 for c in value)):
            raise TimelineError(401, 'FileDisplayDirectSessionRequired')
        return value

    async def _grant(self, owner, body, context):
        request = {**body, 'owner': owner, 'tenant': self.config['tenant'].lower(),
                   'wallTimeMs': round(time.time() * 1000), 'pipeline': PIPELINE,
                   'pipelineHash': PIPELINE_HASH, 'modelSha256': MODEL_SHA256}
        raw, signature = self.signed(request, 'VisionFileDisplayGrantRequest/1\n')
        data = await self.platform_call(context, {'Action': 'GrantDisplayFrame', 'NodeRequest': raw, 'Signature': signature})
        binding = data.get('binding')
        obj = verify_display_grant(data.get('grant'), data.get('signature'), tenant=self.config['tenant'],
                owner=owner, key=self.config['signing_key'], binding=binding)
        expected = {**body, 'objectId': obj.object_id, 'sourceSha256': obj.sha256,
                    'sourceRole': 'RegisteredPlaybackNativeFrame', 'pipeline': PIPELINE,
                    'pipelineHash': PIPELINE_HASH, 'modelSha256': MODEL_SHA256}
        if binding != expected:
            raise TimelineError(502, 'FileDisplayGrantBindingMismatch')
        return obj

    def _expire(self):
        now = self.clock()
        for job in self.records.values():
            if job['expires'] <= now or (job['status'] == 'Completed' and job['resultExpires'] <= now):
                job['frame'] = None
                if job['status'] in ('Queued', 'Running', 'Completed'):
                    job['status'] = 'Expired'
                    job['cancelled'].set()
                    task = job.get('task')
                    if task and not task.done():
                        task.cancel()
        for key in list(self.records):
            job = self.records[key]
            if job['expires'] + 120 <= now and (not job.get('task') or job['task'].done()):
                del self.records[key]

    def _owned(self, owner, job_id):
        self._expire()
        job = self.records.get(job_id)
        if not job or job['owner'] != owner:
            raise TimelineError(404, 'FileDisplayNotFound')
        return job

    def _view(self, job, *, include_frame=False):
        return {'id': job['id'], 'status': job['status'], **job['body'], 'error': job['error'],
                'ephemeral': True, 'displayOnly': True, 'accuracyValidated': False,
                'nativeDrained': job['nativeDrained'], 'frame': copy.deepcopy(job['frame']) if include_frame else None}

    async def submit(self, owner, body, authorization):
        body = validate_body(body)
        authorization = self._authorization(authorization)
        if not isinstance(owner, str) or not owner:
            raise TimelineError(401, 'FileDisplayOwnerRequired')
        async with self.submit_lock:
            self._expire()
            if self.closed:
                raise TimelineError(503, 'FileDisplayClosed')
            for job in self.records.values():
                if job['owner'] == owner and job['body']['requestId'] == body['requestId']:
                    if job['body'] != body:
                        raise TimelineError(409, 'FileDisplayRequestConflict')
                    return self._view(job)
            # 未排空的native调用仍占唯一槽；Cancelled状态不能提前释放它。
            if self.active is not None and not self.active.done():
                raise TimelineError(429, 'FileDisplayBusy')
            for job in self.records.values():
                job['frame'] = None  # 全节点最多保留一张待消费JPEG。
                if job['status'] == 'Completed':
                    job['status'] = 'Expired'
            while len(self.records) >= 8:
                removable = next((key for key, job in self.records.items()
                        if not job.get('task') or job['task'].done()), None)
                if removable is None:
                    raise TimelineError(429, 'FileDisplayCacheFull')
                del self.records[removable]
            job = {'id': secrets.token_hex(16), 'owner': owner, 'body': body, 'status': 'Queued',
                   'error': '', 'frame': None, 'object': None, 'expires': self.clock() + 120,
                   'resultExpires': 0, 'cancelled': threading.Event(), 'nativeDrained': True,
                   'context': {'authorization': authorization}}
            self.records[job['id']] = job
            job['task'] = self.active = asyncio.create_task(self._run(job))
            # task在首次执行前被取消时不会进入_run.finally，仍必须立即清除内存Token。
            def completed(_task):
                job['context'].clear()
                job['nativeDrained'] = True
            job['task'].add_done_callback(completed)
            return self._view(job)

    async def read(self, owner, job_id, authorization):
        job = self._owned(owner, job_id)
        context = {'authorization': self._authorization(authorization)}
        try:
            # 每次GET重查当前会话/媒体权限；旧grant和已完成图均不绕过撤权。
            obj = await self._grant(owner, job['body'], context)
            if job['object'] is not None and (obj.object_id != job['object'].object_id or obj.sha256 != job['object'].sha256):
                job['frame'] = None
                raise TimelineError(403, 'FileDisplaySourceChanged')
            self._expire()
            return self._view(job, include_frame=True)
        except BaseException:
            job['frame'] = None
            raise
        finally:
            context.clear()

    async def cancel(self, owner, job_id):
        job = self._owned(owner, job_id)
        job['frame'] = None
        if job['status'] in ('Queued', 'Running'):
            job['status'] = 'Cancelled'
            job['cancelled'].set()
            if not job['task'].done():
                job['task'].cancel()
        return self._view(job)

    async def _blocking(self, job, call, cleanup=None):
        job['nativeDrained'] = False
        future = asyncio.get_running_loop().run_in_executor(self.pool, call)
        try:
            return await asyncio.shield(future)
        except asyncio.CancelledError:
            job['cancelled'].set()
            while not future.done():
                try:
                    await asyncio.shield(future)
                except asyncio.CancelledError:
                    continue
                except Exception:
                    break
            if future.done() and not future.cancelled():
                if future.exception() is None and cleanup:
                    cleanup(future.result())
            raise
        finally:
            job['nativeDrained'] = future.done()

    def _detect(self, decoded):
        width, height = decoded['width'], decoded['height']
        if len(decoded['bgr']) != width * height * 3 or width * height > 8294400:
            raise MediaReadError('NativeFrameBytesMismatch')
        image = np.frombuffer(decoded['bgr'], np.uint8).reshape(height, width, 3)
        result = self.detector.locate_native(image)
        if (not isinstance(result, dict) or type(result.get('valid')) is not bool
                or result.get('coverage') != ('Full' if result['valid'] else 'Unknown')):
            raise MediaReadError('NativeDetectionInvalid')
        faces = self.faces(image) if self.faces and result['valid'] else []
        # 白名单重建，检测器即使误带身份/模板字段也不能流入只读显示结果。
        clean = {}
        for name, detections, threshold in (('people', result['people'], .5), ('faces', faces, .9)):
            if not isinstance(detections, list) or len(detections) > 30:
                raise MediaReadError('NativeDetectionInvalid')
            values = []
            for item in detections:
                box = item.get('box') if isinstance(item, dict) else None
                if (not isinstance(box, dict) or set(box) != {'x', 'y', 'w', 'h'}
                        or any(type(box[k]) not in (int, float) or not math.isfinite(box[k]) or not 0 <= box[k] <= 1 for k in box)
                        or box['w'] <= 0 or box['h'] <= 0 or box['x'] + box['w'] > 1.000001
                        or box['y'] + box['h'] > 1.000001 or type(item.get('score')) not in (int, float)
                        or not math.isfinite(item['score']) or not threshold <= item['score'] <= 1):
                    raise MediaReadError('NativeDetectionInvalid')
                values.append({'box': dict(box), 'score': float(item['score'])})
            clean[name] = values
        factor = min(1, 640 / max(width, height))
        dw, dh = max(1, round(width * factor)), max(1, round(height * factor))
        display = cv2.resize(image, (dw, dh), interpolation=cv2.INTER_AREA) if (dw, dh) != (width, height) else image
        ok, jpeg = cv2.imencode('.jpg', display, [cv2.IMWRITE_JPEG_QUALITY, 85])
        if not ok or len(jpeg) > 1024 * 1024:
            raise MediaReadError('NativeDisplayEncodingFailed')
        return {**clean, 'valid': bool(result['valid']), 'coverage': result['coverage'],
                'displayWidth': dw, 'displayHeight': dh, 'jpeg': jpeg.tobytes(),
                'sourcePixelSha256': hashlib.sha256(decoded['bgr']).hexdigest()}

    async def _prepare(self, job):
        obj = await self._grant(job['owner'], job['body'], job['context'])
        job['object'] = obj
        reader = None
        try:
            reader = await self._blocking(job, lambda: RangeReader(obj, self.transport(obj), cancelled=job['cancelled'].is_set),
                    cleanup=lambda value: value.close())
            decoded = await self._blocking(job, lambda: self.decoder(imageio_ffmpeg.get_ffmpeg_exe(), reader,
                    job['body']['requestedTime'], close_reader=False))
            if (decoded.get('assetId') != obj.asset_id or decoded.get('objectId') != obj.object_id
                    or decoded.get('sourceSha256') != obj.sha256 or type(decoded.get('pts')) is not int
                    or not 0 <= decoded['pts'] < 2**63 or not isinstance(decoded.get('timeBase'), dict)
                    or set(decoded['timeBase']) != {'num', 'den'}
                    or any(type(decoded['timeBase'][k]) is not int or not 0 < decoded['timeBase'][k] <= 10**9 for k in ('num', 'den'))
                    or type(decoded.get('time')) not in (int, float) or not math.isfinite(decoded['time'])
                    or decoded['time'] != decoded['pts'] * decoded['timeBase']['num'] / decoded['timeBase']['den']
                    or not 0 <= decoded['time'] - job['body']['requestedTime'] <= .15):
                raise MediaReadError('NativeFrameBindingInvalid')
            if job['cancelled'].is_set():
                raise asyncio.CancelledError()
            async with self.infer_lock:
                if job['cancelled'].is_set():
                    raise asyncio.CancelledError()
                result = await self._blocking(job, lambda: self._detect(decoded))
            if self.helmet is not None:
                # 先释放RF主锁再做PPE旁路；同一native BGR/PTS，绝不以显示缩图或另一时刻代替。
                binding = {'pixelSha256': result['sourcePixelSha256'], 'width': decoded['width'],
                           'height': decoded['height'], 'time': decoded['time'],
                           'pts': decoded['pts'], 'timeBase': dict(decoded['timeBase'])}
                image = np.frombuffer(decoded['bgr'], np.uint8).reshape(decoded['height'], decoded['width'], 3)
                job['nativeDrained'] = False
                try:
                    result['helmetCandidate'] = await self.helmet.evaluate(image, binding, result['people'],
                            valid=result['valid'], person_known=result['valid'], faces=result['faces'], sequence=job['body']['sequence'])
                except asyncio.CancelledError:
                    # provider在重新抛取消前已排空唯一原生槽，沿用原File取消与GET撤权边界。
                    raise
                except Exception:
                    result['helmetCandidate'] = helmet_unknown(binding, result['people'], 'ProviderUnavailable')
                finally:
                    job['nativeDrained'] = True
            # 发布像素前重新核实权威来源和当前授权；过程中的撤权/换物不能泄漏完成图。
            renewed = await self._grant(job['owner'], job['body'], job['context'])
            if renewed.object_id != obj.object_id or renewed.sha256 != obj.sha256:
                raise TimelineError(403, 'FileDisplaySourceChanged')
            if job['cancelled'].is_set():
                raise asyncio.CancelledError()
            jpeg = result.pop('jpeg')
            width, height = decoded['width'], decoded['height']
            frame = {'protocol': PROTOCOL, 'action': 'DisplayFileFrame', 'owner': job['owner'],
                    'tenant': self.config['tenant'].lower(), **job['body'], 'objectId': obj.object_id,
                    'sourceSha256': obj.sha256, 'sourceRole': 'RegisteredPlaybackNativeFrame',
                    'pts': decoded['pts'], 'timeBase': decoded['timeBase'], 'actualTime': decoded['time'],
                    'nativeWidth': width, 'nativeHeight': height, **result,
                    'transform': {'scaleX': result['displayWidth'] / width, 'scaleY': result['displayHeight'] / height,
                                  'offsetX': 0, 'offsetY': 0},
                    'displayJpegSha256': hashlib.sha256(jpeg).hexdigest(), 'pipeline': PIPELINE,
                    'pipelineHash': PIPELINE_HASH, 'model': MODEL, 'modelSha256': MODEL_SHA256,
                    'faceModel': 'opencv-yunet-2023mar+face-location-v1' if self.faces else None,
                    'faceKnown': self.faces is not None and result['valid'],
                    'nodeVersion': self.version, 'wallTimeMs': round(time.time() * 1000),
                    'displayOnly': True, 'accuracyValidated': False}
            raw, signature = self.signed(frame, PROTOCOL + '\n')
            return {**frame, 'jpeg': base64.b64encode(jpeg).decode(), 'observation': raw, 'signature': signature}
        finally:
            if reader:
                reader.close()

    async def _run(self, job):
        try:
            if job['cancelled'].is_set():
                return
            job['status'] = 'Running'
            frame = await asyncio.wait_for(self._prepare(job), max(.001, job['expires'] - self.clock()))
            if job['status'] == 'Running' and not job['cancelled'].is_set():
                job['frame'], job['status'], job['resultExpires'] = frame, 'Completed', self.clock() + 15
        except asyncio.CancelledError:
            if job['status'] in ('Queued', 'Running'):
                job['status'] = 'Cancelled'
        except Exception as error:
            if job['status'] in ('Queued', 'Running'):
                job['status'] = 'Failed'
                # 原始网络/FFmpeg/库错误可能含私有地址，HTTP只给稳定安全码。
                job['error'] = str(error) if isinstance(error, (MediaReadError, TimelineError)) and re.fullmatch(r'[A-Za-z0-9]{1,80}', str(error)) else 'FileDisplayFrameUnavailable'
        finally:
            job['context'].clear()
            job['nativeDrained'] = True
            if job['status'] != 'Completed':
                job['frame'] = None

    async def start(self):
        if self.closed:
            raise TimelineError(503, 'FileDisplayClosed')
        if self.client is not None and self.loop is not asyncio.get_running_loop():
            raise RuntimeError('FileDisplayPoolWrongLoop')
        if self.client is None:
            jar = http.cookiejar.CookieJar(policy=RejectAllCookies())
            self.client = httpx.AsyncClient(timeout=20, follow_redirects=False, trust_env=False,
                    limits=httpx.Limits(max_keepalive_connections=2, max_connections=2),
                    cookies=jar, transport=self.platform_transport)
            if self.client.cookies.jar is not jar:
                await self.client.aclose()
                self.client = None
                raise RuntimeError('FileDisplayCookiePolicyNotPreserved')
            self.loop = asyncio.get_running_loop()
        async def maintain():
            while not self.closed:
                await asyncio.sleep(1)
                self._expire()
        if self.maintenance is None:
            self.maintenance = asyncio.create_task(maintain())

    async def close(self):
        self.closed = True
        for job in self.records.values():
            job['frame'] = None
            job['cancelled'].set()
            if job.get('task') and not job['task'].done():
                job['task'].cancel()
        if self.active is not None:
            await asyncio.gather(self.active, return_exceptions=True)
        if self.maintenance is not None:
            self.maintenance.cancel()
            await asyncio.gather(self.maintenance, return_exceptions=True)
            self.maintenance = None
        self.records.clear()
        self.pool.shutdown(wait=True, cancel_futures=True)
        client, self.client = self.client, None
        if client is not None:
            await client.aclose()
