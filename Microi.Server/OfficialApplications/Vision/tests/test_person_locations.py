"""当前帧通道的权限/并发/原帧签名，测试通过不代表模型精度通过。"""
import asyncio,base64,hashlib,hmac,importlib.util,json,pathlib,sys,unittest
from unittest.mock import AsyncMock,patch
import cv2,httpx,numpy as np
ROOT=pathlib.Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'edge'))
from person_locations import PersonLocations,PersonDetector,PROTOCOL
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
if __name__=='__main__':unittest.main()
