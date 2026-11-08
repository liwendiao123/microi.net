"""当前帧通道的权限/并发/原帧签名，测试通过不代表模型精度通过。"""
import asyncio,base64,hashlib,hmac,importlib.util,json,pathlib,sys,unittest
from unittest.mock import AsyncMock,patch
import cv2,httpx,numpy as np
ROOT=pathlib.Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'edge'))
from person_locations import (PersonLocations,PersonDetector,RealtimePersonDetector,PROTOCOL,
                              discovery_regions,discovery_plan,remap_objects,confirmation_region,
                              regional_objects,maintenance_region,maintenance_padding,grouped_confirmation_regions,merge_current_detections,
                              box_iou,body_search_iou,adequate_body_detection,body_associations,edge_discovery_view)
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

    async def test_spatial_regions_cover_landscape_portrait_square_without_scene_coordinates(self):
        for width,height,count in ((1280,720,4),(720,1280,4),(720,720,4),(16,16,1)):
            regions=discovery_regions(width,height);self.assertEqual(len(regions),count)
            coverage=np.zeros((height,width),bool)
            for x,y,w,h in regions:
                self.assertGreaterEqual(min(x,y),0);self.assertLessEqual(x+w,width);self.assertLessEqual(y+h,height)
                coverage[y:y+h,x:x+w]=True
            self.assertTrue(coverage.all())

    async def test_spatial_mapping_preserves_actual_body_and_phone_bounds(self):
        row={'box':{'x':.2,'y':.25,'w':.1,'h':.2},'score':.8}
        result=remap_objects({'people':[row],'trackCandidates':[row],'phones':[row]},(512,0,768,720),1280,720)
        for key in result:
            self.assertAlmostEqual(result[key][0]['box']['x'],.52)
            self.assertAlmostEqual(result[key][0]['box']['w'],.06)
            self.assertAlmostEqual(result[key][0]['box']['y'],.25)
            self.assertAlmostEqual(result[key][0]['box']['h'],.2)
        edge=confirmation_region({'x':.95,'y':.9,'w':.05,'h':.1},1280,720)
        self.assertEqual(edge[0]+edge[2],1280);self.assertEqual(edge[1]+edge[3],720)
        self.assertGreaterEqual(edge[2],192)

    def spatial_stubs(self):
        from unittest.mock import Mock
        primary=Mock(sha256='3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2',model='rf-fixture')
        fallback=Mock(sha256='c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063')
        empty={'trackCandidates':[],'people':[],'phones':[]}
        primary.objects.return_value=empty;fallback.objects.return_value=empty
        return primary,fallback,empty

    async def test_spatial_new_person_missing_from_global_requires_current_independent_roi(self):
        primary,fallback,empty=self.spatial_stubs()
        # 合成检测合同：全图没有人，当前右上带灰边视图才有候选；不执行真实模型。
        crop={'box':{'x':486.4/768,'y':236/544,'w':64/768,'h':108/544},'score':.9}
        discovered={'trackCandidates':[crop],'people':[crop],'phones':[]}
        primary.objects.side_effect=[empty,discovered,empty]
        image=np.zeros((720,1280,3),np.uint8);detector=RealtimePersonDetector(primary,fallback)
        denied=detector.track_objects(image,[],discovery_index=1)
        self.assertEqual(denied['people'],[])
        confirm={'box':{'x':.35,'y':.27,'w':.27,'h':.46},'score':.8}
        primary.objects.side_effect=[empty,discovered,{'trackCandidates':[confirm],'people':[confirm],'phones':[]}]
        accepted=detector.track_objects(image,[],discovery_index=1)
        self.assertEqual(len(accepted['people']),1)
        self.assertAlmostEqual(accepted['people'][0]['box']['x'],.88)
        self.assertAlmostEqual(accepted['people'][0]['box']['w'],.05)
        self.assertEqual(accepted['nextDiscoveryIndex'],2);self.assertTrue(detector.supports_discovery)

    async def test_spatial_strong_current_view_is_not_suppressed_by_unseeded_global_weak_box(self):
        primary,fallback,empty=self.spatial_stubs();detector=RealtimePersonDetector(primary,fallback)
        weak={'box':{'x':.88,'y':.15,'w':.05,'h':.15},'score':.55}
        crop={'box':{'x':486.4/768,'y':236/544,'w':64/768,'h':108/544},'score':.9}
        confirm={'box':{'x':.35,'y':.27,'w':.27,'h':.46},'score':.8}
        primary.objects.side_effect=[{'trackCandidates':[weak],'people':[weak],'phones':[]},
                                     {'trackCandidates':[crop],'people':[crop],'phones':[]},
                                     {'trackCandidates':[confirm],'people':[confirm],'phones':[]}]
        found=detector.track_objects(np.zeros((720,1280,3),np.uint8),[],discovery_index=1)
        self.assertEqual(len(found['people']),1);self.assertEqual(found['people'][0]['score'],.9)
        self.assertEqual(primary.objects.call_count,3);fallback.objects.assert_not_called()
        primary.objects.side_effect=[{'trackCandidates':[weak],'people':[weak],'phones':[]},
                                     {'trackCandidates':[crop],'people':[crop],'phones':[]},empty]
        rejected=detector.track_objects(np.zeros((720,1280,3),np.uint8),[],discovery_index=1)
        self.assertFalse(any(row['score']>=.6 for row in rejected['trackCandidates']))

    async def test_spatial_previous_only_selects_current_recheck_and_never_replays_old_box(self):
        primary,fallback,empty=self.spatial_stubs();detector=RealtimePersonDetector(primary,fallback)
        image=np.zeros((720,1280,3),np.uint8)
        prior={'x':.88,'y':.15,'w':.05,'h':.15}
        crop={'box':{'x':.35,'y':.27,'w':.27,'h':.46},'score':.8}
        primary.objects.side_effect=[empty,{'trackCandidates':[crop],'people':[crop],'phones':[]},empty]
        found=detector.track_objects(image,[prior],discovery_index=0)
        self.assertEqual(len(found['people']),1);self.assertEqual(primary.objects.call_count,3)
        self.assertAlmostEqual(found['people'][0]['box']['w'],.27*238/1280)
        fallback.objects.assert_not_called()
        primary.objects.side_effect=None;primary.objects.return_value=empty
        gone=detector.track_objects(image,[prior],discovery_index=1)
        self.assertEqual(gone['trackCandidates'],[]);self.assertEqual(gone['people'],[])

    async def test_spatial_real_current_low_detection_continues_old_track_without_redundant_roi(self):
        primary,fallback,empty=self.spatial_stubs();detector=RealtimePersonDetector(primary,fallback)
        weak={**PERSON,'score':.2}
        primary.objects.side_effect=[{'trackCandidates':[weak],'people':[],'phones':[]},empty]
        result=detector.track_objects(np.zeros((720,1280,3),np.uint8),[PERSON['box']],discovery_index=1)
        self.assertEqual(result['trackCandidates'],[weak]);self.assertEqual(result['people'],[])
        self.assertEqual(primary.objects.call_count,2);fallback.objects.assert_not_called()

    async def test_spatial_low_half_body_is_refined_in_current_roi_instead_of_shrinking_tracking_box(self):
        primary,fallback,empty=self.spatial_stubs();detector=RealtimePersonDetector(primary,fallback)
        prior={'x':.88,'y':.15,'w':.05,'h':.15}
        half={'box':{'x':.88,'y':.21,'w':.05,'h':.09},'score':.25}
        refined={'box':{'x':.35,'y':.27,'w':.27,'h':.46},'score':.8}
        global_view={'trackCandidates':[half],'people':[],'phones':[]}
        roi={'trackCandidates':[refined],'people':[refined],'phones':[]}
        primary.objects.side_effect=[global_view,roi,empty]
        result=detector.track_objects(np.zeros((720,1280,3),np.uint8),[prior],discovery_index=0)
        self.assertEqual(primary.objects.call_count,3);self.assertEqual(len(result['trackCandidates']),1)
        self.assertEqual(result['trackCandidates'][0]['score'],.8)
        self.assertAlmostEqual(result['trackCandidates'][0]['box']['h'],.46*238/720)
        primary.objects.side_effect=[global_view,empty,empty]
        missing=detector.track_objects(np.zeros((720,1280,3),np.uint8),[prior],discovery_index=0)
        self.assertEqual(missing['trackCandidates'],[])

    async def test_spatial_one_current_roi_upgrades_adjacent_known_whole_body_without_extra_inference(self):
        primary,fallback,empty=self.spatial_stubs();detector=RealtimePersonDetector(primary,fallback)
        first={'x':.83,'y':.15,'w':.05,'h':.15};second={'x':.88,'y':.15,'w':.05,'h':.15}
        weak={'box':first,'score':.2};half={'box':{'x':.88,'y':.21,'w':.05,'h':.09},'score':.25}
        whole_first={'box':{'x':.1,'y':.27,'w':.27,'h':.46},'score':.85}
        whole_second={'box':{'x':.35,'y':.27,'w':.27,'h':.46},'score':.8}
        global_view={'trackCandidates':[weak,half],'people':[],'phones':[]}
        roi={'trackCandidates':[whole_first,whole_second],'people':[whole_first,whole_second],'phones':[]}
        primary.objects.side_effect=[global_view,roi,empty]
        result=detector.track_objects(np.zeros((720,1280,3),np.uint8),[first,second],discovery_index=0)
        self.assertEqual(primary.objects.call_count,3)
        self.assertEqual(sorted(row['score'] for row in result['trackCandidates']),[.8,.85])
        clipped_first={**whole_first,'box':{**whole_first['box'],'y':.55,'h':.2}}
        primary.objects.reset_mock();primary.objects.side_effect=[global_view,
            {'trackCandidates':[clipped_first,whole_second],'people':[clipped_first,whole_second],'phones':[]},empty]
        clipped=detector.track_objects(np.zeros((720,1280,3),np.uint8),[first,second],discovery_index=0)
        self.assertEqual(primary.objects.call_count,3)
        self.assertEqual(sorted(row['score'] for row in clipped['trackCandidates']),[.2,.8])

    async def test_spatial_cursor_is_call_scoped_and_independent_confirmation_work_is_bounded(self):
        primary,fallback,empty=self.spatial_stubs();detector=RealtimePersonDetector(primary,fallback)
        rows=[{'box':{'x':.25+i*.2,'y':.25+i*.1,'w':.05,'h':.1},'score':.9} for i in range(3)]
        discovered={'trackCandidates':rows,'people':rows,'phones':[]}
        primary.objects.side_effect=[empty,discovered,empty]
        image=np.zeros((720,1280,3),np.uint8)
        self.assertEqual(detector.track_objects(image,[],discovery_index=0)['nextDiscoveryIndex'],1)
        self.assertEqual(primary.objects.call_count,3)
        # 同一个detector不拥有共享扫描相位：另一会话的0仍从自己的第一区开始。
        primary.objects.side_effect=[empty,discovered,empty]
        self.assertEqual(detector.track_objects(image,[],discovery_index=0)['nextDiscoveryIndex'],1)
        for cursor in (True,-1,1.5):
            with self.assertRaises(ValueError):detector.track_objects(image,[],discovery_index=cursor)

    async def test_spatial_dedup_keeps_full_body_and_merges_same_phone_from_overlap(self):
        full={'box':{'x':.2,'y':.2,'w':.1,'h':.4},'score':.7}
        half={'box':{'x':.2,'y':.2,'w':.1,'h':.2},'score':.95}
        self.assertEqual(merge_current_detections([full,half],preserve_first=True),[full])
        self.assertEqual(merge_current_detections([full,{**full,'score':.9}])[0]['score'],.9)
        weak={**full,'score':.55}
        self.assertEqual(merge_current_detections([weak,{**full,'score':.9}],preserve_first=True)[0]['score'],.9)
        body={'box':{'x':.291,'y':.682,'w':.07,'h':.221},'score':.71}
        legs={'box':{'x':.301,'y':.822,'w':.048,'h':.083},'score':.76}
        self.assertEqual(merge_current_detections([legs,body],preserve_first=True),[body])

    async def test_spatial_padding_cannot_emit_body_or_phone_in_synthetic_pixels(self):
        from unittest.mock import Mock
        actual={'box':{'x':.5,'y':.5,'w':.2,'h':.3},'score':.8}
        gray={'box':{'x':0,'y':0,'w':.1,'h':.1},'score':.99}
        detector=Mock();detector.objects.return_value={'trackCandidates':[actual,gray],'people':[actual,gray],'phones':[actual,gray]}
        mapped=regional_objects(detector,np.zeros((720,1280,3),np.uint8),(768,432,512,288),.25)
        for key,rows in mapped.items():
            self.assertEqual(len(rows),1)
            self.assertAlmostEqual(rows[0]['box']['x'],.8);self.assertAlmostEqual(rows[0]['box']['y'],.8)
            self.assertAlmostEqual(rows[0]['box']['w'],.12);self.assertAlmostEqual(rows[0]['box']['h'],.2)
        self.assertEqual(len(discovery_plan(1280,720)),8)

    async def test_spatial_group_budget_merges_regions_without_losing_requested_centers(self):
        boxes=[{'x':i%5*.2,'y':i//5*.2,'w':.05,'h':.1} for i in range(20)]
        groups=grouped_confirmation_regions(boxes,1280,720)
        self.assertLessEqual(len(groups),4)
        for box in boxes:
            cx=(box['x']+box['w']/2)*1280;cy=(box['y']+box['h']/2)*720
            self.assertTrue(any(x<=cx<=x+w and y<=cy<=y+h for x,y,w,h in groups))

    async def test_yolox_spatial_baseline_uses_one_full_pass_and_does_not_seed_duplicate_body_parts(self):
        primary,fallback,empty=self.spatial_stubs()
        partial={'box':{'x':.1,'y':.4,'w':.1,'h':.3},'score':.65}
        fallback.objects.return_value={'trackCandidates':[PERSON,partial],'people':[PERSON,partial],'phones':[]}
        detector=RealtimePersonDetector(primary,fallback,spatial_baseline='yolox')
        result=detector.track_objects(np.zeros((720,1280,3),np.uint8),[],discovery_index=0)
        self.assertEqual(result['people'],[PERSON]);self.assertEqual(fallback.objects.call_count,1)
        self.assertEqual(primary.objects.call_count,1)
        self.assertIn('yolox-s-base-v2',detector.model)

    async def test_yolox_mid_proposal_requires_actual_nano_roi_and_accepts_refined_whole_body(self):
        primary,fallback,empty=self.spatial_stubs()
        proposal={'box':{'x':.5,'y':.4,'w':.1,'h':.2},'score':.59}
        fallback.objects.return_value={'trackCandidates':[proposal],'people':[proposal],'phones':[]}
        strong={'box':{'x':.1,'y':.1,'w':.8,'h':.8},'score':.8}
        primary.objects.side_effect=[empty,{'trackCandidates':[strong],'people':[strong],'phones':[]}]
        detector=RealtimePersonDetector(primary,fallback,spatial_baseline='yolox')
        result=detector.track_objects(np.zeros((720,1280,3),np.uint8),[],discovery_index=0)
        self.assertEqual(len(result['people']),1);self.assertEqual(result['people'][0]['score'],.8)
        self.assertGreater(result['people'][0]['box']['h'],proposal['box']['h'])
        self.assertEqual(primary.objects.call_count,2);self.assertEqual(fallback.objects.call_count,1)

    async def test_edge_half_body_maintenance_preserves_generic_broad_current_context(self):
        box={'x':.864,'y':.871,'w':.062,'h':.129}
        self.assertEqual(maintenance_region(box,1280,720),(768,432,512,288))
        self.assertEqual(maintenance_region(box,1920,1080),(1152,648,768,432))

    async def test_new_edge_person_has_second_plain_context_while_internal_false_object_cannot_bypass_roi(self):
        primary,fallback,empty=self.spatial_stubs();detector=RealtimePersonDetector(primary,fallback)
        edge={'box':{'x':465.92/768,'y':323.12/544,'w':79.36/768,'h':92.88/544},'score':.65}
        plain={'box':{'x':.66,'y':.6775,'w':.155,'h':.3225},'score':.4}
        primary.objects.side_effect=[empty,{'trackCandidates':[edge],'people':[edge],'phones':[]},empty,
                                     {'trackCandidates':[plain],'people':[],'phones':[]}]
        result=detector.track_objects(np.zeros((720,1280,3),np.uint8),[],discovery_index=3)
        self.assertEqual(primary.objects.call_count,4);self.assertEqual(len(result['people']),1)
        self.assertEqual(result['people'][0]['score'],.65);fallback.objects.assert_not_called()
        internal={'box':{'x':.775,'y':388.64/544,'w':.04,'h':27.36/544},'score':.75}
        primary.objects.reset_mock();primary.objects.side_effect=[empty,
            {'trackCandidates':[internal],'people':[internal],'phones':[]},empty]
        rejected=detector.track_objects(np.zeros((720,1280,3),np.uint8),[],discovery_index=0)
        self.assertEqual(primary.objects.call_count,3);self.assertEqual(rejected['people'],[])

    async def test_boundary_low_global_box_requires_current_strong_context_and_same_frame_region_is_reused(self):
        primary,fallback,empty=self.spatial_stubs();detector=RealtimePersonDetector(primary,fallback,spatial_baseline='yolox')
        box={'x':.864,'y':.871,'w':.062,'h':.129};weak={'box':box,'score':.12}
        fallback.objects.return_value={'trackCandidates':[weak],'people':[],'phones':[]}
        edge={'box':{'x':465.92/768,'y':323.12/544,'w':79.36/768,'h':92.88/544},'score':.65}
        primary.objects.return_value={'trackCandidates':[edge],'people':[edge],'phones':[]}
        result=detector.track_objects(np.zeros((720,1280,3),np.uint8),[box],discovery_index=3)
        self.assertEqual(primary.objects.call_count,1);self.assertEqual(fallback.objects.call_count,1)
        self.assertEqual(len(result['people']),1);self.assertEqual(result['people'][0]['score'],.65)

    async def test_small_people_share_fixed_current_context_and_different_contexts_are_not_joined(self):
        first={'x':.751,'y':.142,'w':.016,'h':.066};second={'x':.786,'y':.144,'w':.015,'h':.067}
        self.assertEqual(maintenance_region(first,1280,720),(768,0,512,288))
        self.assertEqual(maintenance_region(second,1280,720),(768,0,512,288))
        self.assertEqual(grouped_confirmation_regions([first,second],1280,720),[(768,0,512,288)])
        self.assertEqual(maintenance_padding((768,0,512,288),1280,720),.25)
        welder={'x':.172,'y':.56,'w':.035,'h':.12};edge={'x':.864,'y':.871,'w':.062,'h':.129}
        groups=grouped_confirmation_regions([welder,edge],1280,720)
        self.assertEqual(len(groups),2)
        self.assertIn((0,288,768,432),groups);self.assertIn((768,432,512,288),groups)
        self.assertEqual(maintenance_padding((0,288,768,432),1280,720),0)

    async def test_current_shifted_body_uses_same_search_as_tracker_and_keeps_original_weak_box(self):
        primary,fallback,empty=self.spatial_stubs()
        detector=RealtimePersonDetector(primary,fallback,spatial_baseline='yolox')
        prior={'x':.2,'y':.2,'w':.02,'h':.06}
        current={'box':{'x':.214,'y':.2,'w':.02,'h':.06},'score':.4}
        self.assertLess(box_iou(prior,current['box']),.3)
        self.assertGreater(body_search_iou(prior,current['box']),.3)
        self.assertTrue(adequate_body_detection(prior,current))
        located={'trackCandidates':[current],'people':[],'phones':[]}
        with patch('person_locations.regional_objects',return_value=located):
            result=detector.track_objects(np.zeros((720,1280,3),np.uint8),[prior],discovery_index=0)
        self.assertEqual(result['trackCandidates'],[current]);self.assertEqual(result['people'],[])
        # 同一个弱框无已有目标时仍不能新建人，不因关联扩窗降低新轨迹阈值。
        with patch('person_locations.regional_objects',return_value=located):
            unseeded=detector.track_objects(np.zeros((720,1280,3),np.uint8),[],discovery_index=0)
        self.assertEqual(unseeded['trackCandidates'],[])
        with patch('person_locations.regional_objects',return_value=empty):
            missing=detector.track_objects(np.zeros((720,1280,3),np.uint8),[prior],discovery_index=0)
        self.assertEqual(missing['trackCandidates'],[])

    async def test_known_shifted_yolox_mid_body_does_not_repeat_novel_roi(self):
        primary,fallback,empty=self.spatial_stubs()
        detector=RealtimePersonDetector(primary,fallback,spatial_baseline='yolox')
        prior={'x':.2,'y':.2,'w':.02,'h':.06}
        current={'box':{'x':.214,'y':.2,'w':.02,'h':.06},'score':.62}
        fallback.objects.return_value={'trackCandidates':[current],'people':[current],'phones':[]}
        result=detector.track_objects(np.zeros((720,1280,3),np.uint8),[prior],discovery_index=0)
        self.assertEqual(result['people'],[current]);self.assertEqual(primary.objects.call_count,1)
        self.assertEqual(fallback.objects.call_count,1)

    async def test_body_search_keeps_vertical_and_full_body_quality_gates(self):
        prior={'x':.2,'y':.2,'w':.02,'h':.1}
        for box in ({**prior,'x':.25},{**prior,'y':.31}):
            self.assertLess(body_search_iou(prior,box),.3)
        partial={'box':{**prior,'x':.214,'y':.24,'h':.06},'score':.8}
        self.assertGreater(body_search_iou(prior,partial['box']),.3)
        self.assertFalse(adequate_body_detection(prior,partial))

    async def test_one_current_body_cannot_exempt_two_adjacent_people_from_maintenance(self):
        first={'x':.83,'y':.15,'w':.05,'h':.15};second={**first,'x':.88}
        current={'box':first,'score':.2}
        self.assertTrue(adequate_body_detection(second,current))
        priors,rows=body_associations([first,second],[current])
        self.assertEqual(priors,{0});self.assertEqual(rows,{0})

    async def test_spatial_background_weak_review_cannot_trigger_extra_yolox_rescue(self):
        primary,fallback,empty=self.spatial_stubs();detector=RealtimePersonDetector(primary,fallback)
        proposed={'box':{'x':.25,'y':.25,'w':.05,'h':.1},'score':.8}
        weak={'box':{'x':.1,'y':.1,'w':.1,'h':.2},'score':.2}
        primary.objects.side_effect=[empty,{'trackCandidates':[proposed],'people':[proposed],'phones':[]},
                                     {'trackCandidates':[weak],'people':[],'phones':[]}]
        result=detector.track_objects(np.zeros((720,1280,3),np.uint8),[],discovery_index=0)
        self.assertEqual(result['people'],[]);self.assertEqual(primary.objects.call_count,3)
        fallback.objects.assert_not_called()

    async def test_global_yolox_proposal_keeps_rescue_and_priority_over_spatial_background(self):
        primary,fallback,empty=self.spatial_stubs()
        detector=RealtimePersonDetector(primary,fallback,spatial_baseline='yolox')
        proposal={'box':{'x':.5,'y':.4,'w':.1,'h':.2},'score':.59}
        background={'box':{'x':.25,'y':.25,'w':.05,'h':.1},'score':.95}
        weak={'box':{'x':.1,'y':.1,'w':.8,'h':.8},'score':.2};strong={**weak,'score':.8}
        fallback.objects.side_effect=[{'trackCandidates':[proposal],'people':[proposal],'phones':[]},
                                      {'trackCandidates':[strong],'people':[strong],'phones':[]}]
        primary.objects.side_effect=[{'trackCandidates':[background],'people':[background],'phones':[]},
                                     {'trackCandidates':[weak],'people':[],'phones':[]}]
        result=detector.track_objects(np.zeros((720,1280,3),np.uint8),[],discovery_index=0)
        self.assertEqual(primary.objects.call_count,2);self.assertEqual(fallback.objects.call_count,2)
        self.assertEqual(primary.objects.call_args.args[0].shape[:2],(317,317))
        self.assertEqual(len(result['people']),1);self.assertEqual(result['people'][0]['score'],.8)

    async def test_edge_weak_only_prioritizes_existing_view_in_slot_zero_without_starving_other_slots(self):
        primary,fallback,empty=self.spatial_stubs()
        detector=RealtimePersonDetector(primary,fallback,spatial_baseline='yolox')
        weak={'box':{'x':.8686,'y':.8275,'w':.058,'h':.1713},'score':.122}
        fallback.objects.return_value={'trackCandidates':[weak],'people':[],'phones':[]}
        plan=discovery_plan(1280,720)
        for cursor in range(8):
            with self.subTest(cursor=cursor),patch('person_locations.regional_objects',return_value=empty) as region:
                result=detector.track_objects(np.zeros((720,1280,3),np.uint8),[],discovery_index=cursor)
                self.assertEqual(region.call_count,1)
                expected=plan[3] if cursor==0 else plan[cursor]
                self.assertEqual(region.call_args.args[2:],expected)
                self.assertEqual(result['nextDiscoveryIndex'],(cursor+1)%8)
                self.assertEqual(result['people'],[])

    async def test_edge_weak_priority_preserves_independent_current_confirmation_and_fan_rejection(self):
        primary,fallback,empty=self.spatial_stubs()
        detector=RealtimePersonDetector(primary,fallback,spatial_baseline='yolox')
        image=np.zeros((720,1280,3),np.uint8)
        edge={'box':{'x':.8686,'y':.8275,'w':.058,'h':.1713},'score':.122}
        strong={**edge,'score':.7};confirm={**edge,'score':.4}
        fallback.objects.return_value={'trackCandidates':[edge],'people':[],'phones':[]}
        with patch('person_locations.regional_objects',side_effect=[
                {'trackCandidates':[strong],'people':[strong],'phones':[]},
                {'trackCandidates':[confirm],'people':[],'phones':[]}]) as region:
            found=detector.track_objects(image,[],discovery_index=0)
        self.assertEqual(region.call_count,2);self.assertEqual(found['people'],[strong])
        # 真实录像中的底边风扇弱框也能选中视图，但独立当前ROI为空仍不能新建人。
        fan={'box':{'x':.2681,'y':.8205,'w':.0374,'h':.1753},'score':.204}
        fallback.objects.return_value={'trackCandidates':[fan],'people':[],'phones':[]}
        self.assertEqual(edge_discovery_view([fan],1280,720),discovery_plan(1280,720)[2])
        with patch('person_locations.regional_objects',side_effect=[
                {'trackCandidates':[{**fan,'score':.8}],'people':[{**fan,'score':.8}],'phones':[]},empty,empty]) as region:
            rejected=detector.track_objects(image,[],discovery_index=0)
        self.assertEqual(region.call_count,3)
        self.assertEqual(rejected['people'],[])
        self.assertTrue(all(row['score']<.6 for row in rejected['trackCandidates']))
        internal={'box':{'x':.4,'y':.4,'w':.05,'h':.2},'score':.3}
        self.assertIsNone(edge_discovery_view([internal],1280,720))
if __name__=='__main__':unittest.main()
