"""离线身份传输夹具；所有请求由 MockTransport 处理，不访问任何租户。"""
import asyncio
import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'edge'))

import httpx

from identity_pool import IdentityPool


def headers(user='fixture-a'):
    return {'Authorization': 'Bearer ' + user, 'osclient': 'iTdos', 'apiengine': '1'}


class PoolTests(unittest.IsolatedAsyncioTestCase):
    async def make_pool(self, handler):
        pool = IdentityPool('https://identity.example.test', 'iTdos', transport=httpx.MockTransport(handler))
        await pool.start()
        self.addAsyncCleanup(pool.aclose)
        return pool

    async def test_same_user_is_revalidated_and_response_not_cached(self):
        calls = []

        def handler(request):
            calls.append(request)
            return httpx.Response(200 if len(calls) == 1 else 401,
                                  json={'Code': 1 if len(calls) == 1 else 1001})

        pool = await self.make_pool(handler)
        self.assertEqual((await pool.request(headers=headers())).status_code, 200)
        self.assertEqual((await pool.request(headers=headers())).status_code, 401)
        self.assertEqual(len(calls), 2)

    async def test_parallel_users_keep_per_request_authorization_and_reject_cookies(self):
        entered = asyncio.Event()
        seen = []

        async def handler(request):
            seen.append((request.headers.get('authorization'), request.headers.get('cookie')))
            if len(seen) == 2:
                entered.set()
            await asyncio.wait_for(entered.wait(), 1)
            return httpx.Response(200, json={'Code': 1, 'fixtureActor': request.headers['authorization']},
                                  headers={'Set-Cookie': 'session=do-not-retain; Path=/; Secure'})

        pool = await self.make_pool(handler)
        a, b = await asyncio.gather(pool.request(headers=headers('fixture-a')), pool.request(headers=headers('fixture-b')))
        self.assertEqual(a.json()['fixtureActor'], 'Bearer fixture-a')
        self.assertEqual(b.json()['fixtureActor'], 'Bearer fixture-b')
        await pool.request(headers=headers('fixture-c'))
        self.assertEqual([x[0] for x in seen], ['Bearer fixture-a', 'Bearer fixture-b', 'Bearer fixture-c'])
        self.assertTrue(all(x[1] is None for x in seen))
        self.assertEqual(list(pool._client.cookies.jar), [])
        self.assertNotIn('authorization', pool._client.headers)
        self.assertNotIn('osclient', pool._client.headers)

    async def test_redirect_is_returned_without_following_and_url_is_fixed(self):
        calls = []

        def handler(request):
            calls.append((str(request.url), request.method, request.content))
            return httpx.Response(307, headers={'Location': 'https://different.example.test/private'})

        pool = await self.make_pool(handler)
        response = await pool.request(headers=headers())
        self.assertEqual(response.status_code, 307)
        self.assertEqual(calls, [('https://identity.example.test/apiengine/platform-current-user', 'POST', b'{}')])

    async def test_trusted_http_compose_and_api_base_path_are_preserved(self):
        for base, expected in (
            ('http://microi-api:1201', 'http://microi-api:1201/apiengine/platform-current-user'),
            ('http://127.0.0.1:61501/v2/', 'http://127.0.0.1:61501/v2/apiengine/platform-current-user'),
            ('https://identity.example.test/v2', 'https://identity.example.test/v2/apiengine/platform-current-user'),
        ):
            with self.subTest(base=base):
                seen = []
                pool = IdentityPool(base, 'iTdos', transport=httpx.MockTransport(
                    lambda request: seen.append(str(request.url)) or httpx.Response(200)))
                try:
                    await pool.start()
                    await pool.request(headers=headers())
                    self.assertEqual(seen, [expected])
                finally:
                    await pool.aclose()

    async def test_wrong_tenant_or_extra_headers_fail_before_transport(self):
        calls = []
        pool = await self.make_pool(lambda request: calls.append(request) or httpx.Response(200))
        invalid = [dict(headers(), osclient='other'), dict(headers(), Cookie='session=bad'),
                   dict(headers(), Host='other.example.test'), dict(headers(), authorization='Bearer duplicate'),
                   dict(headers(), Authorization='Bearer '), dict(headers(), apiengine='2')]
        for supplied in invalid:
            with self.subTest(fields=sorted(supplied)):
                with self.assertRaises(ValueError):
                    await pool.request(headers=supplied)
        self.assertEqual(calls, [])

    async def test_input_headers_are_snapshotted_before_await(self):
        entered, release = asyncio.Event(), asyncio.Event()
        supplied = headers('fixture-a')

        async def handler(request):
            entered.set()
            await release.wait()
            return httpx.Response(200, json={'authorizationFixture': request.headers['authorization']})

        pool = await self.make_pool(handler)
        request = asyncio.create_task(pool.request(headers=supplied))
        await entered.wait()
        supplied['Authorization'] = 'Bearer fixture-b'
        release.set()
        self.assertEqual((await request).json()['authorizationFixture'], 'Bearer fixture-a')

    async def test_cancel_does_not_poison_reuse_or_replay_request(self):
        entered = asyncio.Event()
        count = 0

        async def handler(request):
            nonlocal count
            count += 1
            if count == 1:
                entered.set()
                await asyncio.Event().wait()
            return httpx.Response(200, json={'Code': 1})

        pool = await self.make_pool(handler)
        pending = asyncio.create_task(pool.request(headers=headers()))
        await entered.wait()
        pending.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await pending
        self.assertEqual((await pool.request(headers=headers('fixture-b'))).status_code, 200)
        self.assertEqual(count, 2)

    async def test_lifespan_start_reuses_client_and_close_prevents_new_requests(self):
        pool = await self.make_pool(lambda request: httpx.Response(200))
        client = pool._client
        await pool.start()
        self.assertIs(pool._client, client)
        await pool.aclose()
        await pool.aclose()
        self.assertTrue(client.is_closed)
        with self.assertRaises(RuntimeError):
            await pool.request(headers=headers())
        with self.assertRaises(RuntimeError):
            await pool.start()

    async def test_renewed_token_header_stays_only_on_its_response(self):
        calls = 0

        def handler(request):
            nonlocal calls
            calls += 1
            return httpx.Response(200, json={'Code': 1}, headers={'authorization': 'Bearer fixture-renewed'} if calls == 1 else {})

        pool = await self.make_pool(handler)
        first = await pool.request(headers=headers('fixture-a'))
        second = await pool.request(headers=headers('fixture-b'))
        self.assertEqual(first.headers['authorization'], 'Bearer fixture-renewed')
        self.assertNotIn('authorization', second.headers)
        self.assertNotIn('authorization', pool._client.headers)


class OriginTests(unittest.TestCase):
    def test_untrusted_origin_forms_rejected_before_client_creation(self):
        for origin in ('ftp://identity.example.test', 'https://u:p@identity.example.test',
                       'https://identity.example.test?x=1',
                       'https://identity.example.test#x', 'https://identity.example.test:99999',
                       'https://identity.example.test\\other', 'https://identity.example.test%2fother',
                       'https://identity.example.test\n'):
            with self.subTest(origin=origin):
                with self.assertRaises(ValueError):
                    IdentityPool(origin, 'iTdos')


if __name__ == '__main__':
    unittest.main()
