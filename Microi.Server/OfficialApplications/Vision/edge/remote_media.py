"""可信 MinIO 对象的有界只读 Range IO；不接受浏览器 URL、不持久化原片。"""
import base64
from collections import OrderedDict
from dataclasses import dataclass
import hashlib
import hmac
import http.client
import io
import ipaddress
import json
import math
import re
import socket
import ssl
import threading
import time
from urllib.parse import urlsplit, unquote


class MediaReadError(ValueError):
    """只返回固定错误码，避免把存储地址、响应或凭据写入日志。"""


def require(value, code):
    if not value:
        raise MediaReadError(code)


def canonical_origin(value):
    require(isinstance(value, str) and len(value) <= 300, 'InvalidOrigin')
    try:
        parsed = urlsplit(value)
        port = parsed.port or 443
    except ValueError:
        raise MediaReadError('InvalidOrigin') from None
    require(parsed.scheme == 'https' and parsed.hostname and not parsed.username
            and not parsed.password and parsed.path in ('', '/') and not parsed.query
            and not parsed.fragment and not any(c.isspace() for c in value), 'InvalidOrigin')
    host = parsed.hostname.lower()
    require(re.fullmatch(r'[a-z0-9.-]{1,253}', host) and '..' not in host, 'InvalidOrigin')
    return 'https://' + host + (':' + str(port) if port != 443 else '')


@dataclass(frozen=True)
class TrustedObject:
    tenant: str
    owner: str
    asset_id: str
    origin: str
    path: str
    size: int
    sha256: str
    block_bytes: int
    block_hashes: tuple
    duration: float
    expires_at: float
    object_id: str = ''
    binding: tuple = ()
    review_policy: tuple = ()
    capture_policy: tuple = ()
    identity_policy: tuple = ()


def verify_grant(raw, signature, *, tenant, owner, key, origin=None, storage_binding=None, now=None):
    """平台须先按对象登记表和当前权限生成此专用签名；HTTP 自报同名字段无效。"""
    now = time.time() if now is None else now
    require(isinstance(key, str) and len(key) >= 32, 'SigningKeyUnavailable')
    require(isinstance(raw, str) and len(raw.encode()) <= 512 * 1024, 'GrantTooLarge')
    expected = base64.b64encode(hmac.new(key.encode(), b'VisionRemoteObject/1\n' + raw.encode(), hashlib.sha256).digest()).decode()
    require(isinstance(signature, str) and hmac.compare_digest(signature, expected), 'InvalidGrantSignature')
    try:
        value = json.loads(raw)
        require(isinstance(value, dict), 'InvalidGrant')
        require(value.get('schema') == 'VisionRemoteObject/1', 'InvalidGrantSchema')
        require(value.get('tenant', '').lower() == tenant.lower() and value.get('owner') == owner, 'GrantOwnerMismatch')
        # 外部固定值仅用于兼容校验；缺失时只能在专用域HMAC通过后读取签发值，不能信浏览器自报。
        storage_binding = value.get('storageBindingHash') if storage_binding is None else storage_binding
        require(isinstance(storage_binding, str), 'StorageBindingMismatch')
        require(value.get('storageBindingHash') == storage_binding and re.fullmatch(r'[a-f0-9]{64}', storage_binding), 'StorageBindingMismatch')
        expires = value['expiresAt']
        require(type(expires) in (int, float) and now < expires <= now + 120, 'GrantExpired')
        asset = value['assetId']
        require(isinstance(asset, str) and re.fullmatch(r'[a-f0-9]{32}', asset), 'InvalidAssetId')
        object_id = value['objectId']
        require(isinstance(object_id, str) and re.fullmatch(r'[A-Za-z0-9_-]{16,128}', object_id), 'InvalidObjectId')
        obj = value['object']
        require(isinstance(obj, dict), 'InvalidObject')
        fixed_origin = canonical_origin(obj['origin'] if origin is None else origin)
        require(canonical_origin(obj['origin']) == fixed_origin, 'ObjectOriginMismatch')
        path = obj['path']
        require(isinstance(path, str) and len(path) <= 1500 and path.startswith('/') and not path.startswith('//'), 'InvalidObjectPath')
        # 严格规范化避免编码斜线、点段、URL参数和前后端解析不一致。
        require(not any(c in path for c in ('?', '#', '\\', '\r', '\n')) and unquote(path) == path
                and all(part not in ('', '.', '..') for part in path[1:].split('/'))
                and re.fullmatch(r'/[A-Za-z0-9_./-]+', path), 'InvalidObjectPath')
        size, block = obj['size'], obj['blockBytes']
        require(type(size) is int and 0 < size <= 2 * 1024**3, 'InvalidObjectSize')
        require(type(block) is int and block in (1024 * 1024, 16 * 1024 * 1024), 'InvalidBlockSize')
        digest, hashes = obj['sha256'], obj['blockHashes']
        require(isinstance(digest, str) and re.fullmatch(r'[a-f0-9]{64}', digest), 'InvalidObjectDigest')
        require(isinstance(hashes, list) and len(hashes) == math.ceil(size / block)
                and all(isinstance(h, str) and re.fullmatch(r'[a-f0-9]{64}', h) for h in hashes), 'InvalidBlockDigests')
        duration = obj['duration']
        require(type(duration) in (int, float) and math.isfinite(duration) and 0 < duration <= 86400, 'InvalidDuration')
        # 首版只接平台已探测为零起点的规范化H264 MP4，不猜其它编辑列表/非零PTS语义。
        require(type(obj.get('timelineStartSeconds')) in (int, float) and obj['timelineStartSeconds'] == 0, 'UnsupportedTimelineOrigin')
        binding=value.get('binding')
        require(isinstance(binding,dict) and set(binding)=={'assetId','objectId','sourceSha256','session','generation','sequenceStart','rulesSha256','model'}, 'InvalidGrantBinding')
        require(binding['assetId']==asset and binding['objectId']==object_id and binding['sourceSha256']==digest
                and isinstance(binding['session'],str) and re.fullmatch(r'[A-Za-z0-9_-]{1,80}',binding['session'])
                and type(binding['generation']) is int and 1<=binding['generation']<=2**31-1
                and type(binding['sequenceStart']) is int and 1<=binding['sequenceStart']<=2**31-9
                and isinstance(binding['rulesSha256'],str) and re.fullmatch(r'[a-f0-9]{64}',binding['rulesSha256'])
                and isinstance(binding['model'],str) and re.fullmatch(r'[A-Za-z0-9_.:+@/-]{1,180}',binding['model']), 'InvalidGrantBinding')
        policy=value.get('reviewPolicy',{'enabled':False,'helmet':False,'phoneUse':False,'photographing':False})
        require(isinstance(policy,dict) and set(policy)=={'enabled','helmet','phoneUse','photographing'}
                and all(type(v) is bool for v in policy.values()),'InvalidReviewPolicy')
        private_policies=[]
        for name in ('capturePolicy','identityPolicy'):
            private_policy=value.get(name,{'enabled':False})
            require(isinstance(private_policy,dict) and set(private_policy)=={'enabled'}
                    and type(private_policy['enabled']) is bool,'InvalidPrivatePolicy')
            private_policies.append(tuple(sorted(private_policy.items())))
        return TrustedObject(tenant.lower(), owner, asset, fixed_origin, path, size, digest,
                             block, tuple(hashes), float(duration), float(expires), object_id, tuple(sorted(binding.items())),tuple(sorted(policy.items())),*private_policies)
    except (KeyError, TypeError, AttributeError, json.JSONDecodeError):
        raise MediaReadError('InvalidGrant') from None


