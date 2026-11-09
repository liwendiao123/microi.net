"""Real native ThreadPool lifecycle with synthetic JPEG and fake S; no NN/performance claim."""
import asyncio,copy,hashlib,pathlib,sys,threading,time,unittest
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace,MethodType
from unittest.mock import patch
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
import cv2,numpy as np
from low_frequency_phone_roi import AsyncSourcePhoneROI
from current_phone_roi import CurrentDetectorBusy,S640_SHA256,detect_phone_in_person_roi,new_source_cursor
from realtime_profiles import HARDPOS_RECT_ALGORITHM,RECT_GLOBAL_SHA,artifacts_for
from realtime_frames import RealtimeFrames,GRANT_PROTOCOL,RealtimeError
from person_locations import PersonDetector,PersonLocations,PERSON_MODELS
from tracking_service import TrackingService
import test_low_frequency_phone_roi as budget
import test_phone_roi_realtime as legacy


def guarded_s(*,positive=True):
    """Use production PersonDetector admission; _objects is an explicit fake, not ORT."""
    detector=object.__new__(PersonDetector)
    detector.sha256=S640_SHA256;detector.spec=PERSON_MODELS[S640_SHA256];detector.model=detector.spec['key']
    detector.input_shape=(1,3,640,640);detector.session=object();detector._native_slot=None
    detector.calls=0;detector.entered=threading.Event();detector.block=None;detector.positive=positive
    def fake(self,image,**kwargs):
        self.calls+=1;self.entered.set()
        if self.block and not self.block.wait(4):raise RuntimeError('TestReleaseMissing')
        h,w=image.shape[:2]
        return {'people':[],'phones':[{'box':{'x':12/w,'y':20/h,'w':20/w,'h':20/h},'score':.65}] if self.positive else []}
    detector._objects=MethodType(fake,detector)
    return detector


