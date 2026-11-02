"""示例读取与写权限分离；仅独占微型媒体，不启动模型或访问真实存储。"""
import base64,hashlib,hmac,json,pathlib,tempfile,time,unittest
from unittest.mock import AsyncMock,patch
import httpx
from test_edge import edge

class ExampleMediaTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.work=tempfile.TemporaryDirectory();self.saved=dict(edge.CONFIG)
        edge.CONFIG.clear();edge.CONFIG.update(data=pathlib.Path(self.work.name),tenant='tenant',api='https://trusted.example',signing_key='fixture-key')
        edge.init_storage();self.shared='a'*32;self.private='b'*32;self.mine='c'*32;self.foreign='d'*32
        with edge.db() as c:
            for asset,tenant,owner in [(self.shared,'tenant','uploader'),(self.private,'tenant','uploader'),(self.mine,'tenant','viewer'),(self.foreign,'other','uploader')]:
                c.execute('INSERT INTO media VALUES(?,?,?,?,?,?,?,?,?,?)',(asset,tenant,owner,asset+'.mp4','Ready','',time.time(),12,360,'File'))
                directory=edge.CONFIG['data']/asset;directory.mkdir();(directory/'playback.mp4').write_bytes(b'owned-fixture-video')
        async def identity(request):
            actor=request.scope.get('vision_relay_actor')
            if actor:return actor['Id']
            if request.headers.get('authorization')!='Bearer viewer-fixture':raise edge.HTTPException(401,'auth required')
            return 'viewer'
        self.auth=patch.object(edge,'identity',identity);self.auth.start()
        self.client=httpx.AsyncClient(transport=httpx.ASGITransport(app=edge.app),base_url='http://edge',headers={'authorization':'Bearer viewer-fixture'})
        self.allowed=[{'id':self.shared,'name':'explicit example'}];self.requests=[];self.original=httpx.AsyncClient
        async def backend(request):
            self.requests.append(request)
            return httpx.Response(200,json={'Code':1,'Data':{'ExampleVideos':self.allowed}})
        self.transport=httpx.MockTransport(backend)
    async def asyncTearDown(self):
        self.auth.stop();await self.client.aclose();edge.CONFIG.clear();edge.CONFIG.update(self.saved);self.work.cleanup()
    def configured_platform(self):
        return patch.object(edge.httpx,'AsyncClient',side_effect=lambda **kwargs:self.original(transport=self.transport,**kwargs))
    async def test_direct_viewer_can_read_explicit_example_and_ticket_but_cannot_delete_or_list_private_uploads(self):
        with self.configured_platform():
            response=await self.client.get('/assets/'+self.shared);self.assertEqual(response.status_code,200)
            ticket=await self.client.post('/assets/'+self.shared+'/ticket');self.assertEqual(ticket.status_code,200)
            self.assertEqual((await self.client.get(ticket.json()['path'],headers={'authorization':''})).content,b'owned-fixture-video')
            self.assertEqual((await self.client.delete('/assets/'+self.shared)).status_code,404)
            self.assertEqual([x['id'] for x in (await self.client.get('/assets')).json()],[self.mine])
            self.assertEqual((await self.client.get('/assets/'+self.shared,headers={'authorization':''})).status_code,401)
        self.assertTrue(self.requests)
        self.assertTrue(all(str(r.url)=='https://trusted.example/apiengine/platform-vision-runtime' for r in self.requests))
        self.assertTrue(all(r.headers['authorization']=='Bearer viewer-fixture' and json.loads(r.content)=={'Action':'CaptureSettings'} for r in self.requests))
    async def test_non_example_tenant_and_client_supplied_grants_cannot_authorize_read_or_mutation(self):
        with self.configured_platform():
            for asset in [self.private,self.foreign]:
                self.assertEqual((await self.client.get('/assets/'+asset,headers={'ReadOnlyExampleAssetIds':asset})).status_code,404)
                self.assertEqual((await self.client.post('/assets/'+asset+'/ticket',json={'ReadOnlyExampleAssetIds':[asset],'owner':'uploader'})).status_code,404)
                self.assertEqual((await self.client.post('/uploads/'+asset+'/cancel',json={})).status_code,404)
        with edge.db() as c:self.assertEqual(c.execute('SELECT COUNT(*) FROM media').fetchone()[0],4)
    async def test_recording_detection_keeps_viewer_signed_owner_and_exact_asset(self):
        result={'detections':[],'valid':True,'model':'fixture-detector'}
        with self.configured_platform(),patch.object(edge,'asset_frame',return_value='frame') as frames,patch.object(edge,'infer_image',return_value=result):
            response=await self.client.post('/detect',json={'session':'viewer-session','sequence':1,'time':2,'assetId':self.shared})
        self.assertEqual(response.status_code,200);body=response.json();packet=json.loads(body['observation'])
        self.assertEqual(packet['owner'],'viewer');self.assertEqual(packet['session'],'viewer-session');self.assertEqual(packet['assetId'],self.shared)
        self.assertEqual(frames.call_args.args[0]['owner'],'uploader')
        self.assertEqual(body['signature'],base64.b64encode(hmac.new(b'fixture-key',body['observation'].encode(),hashlib.sha256).digest()).decode())
        edge.REVIEW_FRAMES.pop(body['reviewFrameId'],None)
    async def test_revocation_malformed_and_unavailable_configuration_fail_closed_but_owner_is_unaffected(self):
        with self.configured_platform():
            self.assertEqual((await self.client.get('/assets/'+self.shared)).status_code,200)
            for values in [[],[{'id':'../secret'}],[{'id':self.shared}]*21]:
                self.allowed=values;self.assertEqual((await self.client.get('/assets/'+self.shared)).status_code,404)
            self.assertEqual((await self.client.get('/assets/'+self.mine)).status_code,200)
        with patch.object(edge.httpx,'AsyncClient',side_effect=httpx.ConnectError('offline')):
            self.assertEqual((await self.client.get('/assets/'+self.shared)).status_code,404)
            self.assertEqual((await self.client.get('/assets/'+self.mine)).status_code,200)
    async def test_only_trusted_relay_scope_grants_read_not_delete_and_never_other_assets(self):
        async def relay_app(scope,receive,send):
            scope['vision_relay_actor']={'Id':'viewer','ReadOnlyExampleAssetIds':[self.shared]}
            await edge.app(scope,receive,send)
        async with self.original(transport=httpx.ASGITransport(app=relay_app),base_url='http://edge') as client:
            self.assertEqual((await client.get('/assets/'+self.shared)).status_code,200)
            self.assertEqual((await client.get('/relay-media/'+self.shared+'/index.m3u8')).status_code,200)
            self.assertEqual((await client.post('/assets/'+self.shared+'/ticket')).status_code,200)
            self.assertEqual((await client.get('/assets/'+self.private)).status_code,404)
            self.assertEqual((await client.delete('/assets/'+self.shared)).status_code,404)

if __name__=='__main__':unittest.main()