def verify_display_grant(raw, signature, *, tenant, owner, key, binding, now=None):
    """独立只读显示授权，不能用旧Timeline签名或浏览器自报URL替换来源。"""
    now = time.time() if now is None else now
    require(isinstance(key, str) and len(key) >= 32, 'SigningKeyUnavailable')
    require(isinstance(raw, str) and 0 < len(raw.encode()) <= 512 * 1024, 'GrantTooLarge')
    expected = base64.b64encode(hmac.new(key.encode(), b'VisionFileDisplayGrant/1\n' + raw.encode(), hashlib.sha256).digest()).decode()
    require(isinstance(signature, str) and hmac.compare_digest(expected, signature), 'InvalidDisplayGrantSignature')
    try:
        value = json.loads(raw)
        require(isinstance(value, dict) and set(value) == {'schema', 'tenant', 'owner', 'assetId', 'objectId',
                'storageBindingHash', 'expiresAt', 'binding', 'object'}, 'InvalidDisplayGrant')
        require(value['schema'] == 'VisionFileDisplayGrant/1', 'InvalidDisplayGrantSchema')
        require(value['tenant'] == tenant.lower() and value['owner'] == owner, 'GrantOwnerMismatch')
        require(isinstance(value['binding'], dict) and value['binding'] == binding, 'DisplayGrantBindingMismatch')
        require(isinstance(binding, dict) and set(binding) == {'assetId', 'objectId', 'sourceSha256', 'sourceRole',
                'session', 'displaySession', 'displayGeneration', 'sequence', 'requestedTime', 'requestId',
                'pipeline', 'pipelineHash', 'modelSha256'}, 'InvalidDisplayBinding')
        require(binding['sourceRole'] == 'RegisteredPlaybackNativeFrame', 'InvalidDisplaySourceRole')
        require(isinstance(value['assetId'], str) and re.fullmatch(r'[a-f0-9]{32}', value['assetId'])
                and value['assetId'] == binding['assetId'], 'InvalidAssetId')
        require(isinstance(value['objectId'], str) and re.fullmatch(r'[A-Za-z0-9_-]{16,128}', value['objectId'])
                and value['objectId'] == binding['objectId'], 'InvalidObjectId')
        require(isinstance(value['storageBindingHash'], str)
                and re.fullmatch(r'[a-f0-9]{64}', value['storageBindingHash']), 'StorageBindingMismatch')
        require(type(value['expiresAt']) in (int, float) and now < value['expiresAt'] <= now + 120, 'GrantExpired')
        for name in ('session', 'displaySession', 'requestId'):
            require(isinstance(binding[name], str) and re.fullmatch(r'[A-Za-z0-9_-]{1,80}', binding[name]), 'InvalidDisplayBinding')
        for name in ('displayGeneration', 'sequence'):
            require(type(binding[name]) is int and 1 <= binding[name] <= 2**31 - 1, 'InvalidDisplayBinding')
        for name in ('sourceSha256', 'pipelineHash', 'modelSha256'):
            require(isinstance(binding[name], str) and re.fullmatch(r'[a-f0-9]{64}', binding[name]), 'InvalidDisplayBinding')
        require(isinstance(binding['pipeline'], str) and re.fullmatch(r'[A-Za-z0-9_-]{1,100}', binding['pipeline']), 'InvalidDisplayBinding')
        obj = value['object']
        require(isinstance(obj, dict) and set(obj) == {'origin', 'path', 'size', 'sha256', 'blockBytes',
                'blockHashes', 'duration', 'timelineStartSeconds'}, 'InvalidObject')
        origin = canonical_origin(obj['origin'])
        path = obj['path']
        require(isinstance(path, str) and len(path) <= 1500 and re.fullmatch(r'/[A-Za-z0-9_./-]+', path)
                and all(part not in ('', '.', '..') for part in path[1:].split('/')), 'InvalidObjectPath')
        size, block, digest, hashes = obj['size'], obj['blockBytes'], obj['sha256'], obj['blockHashes']
        require(type(size) is int and 0 < size <= 2 * 1024**3, 'InvalidObjectSize')
        require(type(block) is int and block in (1024 * 1024, 16 * 1024 * 1024), 'InvalidBlockSize')
        require(isinstance(digest, str) and re.fullmatch(r'[a-f0-9]{64}', digest)
                and digest == binding['sourceSha256'], 'InvalidObjectDigest')
        require(isinstance(hashes, list) and len(hashes) == math.ceil(size / block)
                and all(isinstance(h, str) and re.fullmatch(r'[a-f0-9]{64}', h) for h in hashes), 'InvalidBlockDigests')
        duration = obj['duration']
        require(type(duration) in (int, float) and math.isfinite(duration) and 0 < duration <= 86400, 'InvalidDuration')
        require(type(binding['requestedTime']) in (int, float) and math.isfinite(binding['requestedTime'])
                and 0 <= binding['requestedTime'] < duration, 'InvalidFrameTime')
        require(type(obj['timelineStartSeconds']) in (int, float) and obj['timelineStartSeconds'] == 0, 'UnsupportedTimelineOrigin')
        # 不含review/capture/identity策略；显示worker没有相关业务副作用入口。
        return TrustedObject(tenant.lower(), owner, value['assetId'], origin, path, size, digest, block,
                tuple(hashes), float(duration), float(value['expiresAt']), value['objectId'], tuple(sorted(binding.items())))
    except (KeyError, TypeError, AttributeError, json.JSONDecodeError):
        raise MediaReadError('InvalidDisplayGrant') from None


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, host, port, address, timeout):
        super().__init__(host, port, timeout=timeout, context=ssl.create_default_context())
        self._address = address

    def connect(self):
        # TLS 仍核原始主机证书；仅 TCP 连接已校验的固定 IP，避免二次 DNS 重绑定。
        sock = socket.create_connection((self._address, self.port), self.timeout)
        try:
            self.sock = self._context.wrap_socket(sock, server_hostname=self.host)
        except BaseException:
            sock.close()
            raise