class AsyncScheduler(unittest.TestCase):
    def setUp(self):
        self.image,self.raw=budget.pixels();self.scope=dict(budget.SCOPE)
        self.scheduler=AsyncSourcePhoneROI(self.scope);self.det=guarded_s(positive=False);self.det.enable_single_flight()
        self.people=[budget.person(),budget.person('b'*20,x=.52,w=.43)]
    def binding(self,n=1,t=0.,g=1):
        return {**self.scope,'generation':g,'sequence':n,'time':t,'width':96,'height':64,'imageSha256':hashlib.sha256(self.raw).hexdigest()}
    def reserve(self,n=1,t=0.,g=1,people=None):
        binding=self.binding(n,t,g);self.assertIsNone(self.scheduler.observe(binding,now=t))
        return self.scheduler.reserve(self.people if people is None else people,binding,now=t,profile=HARDPOS_RECT_ALGORITHM)
    def run_token(self,token,image=None,**kwargs):
        return self.scheduler.run(token,self.image if image is None else image,self.det,raw=self.raw,**kwargs)

    def test_busy_frames_are_observed_and_second_person_keeps_fair_turn_at_two_seconds(self):
        self.det.block=threading.Event();token,_=self.reserve()
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(self.run_token,token)
            try:
                self.assertTrue(self.det.entered.wait(1))
                for n,t in enumerate((.4,.8,1.2,1.6),2):
                    other,result=self.reserve(n,t)
                    self.assertIsNone(other);self.assertEqual(result['reason'],'PhoneROIBusy')
                self.assertEqual(self.scheduler._last['binding']['sequence'],5)
            finally:self.det.block.set()
            self.assertEqual(future.result()['selectedPersonId'],'a'*20)
        token,_=self.reserve(6,2.);self.assertEqual(self.run_token(token)['selectedPersonId'],'b'*20)
        self.assertEqual(self.det.calls,2)

    def test_shared_busy_has_zero_nn_does_not_advance_cursor_or_consume_due(self):
        self.det._native_slot.acquire()
        try:
            token,_=self.reserve();result=self.run_token(token)
        finally:self.det._native_slot.release()
        self.assertEqual(result['reason'],'PhoneROIDetectorBusy');self.assertEqual(result['detectorCalls'],0)
        self.assertEqual(self.det.calls,0);self.assertEqual(self.scheduler._cursor['nextIndex'],0)
        token,_=self.reserve(2,.2);self.assertEqual(self.run_token(token)['selectedPersonId'],'a'*20)

    def test_seek_clear_keeps_due_and_invalidates_old_native_without_releasing_it(self):
        self.det.block=threading.Event();token,_=self.reserve()
        with ThreadPoolExecutor(max_workers=1) as pool:
            future=pool.submit(self.run_token,token)
            try:
                self.assertTrue(self.det.entered.wait(1));self.scheduler.clear()
                other,result=self.reserve(2,.4,2);self.assertIsNone(other);self.assertEqual(result['reason'],'PhoneROIBusy')
                self.assertTrue(self.scheduler._inflight)
            finally:self.det.block.set()
            result=future.result();self.assertEqual(result['reason'],'PhoneROIResultInvalidated');self.assertEqual(result['detectorCalls'],1)
        token,result=self.reserve(3,1.9,2);self.assertIsNone(token);self.assertEqual(result['reason'],'PhoneROICooldown')
        token,_=self.reserve(4,2.,2);self.assertEqual(self.run_token(token)['selectedPersonId'],'a'*20)

    def test_bad_original_pixels_or_native_deadline_never_publish_but_real_call_count_remains(self):
        token,_=self.reserve();bad=self.image.copy();bad[0,0]^=1
        self.assertEqual(self.run_token(token,bad)['reason'],'PhoneROIPixelsRejected');self.assertEqual(self.det.calls,0)
        token,_=self.reserve(2,.2);values=iter((0.,0.,1.01))
        result=self.run_token(token,monotonic=lambda:next(values))
        self.assertEqual(result['reason'],'PhoneROINativeDeadline');self.assertEqual(result['detectorCalls'],1)
        self.assertIsNone(result['binding']);self.assertEqual(result['phones'],[])

    def test_observation_and_exact_profile_required_and_snapshots_are_bounded_copies(self):
        binding=self.binding()
        token,result=self.scheduler.reserve(self.people,binding,now=0.,profile=HARDPOS_RECT_ALGORITHM)
        self.assertIsNone(token);self.assertEqual(result['reason'],'PhoneROIObservationRequired')
        self.scheduler.observe(binding,now=0.)
        token,result=self.scheduler.reserve(self.people,binding,now=0.,profile='legacy')
        self.assertIsNone(token)
        token,_=self.scheduler.reserve(self.people,binding,now=0.,profile=HARDPOS_RECT_ALGORITHM)
        self.people[0]['score']=.01;self.assertEqual(token['people'][0]['score'],.8)
        self.scheduler.cancel_reservation(token);self.assertFalse(self.scheduler._inflight)
        self.assertFalse(any(isinstance(v,(bytes,np.ndarray)) for v in self.scheduler.__dict__.values()))


class HardFov(legacy.Fov):
    algorithm=HARDPOS_RECT_ALGORITHM;sha256=RECT_GLOBAL_SHA;model_artifacts=artifacts_for(HARDPOS_RECT_ALGORITHM)
    def __init__(self):
        super().__init__();self.fallback=guarded_s()


