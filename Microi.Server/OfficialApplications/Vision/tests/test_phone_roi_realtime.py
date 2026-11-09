"""Actual RealtimeFrames lifecycle with synthetic JPEG/fake NN; not phone-use accuracy."""
import asyncio,hashlib,json,pathlib,sys,threading,unittest
import cv2,numpy as np
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
from realtime_frames import RealtimeFrames,RealtimeError,GRANT_PROTOCOL
from fov_person import ALGORITHM,MODEL_ARTIFACTS,NANO_SHA,validate_discovery_cursor
from current_phone_roi import S640_SHA256

class FrozenS:
    sha256=S640_SHA256
    def __init__(self):self.calls=0;self.entered=threading.Event();self.block=None;self.positive=True
    def objects(self,image):
        self.calls+=1;self.entered.set()
        if self.block:self.block.wait(3)
        h,w=image.shape[:2]
        return {'phones':[{'box':{'x':12/w,'y':20/h,'w':20/w,'h':20/h},'score':.65}] if self.positive else []}
class Fov:
    algorithm=ALGORITHM;model='fake-fov';sha256=NANO_SHA;supports_discovery=True
    model_artifacts=MODEL_ARTIFACTS;body_search_y_scale=1.5
    validate_discovery_cursor=staticmethod(validate_discovery_cursor)
    def __init__(self):self.fallback=FrozenS();self.rows=[{'box':{'x':.2,'y':.2,'w':.2,'h':.6},'score':.95}]
    def track_objects(self,image,previous,discovery_index,**kw):
        return {'people':self.rows,'trackCandidates':self.rows,'phones':[],'roiHints':[],'nextDiscoveryIndex':discovery_index+1}
class Lifecycle(unittest.IsolatedAsyncioTestCase):
    interval_seconds = 30
    async def asyncSetUp(self):
        self.wall=1000.;self.mono=0.;self.det=Fov();self.offers=[]
        async def phone(raw,person,phones):
            self.offers.append({'raw':raw,'person':person,'phones':phones})
            return {'status':'Unknown','reason':'SyntheticCandidateOnly'}
        self.service=RealtimeFrames({'tenant':'itdos','signing_key':'k'*64},self.det,lambda image:[],phone=phone,clock=lambda:self.wall,monotonic=lambda:self.mono)
        self.addAsyncCleanup(self.service.close)
        pixels=np.zeros((180,320,3),np.uint8);pixels[:,::2]=255
        self.raw=cv2.imencode('.jpg',pixels)[1].tobytes()
        self.grant={'protocol':GRANT_PROTOCOL,'tenant':'itdos','session':'a'*32,'source':'camera','actor':'b'*64,'issuedAtMs':1000000,'expiresAtMs':1030000,'sessionExpiresAtMs':1300000,'maxFrames':1200,'minIntervalMs':200,'maxLongEdge':1920,'nonce':'c'*32}
    def tick(self,dt=.3):
        self.wall+=dt;self.mono+=dt
        self.grant={**self.grant,'issuedAtMs':int(self.wall*1000),'expiresAtMs':int((self.wall+30)*1000)}
    async def send(self,n=1,t=1.,g=1):
        meta={'generation':g,'sequence':n,'time':t,'imageSha256':hashlib.sha256(self.raw).hexdigest()}
        return await self.service.frame(self.grant,meta,self.raw)
    async def test_current_roi_reaches_existing_gate_and_internal_fields_do_not_escape(self):
        packet=await self.send()
        await self.service.phone_task
        self.assertEqual(self.det.fallback.calls,1);self.assertEqual(len(self.offers),1)
        self.assertEqual(self.offers[0]['raw'],self.raw)
        self.assertEqual(self.offers[0]['person']['id'],packet['people'][0]['id'])
        self.assertEqual(self.offers[0]['phones'][0]['score'],.65)
        self.assertEqual(set(self.offers[0]['phones'][0]),{'box','score'})
        self.assertEqual(packet['people'][0]['phoneCandidate'],{'state':'PhoneVisible','score':.65,'sourceTime':1.})
        self.assertIsNone(packet['people'][0]['phoneUse']);self.assertEqual(packet['formalBehaviorCount'],0)
        encoded=json.dumps(packet)
        for private in ('phoneEvidence','phoneROI','reviewPersonId','selectedPersonIndex','nextCursor'):self.assertNotIn(private,encoded)
    async def test_reanchor_does_not_bypass_source_budget_and_missing_people_clear_candidate(self):
        await self.send();await self.service.phone_task
        self.tick(.3);self.det.rows=[]
        packet=await self.send(2,1.3)
        self.assertEqual(packet['people'],[]);self.assertEqual(self.det.fallback.calls,1)
        self.tick(min(4.,self.interval_seconds/2));self.det.rows=[{'box':{'x':.2,'y':.2,'w':.2,'h':.6},'score':.95}]
        packet=await self.send(3,5.3,g=2)
        self.assertEqual(self.det.fallback.calls,1);self.assertNotIn('phoneCandidate',packet['people'][0])
        self.tick(self.interval_seconds-self.mono+.3);await self.send(4,31.3,g=2)
        self.assertEqual(self.det.fallback.calls,2)
    async def test_close_during_extra_s_does_not_offer_vlm_or_release_native_early(self):
        self.det.fallback.block=threading.Event();frame=asyncio.create_task(self.send())
        for _ in range(100):
            if self.det.fallback.entered.is_set():break
            await asyncio.sleep(.002)
        self.assertTrue(self.det.fallback.entered.is_set())
        closing=asyncio.create_task(self.service.close_session(self.grant));await asyncio.sleep(.01)
        state=self.service.states[self.grant['session']]
        self.assertTrue(state['closed']);self.assertTrue(state['phoneROI']._closed)
        self.assertTrue(self.service.lock.locked());self.assertFalse(closing.done())
        self.det.fallback.block.set()
        with self.assertRaises(RealtimeError):await frame
        self.assertTrue((await closing)['nativeDrained']);self.assertEqual(self.offers,[])
        self.assertIsNone(state['phoneROI']);self.assertIsNone(state['result'])
    async def test_legacy_profile_has_no_source_roi_and_never_calls_extra_s(self):
        class Legacy:
            model='legacy';sha256='f'*64
            def objects(self,image,**kw):return {'people':[],'trackCandidates':[],'phones':[]}
        self.service.people=Legacy();await self.send()
        self.assertIsNone(self.service.states[self.grant['session']]['phoneROI'])
        self.assertEqual(self.det.fallback.calls,0);self.assertEqual(self.offers,[])

if __name__=='__main__':unittest.main()
