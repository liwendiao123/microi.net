"""纯协议/生命周期回归；合成图与假检测器不算人员准确率或服务器吞吐。"""
import asyncio
import base64
import hashlib
import hmac
import json
import threading
import unittest
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'edge'))
import cv2
import numpy as np
from realtime_frames import RealtimeFrames,RealtimeError,GRANT_PROTOCOL,PRIVATE_GRANT_PROTOCOL
from vendor.bytetrack.matching import linear_assignment


class Detector:
    model='fixture-person'
    sha256='e'*64
    def __init__(self):self.calls=0;self.rows=[{'box':{'x':.2,'y':.2,'w':.2,'h':.6},'score':.95}];self.block=None
    def objects(self,image,*,track_candidates=False):
        self.calls+=1
        if self.block:self.block.wait(5)
        return {'people':list(self.rows),'trackCandidates':list(self.rows),'phones':[]}


class RealtimeTests(unittest.IsolatedAsyncioTestCase):
    async def test_geometry_body_requires_exact_rect_profile_and_keeps_face_policy(self):
        from realtime_profiles import RECT_ALGORITHM,RECT_GLOBAL_SHA,FAST_ALGORITHM,FAST_GLOBAL_SHA,artifacts_for
        self.detector.algorithm=RECT_ALGORITHM
        self.detector.sha256=RECT_GLOBAL_SHA
        self.detector.model_artifacts=artifacts_for(RECT_ALGORITHM)
        self.detector.body_search_y_scale=1.5
        self.detector.rect_policy_opt_in=True
        self.detector.body_score_fusion=False
        for generation,enabled in ((1,True),(2,False),(3,True)):
            self.detector.rect_policy_opt_in=enabled
            if generation==3:
                self.detector.algorithm=FAST_ALGORITHM
                self.detector.sha256=FAST_GLOBAL_SHA
                self.detector.model_artifacts=artifacts_for(FAST_ALGORITHM)
            await self.service.frame(self.grant,self.meta(generation,1+generation*.3,generation=generation),self.raw)
            state=self.service.states[self.grant['session']]
            self.assertEqual(state['body'].args.mot20,generation==1)
            self.assertFalse(state['face'].args.mot20)
            self.tick(.3)

    async def test_face_parent_scope_resets_on_generation_and_closes_after_drain(self):
        actual={'box':{'x':.25,'y':.23,'w':.03,'h':.05},'score':.9}
        self.service.faces=lambda image:[actual]
        first=await self.service.frame(self.grant,self.meta(),self.raw)
        parent=self.service.states[self.grant['session']]['faceParent']
        self.assertEqual(len(parent.groups),1)
        self.tick(.3)
        second=await self.service.frame(self.grant,self.meta(2,1.3,generation=2),self.raw)
        current=self.service.states[self.grant['session']]['faceParent']
        self.assertTrue(parent.closed)
        self.assertEqual(parent.groups,{})
        self.assertIsNot(parent,current)
        self.assertNotEqual(first['faces'][0]['id'],second['faces'][0]['id'])
        self.assertEqual(second['faces'][0]['box'],actual['box'])
        self.assertTrue((await self.service.close_session(self.grant))['nativeDrained'])
        self.assertTrue(current.closed)
        self.assertEqual(current.groups,{})
        self.assertIsNone(self.service.states[self.grant['session']]['faceParent'])

    async def test_missing_current_face_does_not_paint_parent_prediction(self):
        actual={'box':{'x':.25,'y':.23,'w':.03,'h':.05},'score':.9}
        self.service.faces=lambda image:[actual]
        first=await self.service.frame(self.grant,self.meta(),self.raw)
        self.assertEqual(len(first['faces']),1)
        self.service.faces=lambda image:[]
        self.tick(.3)
        missing=await self.service.frame(self.grant,self.meta(2,1.3),self.raw)
        self.assertEqual(missing['faces'],[])
        self.assertEqual(len(missing['people']),1)

    async def test_more_than_six_current_people_are_not_silently_hidden(self):
        tracker=RealtimeFrames._tracker()
        detections=[{'box':{'x':.02+i*.13,'y':.2,'w':.03,'h':.2},'score':.95} for i in range(7)]
        rows=RealtimeFrames._rows(tracker,detections,1280,720,'a'*32,'body')
        self.assertEqual(len(rows),7)
        self.assertEqual(len({row['id'] for row in rows}),7)

    async def test_face_search_window_keeps_moving_id_but_returns_exact_detection(self):
        tracker=RealtimeFrames._tracker()
        first={'box':{'x':.1,'y':.2,'w':.04,'h':.06},'score':.95}
        initial=RealtimeFrames._rows(tracker,[first],1280,720,'a'*32,'face')
        moved={'box':{**first['box'],'x':.1275},'score':.95}
        rows=RealtimeFrames._rows(tracker,[moved],1280,720,'a'*32,'face')
        self.assertEqual(rows[0]['id'],initial[0]['id'])
        for key in moved['box']:self.assertAlmostEqual(rows[0]['box'][key],moved['box'][key])
        self.assertEqual(RealtimeFrames._rows(tracker,[],1280,720,'a'*32,'face'),[])

    async def test_sparse_moving_weak_body_associates_without_seeding_or_copying_old_boxes(self):
        tracker=RealtimeFrames._tracker()
        initial={'box':{'x':.1,'y':.2,'w':.04,'h':.2},'score':.95}
        first=RealtimeFrames._rows(tracker,[initial],1280,720,'a'*32,'body')
        current={'box':{**initial['box'],'x':.13},'score':.3}
        rows=RealtimeFrames._rows(tracker,[current],1280,720,'a'*32,'body')
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]['id'],first[0]['id'])
        self.assertAlmostEqual(rows[0]['box']['x'],.13)
        self.assertAlmostEqual(rows[0]['score'],.3)
        self.assertEqual(RealtimeFrames._rows(tracker,[],1280,720,'a'*32,'body'),[])
        fresh=RealtimeFrames._tracker()
        self.assertEqual(RealtimeFrames._rows(fresh,[current],1280,720,'a'*32,'body'),[])

    async def test_very_weak_body_keeps_strict_overlap_for_relaxed_association(self):
        initial={'box':{'x':.1,'y':.2,'w':.04,'h':.2},'score':.95}
        for x,expected in ((.13,0),(.11,1)):
            tracker=RealtimeFrames._tracker()
            first=RealtimeFrames._rows(tracker,[initial],1280,720,'a'*32,'body')
            current={'box':{**initial['box'],'x':x},'score':.108}
            rows=RealtimeFrames._rows(tracker,[current],1280,720,'a'*32,'body')
            self.assertEqual(len(rows),expected)
            if rows:self.assertEqual(rows[0]['id'],first[0]['id'])

    async def test_discovery_cursor_is_per_session_and_resets_on_new_generation(self):
        calls=[]
        class DiscoveryDetector(Detector):
            supports_discovery=True
            def track_objects(self,image,previous,discovery_index):
                calls.append(discovery_index)
                return {**self.objects(image,track_candidates=True),'nextDiscoveryIndex':(discovery_index+1)%2}
        self.service.people=DiscoveryDetector()
        await self.service.frame(self.grant,self.meta(),self.raw);self.tick(.3)
        await self.service.frame(self.grant,self.meta(2,1.3),self.raw);self.tick(.3)
        await self.service.frame({**self.grant,'session':'e'*32},self.meta(),self.raw);self.tick(.3)
        await self.service.frame(self.grant,self.meta(3,2,generation=2),self.raw)
        self.assertEqual(calls,[0,1,0,0])

    async def test_face_roi_callback_receives_only_current_body_detections(self):
        calls=[]
        self.service.faces=lambda _:self.fail('legacy callback used instead of current-body path')
        def locate(image,people,sequence):
            self.assertEqual(sequence,1)
            calls.append(people)
            return [{'box':{'x':.25,'y':.22,'w':.08,'h':.1},'score':.95}]
        self.service.faces_with_people=locate
        result=await self.service.frame(self.grant,self.meta(),self.raw)
        self.assertEqual(len(calls[0]),1)
        self.assertEqual(calls[0][0]['id'],result['people'][0]['id'])
        self.assertEqual(len(result['faces']),1)

    async def test_sparse_sampling_cannot_starve_other_spatial_discovery_regions(self):
        calls=[]
        class DiscoveryDetector(Detector):
            supports_discovery=True
            def track_objects(self,image,previous,discovery_index):
                calls.append(discovery_index)
                return {**self.objects(image,track_candidates=True),'nextDiscoveryIndex':(discovery_index+1)%8}
        self.service.people=DiscoveryDetector()
        await self.service.frame(self.grant,self.meta(),self.raw);self.tick(1.2)
        await self.service.frame(self.grant,self.meta(2,2.2),self.raw)
        self.assertEqual(calls,[0,1])

    async def test_sparse_current_weak_detection_keeps_id_without_rendering_a_lost_box(self):
        first=await self.service.frame(self.grant,self.meta(),self.raw)
        self.tick(1.2)
        self.detector.rows=[{'box':{'x':.21,'y':.2,'w':.2,'h':.6},'score':.4}]
        second=await self.service.frame(self.grant,self.meta(2,2.2),self.raw)
        self.assertFalse(second['reset'])
        self.assertEqual(second['people'][0]['id'],first['people'][0]['id'])
        self.assertAlmostEqual(second['people'][0]['box']['x'],.21)
        self.tick(1.2);self.detector.rows=[]
        missing=await self.service.frame(self.grant,self.meta(3,3.4),self.raw)
        self.assertEqual(missing['people'],[])

    async def test_drained_source_switches_do_not_exhaust_live_slots_or_resurrect_closed_sessions(self):
        grants=[]
        for i in range(12):
            grant={**self.grant,'session':format(i+1,'032x')};grants.append(grant)
            result=await self.service.frame(grant,self.meta(),self.raw)
            self.assertEqual(len(result['people']),1)
            closed=await self.service.close_session(grant)
            self.assertTrue(closed['nativeDrained']);self.tick(.3)
        with self.assertRaises(RealtimeError):
            await self.service.frame(grants[0],self.meta(2,2),self.raw)
        self.assertTrue((await self.service.close_session(grants[0]))['nativeDrained'])
        for state in self.service.states.values():
            self.assertIsNone(state['body']);self.assertIsNone(state['face']);self.assertIsNone(state['result'])

    async def test_live_session_capacity_remains_eight_and_closed_cache_is_bounded(self):
        from realtime_frames import MAX_RECORDS,MAX_CLOSED_RECORDS
        for i in range(MAX_RECORDS):self.service._state({**self.grant,'session':format(i+1,'032x')})
        with self.assertRaises(RealtimeError):self.service._state({**self.grant,'session':'e'*32})
        for state in self.service.states.values():state['closed']=True
        for i in range(MAX_CLOSED_RECORDS):
            await self.service.close_session({**self.grant,'session':format(i+100,'032x')})
        self.assertEqual(len(self.service.states),MAX_RECORDS+MAX_CLOSED_RECORDS)
        with self.assertRaises(RealtimeError):self.service._state({**self.grant,'session':'f'*32})

    async def test_new_moving_body_is_shown_immediately_and_search_width_is_never_rendered(self):
        tracker=RealtimeFrames._tracker()
        # Empty first frame: a later new target must not disappear pending two-frame confirmation.
        self.assertEqual(RealtimeFrames._rows(tracker,[],1280,720,'a'*32,'body'),[])
        first={'box':{'x':.1,'y':.2,'w':.1,'h':.3},'score':.95}
        rows=RealtimeFrames._rows(tracker,[first],1280,720,'a'*32,'body')
        self.assertEqual(len(rows),1);track_id=rows[0]['id']
        for key in first['box']:self.assertAlmostEqual(rows[0]['box'][key],first['box'][key])
        moved={'box':{**first['box'],'x':.19},'score':.95}
        rows=RealtimeFrames._rows(tracker,[moved],1280,720,'a'*32,'body')
        self.assertEqual(rows[0]['id'],track_id)
        for key in moved['box']:self.assertAlmostEqual(rows[0]['box'][key],moved['box'][key])
        self.assertEqual(RealtimeFrames._rows(tracker,[],1280,720,'a'*32,'body'),[])

    async def asyncSetUp(self):
        self.time=1000.;self.mono=0.;self.detector=Detector()
        self.service=RealtimeFrames({'tenant':'iTdos','signing_key':'k'*64},self.detector,lambda image:[],clock=lambda:self.time,monotonic=lambda:self.mono)
        self.addAsyncCleanup(self.service.close)
        image=np.random.default_rng(1).integers(0,255,(180,320,3),dtype=np.uint8)
        self.raw=cv2.imencode('.jpg',image)[1].tobytes();self.grant=self.make_grant()
    def make_grant(self):return {'protocol':GRANT_PROTOCOL,'tenant':'itdos','session':'a'*32,'source':'camera','actor':'b'*64,'issuedAtMs':1000000,'expiresAtMs':1030000,'sessionExpiresAtMs':1300000,'maxFrames':1200,'minIntervalMs':200,'maxLongEdge':1280,'nonce':'c'*32}
    def envelope(self,grant):
        raw=json.dumps(grant,separators=(',',':'));signature=base64.b64encode(hmac.new(b'k'*64,(grant['protocol']+'\n'+raw).encode(),hashlib.sha256).digest()).decode();return raw,signature
    def meta(self,sequence=1,time=1,generation=1):return {'generation':generation,'sequence':sequence,'time':time,'imageSha256':hashlib.sha256(self.raw).hexdigest()}
    def tick(self,n=.21):self.mono+=n;self.time+=n

    async def test_native_1080_pixels_require_explicit_signed_scope_and_keep_the_byte_cap(self):
        image=np.zeros((1080,1920,3),np.uint8);image[:,::2]=255
        raw=cv2.imencode('.jpg',image)[1].tobytes();self.assertLessEqual(len(raw),512*1024)
        meta={**self.meta(),'imageSha256':hashlib.sha256(raw).hexdigest()}
        with self.assertRaises(RealtimeError) as rejected:await self.service.frame(self.grant,meta,raw)
        self.assertEqual(rejected.exception.status,400);self.tick()
        grant={**self.grant,'session':'e'*32,'maxLongEdge':1920}
        self.assertEqual(self.service.grant(*self.envelope(grant))['maxLongEdge'],1920)
        result=await self.service.frame(grant,meta,raw)
        self.assertEqual((result['width'],result['height']),(1920,1080))

    async def test_body_budget_keeps_original_face_pixels_and_normalized_coordinates(self):
        image=np.zeros((1080,1920,3),np.uint8);image[:,::2]=255
        raw=cv2.imencode('.jpg',image)[1].tobytes()
        meta={**self.meta(),'imageSha256':hashlib.sha256(raw).hexdigest()}
        body_sizes=[];face_sizes=[]
        detector=self.detector
        class BudgetDetector(Detector):
            def objects(self,frame,*,track_candidates=False):
                body_sizes.append(frame.shape[:2])
                return detector.objects(frame,track_candidates=track_candidates)
        self.service.people=BudgetDetector()
        def faces(frame,people,sequence):
            face_sizes.append(frame.shape[:2])
            self.assertAlmostEqual(people[0]['box']['x'],.2)
            return []
        self.service.faces_with_people=faces
        result=await self.service.frame({**self.grant,'maxLongEdge':1920},meta,raw)
        self.assertEqual(body_sizes,[(720,1280)])
        self.assertEqual(face_sizes,[(1080,1920)])
        self.assertEqual((result['width'],result['height']),(1920,1080))
        self.assertAlmostEqual(result['people'][0]['box']['w'],.2)

    async def test_fixed_signed_scope_and_expiry(self):
        self.assertEqual(self.service.grant(*self.envelope(self.grant))['session'],'a'*32)
        for update in ({'tenant':'other'},{'maxLongEdge':4096},{'minIntervalMs':0},{'maxFrames':999999},{'expiresAtMs':1030001},{'source':'https://arbitrary.example/video'}):
            with self.assertRaises(RealtimeError):self.service.grant(*self.envelope({**self.grant,**update}))
        raw,sig=self.envelope(self.grant)
        with self.assertRaises(RealtimeError):self.service.grant(raw,sig[:-2]+'x=')
        self.time=1031
        with self.assertRaises(RealtimeError):self.service.grant(raw,sig)
        self.assertEqual(self.service.grant(raw,sig,cleanup=True)['session'],'a'*32)
        self.time=1250
        self.assertEqual(self.service.grant(raw,sig,cleanup=True)['session'],'a'*32)
        with self.assertRaises(RealtimeError):self.service.grant(raw,sig)
        self.time=1421
        with self.assertRaises(RealtimeError):self.service.grant(raw,sig,cleanup=True)
    async def test_real_jpeg_binding_sequence_and_id_reuse(self):
        first=await self.service.frame(self.grant,self.meta(),self.raw);self.assertEqual(len(first['people']),1)
        self.assertIs(type(first['valid']),bool);json.dumps(first,allow_nan=False)
        identity=first['people'][0]['id'];self.tick()
        for n in range(2,15):
            self.detector.rows[0]['box']['x']+=.002
            value=await self.service.frame(self.grant,self.meta(n,1+(n-1)*.2),self.raw)
            self.assertEqual(value['people'][0]['id'],identity);self.tick()
        self.assertFalse(value['accuracyValidated']);self.assertEqual(value['formalBehaviorCount'],0)
        self.assertEqual(self.detector.calls,14)
        replay=await self.service.frame(self.grant,self.meta(14,3.6),self.raw)
        self.assertEqual(replay['sequence'],14);self.assertEqual(self.detector.calls,14)
    async def test_bad_bytes_replay_and_closed_scope_do_not_infer(self):
        with self.assertRaises(RealtimeError):await self.service.frame(self.grant,{**self.meta(),'imageSha256':'0'*64},self.raw)
        self.assertEqual(self.detector.calls,0)
        await self.service.frame(self.grant,self.meta(),self.raw);self.tick()
        with self.assertRaises(RealtimeError):await self.service.frame(self.grant,self.meta(1,2),self.raw)
        closed=await self.service.close_session(self.grant);self.assertTrue(closed['nativeDrained'])
        with self.assertRaises(RealtimeError):await self.service.frame(self.grant,self.meta(2,2),self.raw)
        self.assertEqual(self.detector.calls,1)
    async def test_missing_person_is_not_painted_from_lost_track(self):
        await self.service.frame(self.grant,self.meta(),self.raw);self.tick();self.detector.rows=[]
        value=await self.service.frame(self.grant,self.meta(2,1.2),self.raw)
        self.assertEqual(value['people'],[]);self.assertFalse(value['personCountKnown'])
    async def test_seek_restarts_association(self):
        a=await self.service.frame(self.grant,self.meta(),self.raw);self.tick()
        b=await self.service.frame(self.grant,self.meta(2,100,2),self.raw)
        self.assertTrue(b['reset']);self.assertNotEqual(a['people'][0]['id'],b['people'][0]['id'])
    async def test_helmet_is_async_same_generation_and_replay_remains_immutable(self):
        entered,release=asyncio.Event(),asyncio.Event()
        class Hat:
            async def evaluate(provider,load,binding,people,**kwargs):
                self.assertEqual(load().shape[:2],(180,320));entered.set();await release.wait()
                return {'status':'Candidate','people':[{'state':'NoHelmet','score':.9,'reason':'UniqueHeadAssociation'}]}
        self.service.helmet=lambda:Hat()
        first=await self.service.frame(self.grant,self.meta(),self.raw)
        await asyncio.wait_for(entered.wait(),1)
        self.assertNotIn('helmetCandidate',first['people'][0])
        release.set();await self.service.states[self.grant['session']]['auxTask'];self.tick()
        second=await self.service.frame(self.grant,self.meta(2,1.2),self.raw)
        self.assertEqual(second['people'][0]['helmetCandidate']['sourceTime'],1)
        second['people'][0]['helmetCandidate']['state']='Helmet'
        replay=await self.service.frame(self.grant,self.meta(2,1.2),self.raw)
        self.assertEqual(replay['people'][0]['helmetCandidate']['state'],'NoHelmet')
        self.tick();third=await self.service.frame(self.grant,self.meta(3,20,2),self.raw)
        self.assertNotIn('helmetCandidate',third['people'][0])
    async def test_cancel_keeps_native_slot_until_actual_completion(self):
        event=threading.Event();self.detector.block=event
        job=asyncio.create_task(self.service.frame(self.grant,self.meta(),self.raw))
        for _ in range(100):
            if self.detector.calls:break
            await asyncio.sleep(.002)
        job.cancel();await asyncio.sleep(.01);self.assertTrue(self.service.lock.locked())
        self.tick()
        with self.assertRaises(RealtimeError):await self.service.frame(self.grant,self.meta(2,1.2),self.raw)
        event.set()
        with self.assertRaises(asyncio.CancelledError):await job
        self.assertFalse(self.service.lock.locked());self.assertEqual(self.detector.calls,1)
    async def test_assignment_preserves_valid_alternative_under_threshold(self):
        matches,_,_=linear_assignment(np.array([[.1,.2],[.2,100.]]),.5)
        self.assertEqual(set(map(tuple,matches)),{(0,1),(1,0)})

    async def test_private_identity_requires_separate_signed_scope_and_never_runs_for_public(self):
        grant={**self.grant,'protocol':PRIVATE_GRANT_PROTOCOL,'session':'d'*32,'owner':'fixture-user','identity':True}
        self.assertEqual(self.service.grant(*self.envelope(grant))['owner'],'fixture-user')
        with self.assertRaises(RealtimeError):self.service.grant(*self.envelope({**grant,'protocol':GRANT_PROTOCOL}))
        calls=[]
        async def identify(raw,faces):
            calls.append(1);return [{'id':faces[0]['id'],'subjectId':'fixture-id','subjectName':'Fixture','similarity':.8}]
        self.service.faces=lambda image:[{'box':{'x':.2,'y':.2,'w':.3,'h':.3},'score':.99}]
        public=await self.service.frame(self.grant,self.meta(),self.raw,identify=identify)
        self.assertEqual(calls,[]);self.assertNotIn('subjectName',public['faces'][0])
        self.tick();private=await self.service.frame(grant,self.meta(2,1.2),self.raw,identify=identify)
        task=self.service.states[grant['session']]['identityTask'];await task;self.tick()
        private=await self.service.frame(grant,self.meta(3,1.4),self.raw,identify=identify)
        self.assertEqual(private['faces'][0]['subjectName'],'Fixture');self.assertEqual(len(calls),1)
        self.tick();public=await self.service.frame(self.grant,self.meta(2,1.2),self.raw,identify=identify)
        self.assertNotIn('subjectName',public['faces'][0]);self.assertNotIn('embedding',json.dumps(public))

    async def test_phone_review_has_no_queue_does_not_block_body_or_publish_after_close(self):
        entered,release=asyncio.Event(),asyncio.Event();calls=[]
        original=self.detector.objects
        def objects(image,**kwargs):
            return {**original(image,**kwargs),'phones':[{'box':{'x':.25,'y':.4,'w':.08,'h':.1},'score':.8}]}
        self.detector.objects=objects
        async def review(raw,person,phones):
            calls.append(person['id']);entered.set();await release.wait();return {'status':'Reviewed','phoneUse':True,'score':.9}
        self.service.phone=review
        first=await self.service.frame(self.grant,self.meta(),self.raw);await entered.wait()
        self.assertEqual(first['phoneReview']['status'],'Running');self.assertIsNone(first['people'][0]['phoneUse'])
        self.tick();second=await self.service.frame(self.grant,self.meta(2,1.2),self.raw)
        self.assertEqual(len(second['people']),1);self.assertEqual(len(calls),1)
        closed=await self.service.close_session(self.grant)
        self.assertTrue(closed['nativeDrained']);self.assertFalse(closed['externalBehaviorDrained'])
        release.set();await self.service.phone_task
        state=self.service.states[self.grant['session']]
        self.assertTrue(state['closed'])
        self.assertIsNone(state['phoneResult'])
        self.assertIsNone(state['result'])

if __name__=='__main__':unittest.main()
