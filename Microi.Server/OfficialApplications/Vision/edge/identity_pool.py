"""候选草案：只复用固定官方身份端点的连接，不缓存身份、授权或业务结果。

启动/关闭只能由同一事件循环的 lifespan 持有者调用。
调用方仍须逐请求检查 DiyToken、租户、HTTP 状态、Code/Id 和刷新 Token。
"""
import asyncio
import http.cookiejar
from collections.abc import Mapping
from urllib.parse import urlsplit

import httpx


class RejectAllCookies(http.cookiejar.DefaultCookiePolicy):
    """共享传输不共享 Cookie；平台身份继续仅来自本次 Authorization。"""

    def set_ok(self, cookie, request):
        return False

    def return_ok(self, cookie, request):
        return False

    def domain_return_ok(self, domain, request):
        return False

    def path_return_ok(self, path, request):
        return False


def _identity_url(api_base):
    # 地址只在启动时从节点可信配置固定；请求不能提交地址、路径或重定向目标。
    if not isinstance(api_base, str) or not 1 <= len(api_base) <= 2048:
        raise ValueError('IdentityApiOriginRejected')
    if any(ord(c) < 33 or ord(c) > 126 for c in api_base):
        raise ValueError('IdentityApiOriginRejected')
    try:
        origin = urlsplit(api_base)
        valid_port = origin.port is None or 1 <= origin.port <= 65535
    except ValueError:
        raise ValueError('IdentityApiOriginRejected') from None
    if (origin.scheme not in ('http', 'https') or not origin.hostname or not valid_port
            or origin.username is not None or origin.password is not None
            or origin.query or origin.fragment
            or '?' in api_base or '#' in api_base or '\\' in api_base
            or '%' in origin.netloc):
        raise ValueError('IdentityApiOriginRejected')
    return origin.scheme + '://' + origin.netloc + origin.path.rstrip('/') + '/apiengine/platform-current-user'


class IdentityPool:
    """同一节点 lifespan 的有限 HTTP 连接池；没有身份缓存或默认认证头。"""

    def __init__(self, api_base, tenant, *, transport=None):
        self._url = _identity_url(api_base)
        if not isinstance(tenant, str) or not 1 <= len(tenant) <= 100:
            raise ValueError('IdentityTenantRejected')
        if any(ord(c) < 33 or ord(c) > 126 for c in tenant):
            raise ValueError('IdentityTenantRejected')
        self._tenant = tenant
        self._transport = transport  # 只供本地单元夹具注入；不来自 HTTP 输入或配置字段。
        self._client = None
        self._loop = None
        self._closed = False

    async def start(self):
        if self._closed:
            raise RuntimeError('IdentityPoolClosed')
        loop = asyncio.get_running_loop()
        if self._client is not None:
            if self._loop is not loop:
                raise RuntimeError('IdentityPoolWrongLoop')
            return
        # 创建阶段没有 await；同事件循环并发 start 不会生成第二个客户端。
        jar = http.cookiejar.CookieJar(policy=RejectAllCookies())
        client = httpx.AsyncClient(
            timeout=10.0,
            limits=httpx.Limits(max_keepalive_connections=4, max_connections=8),
            trust_env=False,
            follow_redirects=False,
            cookies=jar,
            transport=self._transport,
        )
        if client.cookies.jar is not jar:
            await client.aclose()
            raise RuntimeError('IdentityCookiePolicyNotPreserved')
        self._client, self._loop = client, loop

    async def request(self, *, headers):
        client = self._client
        if self._closed or client is None:
            raise RuntimeError('IdentityPoolUnavailable')
        if self._loop is not asyncio.get_running_loop():
            raise RuntimeError('IdentityPoolWrongLoop')
        if not isinstance(headers, Mapping):
            raise ValueError('IdentityHeadersRejected')
        # 每次复制并白名单校验，防止并发调用修改共同字典或通过 Cookie/Host 改变身份和目标。
        actual = {}
        for key, value in headers.items():
            if not isinstance(key, str) or not isinstance(value, str):
                raise ValueError('IdentityHeadersRejected')
            name = key.lower()
            if name not in ('authorization', 'osclient', 'apiengine') or name in actual:
                raise ValueError('IdentityHeadersRejected')
            if not value or any(ord(c) < 32 or ord(c) > 126 for c in value):
                raise ValueError('IdentityHeadersRejected')
            actual[name] = value
        if (set(actual) != {'authorization', 'osclient', 'apiengine'}
                or actual['osclient'].lower() != self._tenant.lower()
                or actual['apiengine'] != '1'
                or not actual['authorization'].lower().startswith('bearer ')
                or not actual['authorization'][7:].strip()
                or len(actual['authorization']) > 16384):
            raise ValueError('IdentityHeadersRejected')
        # 不重试、不存结果；401/重定向/网络异常均交给原 identity 边界严格处理。
        return await client.post(self._url, headers=actual, json={})

    async def aclose(self):
        if self._loop is not None and self._loop is not asyncio.get_running_loop():
            raise RuntimeError('IdentityPoolWrongLoop')
        # 先拒绝新请求再关闭连接；宿主须先排空业务 worker，不声称此处能终止原生推理。
        self._closed = True
        client, self._client = self._client, None
        if client is not None:
            await client.aclose()

