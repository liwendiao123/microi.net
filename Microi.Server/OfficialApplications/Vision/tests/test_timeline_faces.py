import asyncio,copy,json,sys,threading,unittest
from pathlib import Path
from types import SimpleNamespace
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'edge'))
from timeline_faces import TimelineFaces,IDENTITY_MODEL,GALLERY_MODEL
from timeline_jobs import TimelineError

class Operational(Exception):pass

class TimelineFaceTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.calls=[];self.extractions=[]
        self.face={'index':0,'embedding':[1]+[0]*127,'cropBase64':'private-image','faceBox':{'x':.1,'y':.1,'w':.2,'h':.2},'quality':{'width':90,'height':100,'sharpness':99,'faceScore':.99}}
        self.frame={'valid':True,'session':'s','sequence':1,'time':2.04,'frameId':'a'*32,'imageSha256':'b'*64,
                    'detections':[{'label':'person','identityQuality':'Qualified','subjectId':'old','subjectName':'old-name','gallerySubjectId':'old-gallery'}]}
        self.obj=SimpleNamespace(identity_policy=(('enabled',True),),capture_policy=(('enabled',True),))
        self.lock=asyncio.Lock();self.cancel=threading.Event()
        def extract(image,detections,capture):
            self.assertTrue(self.lock.locked());self.extractions.append((image,capture));return [copy.deepcopy(self.face)]
        async def backend(owner,context,payload):
            self.assertFalse(self.lock.locked());self.calls.append(copy.deepcopy(payload))
            if payload['action']=='MatchFaces':return {'Matches':[{'index':0,'subjectId':'person','subjectName':'not-authoritative','similarity':.8,'identityQuality':'Qualified'}]}
            return {'Matches':[{'index':0,'gallerySubjectId':'gallery','gallerySubjectName':'not-authoritative'}],'samplesAdded':1}
        async def blocking(fn,cancel):return fn()
        self.blocking=blocking;self.module=TimelineFaces(extract,backend,Operational)
    async def apply(self):await self.module.enrich('owner',self.obj,self.frame,'same-jpeg',{'authorization':'fixture'},self.blocking,self.lock,self.cancel)
    async def test_same_original_frame_private_atoms_public_projection_minimum(self):
        await self.apply();self.assertEqual(self.extractions,[('same-jpeg',True)])
        self.assertEqual([p['action'] for p in self.calls],['MatchFaces','CaptureFaces'])
        self.assertNotIn('cropBase64',json.dumps(self.calls[0]))
        self.assertEqual(self.calls[1]['frameId'],self.frame['frameId']);self.assertEqual(self.calls[1]['imageSha256'],self.frame['imageSha256'])
        self.assertEqual(self.frame['identityModel'],IDENTITY_MODEL);self.assertEqual(self.frame['galleryModel'],GALLERY_MODEL)
        self.assertEqual(self.frame['captureStatus'],'Completed');self.assertEqual(self.frame['samplesAdded'],1)
        self.assertEqual(self.frame['detections'][0]['subjectId'],'person');self.assertEqual(self.frame['detections'][0]['gallerySubjectId'],'gallery')
        for hidden in ('embedding','cropBase64','subjectName','gallerySubjectName','__backend'):self.assertNotIn(hidden,json.dumps(self.frame))
    async def test_disabled_or_invalid_removes_stale_identity_without_extracting(self):
        for valid in (True,False):
            self.obj.identity_policy=self.obj.capture_policy=(('enabled',False),);self.frame['valid']=valid
            await self.apply();self.assertEqual(self.frame['captureStatus'],'Disabled');self.assertNotIn('identityQuality',self.frame['detections'][0])
            self.assertNotIn('subjectId',self.frame['detections'][0])
        self.assertEqual(self.extractions,[]);self.assertEqual(self.calls,[])
    async def test_no_quality_face_is_unknown_no_fake_sample(self):
        self.module.extract=lambda *args:[];await self.apply()
        self.assertEqual(self.frame['captureStatus'],'NoEligibleFace');self.assertEqual(self.frame['samplesAdded'],0);self.assertEqual(self.calls,[])
    async def test_only_operational_archive_failure_degrades(self):
        backend=self.module.backend
        async def fail(owner,context,payload):
            if payload['action']=='CaptureFaces':raise Operational()
            return await backend(owner,context,payload)
        self.module.backend=fail;await self.apply()
        self.assertEqual(self.frame['captureStatus'],'Unavailable');self.assertEqual(self.frame['samplesAdded'],0)
        self.assertEqual(self.frame['detections'][0]['subjectId'],'person')
        async def rejected(*args):raise TimelineError(403,'FixtureRejected')
        self.module.backend=rejected
        with self.assertRaisesRegex(TimelineError,'FixtureRejected'):await self.apply()
    async def test_bad_identity_or_private_receipt_rejected(self):
        original=copy.deepcopy(self.frame)
        for value in ({'Matches':[],'__backend':{}},{'Matches':[{'index':1}]},{'Matches':[{'index':0,'subjectId':'x','similarity':.59,'identityQuality':'Qualified'}]}):
            self.frame=copy.deepcopy(original)
            async def response(*args):return value
            self.module.backend=response
            with self.assertRaises(TimelineError):await self.apply()
    async def test_cancel_before_side_effect_does_not_archive(self):
        self.cancel.set()
        with self.assertRaises(asyncio.CancelledError):await self.apply()
        self.assertEqual(self.calls,[])

if __name__=='__main__':unittest.main()
