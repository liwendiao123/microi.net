"""边缘媒体协议回归：使用独占临时目录，原有客户视频不进入夹具。"""
import asyncio, importlib.util, pathlib, tempfile, unittest, time, hashlib, base64, sys
from unittest.mock import patch
import httpx
ROOT=pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'edge'))
spec=importlib.util.spec_from_file_location('vision_edge',ROOT/'edge/server.py');edge=importlib.util.module_from_spec(spec);spec.loader.exec_module(edge)
relay_spec=importlib.util.spec_from_file_location('vision_relay',ROOT/'edge/relay.py');relay=importlib.util.module_from_spec(relay_spec);relay_spec.loader.exec_module(relay)

class DetectorContractTests(unittest.TestCase):
    def test_behavior_budget_is_bounded_and_gpu_partition_is_operator_only(self):
        self.assertNotIn('num_gpu',edge.behavior_options())
        self.assertEqual(edge.behavior_options(16)['num_gpu'],16)
        self.assertEqual(edge.behavior_options(0)['num_gpu'],0)
        for value in [-1,201,True,'16']:
            with self.assertRaises(ValueError):edge.behavior_options(value)
    def test_container_gateway_is_operator_config_and_never_embeds_credentials(self):
        self.assertEqual(edge.gateway_base({}),'http://127.0.0.1:61506')
        self.assertEqual(edge.gateway_base({'baseUrl':'http://media:8888/'}),'http://media:8888')
        for value in ['file:///private/key','http://user:secret@media:8888','http://media:8888/path','http://media:8888?key=secret']:
            with self.assertRaises(ValueError):edge.gateway_base({'baseUrl':value})
    def test_container_config_rejects_unknown_fields_and_preserves_argument_boundaries(self):
        import launch
        config={'data':'/data','model':'/models/person.onnx','api':'https://api.example.com','tenant':'test','signing_key_file':'/run/secrets/key','origins':['https://pc.example.com'],'provider':'cuda'}
        args=launch.arguments(config);self.assertIn('--signing-key-file',args);self.assertIn('/run/secrets/key',args);self.assertIn('--origin',args)
        with self.assertRaises(ValueError):launch.arguments({**config,'shell':'anything'})
        with self.assertRaises(ValueError):launch.arguments({**config,'origins':'https://example.com'})
    def test_rfdetr_class_map_and_normalization_are_distinct_from_rtdetr(self):
        import numpy as np
        tensor=edge.rfdetr.preprocess(np.zeros((20,30,3),np.uint8));self.assertEqual(tensor.shape,(1,3,560,560));self.assertAlmostEqual(float(tensor[0,0,0,0]),-.485/.229,5)
        class Fake:
            def run(self,names,inputs):
                boxes=np.array([[[.5,.5,.2,.6],[.7,.7,.1,.1],[.1,.1,.1,.1]]],np.float32);logits=np.full((1,3,91),-20,np.float32);logits[0,0,1]=4;logits[0,1,77]=4;logits[0,2,0]=4
                return boxes,logits
        result=edge.rfdetr.infer(Fake(),np.zeros((20,30,3),np.uint8));self.assertEqual([d['label'] for d in result],['person','cell phone'])
    def test_partial_limb_is_not_a_counted_person(self):
        self.assertTrue(edge.rtdetr.partial_body({'x':0,'y':.626,'w':.983,'h':.366},376,660))
        self.assertFalse(edge.rtdetr.partial_body({'x':.85,'y':.78,'w':.05,'h':.12},2560,1440))
    def test_internal_tile_edges_reject_truncated_people_but_keep_real_frame_edges(self):
        person={'label':'person','score':.95,'box':{'x':.92,'y':.3,'w':.08,'h':.15}}
        self.assertFalse(edge.tile_detection_is_complete(person,0,0,720,1280,720))
        self.assertTrue(edge.tile_detection_is_complete(person,560,0,720,1280,720))
        person['box']={'x':0,'y':.3,'w':.08,'h':.15}
        self.assertFalse(edge.tile_detection_is_complete(person,280,0,720,1280,720))
        self.assertTrue(edge.tile_detection_is_complete(person,0,0,720,1280,720))
    def test_near_person_fragments_do_not_become_extra_people_after_tiling(self):
        import copy,numpy as np
        image=np.zeros((720,1280,3),np.uint8);image[::2]=255
        full=[{'label':'person','score':.90,'box':{'x':.30,'y':.20,'w':.55,'h':.79}},
              {'label':'person','score':.85,'box':{'x':0,'y':.48,'w':.18,'h':.50}}]
        # 左、右片段与真实全帧框的 IoU 都低于 .45，旧的原图 NMS 会额外数人。
        fragments=[{'label':'person','score':.92,'box':{'x':.48,'y':.22,'w':.52,'h':.76}},
                   {'label':'person','score':.93,'box':{'x':0,'y':.22,'w':.50,'h':.76}}]
        outputs=[{'detections':copy.deepcopy(full)}]+[{'detections':copy.deepcopy(fragments)} for _ in range(3)]
        with patch.object(edge,'decode_image',return_value=image),patch.object(edge,'infer_pixels',side_effect=outputs):
            result=edge.infer_image('test')
        self.assertEqual(len(result['detections']),2)
        self.assertEqual({d['score'] for d in result['detections']},{.90,.85})
    def test_complete_small_people_remain_distinct_when_tile_is_merged(self):
        import copy,numpy as np
        image=np.zeros((720,1280,3),np.uint8);image[::2]=255
        nearby=[{'label':'person','score':.82,'box':{'x':.30,'y':.25,'w':.06,'h':.16}},
                {'label':'person','score':.81,'box':{'x':.39,'y':.25,'w':.06,'h':.16}}]
        outputs=[{'detections':[]},{'detections':copy.deepcopy(nearby)},{'detections':[]},{'detections':[]}]
        with patch.object(edge,'decode_image',return_value=image),patch.object(edge,'infer_pixels',side_effect=outputs):
            result=edge.infer_image('test')
        self.assertEqual(len(result['detections']),2)
        self.assertAlmostEqual(result['detections'][0]['box']['x'],.30*720/1280)
    def test_rtdetr_preprocessing_keeps_rgb_and_scales_once(self):
        import numpy as np
        data=np.zeros((10,20,3),np.uint8);data[:,:,2]=255
        tensor=edge.rtdetr.preprocess(data)
        self.assertEqual(tensor.shape,(1,3,640,640));self.assertEqual(float(tensor[0,0,0,0]),1);self.assertEqual(float(tensor[0,2,0,0]),0)
    def test_low_quality_or_partial_body_is_unknown_not_absent(self):
        import numpy as np
        image=np.zeros((660,376,3),np.uint8);image[::2]=255
        partial={'label':'person','score':.92,'box':{'x':0,'y':.626,'w':.983,'h':.366}}
        with patch.object(edge,'decode_image',return_value=image),patch.object(edge,'infer_pixels',return_value={'detections':[partial]}):
            result=edge.infer_image('test');self.assertFalse(result['valid']);self.assertEqual(result['quality'],'PartialBody');self.assertEqual(result['detections'],[])

