"""当前帧通道的权限/并发/原帧签名，测试通过不代表模型精度通过。"""
import asyncio,base64,hashlib,hmac,importlib.util,json,pathlib,sys,unittest
from unittest.mock import AsyncMock,patch
import cv2,httpx,numpy as np
ROOT=pathlib.Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'edge'))
from person_locations import PersonLocations,PersonDetector,RealtimePersonDetector,PROTOCOL
from face_locations import FaceLocationError
spec=importlib.util.spec_from_file_location('edge_person_location_test',ROOT/'edge/server.py');edge=importlib.util.module_from_spec(spec);spec.loader.exec_module(edge)
PERSON={'box':{'x':.1,'y':.1,'w':.2,'h':.5},'score':.95}
CONFIG={'tenant':'tenant-test','signing_key':'test-only-location-key'}
def body(width=960,usable=True):
    pixels=np.zeros((128,width,3),np.uint8)
    if usable:pixels[::2]=255
    _,encoded=cv2.imencode('.jpg',pixels)
    return {'session':'test-session','sequence':1,'time':935.5,'image':base64.b64encode(encoded).decode()}
class Detector:
    model='test-person-model';sha256='a'*64
    def __init__(self,result=None):self.result=result if result is not None else [PERSON];self.calls=0
    def __call__(self,image):self.calls+=1;return self.result
