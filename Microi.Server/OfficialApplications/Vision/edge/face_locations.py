"""独立快脸定位：不加载身份模型、不生成身体框、不参与工位统计。"""
import asyncio
import base64
import hashlib
import hmac
import json
import math
import re
import secrets
import time
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO

import cv2
import numpy as np
from PIL import Image

PROTOCOL = 'VisionFaceLocations/1'
MODEL = 'opencv-yunet-2023mar+face-location-v1'


class FaceLocationError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def finite(value, low, high):
    return type(value) in (int, float) and math.isfinite(value) and low <= value <= high


class FaceLocations:
    protocol = PROTOCOL
    model = MODEL
    action = 'LocateFaces'
    max_edge = 640

    def __init__(self, config, detect, node_version):
        self.config = config
        self.detect = detect
        self.node_version = node_version
        self.lock = asyncio.Lock()
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix='vision-face-location')
        self.closed = False

    def _infer(self, encoded):
        # 在解码前检查真实图片头尺寸；正文上限和像素上限分别生效，不能靠事后缩图保护内存。
        try:
            raw = base64.b64decode(encoded, validate=True)
            with Image.open(BytesIO(raw)) as header:
                if header.format not in ('JPEG', 'PNG') or not 16 <= min(header.size) or max(header.size) > self.max_edge:
                    raise ValueError()
            image = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
            if image is None or max(image.shape[:2]) > self.max_edge:
                raise ValueError()
        except (ValueError, OSError, Image.DecompressionBombError):
            raise FaceLocationError(400, f'定位帧须为长边不超过{self.max_edge}像素的有效图片') from None
        return self.locations(image)

    def locations(self, image):
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        usable = float(gray.std()) > 2 and cv2.Laplacian(gray, cv2.CV_32F).var() > 3
        faces = self.detect(image) if usable else []
        clean = []
        if not isinstance(faces, list) or len(faces) > 30:
            raise FaceLocationError(502, '人脸定位回执无效')
        for face in faces:
            box = face.get('box') if isinstance(face, dict) else None
            if (not isinstance(box, dict) or set(box) != {'x', 'y', 'w', 'h'}
                    or not all(finite(box[k], 0, 1) for k in box)
                    or box['w'] <= 0 or box['h'] <= 0 or box['x'] + box['w'] > 1.000001
                    or box['y'] + box['h'] > 1.000001 or not finite(face.get('score'), .9, 1)):
                raise FaceLocationError(502, '人脸定位回执无效')
            # 严格重建白名单；即使检测器意外附加身份或裁剪，也不能到浏览器。
            clean.append({'box': dict(box), 'score': face['score']})
        return {'faces': clean, 'valid': bool(usable), 'quality': 'Usable' if usable else 'Unusable',
                'width': image.shape[1], 'height': image.shape[0]}

    async def locate(self, owner, body):
        if (not isinstance(body, dict) or set(body) != {'session', 'sequence', 'time', 'image'}
                or not isinstance(body.get('session'), str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', body['session'])
                or type(body.get('sequence')) != int or not 1 <= body['sequence'] <= 2147483647
                or not finite(body.get('time'), 0, 1e9) or not isinstance(body.get('image'), str)
                or not 1 <= len(body['image']) <= 1024 * 1024):
            raise FaceLocationError(400, '定位采样参数无效')
        if self.closed:
            raise FaceLocationError(503, '人脸定位正在关闭')
        # 不借用RF锁/线程池，也不排队保存旧相机帧；繁忙立即返回429。
        if self.lock.locked():
            raise FaceLocationError(429, '上一定位帧尚未结束，请稍后采集新帧')
        async with self.lock:
            if self.closed:
                raise FaceLocationError(503, '人脸定位正在关闭')
            started = time.monotonic()
            future = asyncio.get_running_loop().run_in_executor(self.pool, self._infer, body['image'])
            try:
                result = await asyncio.wait_for(asyncio.shield(future), 4)
            except (asyncio.CancelledError, asyncio.TimeoutError) as error:
                # 原生OpenCV不能由HTTP取消强制中断；排空本次线程后才能放锁，包括再次取消。
                while not future.done():
                    try:
                        await asyncio.shield(future)
                    except asyncio.CancelledError:
                        continue
                    except Exception:
                        break
                if future.done() and not future.cancelled():
                    future.exception()
                if isinstance(error, asyncio.CancelledError):
                    raise error
                raise FaceLocationError(504, '本次人脸定位超时') from None
            data = {'protocol': self.protocol, 'action': self.action, 'owner': str(owner),
                    'tenant': self.config['tenant'], 'session': body['session'], 'sequence': body['sequence'],
                    'time': body['time'], 'wallTimeMs': round(time.time() * 1000), 'frameId': secrets.token_hex(16),
                    'imageSha256': hashlib.sha256(body['image'].encode()).hexdigest(), 'model': self.model,
                    'nodeVersion': self.node_version, 'elapsedMs': round((time.monotonic() - started) * 1000), **result}
            raw = json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
            signature = base64.b64encode(hmac.new(self.config['signing_key'].encode(), (self.protocol+'\n'+raw).encode(), hashlib.sha256).digest()).decode()
            return {**data, 'observation': raw, 'signature': signature}

    async def close(self):
        self.closed = True
        async with self.lock:
            self.pool.shutdown(wait=False, cancel_futures=True)
