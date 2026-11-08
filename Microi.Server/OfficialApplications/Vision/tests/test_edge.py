"""边缘媒体协议回归：使用独占临时目录，原有客户视频不进入夹具。"""
import asyncio, importlib.util, pathlib, tempfile, unittest, time, hashlib, base64, sys
from unittest.mock import patch,Mock,AsyncMock
import httpx
ROOT=pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'edge'))
spec=importlib.util.spec_from_file_location('vision_edge',ROOT/'edge/server.py');edge=importlib.util.module_from_spec(spec);spec.loader.exec_module(edge)
relay_spec=importlib.util.spec_from_file_location('vision_relay',ROOT/'edge/relay.py');relay=importlib.util.module_from_spec(relay_spec);relay_spec.loader.exec_module(relay)

class DetectorContractTests(unittest.TestCase):
    def test_private_face_crop_is_bounded_and_not_returned_by_normal_identity_extraction(self):
        import numpy as np
        image=np.zeros((320,320,3),np.uint8);image[::2]=255
        aligned=np.zeros((112,112,3),np.uint8);aligned[::2]=255
        row=np.array([60,60,140,150,90,100,160,100,130,135,100,175,160,175,.99],np.float32)
        detector=Mock();detector.detect.return_value=(None,np.array([row]*12))
        recognizer=Mock();recognizer.alignCrop.return_value=aligned;recognizer.feature.return_value=np.ones((1,128),np.float32)
        with patch.object(edge,'decode_image',return_value=image),patch.object(edge,'FACE_DETECTOR',detector),patch.object(edge,'FACE_RECOGNIZER',recognizer):
            regular=edge.extract_faces('frame');private=edge.extract_faces('frame',include_crops=True)
        self.assertEqual(set(regular[0]),{'index','embedding'});self.assertEqual(len(private),8)
        self.assertEqual(len(private[0]['embedding']),128);self.assertAlmostEqual(sum(v*v for v in private[0]['embedding']),1)
        raw=base64.b64decode(private[0]['cropBase64'],validate=True);self.assertLessEqual(len(raw),16384)
        decoded=edge.cv2.imdecode(np.frombuffer(raw,np.uint8),edge.cv2.IMREAD_COLOR)
        self.assertEqual(decoded.shape[:2],(112,112));self.assertGreaterEqual(private[0]['quality']['sharpness'],40)
        self.assertAlmostEqual(private[0]['faceBox']['x'],60/320)

    def test_private_face_crop_rejects_blur_small_original_face_and_invalid_feature(self):
        import numpy as np
        image=np.zeros((320,320,3),np.uint8);aligned=image[:112,:112].copy()
        detector=Mock();row=np.array([60,60,140,150]+[100]*10+[.99],np.float32);detector.detect.return_value=(None,np.array([row]))
        recognizer=Mock();recognizer.alignCrop.return_value=aligned;recognizer.feature.return_value=np.ones((1,128),np.float32)
        with patch.object(edge,'decode_image',return_value=image),patch.object(edge,'FACE_DETECTOR',detector),patch.object(edge,'FACE_RECOGNIZER',recognizer):
            self.assertEqual(edge.extract_faces('frame',include_crops=True),[])
            aligned[::2]=255;recognizer.feature.return_value=np.ones((1,127),np.float32)
            self.assertEqual(edge.extract_faces('frame',include_crops=True),[])
            recognizer.feature.return_value=np.full((1,128),float('nan'),np.float32)
            self.assertEqual(edge.extract_faces('frame',include_crops=True),[])
            recognizer.feature.return_value=np.ones((1,128),np.float32);row[2]=79;detector.detect.return_value=(None,np.array([row]))
            self.assertEqual(edge.extract_faces('frame',include_crops=True),[])

    def test_face_location_is_independent_of_body_and_does_not_extract_identity(self):
        import numpy as np
        image=np.zeros((800,400,3),np.uint8);image[::2]=255
        detector=Mock();detector.detect.return_value=(None,np.array([[80,160,160,240,110,220,190,220,150,260,120,320,180,320,.98]],np.float32))
        with patch.object(edge,'FACE_DETECTOR',detector),patch.object(edge,'FACE_RECOGNIZER',None),patch.object(edge,'decode_image',return_value=image),patch.object(edge,'infer_pixels',return_value={'detections':[]}):
            result=edge.infer_image('frame')
        self.assertTrue(result['valid']);self.assertEqual(len(result['detections']),1)
        person=result['detections'][0];self.assertEqual(person['evidenceKind'],'face')
        self.assertEqual(person['box'],person['faceBox']);self.assertEqual(person['identityQuality'],'Unknown')
        self.assertAlmostEqual(person['faceBox']['x'],.25);self.assertAlmostEqual(person['faceBox']['y'],.25)
        self.assertAlmostEqual(person['faceBox']['w'],.5);self.assertAlmostEqual(person['faceBox']['h'],.375)
        self.assertNotIn('embedding',person);self.assertNotIn('subjectId',person)
        self.assertEqual(result['faceModel'],edge.FACE_DETECTION_MODEL)

    def test_face_and_body_are_one_person_and_next_frame_without_face_is_body_only(self):
        import copy
        body={'label':'person','score':.92,'box':{'x':.1,'y':.1,'w':.5,'h':.85}}
        face={'score':.99,'box':{'x':.22,'y':.18,'w':.2,'h':.18}}
        result=edge.attach_visible_faces([copy.deepcopy(body)],[face])
        self.assertEqual(len(result),1);self.assertEqual(result[0]['box'],body['box'])
        self.assertEqual(result[0]['faceBox'],face['box']);self.assertEqual(result[0]['evidenceKind'],'body-face')
        fallback=edge.attach_visible_faces([copy.deepcopy(body)],[])
        self.assertEqual(fallback[0]['evidenceKind'],'body');self.assertNotIn('faceBox',fallback[0])
        self.assertEqual(edge.attach_visible_faces([],[]),[])

    def test_faces_are_associated_one_to_one_without_merging_two_people(self):
        people=[{'label':'person','score':.9,'box':{'x':x,'y':.05,'w':.4,'h':.9}} for x in (.05,.5)]
        faces=[{'score':.99,'box':{'x':x,'y':.12,'w':.15,'h':.18}} for x in (.12,.62)]
        result=edge.attach_visible_faces(people,faces)
        self.assertEqual(len(result),2);self.assertTrue(all(p['evidenceKind']=='body-face' for p in result))
        self.assertEqual({p['faceBox']['x'] for p in result},{.12,.62})

    def test_face_detector_padding_and_invalid_output_do_not_invent_people(self):
        import numpy as np
        detector=Mock();rows=[]
        for x,y,w,h,score in [(330,100,100,100,.99),(100,100,100,100,float('nan')),(100,100,100,100,.89),(100,100,-1,50,.99)]:
            rows.append([x,y,w,h]+[0]*10+[score])
        detector.detect.return_value=(None,np.array(rows,np.float32))
        with patch.object(edge,'FACE_DETECTOR',detector):
            self.assertEqual(edge.detect_visible_faces(np.zeros((800,400,3),np.uint8)),[])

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
        self.assertIn('candidate',launch.arguments({**config,'behavior_mode':'candidate'}))
        with self.assertRaises(ValueError):launch.arguments({**config,'behavior_mode':'ready'})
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