class AsyncLifecycle(unittest.IsolatedAsyncioTestCase):
    tick=legacy.Lifecycle.tick;send=legacy.Lifecycle.send
    async def asyncSetUp(self):
        self.wall=1000.;self.mono=0.;self.det=HardFov();self.offers=[]
        async def phone(raw,person,phones):
            self.offers.append({'raw':raw,'person':copy.deepcopy(person),'phones':copy.deepcopy(phones)})
            return {'status':'Unknown','reason':'SyntheticCandidateOnly'}
        self.service=RealtimeFrames({'tenant':'itdos','signing_key':'k'*64},self.det,lambda im:[],phone=phone,
                                    clock=lambda:self.wall,monotonic=lambda:self.mono)
        self.addAsyncCleanup(self.service.close)
        pixels=np.zeros((180,320,3),np.uint8);pixels[:,::2]=255
        self.raw=cv2.imencode('.jpg',pixels)[1].tobytes()
        self.grant={'protocol':GRANT_PROTOCOL,'tenant':'itdos','session':'a'*32,'source':'camera','actor':'b'*64,
                    'issuedAtMs':1000000,'expiresAtMs':1030000,'sessionExpiresAtMs':1300000,'maxFrames':1200,
                    'minIntervalMs':200,'maxLongEdge':1920,'nonce':'c'*32}
    async def entered(self):
        for _ in range(200):
            if self.det.fallback.entered.is_set():return
            await asyncio.sleep(.002)
        self.fail('S fake native did not enter')
    async def settled(self,session=None):
        state=self.service.states[session or self.grant['session']]
        native=state['phoneNativeFuture']
        if native:await asyncio.shield(asyncio.wrap_future(native))
        if state['phoneNativeTask']:await asyncio.gather(state['phoneNativeTask'],return_exceptions=True)
        if self.service.phone_task:await self.service.phone_task

    async def test_main_frame_finishes_while_s_native_blocked_and_next_frame_has_no_old_candidate(self):
        self.det.fallback.block=threading.Event()
        try:
            first=await asyncio.wait_for(self.send(),1);await self.entered()
            self.assertFalse(self.service.lock.locked());self.assertIsNone(first['people'][0].get('phoneCandidate'))
            self.tick(.4);second=await asyncio.wait_for(self.send(2,1.4),1)
            self.assertEqual(len(second['people']),1);self.assertEqual(self.det.fallback.calls,1)
            self.assertNotIn('phoneCandidate',second['people'][0]);self.assertIsNone(second['people'][0]['phoneUse'])
            self.assertEqual(self.service.states[self.grant['session']]['phoneROI']._last['binding']['sequence'],2)
        finally:self.det.fallback.block.set()
        await self.settled();self.assertEqual(len(self.offers),1)
        self.assertEqual(self.offers[0]['person']['phoneCandidate']['sourceTime'],1.)
        self.assertEqual(self.offers[0]['raw'],self.raw)
        self.tick(.3);third=await self.send(3,1.7)
        self.assertEqual(third['phoneReview']['sourceTime'],1.);self.assertNotIn('phoneCandidate',third['people'][0])
        self.assertEqual(first.get('phoneReview'),None)  # replay body result was never mutated

    async def test_close_waits_true_concurrent_future_and_suppresses_1b_after_close(self):
        self.det.fallback.block=threading.Event();await self.send();await self.entered()
        state=self.service.states[self.grant['session']];future=state['phoneNativeFuture']
        closing=asyncio.create_task(self.service.close_session(self.grant));await asyncio.sleep(.02)
        self.assertFalse(closing.done());self.assertFalse(future.done());self.assertTrue(state['closed'])
        self.assertTrue(state['phoneROI']._inflight);self.det.fallback.block.set()
        self.assertTrue((await closing)['nativeDrained']);self.assertTrue(future.done())
        self.assertEqual(self.offers,[]);self.assertIsNone(state['phoneROI']);self.assertIsNone(state['phoneResult'])
        self.assertIsNone(state['phoneSResult'])

    async def test_cancel_completion_does_not_release_slot_before_actual_native_done(self):
        self.det.fallback.block=threading.Event();await self.send();await self.entered()
        state=self.service.states[self.grant['session']];future=state['phoneNativeFuture']
        state['phoneNativeTask'].cancel();await asyncio.sleep(.02)
        self.assertFalse(future.done());self.assertTrue(self.service._phone_native_pending(state))
        self.tick(2.);other={**self.grant,'session':'d'*32,'source':'e'*32}
        meta={'generation':1,'sequence':1,'time':3.,'imageSha256':hashlib.sha256(self.raw).hexdigest()}
        await self.service.frame(other,meta,self.raw)
        self.assertEqual(self.det.fallback.calls,1);self.assertIsNone(self.service.states[other['session']]['phoneNativeFuture'])
        self.det.fallback.block.set();await self.settled();self.assertTrue(future.done());self.assertEqual(self.offers,[])

    async def test_generation_change_invalidates_original_s_and_never_attaches_old_people_candidate(self):
        self.det.fallback.block=threading.Event();await self.send();await self.entered()
        self.tick(.4);packet=await self.send(2,20.,2);self.det.fallback.block.set();await self.settled()
        self.assertEqual(self.offers,[]);self.assertNotIn('phoneCandidate',packet['people'][0])
        self.tick(.4);packet=await self.send(3,20.4,2)
        self.assertEqual(self.det.fallback.calls,1);self.assertNotIn('phoneReview',packet)

    async def test_sources_are_isolated_node_has_no_queue_and_due_retry_uses_current_jpeg(self):
        self.det.fallback.block=threading.Event();await self.send();await self.entered()
        self.tick(.3);other={**self.grant,'session':'d'*32,'source':'e'*32}
        meta={'generation':1,'sequence':1,'time':7.,'imageSha256':hashlib.sha256(self.raw).hexdigest()}
        packet=await self.service.frame(other,meta,self.raw)
        other_state=self.service.states[other['session']]
        self.assertIsNone(other_state['phoneNativeFuture']);self.assertEqual(other_state['phoneROI']._due,-float('inf'))
        self.det.fallback.block.set();await self.settled();self.assertEqual(len(self.offers),1)
        self.assertNotIn('phoneReview',packet)
        self.tick(.3);await self.service.frame(other,{**meta,'sequence':2,'time':7.3},self.raw);await self.settled(other['session'])
        self.assertEqual(self.det.fallback.calls,2);self.assertEqual(len(self.offers),2)
        self.assertEqual(self.offers[1]['person']['phoneCandidate']['sourceTime'],7.3)

    async def test_same_c5_person_locations_tracking_and_s_are_zero_queue_and_preserve_metadata_session(self):
        detector=self.det.fallback;session=object();detector.session=session
        self.assertIs(self.det.fallback.session,session);self.assertIs(detector.spec,PERSON_MODELS[S640_SHA256])
        self.det.fallback.block=threading.Event();await self.send();await self.entered()
        locations=PersonLocations({'tenant':'itdos','signing_key':'k'*64},detector,'test')
        tracking=TrackingService({'tenant':'itdos','signing_key':'k'*64},detector,lambda image:[],'test',tracker=SimpleNamespace(close=lambda:None))
        self.addAsyncCleanup(locations.close);self.addAsyncCleanup(tracking.close)
        image=cv2.imdecode(np.frombuffer(self.raw,np.uint8),cv2.IMREAD_COLOR)
        try:
            for service in (locations,SimpleNamespace(detect=tracking.person)):
                with self.assertRaises(CurrentDetectorBusy) as error:PersonLocations.locations(service,image)
                self.assertEqual(error.exception.status,429)
            self.assertEqual(detector.calls,1);self.assertIs(tracking.person,locations.detect)
        finally:detector.block.set()
        await self.settled()

    async def test_shutdown_waits_native_and_cleans_private_snapshots_without_external_call(self):
        self.det.fallback.block=threading.Event();await self.send();await self.entered()
        future=self.service.phone_native_future
        closing=asyncio.create_task(self.service.close());await asyncio.sleep(.02)
        self.assertFalse(closing.done());self.assertFalse(future.done())
        self.det.fallback.block.set();await closing
        self.assertTrue(future.done());self.assertEqual(self.service.states,{});self.assertEqual(self.offers,[])

    async def test_cancellation_while_completion_is_awaiting_native_still_drains_real_future(self):
        self.det.fallback.block=threading.Event();await self.send();await self.entered();await asyncio.sleep(0)
        state=self.service.states[self.grant['session']];task=state['phoneNativeTask'];native=state['phoneNativeFuture']
        task.cancel();await asyncio.sleep(.01)
        self.assertFalse(task.done());self.assertFalse(native.done())
        self.det.fallback.block.set();await task
        self.assertTrue(native.done());self.assertEqual(self.offers,[])

    async def test_external_1b_keeps_original_pts_after_new_s_result_and_has_one_node_task(self):
        entered,release=asyncio.Event(),asyncio.Event();calls=[]
        async def phone(raw,person,phones):
            calls.append(person['phoneCandidate']['sourceTime']);entered.set();await release.wait()
            return {'status':'Reviewed','score':.9,'phoneUse':True,'photographing':False}
        self.service.phone=phone
        first=await self.send();state=self.service.states[self.grant['session']]
        await state['phoneNativeTask'];await asyncio.wait_for(entered.wait(),1)
        try:
            self.det.fallback.positive=False
            self.tick(2.);second=await self.send(2,3.);await state['phoneNativeTask']
            self.assertEqual(state['phoneSResult']['sourceTime'],3.)
            self.assertEqual(state['phoneSResult']['reason'],'NoEligiblePhoneDetection')
            self.assertEqual(calls,[1.]);self.assertNotIn('phoneCandidate',second['people'][0])
            self.tick(.2);third=await self.send(3,3.2)
            self.assertEqual((third['phoneReview']['status'],third['phoneReview']['sourceTime']),('Running',1.))
            self.assertIsNone(third['people'][0]['phoneUse'])
        finally:release.set()
        await self.service.phone_task
        self.tick(.22);fourth=await self.send(4,3.42)  # 2.42s: inside legacy bool-projection interval.
        review=fourth['phoneReview']
        self.assertEqual(review['sourceTime'],1.);self.assertEqual(review['id'],first['people'][0]['id'])
        self.assertTrue(review['phoneUse']);self.assertFalse(review['photographing'])
        self.assertNotIn('_epoch',review)
        self.assertIsNone(fourth['people'][0]['phoneUse']);self.assertIsNone(fourth['people'][0]['photographing'])
        self.tick(1.7);await self.send(5,5.12);await state['phoneNativeTask']
        self.assertEqual(state['phoneSResult']['sourceTime'],5.12)
        self.tick(.22);later=await self.send(6,5.34)
        self.assertEqual((later['phoneReview']['status'],later['phoneReview']['sourceTime']),('Reviewed',1.))
        self.assertEqual(calls,[1.]);self.assertEqual(self.det.fallback.calls,3)

    async def test_same_generation_rewind_clears_both_reviews_and_discards_late_external_completion(self):
        entered,release=asyncio.Event(),asyncio.Event()
        async def phone(raw,person,phones):
            entered.set();await release.wait()
            return {'status':'Reviewed','score':.9,'phoneUse':True}
        self.service.phone=phone
        await self.send();state=self.service.states[self.grant['session']]
        await state['phoneNativeTask'];await asyncio.wait_for(entered.wait(),1)
        try:
            self.assertIsNotNone(state['phoneSResult']);self.assertIsNotNone(state['phoneResult'])
            self.tick(.3);rewound=await self.send(2,.6)
            self.assertTrue(rewound['reset']);self.assertEqual(rewound['generation'],1)
            self.assertNotIn('phoneReview',rewound)
            self.assertIsNone(state['phoneSResult']);self.assertIsNone(state['phoneResult'])
            self.assertFalse(self.service.phone_task.done())
        finally:release.set()
        await self.service.phone_task
        self.assertIsNone(state['phoneResult']);self.assertEqual(self.det.fallback.calls,1)

    async def test_legacy_still_projects_review_bool_to_same_id_within_existing_interval(self):
        async def phone(raw,person,phones):return {'status':'Reviewed','score':.9,'phoneUse':True,'photographing':False}
        old=RealtimeFrames({'tenant':'itdos','signing_key':'k'*64},legacy.Fov(),lambda im:[],phone=phone,
                           clock=lambda:self.wall,monotonic=lambda:self.mono)
        self.addAsyncCleanup(old.close)
        meta={'generation':1,'sequence':1,'time':1.,'imageSha256':hashlib.sha256(self.raw).hexdigest()}
        first=await old.frame(self.grant,meta,self.raw);await old.phone_task
        self.tick(.3);next_=await old.frame(self.grant,{**meta,'sequence':2,'time':1.3},self.raw)
        self.assertEqual(next_['people'][0]['id'],first['people'][0]['id'])
        self.assertTrue(next_['people'][0]['phoneUse']);self.assertFalse(next_['people'][0]['photographing'])
        self.assertEqual(next_['phoneReview']['sourceTime'],1.)

    async def test_private_worker_job_is_readonly_original_binding_and_not_a_public_debug_field(self):
        observations=[];original=self.service._run_phone_roi
        def observe(job):
            observations.append({'binding':dict(job.binding),'raw':job.raw,'people':job.people})
            self.assertIsInstance(job.raw,bytes);self.assertFalse(job.pixels.flags.writeable)
            with self.assertRaises(TypeError):job.binding['time']=999
            with self.assertRaises(TypeError):job.people[0]['box']['x']=.9
            with self.assertRaises(ValueError):job.pixels[0,0,0]=0
            return original(job)
        self.service._run_phone_roi=observe
        packet=await self.send();await self.settled()
        self.assertEqual(len(observations),1);self.assertEqual(observations[0]['binding']['sequence'],1)
        self.assertEqual(observations[0]['binding']['time'],1.)
        self.assertEqual(observations[0]['binding']['imageSha256'],hashlib.sha256(self.raw).hexdigest())
        self.assertEqual(observations[0]['raw'],self.raw)
        for key in ('phoneEvidence','phoneNativeFuture','phoneNativeTask','reservation','pixels','binding'):
            self.assertNotIn(key,packet)

    async def test_close_timeout_reports_not_drained_and_retains_zero_queue_native_slot(self):
        self.det.fallback.block=threading.Event();await self.send();await self.entered()
        state=self.service.states[self.grant['session']];native=state['phoneNativeFuture']
        try:
            closed=await self.service.close_session(self.grant)
            self.assertFalse(closed['nativeDrained']);self.assertFalse(native.done())
            self.assertIs(state['phoneNativeFuture'],native);self.assertTrue(self.service._phone_native_pending(state))
            self.tick(.3);other={**self.grant,'session':'d'*32,'source':'e'*32}
            meta={'generation':1,'sequence':1,'time':3.,'imageSha256':hashlib.sha256(self.raw).hexdigest()}
            await self.service.frame(other,meta,self.raw)
            self.assertEqual(self.det.fallback.calls,1)
        finally:self.det.fallback.block.set()
        await self.settled();self.assertTrue((await self.service.close_session(self.grant))['nativeDrained'])
        self.assertEqual(self.offers,[])

    async def test_only_exact_internal_hard07_tuple_enables_async_and_current_guard(self):
        self.assertTrue(self.service._uses_async_phone());self.assertIsNotNone(self.det.fallback._native_slot)
        for key,value in (('sha256','f'*64),('model_artifacts',dict(self.det.model_artifacts,refiner='f'*64)),('algorithm','old')):
            old=getattr(self.det,key)
            setattr(self.det,key,value)
            try:self.assertFalse(self.service._uses_async_phone())
            finally:setattr(self.det,key,old)


if __name__=='__main__':unittest.main(verbosity=2)