class HttpsRangeTransport:
    def __init__(self, obj, *, resolver=socket.getaddrinfo, connection=_PinnedHTTPSConnection):
        self.obj, self.connection = obj, connection
        parsed = urlsplit(obj.origin)
        self.host, self.port = parsed.hostname, parsed.port or 443
        try:
            addresses = {row[4][0] for row in resolver(self.host, self.port, type=socket.SOCK_STREAM)}
            parsed = [ipaddress.ip_address(a) for a in addresses]
            require(parsed and all(a.is_global and not a.is_multicast and not a.is_reserved
                                   and not a.is_unspecified and not a.is_loopback and not a.is_link_local
                                   for a in parsed), 'UnsafeObjectAddress')
        except (ValueError, OSError):
            raise MediaReadError('ObjectAddressUnavailable') from None
        self.address = sorted(addresses)[0]

    def fetch(self, start, end):
        connection = self.connection(self.host, self.port, self.address, 10)
        timer = None
        try:
            connection.connect()
            connected = connection.sock
            # socket timeout仅约束单次read；绝对截止看门狗避免慢速滴流无限占住作业。
            def abort_read():
                try: connected.shutdown(socket.SHUT_RDWR)
                except (OSError,AttributeError): pass
            timer = threading.Timer(10, abort_read)
            timer.daemon = True
            timer.start()
            connection.request('GET', self.obj.path, headers={'Range': f'bytes={start}-{end}', 'Accept-Encoding': 'identity'})
            response = connection.getresponse()
            # 不自动跳转、不接受200全片降级、不读取错误正文。
            require(response.status == 206, 'ObjectRangeRejected')
            expected = end - start + 1
            require(response.getheader('Content-Range') == f'bytes {start}-{end}/{self.obj.size}', 'ObjectRangeMismatch')
            require(response.getheader('Content-Length') == str(expected), 'ObjectLengthMismatch')
            require(response.getheader('Content-Encoding', 'identity') == 'identity', 'ObjectEncodingRejected')
            value = response.read(expected + 1)
            require(len(value) == expected, 'ObjectBodyMismatch')
            return value
        except MediaReadError:
            raise
        except (OSError, http.client.HTTPException):
            raise MediaReadError('ObjectReadUnavailable') from None
        finally:
            if timer: timer.cancel()
            connection.close()


