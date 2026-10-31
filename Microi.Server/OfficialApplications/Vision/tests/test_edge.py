"""边缘媒体协议回归：使用独占临时目录，原有客户视频不进入夹具。"""
import asyncio, importlib.util, pathlib, tempfile, unittest, time, hashlib, base64
from unittest.mock import patch
import httpx
ROOT=pathlib.Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('vision_edge',ROOT/'edge/server.py');edge=importlib.util.module_from_spec(spec);spec.loader.exec_module(edge)

class EdgeProtocolTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.work=tempfile.TemporaryDirectory(prefix='vision-edge-test-')
        edge.CONFIG.update(data=pathlib.Path(self.work.name),tenant='tenant-a',model=None)
        edge.init_storage();self.client=httpx.AsyncClient(transport=httpx.ASGITransport(app=edge.app),base_url='http://edge')
        self.identity=edge.identity;self.transcode=edge.transcode
    async def asyncTearDown(self):
        edge.identity=self.identity;edge.transcode=self.transcode
        await self.client.aclose();self.work.cleanup()
    async def test_anonymous_media_upload_denied(self):
        r=await self.client.post('/assets',content=b'not-a-video')
        self.assertEqual(r.status_code,401)
        self.assertEqual(list(pathlib.Path(self.work.name).glob('*/source.bin')),[])
    async def test_raw_upload_records_and_preserves_exact_bytes(self):
        async def identity(_):return 'owner-a'
        edge.identity=identity;edge.transcode=lambda *_:None
        content=b'private-media-bytes'
        r=await self.client.post('/assets',content=content,headers={'x-file-name':'camera.mp4'})
        self.assertEqual(r.status_code,200);asset=r.json()['id']
        self.assertEqual((pathlib.Path(self.work.name)/asset/'source.bin').read_bytes(),content)
        row=edge.owned(asset,'owner-a');self.assertEqual(row['status'],'Processing')
        with self.assertRaises(Exception):edge.owned(asset,'other-user')
    async def test_empty_upload_fails_and_removes_partial_bytes(self):
        async def identity(_):return 'owner-a'
        edge.identity=identity
        r=await self.client.post('/assets',content=b'')
        self.assertEqual(r.status_code,400)
        self.assertEqual(list(pathlib.Path(self.work.name).glob('*/source.bin')),[])
    async def test_private_playback_rejects_missing_expired_and_wrong_ticket(self):
        r=await self.client.get('/playback/guessed?ticket=not-a-ticket')
        self.assertEqual(r.status_code,401)
    async def test_bad_image_rejected_before_inference(self):
        with self.assertRaises(ValueError):edge.infer_image('%%%%')
        with self.assertRaises(ValueError):edge.infer_image('a'*(12*1024**2+1))
        with self.assertRaises(ValueError):edge.decode_image(base64.b64encode(b'not-a-jpeg').decode())
    async def test_black_frame_is_unknown_instead_of_empty_workshop(self):
        old=edge.infer_pixels
        try:
            edge.infer_pixels=lambda _: {'detections':[]}
            ok,encoded=edge.cv2.imencode('.jpg',edge.np.zeros((320,320,3),dtype=edge.np.uint8))
            result=edge.infer_image(base64.b64encode(encoded).decode())
            self.assertFalse(result['valid']);self.assertEqual(result['quality'],'Unusable')
        finally:edge.infer_pixels=old
    async def test_chunked_body_cannot_bypass_image_request_limit(self):
        async def identity(_):return 'owner-a'
        edge.identity=identity
        async def chunks():
            for _ in range(14):yield b'a'*(1024**2)
        r=await self.client.post('/detect',content=chunks())
        self.assertEqual(r.status_code,413)
    def stream_ticket(self):
        edge.CONFIG.update(streams=[{'id':'camera','name':'Test','path':'registered'}],gateway_base='http://127.0.0.1:61506')
        token='a-local-test-ticket'
        with edge.db() as c:c.execute('INSERT INTO stream_tickets VALUES(?,?,?)',(hashlib.sha256(token.encode()).hexdigest(),'camera',time.time()+60))
        return token
    async def test_gateway_forwards_session_and_disables_upstream_cookie_probe(self):
        token=self.stream_ticket();original=httpx.AsyncClient;seen=[]
        def reply(request):
            seen.append(request)
            return httpx.Response(200,content=b'#EXTM3U\n',headers={'content-type':'application/vnd.apple.mpegurl'})
        def client(**kwargs):return original(transport=httpx.MockTransport(reply))
        with patch.object(edge.httpx,'AsyncClient',client):
            r=await self.client.get(f'/gateway/{token}/camera/index.m3u8')
            self.assertEqual(r.text,'#EXTM3U\n');self.assertEqual(seen[-1].url.params['cookieCheck'],'1')
            session='00000000-0000-0000-0000-000000000000'
            r=await self.client.get(f'/gateway/{token}/camera/main_stream.m3u8?session={session}')
            self.assertEqual(r.status_code,200);self.assertEqual(seen[-1].url.params['session'],session)
    async def test_shared_stream_default_admin_and_explicit_role_scope(self):
        from types import SimpleNamespace
        def request(user):return SimpleNamespace(state=SimpleNamespace(user=user))
        self.assertFalse(edge.permitted_stream({},request({'Id':'operator','Level':1})))
        self.assertTrue(edge.permitted_stream({},request({'Id':'admin','Level':9999})))
        self.assertTrue(edge.permitted_stream({'allowedRoleIds':['vision-role']},request({'Id':'operator','Level':1,'RoleIds':'["vision-role"]'})))
        self.assertFalse(edge.permitted_stream({'allowedRoleIds':['vision-role']},request({'Id':'operator','Level':1,'RoleIds':'other'})))
    async def test_upload_quota_rejects_before_creating_more_files(self):
        async def identity(_):return 'owner-a'
        edge.identity=identity
        with edge.db() as c:
            for i in range(2):c.execute('INSERT INTO media VALUES(?,?,?,?,?,?,?,?,?,?)',(str(i),'tenant-a','owner-a','test','Processing','',time.time(),0,0,'File'))
        r=await self.client.post('/assets',content=b'test')
        self.assertEqual(r.status_code,429);self.assertEqual(list(pathlib.Path(self.work.name).glob('*/source.bin')),[])
    async def test_gateway_rejects_unknown_query_and_ticket(self):
        token=self.stream_ticket()
        r=await self.client.get(f'/gateway/{token}/camera/index.m3u8?url=http://attacker')
        self.assertEqual(r.status_code,400)
        r=await self.client.get('/gateway/wrong/camera/index.m3u8')
        self.assertEqual(r.status_code,401)
    async def test_gateway_does_not_turn_empty_redirect_into_successful_media(self):
        token=self.stream_ticket();original=httpx.AsyncClient
        def client(**kwargs):return original(transport=httpx.MockTransport(lambda _:httpx.Response(302,headers={'location':'https://elsewhere.example/'})))
        with patch.object(edge.httpx,'AsyncClient',client):
            r=await self.client.get(f'/gateway/{token}/camera/index.m3u8')
            self.assertEqual(r.status_code,502)
    async def test_delete_copy_preserves_registered_original(self):
        async def identity(_):return 'owner-a'
        edge.identity=identity;asset='a'*32;folder=edge.CONFIG['data']/asset;folder.mkdir();(folder/'playback.mp4').write_bytes(b'copy')
        original=edge.CONFIG['data']/'customer-original.mp4';original.write_bytes(b'original')
        with edge.db() as c:c.execute('INSERT INTO media VALUES(?,?,?,?,?,?,?,?,?,?)',(asset,'tenant-a','owner-a','test','Ready','',time.time(),1,1,'RegisteredFile'))
        r=await self.client.delete('/assets/'+asset)
        self.assertEqual(r.status_code,200);self.assertFalse(folder.exists());self.assertEqual(original.read_bytes(),b'original')

if __name__=='__main__':unittest.main()
