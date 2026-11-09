"""Real service lifecycle with synthetic JPEG/fake detector; no model inference or server."""
import asyncio,gc,hashlib,json,pathlib,sys,threading,unittest,weakref
from unittest.mock import patch
import cv2,numpy as np
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
from realtime_frames import RealtimeFrames,RealtimeError,GRANT_PROTOCOL
from fov_person import ALGORITHM,MODEL_ARTIFACTS,NANO_SHA,validate_discovery_cursor
class FovFake:
    algorithm=ALGORITHM;model='synthetic-fov';sha256=NANO_SHA;supports_discovery=True
    body_search_y_scale=1.5
    model_artifacts=MODEL_ARTIFACTS
    validate_discovery_cursor=staticmethod(validate_discovery_cursor)
    def __init__(self):
        self.rows=[{'box':{'x':.2,'y':.2,'w':.2,'h':.6},'score':.95}]
        self.calls=[];self.entered=threading.Event();self.block=None;self.fail=False;self.bad_cursor=None
        self.hints=[]
    def track_objects(self,image,previous,discovery_index,*,source_image,previous_image):
        expected=source_image if image.shape==source_image.shape else cv2.resize(source_image,(image.shape[1],image.shape[0]),interpolation=cv2.INTER_AREA)
        if not np.array_equal(expected,image):raise AssertionError('NN body is not this current source')
        self.calls.append({'sourceShape':source_image.shape,'bodyShape':image.shape,
                           'previousShape':previous_image.shape if previous_image is not None else None,
                           'previousHash':hashlib.sha256(previous_image.tobytes()).hexdigest() if previous_image is not None else None,
                           'priors':previous,'cursor':discovery_index})
        self.entered.set()
        if self.block:self.block.wait(5)
        if self.fail:raise RuntimeError('synthetic failure')
        return {'people':self.rows,'trackCandidates':self.rows,'phones':[],
                'roiHints':self.hints,
                'nextDiscoveryIndex':self.bad_cursor if self.bad_cursor is not None else discovery_index+1}
def jpeg(width=320,height=180,usable=True):
    image=np.zeros((height,width,3),np.uint8)
    if usable:image[:,::2]=255
    return cv2.imencode('.jpg',image)[1].tobytes()