class PersonLocationTests(unittest.IsolatedAsyncioTestCase):
    def native_stub(self,digest,*,input_shape=None,input_type='tensor(float)',output_shape=None,output_type='tensor(float)'):
        from types import SimpleNamespace
        import tempfile
        from unittest.mock import Mock
        work=tempfile.TemporaryDirectory();self.addCleanup(work.cleanup)
        path=pathlib.Path(work.name)/'synthetic-model.onnx';path.write_bytes(b'synthetic fixture, not model weights')
        native=Mock()
        native.get_inputs.return_value=[SimpleNamespace(name='images',shape=input_shape or [1,3,1280,1280],type=input_type)]
        native.get_outputs.return_value=[SimpleNamespace(name='output',shape=output_shape or [1,33600,85],type=output_type)]
        return path,native,patch('person_locations.hashlib.file_digest',return_value=SimpleNamespace(hexdigest=lambda:digest))

    async def test_registered_original_native1280_remains_unvalidated_and_640_default_stays_intact(self):
        from builtin_models import MODEL_SPECS
        digest='b043286f955262e16f5a7dbf09f35511bf0cecc9591285ee71cfa1d71a956110'
        path,native,weight=self.native_stub(digest)
        with weight,patch('person_locations.ort.InferenceSession',return_value=native):detector=PersonDetector(path)
        self.assertEqual(detector.sha256,digest);self.assertEqual(detector.spec['size'],1280)
        self.assertFalse(detector.spec['decoded']);self.assertFalse(detector.spec['accuracyValidated'])
        self.assertEqual(detector.model,'yolox-s-coco-0.1.1rc0+current-person1280-v1')
        self.assertEqual(MODEL_SPECS['current_person_model']['sha256'],'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063')
        path,native,weight=self.native_stub(MODEL_SPECS['current_person_model']['sha256'],input_shape=[1,3,640,640])
        with weight,patch('person_locations.ort.InferenceSession',return_value=native):legacy=PersonDetector(path)
        self.assertEqual(legacy.spec['size'],640);self.assertEqual(legacy.model,'yolox-s-coco-0.1.1rc0+current-person-v1')
        native.run.assert_not_called()

    async def test_native1280_registration_rejects_input_dtype_and_non80_raw_output_contract(self):
        digest='b043286f955262e16f5a7dbf09f35511bf0cecc9591285ee71cfa1d71a956110'
        for changes in ({'input_shape':[1,3,640,640]},{'input_type':'tensor(float16)'},
                        {'output_shape':[1,33600,6]},{'output_shape':[1,8400,85]},{'output_type':'tensor(float16)'}):
            path,native,weight=self.native_stub(digest,**changes)
            with self.subTest(changes=changes),weight,patch('person_locations.ort.InferenceSession',return_value=native):
                with self.assertRaises(ValueError):PersonDetector(path)
                native.run.assert_not_called()

    async def test_native1280_uses_true_input_shape_with_original_bgr_thresholds_and_nms(self):
        digest='b043286f955262e16f5a7dbf09f35511bf0cecc9591285ee71cfa1d71a956110'
        path,native,weight=self.native_stub(digest)
        output=np.zeros((1,33600,85),np.float32)
        # 明确合成RAW合同夹具：不执行模型、不证明真实检测准确率。
        # 原NMSBoxes保留其score_threshold严格大于行为，不把精确等值当通过或改产品阈值。
        for index,label,score in ((6475,0,.501),(6476,0,.499),(6490,67,.301),(6491,67,.299)):
            output[0,index,:4]=[.5,.5,np.log(20/8),np.log(80/8)]
            output[0,index,4]=1;output[0,index,label+5]=score
        native.run.return_value=[output]
        with weight,patch('person_locations.ort.InferenceSession',return_value=native):detector=PersonDetector(path)
        image=np.zeros((720,1280,3),np.uint8);image[0,0]=[3,2,1]
        result=detector.objects(image);tensor=native.run.call_args.args[1]['images']
        self.assertEqual(tensor.shape,(1,3,1280,1280));self.assertEqual(tensor.dtype,np.float32)
        self.assertEqual(tensor[0,:,0,0].tolist(),[3,2,1]);self.assertTrue(np.all(tensor[0,:,1000,0]==114))
        self.assertEqual(len(result['people']),1);self.assertEqual(len(result['phones']),1)
        self.assertAlmostEqual(result['people'][0]['score'],.501);self.assertAlmostEqual(result['phones'][0]['score'],.301)

    async def test_signed_current_pts_has_separate_namespace_and_no_statistics_or_identity(self):
        detector=Detector([{**PERSON,'subjectName':'private','embedding':[1]}]);service=PersonLocations(CONFIG,detector,'test-node')
        try:
            request=body();result=await service.locate('ordinary-user',request)
            self.assertEqual((result['time'],result['sequence'],result['session']),(935.5,1,'test-session'))
            self.assertEqual(result['people'],[PERSON]);self.assertEqual(result['modelSha256'],'a'*64)
            self.assertEqual(result['imageSha256'],hashlib.sha256(request['image'].encode()).hexdigest())
            signature=base64.b64encode(hmac.new(CONFIG['signing_key'].encode(),(PROTOCOL+'\n'+result['observation']).encode(),hashlib.sha256).digest()).decode()
            self.assertEqual(result['signature'],signature);self.assertEqual(result['action'],'LocatePeople')
            for field in ('embedding','subjectName','attendance','phoneUse','helmet','detections'):self.assertNotIn(field,json.dumps(result))
        finally:await service.close()
    async def test_unknown_image_is_not_no_person(self):
        detector=Detector();service=PersonLocations(CONFIG,detector,'test-node')
        try:
            result=await service.locate('ordinary-user',body(usable=False));self.assertFalse(result['valid']);self.assertEqual(result['people'],[]);self.assertEqual(detector.calls,0)
        finally:await service.close()
    async def test_invalid_box_and_excess_dimensions_fail_closed(self):
        service=PersonLocations(CONFIG,Detector([{**PERSON,'box':{**PERSON['box'],'x':.95}}]),'test-node')
        try:
            with self.assertRaises(FaceLocationError) as error:await service.locate('owner',body())
            self.assertEqual(error.exception.status,502)
            with self.assertRaises(FaceLocationError) as error:await service.locate('owner',body(1281))
            self.assertEqual(error.exception.status,400)
        finally:await service.close()
    async def test_real_identity_required_while_old_timeline_lock_does_not_block(self):
        service=PersonLocations(CONFIG,Detector(),'test-node');locked=asyncio.Lock();await locked.acquire()
        try:
            with patch.object(edge,'PERSON_LOCATIONS',service),patch.object(edge,'INFER_LOCK',locked),patch.object(edge,'identity',AsyncMock(return_value='ordinary-user')):
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=edge.app),base_url='http://test') as client:
                    response=await client.post('/person-locations',json=body());self.assertEqual(response.status_code,200);self.assertTrue(locked.locked());self.assertEqual(response.headers['cache-control'],'no-store')
            with patch.object(edge,'identity',AsyncMock(side_effect=edge.HTTPException(401,'invalid'))):
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=edge.app),base_url='http://test') as client:self.assertEqual((await client.post('/person-locations',json=body())).status_code,401)
        finally:locked.release();await service.close()
    async def test_unknown_model_hash_is_rejected_before_loading_native_runtime(self):
        import tempfile
        with tempfile.TemporaryDirectory() as folder:
            path=pathlib.Path(folder)/'candidate.onnx';path.write_bytes(b'not-approved')
            with patch('person_locations.ort.InferenceSession') as load:
                with self.assertRaises(ValueError):PersonDetector(path)
                load.assert_not_called()

    async def test_rf_nano_fixed_export_preprocessing_and_coco91_phone_mapping(self):
        from types import SimpleNamespace
        digest='3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2'
        path,native,weight=self.native_stub(digest,input_shape=[1,3,384,384])
        native.get_outputs.return_value=[SimpleNamespace(shape=[1,300,4],type='tensor(float)'),SimpleNamespace(shape=[1,300,91],type='tensor(float)')]
        boxes=np.zeros((1,300,4),np.float32);logits=np.full((1,300,91),-20,np.float32)
        for index,label,score in ((0,1,.9),(1,77,.8),(2,1,.4)):
            boxes[0,index]=[.1+index*.3,.5,.2,.4];logits[0,index,label]=np.log(score/(1-score))
        native.run.return_value=[boxes,logits]
        with weight,patch('person_locations.ort.InferenceSession',return_value=native):detector=PersonDetector(path)
        image=np.full((90,160,3),[3,2,1],np.uint8);objects=detector.objects(image,track_candidates=True)
        tensor=native.run.call_args.args[1]['images']
        expected=(np.array([1,2,3],np.float32)/255-np.array([.485,.456,.406]))/np.array([.229,.224,.225])
        np.testing.assert_allclose(tensor[0,:,0,0],expected,atol=1e-6)
        self.assertEqual(tensor.shape,(1,3,384,384));self.assertEqual(len(objects['people']),1)
        self.assertEqual(len(objects['phones']),1);self.assertEqual(len(objects['trackCandidates']),2)
        self.assertAlmostEqual(objects['people'][0]['box']['x'],0,places=5)
        native.run.return_value=[boxes,np.zeros((1,300,80),np.float32)]
        with self.assertRaises(FaceLocationError):detector.objects(image)

    async def test_rf_nano_rejects_wrong_output_contract_before_inference(self):
        digest='3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2'
        path,native,weight=self.native_stub(digest,input_shape=[1,3,384,384],output_shape=[1,300,4])
        with weight,patch('person_locations.ort.InferenceSession',return_value=native):
            with self.assertRaises(ValueError):PersonDetector(path)
        native.run.assert_not_called()

    async def test_realtime_rescue_rejects_unconfirmed_new_seed_and_does_not_reinfer_stable_tracks(self):
        from unittest.mock import Mock
        primary=Mock(sha256='3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2',model='rf-fixture')
        backup=Mock(sha256='c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063')
        primary.objects.return_value={'trackCandidates':[PERSON],'people':[PERSON],'phones':[]}
        backup.objects.return_value={'trackCandidates':[],'people':[],'phones':[]}
        detector=RealtimePersonDetector(primary,backup)
        self.assertEqual(detector.track_objects(None,[])['trackCandidates'],[])
        primary.objects.return_value={'trackCandidates':[PERSON],'people':[PERSON],'phones':[]}
        backup.objects.reset_mock()
        self.assertEqual(detector.track_objects(None,[PERSON['box']])['trackCandidates'],[PERSON])
        backup.objects.assert_not_called()
        weak={**PERSON,'score':.2}
        primary.objects.return_value={'trackCandidates':[weak],'people':[],'phones':[]}
        backup.objects.return_value={'trackCandidates':[PERSON]}
        self.assertEqual(detector.track_objects(None,[PERSON['box']])['trackCandidates'],[PERSON])
        primary.objects.return_value={'trackCandidates':[PERSON],'people':[PERSON],'phones':[]}
        backup.objects.return_value={'trackCandidates':[{**weak,'score':.3}]}
        self.assertEqual(detector.track_objects(None,[])['trackCandidates'],[PERSON])

    async def test_realtime_rescue_rejects_unregistered_model_pair(self):
        from unittest.mock import Mock
        with self.assertRaises(ValueError):RealtimePersonDetector(Mock(sha256='a'*64),Mock(sha256='b'*64))

    async def test_strong_visible_partial_body_can_continue_only_an_existing_person(self):
        from unittest.mock import Mock
        primary=Mock(sha256='3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2',model='rf-fixture')
        backup=Mock(sha256='c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063')
        primary.objects.return_value={'trackCandidates':[],'people':[],'phones':[]}
        partial={'box':{'x':.12,'y':.08,'w':.1,'h':.1},'score':.8}
        backup.objects.return_value={'trackCandidates':[partial]}
        detector=RealtimePersonDetector(primary,backup)
        self.assertEqual(detector.track_objects(None,[])['trackCandidates'],[])
        self.assertEqual(detector.track_objects(None,[PERSON['box']])['trackCandidates'],[partial])
if __name__=='__main__':unittest.main()