class LightBehaviorProfileTests(unittest.IsolatedAsyncioTestCase):
    ALIAS='microi-internvl3:1b-instruct-hf'
    DIGEST='6ed6a824388cb81c0c6a24494fbf12b34dfa01f515e754e0cd850efb6bc544bb'

    def setUp(self):
        import numpy as np
        self.pixels=np.zeros((400,400,3),np.uint8)
        self.config={'ollama':'http://behavior.test','behavior_model':self.ALIAS,
                     'behavior_digest':self.DIGEST,'behavior_mode':'candidate','behavior_gpu_layers':None}

    def person(self,**extra):
        return {'label':'person','score':.9,'box':{'x':.2,'y':.1,'w':.4,'h':.8},**extra}

    def phone(self,**extra):
        return {'label':'cell phone','score':.3,'box':{'x':.3,'y':.4,'w':.025,'h':.025},**extra}

    async def review(self,detections,answer=None,config=None,catalog_digest=None,provider_ready=True):
        import json
        from types import SimpleNamespace
        calls=[];original=httpx.AsyncClient
        def serve(request):
            calls.append(request)
            if request.url.path=='/api/tags':
                return httpx.Response(200,json={'models':[{'name':self.ALIAS,'digest':catalog_digest or self.DIGEST}]})
            return httpx.Response(200,json={'message':{'content':json.dumps(answer or {'helmet':True,'phoneUse':False,'photographing':False,'confidence':.9})}})
        def client(**kwargs):return original(transport=httpx.MockTransport(serve),**kwargs)
        with patch.dict(edge.CONFIG,config or self.config,clear=True),patch.object(edge,'decode_image',return_value=self.pixels),patch.object(edge.httpx,'AsyncClient',client),patch.object(edge,'BEHAVIOR_PROVIDER_GATE',SimpleNamespace(ready=provider_ready,reason='ProviderRecoveryPending'),create=True):
            result=await edge.behavior('synthetic-frame',{'detections':detections})
        return result,calls

    async def test_recovery_pending_does_not_submit_even_a_phone_evidence_frame(self):
        result,calls=await self.review([self.person(),self.phone()],provider_ready=False)
        self.assertEqual(calls,[])
        self.assertEqual(result['behaviorErrorCode'],'ProviderRecoveryPending')
        self.assertIsNone(result['detections'][0]['phoneUse'])

    async def test_realtime_idle_compatible_resident_is_not_permanently_busy(self):
        from behavior_provider import OllamaRecoveryGate
        from unittest.mock import AsyncMock
        original=httpx.AsyncClient
        gate=OllamaRecoveryGate(self.ALIAS,self.DIGEST);gate.ready=True
        def serve(request):
            return httpx.Response(200,json={'models':[{'name':self.ALIAS,'model':self.ALIAS,'digest':self.DIGEST}]})
        model=AsyncMock(return_value={'behaviorModel':self.ALIAS,'behaviorDigest':self.DIGEST,'reviewedPeople':1,
            'detections':[self.person(phoneUse=True,photographing=False,behaviorScore=.9)]})
        with patch.dict(edge.CONFIG,self.config,clear=True),patch.object(edge,'BEHAVIOR_PROVIDER_GATE',gate,create=True),patch.object(edge,'behavior',model),patch.object(edge.httpx,'AsyncClient',lambda **kwargs:original(transport=httpx.MockTransport(serve),**kwargs)):
            value=await edge.realtime_phone_review(b'frame',self.person(),[self.phone()])
        model.assert_awaited_once()
        self.assertEqual(value['status'],'Reviewed');self.assertIs(value['phoneUse'],True)

    async def test_chat_transport_unknown_or_cancel_requires_new_external_drain_proof(self):
        from behavior_provider import OllamaRecoveryGate
        original=httpx.AsyncClient
        for failure in ('timeout','disconnect','cancel'):
            gate=OllamaRecoveryGate(self.ALIAS,self.DIGEST);gate.ready=True
            def serve(request):
                if request.url.path=='/api/tags':return httpx.Response(200,json={'models':[{'name':self.ALIAS,'digest':self.DIGEST}]})
                if failure=='cancel':raise asyncio.CancelledError()
                raise (httpx.ReadTimeout if failure=='timeout' else httpx.ReadError)('fixture transport unknown',request=request)
            with self.subTest(failure=failure),patch.dict(edge.CONFIG,self.config,clear=True),patch.object(edge,'BEHAVIOR_PROVIDER_GATE',gate),patch.object(edge,'decode_image',return_value=self.pixels),patch.object(edge.httpx,'AsyncClient',lambda **kwargs:original(transport=httpx.MockTransport(serve),**kwargs)):
                if failure=='cancel':
                    with self.assertRaises(asyncio.CancelledError):await edge.behavior('fixture',{'detections':[self.person(),self.phone()]})
                else:
                    value=await edge.behavior('fixture',{'detections':[self.person(),self.phone()]})
                    self.assertIsNone(value['detections'][0]['phoneUse'])
            self.assertFalse(gate.ready);self.assertEqual(gate.reason,'ProviderTransportUncertain')

    async def test_light_options_are_exact_cpu_only_and_reject_nonzero_or_bool_override(self):
        expected={'num_ctx':1024,'num_batch':32,'num_thread':2,'num_gpu':0,'seed':0,'temperature':0,'num_predict':128}
        for allowed in (None,0):self.assertEqual(edge.behavior_options(allowed,model=self.ALIAS),expected)
        for bad in (1,-1,True,False,'0'):
            with self.subTest(bad=bad),self.assertRaises(ValueError):edge.behavior_options(bad,model=self.ALIAS)

    async def test_missing_or_insufficient_phone_evidence_skips_all_model_http_and_returns_unknown(self):
        cases=[[],[self.phone(score=.299)],[self.phone(box={'x':.3,'y':.4,'w':.0249,'h':.025})],
               [self.phone(box={'x':.3,'y':.4,'w':.025,'h':.0249})],
               [self.phone(box={'x':.105,'y':.4,'w':.025,'h':.025})],
               [self.phone(score=True)],[self.phone(score=float('nan'))]]
        for phones in cases:
            with self.subTest(phones=phones):
                result,calls=await self.review([self.person(helmet=True,phoneUse=False,photographing=True,behaviorScore=.99),*phones])
                person=result['detections'][0]
                self.assertEqual(calls,[])
                self.assertEqual([person.get(key) for key in ('helmet','phoneUse','photographing','behaviorScore')],[None]*4)
                self.assertEqual(result['reviewedPeople'],0)
                self.assertEqual(result['behaviorModel'],self.ALIAS)

    async def test_light_bool_results_require_same_person_phone_and_helmet_is_always_unknown(self):
        import json
        for value in (True,False):
            result,calls=await self.review([self.person(),self.phone()],
                {'helmet':value,'phoneUse':value,'photographing':value,'confidence':.9})
            person=result['detections'][0]
            self.assertIsNone(person['helmet']);self.assertIs(person['phoneUse'],value);self.assertIs(person['photographing'],value)
            self.assertEqual(result['reviewedPeople'],1)
            request=json.loads(next(row.content for row in calls if row.url.path=='/api/chat'))
            self.assertEqual(request['options'],edge.behavior_options(model=self.ALIAS));self.assertEqual(request['keep_alive'],0)
            self.assertEqual(request['model'],self.ALIAS)

    async def test_phone_in_neighbor_or_expanded_crop_does_not_authorize_this_person(self):
        other=self.person(box={'x':.7,'y':.1,'w':.25,'h':.8})
        result,calls=await self.review([self.person(),other,self.phone(box={'x':.8,'y':.4,'w':.025,'h':.025})])
        self.assertEqual(len([row for row in calls if row.url.path=='/api/chat']),1)
        self.assertIsNone(result['detections'][0]['phoneUse'])
        self.assertIs(result['detections'][1]['phoneUse'],False)

    async def test_invalid_light_config_is_rejected_before_model_http(self):
        for change in ({'behavior_digest':'b'*64},{'behavior_mode':'validated'},{'behavior_gpu_layers':True}):
            result,calls=await self.review([self.person(),self.phone()],config={**self.config,**change})
            self.assertEqual(calls,[]);self.assertEqual(result['behaviorErrorCode'],'ProfileRejected')

    async def test_disabled_light_runtime_still_cannot_retain_old_helmet_or_phone_values(self):
        result,calls=await self.review([self.person(helmet=False,phoneUse=False,photographing=True,behaviorScore=.9)],
                                      config={**self.config,'ollama':None})
        self.assertEqual(calls,[])
        self.assertEqual([result['detections'][0].get(key) for key in ('helmet','phoneUse','photographing','behaviorScore')],[None]*4)

    async def test_installed_light_digest_mismatch_is_model_not_ready_without_native_call(self):
        result,calls=await self.review([self.person(),self.phone()],catalog_digest='b'*64)
        self.assertEqual([row.url.path for row in calls],['/api/tags'])
        self.assertEqual(result['behaviorErrorCode'],'ModelNotReady')
        self.assertFalse(result['behaviorModelReady']);self.assertEqual(result['reviewedPeople'],0)
        self.assertEqual([result['detections'][0].get(key) for key in ('helmet','phoneUse','photographing')],[None]*3)

    async def test_legacy_four_b_options_and_negative_without_phone_semantics_stay_unchanged(self):
        config={**self.config,'behavior_model':'microi-qwen3-vl:4b-instruct-hf','behavior_digest':'a'*64}
        original=httpx.AsyncClient
        def serve(request):
            if request.url.path=='/api/tags':return httpx.Response(200,json={'models':[{'name':config['behavior_model'],'digest':'a'*64}]})
            return httpx.Response(200,json={'message':{'content':'{"helmet":true,"phoneUse":false,"photographing":false,"confidence":0.9}'}})
        with patch.dict(edge.CONFIG,config,clear=True),patch.object(edge,'decode_image',return_value=self.pixels),patch.object(edge.httpx,'AsyncClient',lambda **kwargs:original(transport=httpx.MockTransport(serve),**kwargs)):
            result=await edge.behavior('fixture',{'detections':[self.person()]})
        self.assertEqual(edge.behavior_options(),{'temperature':0,'num_ctx':2048,'num_predict':128})
        self.assertIs(result['detections'][0]['helmet'],True)
        self.assertIs(result['detections'][0]['phoneUse'],False)
        self.assertIs(result['detections'][0]['photographing'],False)

    async def test_light_capabilities_explicitly_limit_behavior_and_keep_helmet_provider_separate(self):
        with patch.dict(edge.CONFIG,self.config,clear=True):
            result=await edge.health()
        self.assertEqual(result['behaviorSupportedKinds'],['phoneUse','photographing'])
        self.assertFalse(result['behaviorHelmetSupported']);self.assertTrue(result['behaviorRequiresPhoneEvidence'])
        self.assertFalse(result['behaviorAccuracyValidated']);self.assertEqual(result['behaviorModel'],self.ALIAS)
        self.assertEqual(result['behaviorModelDigest'],self.DIGEST)
        self.assertIn('helmetCandidateReady',result)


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

