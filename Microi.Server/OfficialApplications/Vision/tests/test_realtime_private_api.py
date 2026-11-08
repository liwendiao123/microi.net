"""私有实时协议边界；身份提供器用夹具，不冒充真实租户权限验收。"""
import json
import time
import unittest
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'edge'))
from unittest.mock import patch
import httpx
import server
from realtime_frames import RealtimeFrames


class PrivateApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.owner='fixture-owner'
        async def identity(request):return self.owner
        self.service=RealtimeFrames({'tenant':'iTdos','signing_key':'k'*64},None,None)
        self.addAsyncCleanup(self.service.close)
        self.patches=[patch.object(server,'identity',identity),patch.object(server,'REALTIME_FRAMES',self.service),
                      patch.dict(server.CONFIG,{'tenant':'iTdos','signing_key':'k'*64})]
        for p in self.patches:p.start();self.addCleanup(p.stop)
        self.client=httpx.AsyncClient(transport=httpx.ASGITransport(app=server.app),base_url='http://fixture')
        self.addAsyncCleanup(self.client.aclose)

    async def test_private_lease_has_separate_signature_and_renew_rechecks_current_owner(self):
        r=await self.client.post('/realtime/private-open',json={'sourceKind':'Gateway','identity':True,'consent':True})
        self.assertEqual(r.status_code,200);value=r.json();self.assertEqual(r.headers['cache-control'],'no-store')
        grant=self.service.grant(value['grant'],value['signature']);self.assertEqual(grant['owner'],self.owner)
        self.assertTrue(grant['identity']);self.assertLessEqual(grant['expiresAtMs']-time.time()*1000,30000)
        self.assertNotIn('embedding',json.dumps(value))
        self.owner='foreign'
        r=await self.client.post('/realtime/private-renew',json={k:value[k] for k in ('grant','signature')})
        self.assertEqual(r.status_code,403)
        self.owner='fixture-owner'
        r=await self.client.post('/realtime/private-renew',json={k:value[k] for k in ('grant','signature')})
        self.assertEqual(r.status_code,200);self.assertEqual(r.json()['session'],value['session'])
        await self.service.close_session(grant)
        r=await self.client.post('/realtime/private-renew',json={k:value[k] for k in ('grant','signature')})
        self.assertEqual(r.status_code,403)

    async def test_private_scope_cannot_override_owner_model_or_consent(self):
        for body in ({'sourceKind':'Camera','identity':True,'consent':False},
                     {'sourceKind':'https://arbitrary','identity':False,'consent':False},
                     {'sourceKind':'File','identity':False,'consent':False,'owner':'foreign'},
                     {'sourceKind':'File','identity':False,'consent':False,'model':'arbitrary'}):
            r=await self.client.post('/realtime/private-open',json=body);self.assertEqual(r.status_code,400)

    async def test_actual_preflight_allows_fixed_realtime_headers_but_not_foreign_origin_or_headers(self):
        from fastapi import FastAPI
        application=FastAPI();server.configure_cors(application,['https://api.microi.net'])
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=application),base_url='http://fixture') as client:
            headers={'Origin':'https://api.microi.net','Access-Control-Request-Method':'POST',
                     'Access-Control-Request-Headers':'content-type,x-vision-frame,x-vision-grant,x-vision-signature'}
            r=await client.options('/realtime/frames',headers=headers)
            self.assertEqual(r.status_code,200);self.assertEqual(r.headers['access-control-allow-origin'],'https://api.microi.net')
            for update in ({'Origin':'https://foreign.invalid'},{'Access-Control-Request-Headers':'x-arbitrary-secret'}):
                r=await client.options('/realtime/frames',headers={**headers,**update});self.assertEqual(r.status_code,400)

if __name__=='__main__':unittest.main()