class RangeReader(io.RawIOBase):
    """仅当前作业内存缓存，32MiB LRU；整个解码读取预算64MiB且最长90秒。"""
    def __init__(self, obj, transport, *, cache_bytes=32 * 1024**2,
                 total_bytes=64 * 1024**2, timeout=90, clock=time.time, cancelled=lambda: False):
        super().__init__()
        require(0 < cache_bytes <= 32 * 1024**2 and 0 < total_bytes <= 64 * 1024**2, 'InvalidReadBudget')
        self.obj, self.transport, self.clock, self.cancelled = obj, transport, clock, cancelled
        self.limit, self.total_limit = cache_bytes, total_bytes
        self.deadline = min(clock() + timeout, obj.expires_at)
        self.position = self.downloaded_bytes = 0
        self._cache = OrderedDict()

    def _check(self):
        require(not self.closed, 'ReaderClosed')
        require(not self.cancelled(), 'ReaderCancelled')
        require(self.clock() < self.deadline, 'ReadDeadlineExceeded')

    def readable(self): return True
    def seekable(self): return True
    def writable(self): return False
    def tell(self): return self.position

    def seek(self, offset, whence=io.SEEK_SET):
        self._check()
        require(type(offset) is int and whence in (io.SEEK_SET, io.SEEK_CUR, io.SEEK_END), 'InvalidSeek')
        target = offset + (0 if whence == io.SEEK_SET else self.position if whence == io.SEEK_CUR else self.obj.size)
        require(0 <= target <= self.obj.size, 'SeekOutsideObject')
        self.position = target
        return target

    def _block(self, number):
        self._check()
        if number in self._cache:
            self._cache.move_to_end(number)
            return self._cache[number]
        start = number * self.obj.block_bytes
        end = min(self.obj.size, start + self.obj.block_bytes) - 1
        require(self.downloaded_bytes + end - start + 1 <= self.total_limit, 'ReadBudgetExceeded')
        data = self.transport.fetch(start, end)
        self.downloaded_bytes += len(data)
        self._check()
        require(len(data) == end - start + 1 and hashlib.sha256(data).hexdigest() == self.obj.block_hashes[number], 'ObjectBlockDigestMismatch')
        while self._cache and sum(map(len, self._cache.values())) + len(data) > self.limit:
            self._cache.popitem(last=False)
        if len(data) <= self.limit:
            self._cache[number] = data
        return data

    def read(self, size=-1):
        self._check()
        if size is None or size == -1:
            size = self.obj.size - self.position
        require(type(size) is int and 0 <= size <= 4 * 1024**2, 'ReadRequestTooLarge')
        end = min(self.obj.size, self.position + size)
        result = bytearray()
        while self.position < end:
            number, offset = divmod(self.position, self.obj.block_bytes)
            block = self._block(number)
            take = min(len(block) - offset, end - self.position)
            result.extend(block[offset:offset + take])
            self.position += take
        return bytes(result)

    def readinto(self, buffer):
        value = self.read(len(buffer))
        buffer[:len(value)] = value
        return len(value)

    def close(self):
        self._cache.clear()
        super().close()

    @property
    def cached_bytes(self): return sum(map(len, self._cache.values()))