class RelayRecoveryTests(unittest.IsolatedAsyncioTestCase):
    async def test_invalid_authorization_is_cleared_before_next_exchange(self):
        async def response(_):return httpx.Response(200,json={'Code':1002,'Msg':'private diagnostic must not be stored'})
        node=relay.Relay(None,{'api':'https://example.test','tenant':'tenant-a'});node.token='expired'
        async with httpx.AsyncClient(transport=httpx.MockTransport(response)) as client:
            with self.assertRaises(RuntimeError):await node.call(client,'NodeClaim')
        self.assertEqual(node.token,'');self.assertEqual(node.config['relay_last_error'],'RelayRejected:NodeClaim:1002')

    async def test_rotated_token_is_kept_and_job_reply_is_available(self):
        async def response(_):return httpx.Response(200,json={'Code':1,'Data':{'Jobs':[]}},headers={'authorization':'Bearer rotated'})
        node=relay.Relay(None,{'api':'https://example.test','tenant':'tenant-a'});node.token='previous'
        async with httpx.AsyncClient(transport=httpx.MockTransport(response)) as client:self.assertEqual(await node.call(client,'NodeClaim'),{'Jobs':[]})
        self.assertEqual(node.token,'rotated')

class EdgeProtocolTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.work=tempfile.TemporaryDirectory(prefix='vision-edge-test-')
        edge.CONFIG.update(data=pathlib.Path(self.work.name),tenant='tenant-a',model=None)
        edge.init_storage();self.client=httpx.AsyncClient(transport=httpx.ASGITransport(app=edge.app),base_url='http://edge')
        self.identity=edge.identity;self.transcode=edge.transcode
    async def asyncTearDown(self):
        edge.identity=self.identity;edge.transcode=self.transcode
        await self.client.aclose();self.work.cleanup()
    async def test_health_identifies_pipeline_without_changing_weight_adapter(self):
        with patch.dict(edge.CONFIG,{'detector_key':edge.rfdetr.MODEL_KEY}):
            result=(await self.client.get('/health')).json()
            self.assertEqual(result['detector'],edge.rfdetr.MODEL_KEY)
            self.assertEqual(result['model'],edge.rfdetr.MODEL_KEY+'+tile-small-v2')
            self.assertEqual(result['nodeVersion'],'1.9.3')
        with patch.dict(edge.CONFIG,{},clear=True):
            self.assertIsNone((await self.client.get('/health')).json()['model'])
    async def test_signed_detection_and_review_bind_algorithm_version_and_reject_tampering(self):
        import hmac,json,numpy as np
        async def identity(_):return 'owner-a'
        edge.identity=identity
        image=np.zeros((320,320,3),np.uint8);image[::2]=255
        key='isolated-test-signing-key'
        expected=edge.rfdetr.MODEL_KEY+'+tile-small-v2'
        # 跑真实 infer_image 后处理与 HTTP 签名；只替换无关的模型计算，防止只测手造 JSON。
        with patch.dict(edge.CONFIG,{'detector_key':edge.rfdetr.MODEL_KEY,'signing_key':key,'ollama':None}),patch.object(edge,'decode_image',return_value=image),patch.object(edge,'infer_pixels',return_value={'detections':[],'model':edge.rfdetr.MODEL_KEY}):
            detected=await self.client.post('/detect',json={'session':'protocol-test','sequence':1,'time':0,'image':'test-frame'})
            self.assertEqual(detected.status_code,200)
            result=detected.json();frame=json.loads(result['observation'])
            self.assertEqual(result['model'],expected);self.assertEqual(frame['model'],expected)
            self.assertNotEqual(frame['model'],edge.rfdetr.MODEL_KEY);self.assertEqual(frame['nodeVersion'],'1.9.3')
            signature=lambda value:base64.b64encode(hmac.new(key.encode(),value.encode(),hashlib.sha256).digest()).decode()
            self.assertEqual(result['signature'],signature(result['observation']))
            review={'observation':result['observation'],'signature':result['signature'],'reviewFrameId':result['reviewFrameId']}
            try:
                forged={**frame,'model':edge.rfdetr.MODEL_KEY}
                rejected=await self.client.post('/review',json={**review,'observation':json.dumps(forged,separators=(',',':'))})
                self.assertEqual(rejected.status_code,400)
                accepted=await self.client.post('/review',json=review)
                self.assertEqual(accepted.status_code,200)
                revised=accepted.json();self.assertEqual(json.loads(revised['observation'])['model'],expected)
                self.assertEqual(revised['signature'],signature(revised['observation']))
            finally:edge.REVIEW_FRAMES.pop(result['reviewFrameId'],None)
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

    async def test_relay_upload_checks_chunks_owner_and_idempotent_commit(self):
        async def identity(_):return 'owner-a'
        edge.identity=identity;edge.transcode=lambda *_:None
        raw=b'private-fixture'*150;digest=hashlib.sha256(raw).hexdigest()
        begun=await self.client.post('/uploads',json={'name':'手机录像.mp4','bytes':len(raw)})
        self.assertEqual(begun.status_code,200);asset=begun.json()['id']
        body={'index':0,'data':base64.b64encode(raw).decode(),'sha256':digest}
        self.assertEqual((await self.client.post(f'/uploads/{asset}/part',json={**body,'sha256':'0'*64})).status_code,400)
        self.assertEqual((await self.client.post(f'/uploads/{asset}/commit',json={})).status_code,409)
        for _ in range(2):self.assertEqual((await self.client.post(f'/uploads/{asset}/part',json=body)).status_code,200)
        changed=raw.replace(b'p',b'P');self.assertEqual((await self.client.post(f'/uploads/{asset}/part',json={**body,'data':base64.b64encode(changed).decode(),'sha256':hashlib.sha256(changed).hexdigest()})).status_code,409)
        for _ in range(2):self.assertEqual((await self.client.post(f'/uploads/{asset}/commit',json={})).status_code,200)
        self.assertEqual((edge.CONFIG['data']/asset/'source.bin').read_bytes(),raw)
        self.assertFalse((edge.CONFIG['data']/asset/'parts').exists())
        cancelled=await self.client.post(f'/uploads/{asset}/cancel',json={})
        self.assertFalse(cancelled.json()['cancelled']);self.assertEqual((edge.CONFIG['data']/asset/'source.bin').read_bytes(),raw)
        with self.assertRaises(Exception):edge.owned(asset,'another-user')

    async def test_cancel_partial_upload_releases_quota_without_touching_original(self):
        async def identity(_):return 'owner-a'
        edge.identity=identity
        first=(await self.client.post('/uploads',json={'name':'partial.mp4','bytes':10})).json()['id']
        await self.client.post('/uploads',json={'name':'second.mp4','bytes':10})
        self.assertEqual((await self.client.post('/uploads',json={'name':'third.mp4','bytes':10})).status_code,429)
        for _ in range(2):self.assertTrue((await self.client.post(f'/uploads/{first}/cancel',json={})).json()['cancelled'])
        self.assertFalse((edge.CONFIG['data']/first/'parts').exists())
        self.assertEqual((await self.client.post('/uploads',json={'name':'third.mp4','bytes':10})).status_code,200)

    async def test_idle_chunks_and_expired_review_frames_are_actually_reclaimed(self):
        async def identity(_):return 'owner-a'
        edge.identity=identity
        asset=(await self.client.post('/uploads',json={'name':'idle.mp4','bytes':10})).json()['id'];metadata=edge.CONFIG['data']/asset/'upload.json'
        import json
        value=json.loads(metadata.read_text());value['touched']=time.time()-901;metadata.write_text(json.dumps(value))
        edge.REVIEW_FRAMES['expired']={'image':'private-frame','owner':'owner-a','expires':time.monotonic()-1}
        edge.REVIEW_FRAMES['active']={'image':'active-frame','owner':'owner-a','expires':time.monotonic()+60}
        try:
            edge.sweep_private_state();self.assertNotIn('expired',edge.REVIEW_FRAMES);self.assertIn('active',edge.REVIEW_FRAMES)
            self.assertEqual(edge.owned(asset,'owner-a')['status'],'Failed');self.assertFalse(metadata.exists())
        finally:edge.REVIEW_FRAMES.clear()

    def test_analysis_remux_preserves_source_and_produces_seekable_full_frame(self):
        import subprocess
        asset='c'*32;folder=edge.CONFIG['data']/asset;folder.mkdir();source=folder/'source.bin'
        subprocess.run([edge.imageio_ffmpeg.get_ffmpeg_exe(),'-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=320x240:rate=15','-t','1','-c:v','libx264','-f','mpegts',str(source),'-y'],check=True,timeout=20)
        before=hashlib.sha256(source.read_bytes()).hexdigest()
        self.assertTrue(edge.prepare_analysis(asset,source));self.assertEqual(hashlib.sha256(source.read_bytes()).hexdigest(),before)
        frame=edge.decode_image(edge.asset_frame({'id':asset,'source':'File','name':'fixture'},.5))
        self.assertEqual(frame.shape[:2],(240,320));self.assertGreater(float(frame.std()),20)
        self.assertFalse((folder/'analysis.pending.mp4').exists())

    def test_frame_extraction_never_random_seeks_registered_ps_original(self):
        from types import SimpleNamespace
        asset='d'*32;folder=edge.CONFIG['data']/asset;folder.mkdir();(folder/'analysis.mp4').write_bytes(b'indexed')
        with patch.object(edge.subprocess,'run',return_value=SimpleNamespace(returncode=0,stdout=b'frame')) as call:
            edge.asset_frame({'id':asset,'source':'RegisteredFile','name':'customer.ps'},10)
            command=call.call_args.args[0];self.assertIn(str(folder/'analysis.mp4'),command);self.assertNotIn('customer.ps',' '.join(command));self.assertIn('file,pipe',command)

    async def test_http_header_cannot_impersonate_internal_relay_actor(self):
        r=await self.client.get('/assets',headers={'vision_relay_actor':'{"Id":"admin","Level":9999}','x-vision-relay-actor':'admin'})
        self.assertEqual(r.status_code,401)

    async def test_relay_media_playlist_and_resource_are_owner_bound(self):
        async def identity(_):return 'owner-a'
        edge.identity=identity;asset='b'*32
        with edge.db() as c:c.execute('INSERT INTO media VALUES(?,?,?,?,?,?,?,?,?,?)',(asset,'tenant-a','owner-a','fixture','Ready','',time.time(),9.5,142,'File'))
        response=await self.client.get(f'/relay-media/{asset}/index.m3u8')
        self.assertEqual(response.status_code,200);self.assertIn('#EXTINF:1.500,',response.text);self.assertIn('segment-2.ts',response.text)
        self.assertEqual((await self.client.get(f'/relay-media/{asset}/segment-3.ts')).status_code,404)
        async def other(_):return 'owner-b'
        edge.identity=other
        self.assertEqual((await self.client.get(f'/relay-media/{asset}/index.m3u8')).status_code,404)

if __name__=='__main__':unittest.main()
