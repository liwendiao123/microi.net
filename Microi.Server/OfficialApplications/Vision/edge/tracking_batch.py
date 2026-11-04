"""有界当前帧批处理：身份只由路由取得一次，逐帧复用原服务和原签名。"""
import asyncio
import base64
import hashlib
import re
from io import BytesIO

from PIL import Image

from face_locations import FaceLocationError, finite
from tracking_service import FRAME_GAP_SECONDS, MAX_PIXELS, PROTOCOL as FRAME_PROTOCOL

PROTOCOL = 'VisionTrackingBatch/1'
MAX_FRAMES = 5
MAX_FRAME_ENCODED_BYTES = 1024 * 1024
MAX_BATCH_ENCODED_BYTES = 5 * 1024 * 1024
DEADLINE_SECONDS = 6.0


def _identifier(value):
    return isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9_-]{1,80}', value) is not None


class TrackingBatch:
    """single和submit共享即时准入，避免批内插入另一HTTP请求的原帧。"""

    def __init__(self, service):
        if not callable(getattr(service, 'locate', None)) or not callable(getattr(service, '_drop', None)):
            raise ValueError('批处理必须复用完整跟踪服务')
        self.service = service
        self.admission = asyncio.Lock()

    def _drop(self, owner, body):
        # 只在持wrapper锁、原locate已完成或已排空native后清本人的会话。
        # 繁忙429在取得锁之前返回，绝不能因此清除正在计算的另一请求。
        if isinstance(owner, str) and 1 <= len(owner) <= 256 and isinstance(body, dict) and _identifier(body.get('session')):
            self.service._drop((owner, body['session']))

    @staticmethod
    def _snapshot(owner, body):
        if (not isinstance(owner, str) or not 1 <= len(owner) <= 256
                or not isinstance(body, dict) or set(body) != {'session', 'source', 'generation', 'discontinuity', 'frames'}
                or not _identifier(body.get('session')) or not _identifier(body.get('source'))
                or type(body.get('generation')) is not int or not 1 <= body['generation'] <= 2147483647
                or type(body.get('discontinuity')) is not bool
                or not isinstance(body.get('frames'), list) or not 1 <= len(body['frames']) <= MAX_FRAMES):
            raise FaceLocationError(400, '跟踪批次参数无效')
        frozen = {key: body[key] for key in ('session', 'source', 'generation', 'discontinuity')}
        frozen['frames'] = []
        total = 0
        previous = None
        for frame in body['frames']:
            if (not isinstance(frame, dict) or set(frame) != {'sequence', 'time', 'image'}
                    or type(frame.get('sequence')) is not int or not 1 <= frame['sequence'] <= 2147483647
                    or not finite(frame.get('time'), 0, 1e9) or not isinstance(frame.get('image'), str)
                    or not 1 <= len(frame['image']) <= MAX_FRAME_ENCODED_BYTES):
                raise FaceLocationError(400, '跟踪批次原帧无效')
            if previous and (frame['sequence'] != previous['sequence'] + 1 or frame['time'] <= previous['time']
                             or frame['time'] - previous['time'] > FRAME_GAP_SECONDS):
                raise FaceLocationError(400, '跟踪批次原帧不连续')
            total += len(frame['image'])
            if total > MAX_BATCH_ENCODED_BYTES:
                raise FaceLocationError(413, '跟踪批次图片超过5MiB')
            # 先验证所有图片头，不能在第五张发现越界时前四张已推进跟踪状态。
            try:
                raw = base64.b64decode(frame['image'], validate=True)
                with Image.open(BytesIO(raw)) as header:
                    if (header.format not in ('JPEG', 'PNG') or min(header.size) < 16
                            or max(header.size) > 1280 or header.width * header.height > MAX_PIXELS):
                        raise ValueError()
            except (ValueError, OSError, Image.DecompressionBombError):
                raise FaceLocationError(400, '跟踪批次须为尺寸有效的JPEG或PNG原帧') from None
            previous = dict(frame)
            frozen['frames'].append(previous)
        return frozen

    @staticmethod
    def _check_frame(owner, expected, result):
        if (not isinstance(result, dict) or result.get('protocol') != FRAME_PROTOCOL or result.get('displayOnly') is not True
                or result.get('owner') != owner
                or type(result.get('generation')) is not int or type(result.get('sequence')) is not int
                or not finite(result.get('time'), 0, 1e9)
                or any(result.get(key) != expected[key] for key in ('session', 'source', 'generation', 'sequence', 'time'))
                or result.get('imageSha256') != hashlib.sha256(expected['image'].encode()).hexdigest()
                or not isinstance(result.get('observation'), str) or not result['observation']
                or not isinstance(result.get('signature'), str) or not result['signature']):
            raise FaceLocationError(502, '批次原帧回执不匹配')

    async def single(self, owner, body):
        if self.admission.locked():
            raise FaceLocationError(429, '上一跟踪请求尚未结束，请采集新帧重试')
        async with self.admission:
            # 单帧也冻结scope，防调用者在await期间修改session而使异常清错会话。
            frozen = dict(body) if isinstance(body, dict) else body
            try:
                result = await self.service.locate(owner, frozen)
                if getattr(self.service, 'closed', False) is True:
                    raise FaceLocationError(503, '跟踪服务正在关闭')
                return result
            except BaseException:
                self._drop(owner, frozen)
                raise

    async def submit(self, owner, body):
        if self.admission.locked():
            raise FaceLocationError(429, '上一跟踪请求尚未结束，请采集新批次重试')
        async with self.admission:
            # 先冻结可清理的scope；校验失败也不允许读取之后被调用者改写的session。
            scope = {'session': body.get('session')} if isinstance(body, dict) else None
            try:
                deadline = asyncio.get_running_loop().time() + DEADLINE_SECONDS
                frozen = self._snapshot(owner, body)
                scope = frozen
                if frozen['discontinuity']:
                    self._drop(owner, frozen)
                results = []
                # 6秒只限制继续计算和回包；原生线程不能强杀，取消沿原locate排空后才放准入锁。
                async with asyncio.timeout_at(deadline):
                    for frame in frozen['frames']:
                        expected = {key: frozen[key] for key in ('session', 'source', 'generation')}
                        expected.update(frame)
                        result = await self.service.locate(owner, expected)
                        # 最后一帧native排空时也可能已经close；不能用迟到的完整批次恢复已销毁scope。
                        if getattr(self.service, 'closed', False) is True:
                            raise FaceLocationError(503, '跟踪服务正在关闭')
                        self._check_frame(owner, expected, result)
                        results.append(result)
                return {'protocol': PROTOCOL, 'displayOnly': True,
                        **{key: frozen[key] for key in ('session', 'source', 'generation')}, 'frames': results}
            except TimeoutError:
                self._drop(owner, scope)
                raise FaceLocationError(504, '本次跟踪批处理超时') from None
            except BaseException:
                self._drop(owner, scope)
                raise