class IdentityBoundaryTests(unittest.IsolatedAsyncioTestCase):
    def request(self,token='fixture-a',tenant='tenant-a',actor=None):
        from types import SimpleNamespace
        return SimpleNamespace(scope={'vision_relay_actor':actor} if actor else {},
            headers={'authorization':'Bearer '+token,'osclient':tenant},state=SimpleNamespace())

    async def test_each_identity_request_revalidates_and_renewal_stays_on_that_request(self):
        pool=Mock();pool.request=AsyncMock(side_effect=[
            httpx.Response(200,json={'Code':1,'Data':{'CurrentUser':{'Id':'owner-a'}}},headers={'authorization':'Bearer fixture-renewed'}),
            httpx.Response(200,json={'Code':1001,'Data':{}})])
        first,second=self.request(),self.request()
        with patch.dict(edge.CONFIG,{'tenant':'tenant-a'}),patch.object(edge,'IDENTITY_POOL',pool):
            self.assertEqual(await edge.identity(first),'owner-a')
            self.assertEqual(first.state.renewed_token,'Bearer fixture-renewed')
            with self.assertRaises(edge.HTTPException) as denied:await edge.identity(second)
        self.assertEqual(denied.exception.status_code,401)
        self.assertEqual(pool.request.await_count,2)
        self.assertFalse(hasattr(second.state,'user'));self.assertFalse(hasattr(second.state,'renewed_token'))

    async def test_non_200_invalid_shapes_and_boolean_code_never_authorize(self):
        invalid=[(500,{'Code':1,'Data':{'Id':'owner-a'}},503),(307,{'Code':1,'Data':{'Id':'owner-a'}},503),
                 (403,{'Code':1,'Data':{'Id':'owner-a'}},403),(200,[],401),
                 (200,{'Code':True,'Data':{'Id':'owner-a'}},401),(200,{'Code':1,'Data':['owner-a']},401)]
        for status,body,expected in invalid:
            with self.subTest(status=status,body=body):
                pool=Mock();pool.request=AsyncMock(return_value=httpx.Response(status,json=body));request=self.request()
                with patch.dict(edge.CONFIG,{'tenant':'tenant-a'}),patch.object(edge,'IDENTITY_POOL',pool):
                    with self.assertRaises(edge.HTTPException) as denied:await edge.identity(request)
                self.assertEqual(denied.exception.status_code,expected);self.assertFalse(hasattr(request.state,'user'))

    async def test_wrong_tenant_and_internal_actor_do_not_call_public_transport(self):
        pool=Mock();pool.request=AsyncMock()
        with patch.dict(edge.CONFIG,{'tenant':'tenant-a'}),patch.object(edge,'IDENTITY_POOL',pool):
            with self.assertRaises(edge.HTTPException) as denied:await edge.identity(self.request(tenant='other'))
            self.assertEqual(denied.exception.status_code,401)
            trusted=self.request(actor={'Id':'trusted-relay-owner'})
            self.assertEqual(await edge.identity(trusted),'trusted-relay-owner')
        pool.request.assert_not_awaited()

    async def test_transport_failure_is_unavailable_without_leaking_private_diagnostic(self):
        pool=Mock();pool.request=AsyncMock(side_effect=httpx.ConnectError('private fixture diagnostic'))
        with patch.dict(edge.CONFIG,{'tenant':'tenant-a'}),patch.object(edge,'IDENTITY_POOL',pool):
            with self.assertRaises(edge.HTTPException) as denied:await edge.identity(self.request())
        self.assertEqual(denied.exception.status_code,503)
        self.assertNotIn('private',denied.exception.detail)

    async def test_lifespan_drains_node_before_closing_identity_connections(self):
        from contextlib import asynccontextmanager
        events=[];pool=Mock()
        async def started():events.append('pool-start')
        async def closed():events.append('pool-close')
        pool.start=AsyncMock(side_effect=started);pool.aclose=AsyncMock(side_effect=closed)
        @asynccontextmanager
        async def node(_):
            events.append('node-start');yield;events.append('node-drained')
        with patch.dict(edge.CONFIG,{'api':'http://platform.test/v2','tenant':'tenant-a'}),patch.object(edge,'IdentityPool',return_value=pool),patch.object(edge,'node_lifespan',node):
            async with edge.lifespan(edge.app):
                self.assertIs(edge.IDENTITY_POOL,pool);events.append('serving')
            self.assertIsNone(edge.IDENTITY_POOL)
        self.assertEqual(events,['pool-start','node-start','serving','node-drained','pool-close'])

    async def test_startup_failure_also_closes_identity_connections(self):
        from contextlib import asynccontextmanager
        pool=Mock();pool.start=AsyncMock();pool.aclose=AsyncMock()
        @asynccontextmanager
        async def failed(_):
            raise RuntimeError('fixture-startup-failed')
            yield
        with patch.dict(edge.CONFIG,{'api':'https://platform.test','tenant':'tenant-a'}),patch.object(edge,'IdentityPool',return_value=pool),patch.object(edge,'node_lifespan',failed):
            with self.assertRaisesRegex(RuntimeError,'fixture-startup-failed'):
                async with edge.lifespan(edge.app):pass
            self.assertIsNone(edge.IDENTITY_POOL)
        pool.aclose.assert_awaited_once()

class EdgeProtocolTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.work=tempfile.TemporaryDirectory(prefix='vision-edge-test-')
        edge.CONFIG.update(data=pathlib.Path(self.work.name),tenant='tenant-a',model=None)
        edge.init_storage();self.client=httpx.AsyncClient(transport=httpx.ASGITransport(app=edge.app),base_url='http://edge')
        self.identity=edge.identity;self.transcode=edge.transcode
    async def asyncTearDown(self):
        edge.identity=self.identity;edge.transcode=self.transcode
        await self.client.aclose();self.work.cleanup()
    async def test_direct_face_actions_use_separate_authorized_backend_engines(self):
        from types import SimpleNamespace
        async def identity(_):return 'owner-a'
        edge.identity=identity;client=AsyncMock();response=Mock();response.status_code=200;response.json.return_value={'Code':1,'Data':{'samplesAdded':0}}
        client.post.return_value=response;context=AsyncMock();context.__aenter__.return_value=client
        request=SimpleNamespace(scope={},headers={'authorization':'Bearer synthetic-test-only'})
        with patch.dict(edge.CONFIG,{'api':'https://platform.test','signing_key':'test-only-key'}),patch.object(edge.httpx,'AsyncClient',return_value=context):
            await edge.signed_backend(request,{'action':'CaptureFaces','consent':True})
            self.assertEqual(client.post.call_args.args[0],'https://platform.test/apiengine/platform-vision-runtime')
            await edge.signed_backend(request,{'action':'MatchFaces','consent':True})
            self.assertEqual(client.post.call_args.args[0],'https://platform.test/apiengine/platform-vision-monitor')

    async def test_direct_capture_classifies_only_trusted_operational_receipts(self):
        from types import SimpleNamespace
        async def identity(_):return 'owner-a'
        edge.identity=identity;client=AsyncMock();context=AsyncMock();context.__aenter__.return_value=client
        request=SimpleNamespace(scope={},headers={'authorization':'Bearer synthetic-test-only'})
        failure={'Protocol':'VisionCaptureFailure/1','Kind':'Operational'}
        with patch.dict(edge.CONFIG,{'api':'https://platform.test','signing_key':'test-only-key'}),patch.object(edge.httpx,'AsyncClient',return_value=context):
            client.post.return_value=httpx.Response(200,json={'Code':0,'Msg':'private diagnostic','DataAppend':{'CaptureFailure':failure}})
            with self.assertRaises(edge.CaptureArchiveUnavailable):await edge.signed_backend(request,{'action':'CaptureFaces'})
            for status,body,expected in [(401,{'Code':0},401),(403,{'Code':0},403),(500,{'Code':0,'DataAppend':{'CaptureFailure':failure}},502),
                    (200,{'Code':1001,'DataAppend':{'CaptureFailure':failure}},401),(200,{'Code':1002},403),
                    (200,{'Code':0,'Msg':'private diagnostic'},400),(200,{'Code':0,'DataAppend':{'CaptureFailure':{**failure,'Kind':'Rejected'}}},400),
                    (200,{'Code':0,'DataAppend':{'CaptureFailure':{**failure,'Protocol':'other'}}},400),(200,{'Code':False,'DataAppend':{'CaptureFailure':failure}},502),
                    (200,{'Code':1,'Data':'invalid'},502),(200,[],502)]:
                with self.subTest(status=status,body=body):
                    client.post.return_value=httpx.Response(status,json=body)
                    with self.assertRaises(edge.HTTPException) as denied:await edge.signed_backend(request,{'action':'CaptureFaces'})
                    self.assertEqual(denied.exception.status_code,expected);self.assertNotIn('private diagnostic',denied.exception.detail)
            client.post.return_value=httpx.Response(200,text='<html>login</html>')
            with self.assertRaises(edge.HTTPException):await edge.signed_backend(request,{'action':'CaptureFaces'})
            match={'index':0,'gallerySubjectId':'gallery-a','gallerySubjectName':'name'}
            for data in [{'__backend':{'Observation':'private-crop'}},{'Matches':[{**match,'gallerySubjectName':{'embedding':[1]*128}}]},
                    {'Matches':[{**match,'gallerySubjectName':'x'*201}]},{'Matches':[dict(match,index=i) for i in range(9)]},
                    {'Matches':[match,match]},{'samplesAdded':2},{'samplesAdded':True}]:
                client.post.return_value=httpx.Response(200,json={'Code':1,'Data':data})
                with self.assertRaises(edge.HTTPException) as denied:await edge.signed_backend(request,{'action':'CaptureFaces'})
                self.assertEqual(denied.exception.status_code,502);self.assertNotIn('private-crop',denied.exception.detail)
            client.post.side_effect=httpx.ReadTimeout('unknown commit status')
            with self.assertRaises(httpx.ReadTimeout):await edge.signed_backend(request,{'action':'CaptureFaces'})

    async def test_direct_archive_failure_preserves_real_face_frame_and_signed_observation(self):
        import copy,json,hmac
        async def identity(_):return 'owner-a'
        edge.identity=identity
        person={'label':'person','score':.98,'box':{'x':.2,'y':.2,'w':.4,'h':.6},'faceBox':{'x':.3,'y':.25,'w':.2,'h':.2},'identityQuality':'Unknown'}
        result={'detections':[person],'valid':True,'model':'test-person','faceModel':edge.FACE_DETECTION_MODEL}
        with patch.dict(edge.CONFIG,{'signing_key':'private-contract-key'}),patch.object(edge,'infer_image',return_value=copy.deepcopy(result)),patch.object(edge,'extract_faces',return_value=[{'index':0,'cropBase64':'private-crop','embedding':[1]*128}]),patch.object(edge,'signed_backend',side_effect=edge.CaptureArchiveUnavailable):
            response=await self.client.post('/detect',json={'session':'capture-test','sequence':9,'time':3.5,'image':'frame','captureFaces':True,'consent':True})
        self.assertEqual(response.status_code,200);data=response.json();frame=json.loads(data['observation'])
        try:
            self.assertEqual(frame['detections'],[person]);self.assertTrue(frame['valid']);self.assertEqual(frame['sequence'],9);self.assertEqual(frame['time'],3.5)
            self.assertEqual(frame['captureStatus'],'Failed');self.assertEqual(frame['samplesAdded'],0);self.assertEqual(data['captureStatus'],'Failed')
            self.assertIn('人员识别继续',data['captureError']);self.assertNotIn('private-crop',str(data));self.assertNotIn('embedding',str(data));self.assertNotIn('__backend',data)
            self.assertEqual(data['signature'],base64.b64encode(hmac.new(b'private-contract-key',data['observation'].encode(),hashlib.sha256).digest()).decode())
            self.assertEqual(edge.REVIEW_FRAMES[data['reviewFrameId']]['owner'],'owner-a')
        finally:edge.REVIEW_FRAMES.pop(data['reviewFrameId'],None)

    async def test_direct_capture_security_and_unclassified_failures_never_return_a_success_frame(self):
        import copy
        async def identity(_):return 'owner-a'
        edge.identity=identity
        result={'detections':[{'label':'person','score':.98,'box':{'x':.1,'y':.1,'w':.3,'h':.6}}],'valid':True,'model':'test-person'}
        before=set(edge.REVIEW_FRAMES)
        for error in [edge.HTTPException(401,'denied'),edge.HTTPException(403,'denied'),edge.HTTPException(400,'invalid signature')]:
            with patch.dict(edge.CONFIG,{'signing_key':'private-contract-key'}),patch.object(edge,'infer_image',return_value=copy.deepcopy(result)),patch.object(edge,'extract_faces',return_value=[{'index':0}]),patch.object(edge,'signed_backend',side_effect=error):
                response=await self.client.post('/detect',json={'session':'capture-test','sequence':1,'time':0,'image':'frame','captureFaces':True,'consent':True})
            self.assertEqual(response.status_code,error.status_code);self.assertNotIn('observation',response.json())
        self.assertEqual(set(edge.REVIEW_FRAMES),before)
    async def test_async_candidate_http_returns_promptly_enforces_owner_and_cancellation(self):
        import json,hmac
        started=asyncio.Event();finish=asyncio.Event()
        async def identity(_):return 'owner-a'
        async def reviewer(_image,value):
            started.set();await finish.wait()
            return {**value,'behaviorModel':'microi-qwen3-vl:4b-instruct-hf','behaviorDigest':'a'*64}
        edge.identity=identity
        cfg={**edge.CONFIG,'signing_key':'candidate-test-key','ollama':'http://model.test','behavior_model':'microi-qwen3-vl:4b-instruct-hf','behavior_digest':'a'*64,'behavior_mode':'candidate'}
        jobs=edge.BehaviorJobs(cfg,edge.CONFIG['data']/'candidate-test.sqlite',reviewer,{})
        await jobs.start()
        frame={'owner':'owner-a','tenant':'tenant-a','session':'http-candidate','sequence':1,'time':2,'valid':True,'wallTimeMs':round(time.time()*1000),'imageSha256':hashlib.sha256(b'frame').hexdigest(),'detections':[{'label':'person','score':.9,'box':{'x':.1,'y':.1,'w':.3,'h':.6}}]}
        original=json.dumps(frame,separators=(',',':'));signature=base64.b64encode(hmac.new(cfg['signing_key'].encode(),original.encode(),hashlib.sha256).digest()).decode()
        try:
            with patch.object(edge,'BEHAVIOR_JOBS',jobs),patch.dict(edge.CONFIG,cfg):
                submitted=await asyncio.wait_for(self.client.post('/behavior-jobs',json={'observation':original,'signature':signature,'image':'frame'}),1)
                self.assertEqual(submitted.status_code,202);self.assertEqual(submitted.headers['cache-control'],'no-store')
                job=submitted.json();self.assertEqual(job['assurance'],'Candidate');self.assertEqual(job['validationStatus'],'Unvalidated')
                await asyncio.wait_for(started.wait(),1)
                self.assertEqual((await self.client.get('/behavior-jobs/'+job['id'])).json()['status'],'Running')
                self.assertEqual((await self.client.post('/review',json={})).status_code,409)
                async def another(_):return 'owner-b'
                edge.identity=another
                self.assertEqual((await self.client.get('/behavior-jobs/'+job['id'])).status_code,404)
                self.assertEqual((await self.client.delete('/behavior-jobs/'+job['id'])).status_code,404)
                edge.identity=identity
                cancelled=await self.client.delete('/behavior-jobs/'+job['id'])
                self.assertEqual(cancelled.status_code,200);self.assertEqual(cancelled.json()['status'],'Cancelled')
                finish.set();await asyncio.sleep(.01)
                self.assertEqual((await self.client.get('/behavior-jobs/'+job['id'])).json()['status'],'Cancelled')
                self.assertEqual(jobs._images,{})
        finally:await jobs.close()

    async def test_capture_faces_signs_private_frame_bound_payload_separately_from_employee_identity(self):
        import copy,json,hmac
        async def identity(request):request.scope['vision_relay_actor']={'Id':'owner-a'};return 'owner-a'
        edge.identity=identity
        person={'label':'person','score':.98,'box':{'x':.2,'y':.2,'w':.4,'h':.6},'faceBox':{'x':.3,'y':.25,'w':.2,'h':.2},'identityQuality':'Unknown'}
        result={'detections':[person],'valid':True,'model':'test-person','faceModel':edge.FACE_DETECTION_MODEL}
        face={'index':0,'embedding':[1/128**.5]*128,'cropBase64':'private-crop','quality':{'faceScore':.99,'sharpness':100,'width':100,'height':100},'faceBox':person['faceBox']}
        with patch.dict(edge.CONFIG,{'signing_key':'private-contract-key'}),patch.object(edge,'infer_image',return_value=copy.deepcopy(result)),patch.object(edge,'extract_faces',return_value=[face]):
            response=await self.client.post('/detect',json={'session':'capture-test','sequence':7,'time':2.5,'image':'frame','identity':True,'captureFaces':True,'consent':True})
        self.assertEqual(response.status_code,200);data=response.json()
        try:
            self.assertEqual([x['Action'] for x in data['__backend']],['MatchFaces','CaptureFaces'])
            packet=data['__backend'][1];private=json.loads(packet['Observation']);observed=json.loads(data['observation'])
            self.assertEqual(private['faces'][0]['cropBase64'],'private-crop');self.assertEqual(private['galleryModel'],'opencv-sface-2021dec-gallery-v1')
            for key in ('session','sequence','time','frameId','imageSha256','owner','tenant'):self.assertEqual(private[key],observed[key])
            expected=base64.b64encode(hmac.new(b'private-contract-key',packet['Observation'].encode(),hashlib.sha256).digest()).decode()
            self.assertEqual(packet['Signature'],expected);self.assertNotIn('embedding',data['observation']);self.assertNotIn('cropBase64',data['observation'])
            self.assertNotIn('subjectId',observed['detections'][0]);self.assertNotIn('gallerySubjectId',observed['detections'][0])
        finally:edge.REVIEW_FRAMES.pop(data['reviewFrameId'],None)

    async def test_capture_requires_consent_valid_frame_and_metadata_before_private_extraction(self):
        async def identity(_):return 'owner-a'
        edge.identity=identity
        body={'session':'capture-test','sequence':1,'time':0,'image':'frame','captureFaces':True}
        with patch.object(edge,'infer_image',side_effect=AssertionError('未授权不推理')):
            self.assertEqual((await self.client.post('/detect',json=body)).status_code,400)
            self.assertEqual((await self.client.post('/detect',json={**body,'consent':True,'sequence':-1})).status_code,400)
        with patch.dict(edge.CONFIG,{'signing_key':'private-contract-key'}),patch.object(edge,'infer_image',return_value={'detections':[],'valid':False,'model':'test-person'}),patch.object(edge,'extract_faces',side_effect=AssertionError('未知帧禁止采集')):
            response=await self.client.post('/detect',json={**body,'consent':True})
        self.assertEqual(response.status_code,200);data=response.json();self.assertNotIn('__backend',data)
        edge.REVIEW_FRAMES.pop(data['reviewFrameId'],None)

    async def test_direct_gallery_receipt_cannot_grant_employee_identity_or_leak_private_fields(self):
        import json
        async def identity(_):return 'owner-a'
        async def captured(_request,payload):
            self.assertEqual(payload['action'],'CaptureFaces')
            return {'Matches':[{'index':0,'gallerySubjectId':'gallery-1','gallerySubjectName':'已命名对象','subjectId':'not-authorized','identityQuality':'Qualified','embedding':[1]*128}],'samplesAdded':1}
        edge.identity=identity
        result={'detections':[{'label':'person','score':.99,'box':{'x':.1,'y':.1,'w':.3,'h':.3},'identityQuality':'Unknown'}],'valid':True,'model':'test-person'}
        with patch.dict(edge.CONFIG,{'signing_key':'private-contract-key'}),patch.object(edge,'infer_image',return_value=result),patch.object(edge,'extract_faces',return_value=[{'index':0}]),patch.object(edge,'signed_backend',side_effect=captured):
            response=await self.client.post('/detect',json={'session':'capture-test','sequence':1,'time':0,'image':'frame','captureFaces':True,'consent':True})
        self.assertEqual(response.status_code,200);data=response.json()
        try:
            person=json.loads(data['observation'])['detections'][0]
            self.assertEqual(person['gallerySubjectId'],'gallery-1');self.assertEqual(person['identityQuality'],'Unknown')
            self.assertNotIn('subjectId',person);self.assertNotIn('embedding',str(data));self.assertEqual(json.loads(data['observation'])['samplesAdded'],1)
            self.assertEqual(data['captureStatus'],'Completed');self.assertEqual(json.loads(data['observation'])['captureStatus'],'Completed')
        finally:edge.REVIEW_FRAMES.pop(data['reviewFrameId'],None)
    async def test_normal_detection_signs_face_coordinates_without_identity_or_embeddings(self):
        import hmac,json,numpy as np
        async def identity(_):return 'owner-a'
        edge.identity=identity;image=np.zeros((320,320,3),np.uint8);image[::2]=255
        detector=Mock();detector.detect.return_value=(None,np.array([[80,40,100,120,100,80,150,80,125,100,100,130,150,130,.99]],np.float32))
        with patch.dict(edge.CONFIG,{'detector_key':edge.rfdetr.MODEL_KEY,'signing_key':'face-test-key','ollama':None}),patch.object(edge,'FACE_DETECTOR',detector),patch.object(edge,'FACE_RECOGNIZER',None),patch.object(edge,'decode_image',return_value=image),patch.object(edge,'infer_pixels',return_value={'detections':[]}),patch.object(edge,'extract_faces',side_effect=AssertionError('未请求身份时禁止提取模板')):
            response=await self.client.post('/detect',json={'session':'face-contract','sequence':1,'time':0,'image':'frame','identity':False})
            self.assertEqual(response.status_code,200);result=response.json();frame=json.loads(result['observation'])
            try:
                self.assertEqual(frame['faceModel'],edge.FACE_DETECTION_MODEL)
                self.assertEqual(frame['detections'][0]['faceBox'],result['detections'][0]['faceBox'])
                self.assertEqual(frame['detections'][0]['evidenceKind'],'face')
                self.assertNotIn('embedding',result['observation']);self.assertNotIn('subjectId',result['observation'])
                signed=base64.b64encode(hmac.new(b'face-test-key',result['observation'].encode(),hashlib.sha256).digest()).decode()
                self.assertEqual(result['signature'],signed)
                frame['detections'][0]['faceBox']['x']=0
                forged=json.dumps(frame,separators=(',',':'))
                rejected=await self.client.post('/review',json={'observation':forged,'signature':signed,'reviewFrameId':result['reviewFrameId']})
                self.assertEqual(rejected.status_code,400)
            finally:edge.REVIEW_FRAMES.pop(result['reviewFrameId'],None)
    async def test_tracking_route_requires_identity_and_preserves_owner_and_no_store(self):
        body={'session':'current','source':'camera-a','generation':1,'sequence':1,'time':0,'image':'test'}
        with patch.object(edge,'TRACKING_SERVICE',Mock()):
            self.assertEqual((await self.client.post('/tracking-frames',json=body)).status_code,401)
        async def identity(_):return 'owner-a'
        edge.identity=identity
        service=Mock();service.locate=AsyncMock(return_value={'displayOnly':True,'people':[],'faces':[]})
        with patch.object(edge,'TRACKING_SERVICE',service):
            response=await self.client.post('/tracking-frames',json=body)
            self.assertEqual(response.status_code,200)
            self.assertEqual(response.headers['cache-control'],'no-store')
            service.locate.assert_awaited_once_with('owner-a',body)

    async def test_tracking_route_has_explicit_unavailable_and_busy_status(self):
        async def identity(_):return 'owner-a'
        edge.identity=identity
        with patch.object(edge,'TRACKING_SERVICE',None):
            self.assertEqual((await self.client.post('/tracking-frames',json={})).status_code,503)
        service=Mock();service.locate=AsyncMock(side_effect=edge.FaceLocationError(429,'上一帧未结束'))
        with patch.object(edge,'TRACKING_SERVICE',service):
            self.assertEqual((await self.client.post('/tracking-frames',json={})).status_code,429)

    async def test_tracking_capability_does_not_claim_model_accuracy(self):
        from types import SimpleNamespace
        async def identity(_):return 'owner-a'
        edge.identity=identity
        with patch.object(edge,'TRACKING_SERVICE',None):
            self.assertFalse((await self.client.get('/capabilities')).json()['serverTrackingReady'])
        service=SimpleNamespace(model='registered-model',model_sha='a'*64)
        with patch.object(edge,'TRACKING_SERVICE',service):
            cap=(await self.client.get('/capabilities')).json()
            self.assertTrue(cap['serverTrackingReady']);self.assertFalse(cap['serverTrackingAccuracyValidated'])
            self.assertEqual(cap['serverTrackingProtocol'],'VisionTrackingFrame/1')
            self.assertEqual(cap['serverTrackingAlgorithm'],edge.TRACKING_ALGORITHM)
            self.assertEqual(cap['serverTrackingTransport'],'direct');self.assertEqual(cap['serverTrackingMaxFps'],5)
            self.assertEqual(cap['serverTrackingModelSha256'],'a'*64)

    async def test_tracking_batch_route_binds_authenticated_owner_and_reports_unavailable(self):
        body={'session':'camera-a','source':'source-a','generation':1,'discontinuity':True,'frames':[]}
        with patch.object(edge,'TRACKING_BATCHES',Mock()):
            self.assertEqual((await self.client.post('/tracking-batches',json=body)).status_code,401)
        async def identity(_):return 'owner-a'
        edge.identity=identity
        with patch.object(edge,'TRACKING_BATCHES',None):
            self.assertEqual((await self.client.post('/tracking-batches',json=body)).status_code,503)
        batches=Mock();batches.submit=AsyncMock(return_value={'protocol':'VisionTrackingBatch/1','displayOnly':True,'frames':[]})
        with patch.object(edge,'TRACKING_BATCHES',batches):
            response=await self.client.post('/tracking-batches',json=body)
            self.assertEqual(response.status_code,200);self.assertEqual(response.headers['cache-control'],'no-store')
            batches.submit.assert_awaited_once_with('owner-a',body)

    async def test_single_tracking_route_shares_batch_admission(self):
        async def identity(_):return 'owner-a'
        edge.identity=identity
        batches=Mock();batches.single=AsyncMock(side_effect=edge.FaceLocationError(429,'上一批未完成'))
        service=Mock();service.locate=AsyncMock()
        with patch.object(edge,'TRACKING_SERVICE',service),patch.object(edge,'TRACKING_BATCHES',batches):
            response=await self.client.post('/tracking-frames',json={'session':'test'})
            self.assertEqual(response.status_code,429);batches.single.assert_awaited_once();service.locate.assert_not_awaited()

    async def test_health_identifies_pipeline_without_changing_weight_adapter(self):
        with patch.dict(edge.CONFIG,{'detector_key':edge.rfdetr.MODEL_KEY}):
            result=(await self.client.get('/health')).json()
            self.assertEqual(result['detector'],edge.rfdetr.MODEL_KEY)
            self.assertEqual(result['model'],edge.rfdetr.MODEL_KEY+'+tile-small-v2')
            self.assertEqual(result['nodeVersion'],'1.11.0')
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
            self.assertNotEqual(frame['model'],edge.rfdetr.MODEL_KEY);self.assertEqual(frame['nodeVersion'],'1.11.0')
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