class PixelLifecycle(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.time=1000.;self.mono=0.;self.det=FovFake()
        self.s=RealtimeFrames({'tenant':'itdos','signing_key':'k'*64},self.det,lambda image:[],clock=lambda:self.time,monotonic=lambda:self.mono)
        self.addAsyncCleanup(self.s.close);self.raw=jpeg()
        self.grant={'protocol':GRANT_PROTOCOL,'tenant':'itdos','session':'a'*32,'source':'camera','actor':'b'*64,'issuedAtMs':1000000,'expiresAtMs':1030000,'sessionExpiresAtMs':1300000,'maxFrames':1200,'minIntervalMs':200,'maxLongEdge':1920,'nonce':'c'*32}
    def tick(self,n=.3):self.time+=n;self.mono+=n
    def meta(self,n=1,t=1,g=1,raw=None):
        return {'generation':g,'sequence':n,'time':t,'imageSha256':hashlib.sha256(raw or self.raw).hexdigest()}
    async def send(self,n=1,t=1,g=1,raw=None,grant=None):
        return await self.s.frame(grant or self.grant,self.meta(n,t,g,raw),raw or self.raw)
    async def test_hd_current_previous_are_internal_and_packet_artifacts_fixed(self):
        self.raw=jpeg(1920,1080);packet=await self.send()
        self.assertEqual(packet['modelArtifacts'],MODEL_ARTIFACTS);json.dumps(packet,allow_nan=False)
        state=self.s.states[self.grant['session']];pixels=state['previousImage']
        self.assertEqual(pixels.shape,(1080,1920,3));self.assertEqual(pixels.nbytes,1920*1080*3)
        self.assertEqual(self.det.calls[-1]['bodyShape'],(720,1280,3));self.assertIsNone(self.s._completed_pixels)
        self.tick();await self.send(2,1.2)
        self.assertEqual(self.det.calls[-1]['previousHash'],hashlib.sha256(pixels.tobytes()).hexdigest())
        self.assertEqual(self.det.calls[-1]['priors'][0]['framesSinceSeen'],0)
        self.assertNotIn('previousImage',json.dumps(self.s.states[self.grant['session']]['result']))
    async def test_lost_freshness_is_from_tracker_not_request_or_score(self):
        await self.send();self.tick();self.det.rows=[];await self.send(2,1.2);self.tick();await self.send(3,1.4)
        self.assertEqual(self.det.calls[-1]['priors'][0]['framesSinceSeen'],1)
        self.assertIs(type(self.det.calls[-1]['priors'][0]['framesSinceSeen']),int)
    async def test_current_hint_roundtrip_is_private_and_generation_bound(self):
        region=(32,32,256,144);self.det.hints=[{'box':dict(self.det.rows[0]['box']),'region':region}]
        result=await self.send();self.assertNotIn('roiHint',json.dumps(result))
        tracker=self.s.states[self.grant['session']]['body'];track=tracker.tracked_stracks[0]
        self.assertEqual(track.roi_hint,region);self.tick();self.det.hints=[]
        await self.send(2,1.2);self.assertEqual(self.det.calls[-1]['priors'][0]['roiHint'],region)
        self.assertEqual(track.roi_hint,region)
        self.tick();await self.send(3,2,g=2)
        self.assertEqual(self.det.calls[-1]['priors'],[])
        self.assertFalse(hasattr(self.s.states[self.grant['session']]['body'].tracked_stracks[0],'roi_hint'))
        await self.s.close_session(self.grant);self.assertIsNone(self.s.states[self.grant['session']]['body'])
    async def test_mismatched_or_invalid_hint_never_binds_or_becomes_http(self):
        self.det.hints=[{'box':{**self.det.rows[0]['box'],'x':.4},'region':(0,0,320,180)},
                        {'box':dict(self.det.rows[0]['box']),'region':(True,0,320,180)},
                        {'box':dict(self.det.rows[0]['box']),'region':(0,0,321,180)}]
        result=await self.send();self.assertEqual(len(result['people']),1)
        self.assertNotIn('roiHint',json.dumps(result))
        self.assertFalse(hasattr(self.s.states[self.grant['session']]['body'].tracked_stracks[0],'roi_hint'))
    async def test_generation_size_time_wall_and_unusable_reset_previous(self):
        await self.send();self.tick();await self.send(2,1.2,g=2);self.assertIsNone(self.det.calls[-1]['previousShape'])
        self.tick();self.raw=jpeg(640,360);await self.send(3,1.4,g=2);self.assertIsNone(self.det.calls[-1]['previousShape'])
        self.tick();await self.send(4,5,g=2);self.assertIsNone(self.det.calls[-1]['previousShape'])
        self.tick(3.1);await self.send(5,5.2,g=2);self.assertIsNone(self.det.calls[-1]['previousShape'])
        self.tick();bad=jpeg(640,360,False);out=await self.send(6,5.4,g=2,raw=bad);self.assertFalse(out['valid'])
        self.assertIsNone(self.s.states[self.grant['session']]['previousImage'])
    async def test_source_scope_and_pixels_are_not_crossed(self):
        await self.send();self.tick()
        with self.assertRaises(RealtimeError):await self.send(2,1.2,grant={**self.grant,'source':'d'*32})
        other={**self.grant,'session':'e'*32,'source':'d'*32}
        await self.send(grant=other);self.assertIsNone(self.det.calls[-1]['previousShape'])
    async def test_close_tombstone_drops_pixels_and_never_serializes_them(self):
        await self.send();state=self.s.states[self.grant['session']];ref=weakref.ref(state['previousImage'])
        result=await self.s.close_session(self.grant);self.assertTrue(result['nativeDrained']);self.assertIsNone(state['previousImage'])
        self.assertIsNone(self.s._completed_pixels);gc.collect();self.assertIsNone(ref())
        self.assertEqual((await self.s.close_session(self.grant))['nativeDrained'],True)
    async def test_close_pending_cannot_late_commit_native_pixels(self):
        self.det.block=threading.Event();job=asyncio.create_task(self.send())
        for _ in range(100):
            if self.det.entered.is_set():break
            await asyncio.sleep(.002)
        closed=await self.s.close_session(self.grant);self.assertFalse(closed['nativeDrained'])
        self.assertIsNone(self.s.states[self.grant['session']]['previousImage'])
        self.det.block.set()
        with self.assertRaises(RealtimeError):await job
        self.assertIsNone(self.s.states[self.grant['session']]['previousImage']);self.assertIsNone(self.s._completed_pixels)
        self.assertTrue((await self.s.close_session(self.grant))['nativeDrained'])
    async def test_cancelled_native_drains_before_slot_and_pixels_release(self):
        self.det.block=threading.Event();job=asyncio.create_task(self.send())
        for _ in range(100):
            if self.det.entered.is_set():break
            await asyncio.sleep(.002)
        job.cancel();await asyncio.sleep(.01);self.assertTrue(self.s.lock.locked())
        self.det.block.set()
        with self.assertRaises(asyncio.CancelledError):await job
        self.assertFalse(self.s.lock.locked());self.assertIsNone(self.s._completed_pixels)
        self.assertIsNone(self.s.states[self.grant['session']]['previousImage'])
    async def test_failure_and_bad_profile_cursor_drop_previous(self):
        await self.send();self.tick();self.det.fail=True
        with self.assertRaises(RuntimeError):await self.send(2,1.2)
        self.assertIsNone(self.s.states[self.grant['session']]['previousImage']);self.assertIsNone(self.s._completed_pixels)
        self.tick();self.det.fail=False;self.det.bad_cursor=10**12
        with self.assertRaises(RealtimeError):await self.send(3,1.4)
        self.assertIsNone(self.s.states[self.grant['session']]['previousImage'])
    async def test_bad_artifact_identity_rejects_before_detector(self):
        self.det.model_artifacts={**MODEL_ARTIFACTS,'refiner':'0'*64}
        with self.assertRaises(RealtimeError):await self.send()
        self.assertEqual(self.det.calls,[]);self.assertIsNone(self.s._completed_pixels)
    async def test_failed_post_infer_callback_cannot_keep_private_pixels(self):
        self.s.helmet=lambda:(_ for _ in ()).throw(RuntimeError('synthetic provider failure'))
        with self.assertRaises(RuntimeError):await self.send()
        self.assertIsNone(self.s.states[self.grant['session']]['previousImage']);self.assertIsNone(self.s._completed_pixels)
    async def test_expiry_pop_clears_pixels_even_when_a_caller_holds_state(self):
        await self.send();old=self.s.states[self.grant['session']];self.time=1421
        self.s._state({**self.grant,'session':'f'*32,'sessionExpiresAtMs':1600000})
        self.assertNotIn(self.grant['session'],self.s.states);self.assertIsNone(old['previousImage'])
    async def test_reap_idle_expiry_and_service_close_release_pixels(self):
        await self.send();await self.s.start();self.tick(3.1);await asyncio.sleep(2.05)
        self.assertIsNone(self.s.states[self.grant['session']]['previousImage'])
        self.time=1421;other={**self.grant,'session':'f'*32,'sessionExpiresAtMs':1600000}
        self.s._state(other);self.assertNotIn(self.grant['session'],self.s.states)
        state=self.s.states[other['session']];state['previousImage']=np.zeros((16,16,3),np.uint8)
        await self.s.close();self.assertEqual(self.s.states,{});self.assertIsNone(self.s._completed_pixels)
        self.assertIsNone(state['previousImage'])
    async def test_old_profile_packet_and_cursor_contract_remain_old(self):
        class Legacy:
            model='legacy';sha256='e'*64;supports_discovery=True
            def track_objects(_,image,previous,discovery_index):
                self.assertNotIn('framesSinceSeen',previous[0] if previous else {})
                return {'people':[],'trackCandidates':[],'phones':[],'nextDiscoveryIndex':8}
        self.s.people=Legacy()
        with self.assertRaises(RealtimeError):await self.send()
        self.s.people.supports_discovery=False
        self.s.people.objects=lambda image,**kw:{'people':[],'trackCandidates':[],'phones':[]}
        self.s.people.track_objects=lambda image,previous:{'people':[],'trackCandidates':[],'phones':[]}
        self.tick();packet=await self.send(2,1.2)
        self.assertNotIn('modelArtifacts',packet);self.assertIsNone(self.s.states[self.grant['session']]['previousImage'])
