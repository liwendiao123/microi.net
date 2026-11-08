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
        self.assertEqual(self.service.states[self.grant['session']]['phoneResult']['status'],'Running')

if __name__=='__main__':unittest.main()
