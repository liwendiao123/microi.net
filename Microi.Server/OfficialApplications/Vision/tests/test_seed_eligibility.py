"""Real frozen current-candidate P1 replay + mask contracts, with no neural inference."""
import copy
import json
import pathlib
import sys
import unittest

import numpy as np
import cv2

sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
import realtime_frames as stage
import speed_person as speed
from vendor.bytetrack import byte_tracker as tracker_module
# None掩码是保留的旧调用语义，使用同一修复后实现验证旧/face路径不受新资格门影响。
old=stage
RT=stage.RealtimeFrames


def row(x=.2,score=.9):return {'box':{'x':x,'y':.2,'w':.08,'h':.3},'score':score}


def call(tracker,rows,mask=None,kind='body'):
    return RT._rows(tracker,rows,1920,1080,'test-session',kind,body_y_scale=1.5 if kind=='body' else 1.,new_track_eligible=mask)


class Tests(unittest.TestCase):
    def test_empty_prior_internal_edge_strong_cannot_start_track(self):
        tracker=RT._tracker();actual=row();out=call(tracker,[actual],[False])
        self.assertEqual(out,[]);self.assertEqual(tracker.tracked_stracks,[])

    def test_existing_track_can_associate_same_original_box_and_score_when_seed_disallowed(self):
        tracker=RT._tracker();initial=call(tracker,[row()],[True]);current=row(score=.77)
        out=call(tracker,[current],[False]);self.assertEqual(out[0]['id'],initial[0]['id'])
        for key in ('x','y','w','h'):self.assertAlmostEqual(out[0]['box'][key],current['box'][key],places=12)
        self.assertEqual(out[0]['score'],.77)
        self.assertNotIn('seedEligible',out[0]);self.assertNotIn('new_track_eligible',out[0])

    def test_global_eligible_strong_still_seeds_normally(self):
        out=call(RT._tracker(),[row()],[True]);self.assertEqual(len(out),1);self.assertEqual(out[0]['score'],.9)

    def test_weak_true_never_bypasses_original_point6_seed_gate(self):
        self.assertEqual(call(RT._tracker(),[row(score=.55)],[True]),[])

    def test_none_default_matches_legacy_body_and_face_geometry(self):
        for kind in ('body','face'):
            legacy=old.RealtimeFrames._tracker(kind);new=RT._tracker(kind)
            for actual in (row(),row(x=.201,score=.8)):
                a=old.RealtimeFrames._rows(legacy,[actual],1920,1080,'legacy',kind,body_y_scale=1.5 if kind=='body' else 1.)
                b=call(new,[actual],None,kind)
                self.assertEqual([(r['box'],r['score']) for r in a],[(r['box'],r['score']) for r in b])

    def test_invalid_mask_fails_before_tracker_state_mutation(self):
        invalid=[[],[True,False],[1],['true'],True,np.array([True],dtype=object),np.array([[True]]),[None]]
        for mask in invalid:
            with self.subTest(mask=str(mask)):
                tracker=RT._tracker()
                with self.assertRaises(ValueError):call(tracker,[row()],mask)
                self.assertEqual(tracker.frame_id,0);self.assertEqual(tracker.tracked_stracks,[])
        self.assertEqual(call(RT._tracker(),[],[]),[])

    def test_mask_remains_on_original_rows_after_high_weak_filtering_and_input_order(self):
        rows=[row(x=.1,score=.2),row(x=.4,score=.8),row(x=.7,score=.95)];mask=[True,True,False]
        for order in ((0,1,2),(2,0,1),(1,2,0)):
            out=call(RT._tracker(),[rows[i] for i in order],[mask[i] for i in order])
            self.assertEqual(len(out),1);self.assertAlmostEqual(out[0]['box']['x'],.4);self.assertEqual(out[0]['score'],.8)

    def test_unconfirmed_residual_assignment_keeps_mask_aligned(self):
        tracker=RT._tracker();empty=np.empty((0,5),float);tracker.update(empty,(1080,1920),(1080,1920))
        def values(rows):return np.array([[r['box']['x']*1920,r['box']['y']*1080,(r['box']['x']+r['box']['w'])*1920,(r['box']['y']+r['box']['h'])*1080,r['score']] for r in rows])
        tracker.update(values([row(x=.2)]),(1080,1920),(1080,1920),new_track_eligible=[True])
        number=tracker.tracked_stracks[0].track_id
        tracker.update(values([row(x=.7,score=.95),row(x=.2,score=.9),row(x=.1,score=.2)]),(1080,1920),(1080,1920),new_track_eligible=[False,False,True])
        self.assertEqual([t.track_id for t in tracker.tracked_stracks],[number]);self.assertEqual(tracker.tracked_stracks[0].frame_id,3)

    def test_seed_provenance_or_requires_exact_same_original_box_and_score(self):
        actual=row(score=.8)
        self.assertTrue(speed.seed_eligible_candidates([actual],[copy.deepcopy(actual)],[])[0]['seedEligible'])
        self.assertTrue(speed.seed_eligible_candidates([actual],[],[copy.deepcopy(actual)])[0]['seedEligible'])
        self.assertFalse(speed.seed_eligible_candidates([actual],[row(x=.20001,score=.8)],[])[0]['seedEligible'])
        self.assertFalse(speed.seed_eligible_candidates([actual],[row(score=.9)],[])[0]['seedEligible'])
        self.assertFalse(speed.seed_eligible_candidates([row(score=.3)],[row(score=.3)],[])[0]['seedEligible'])

    def test_real_infer_bridge_carries_private_mask_and_rejects_missing_flag(self):
        class FakeCurrentPeople:
            algorithm=speed.ALGORITHM;sha256=speed.GLOBAL832_SHA;model='fake-current-body-only'
            model_artifacts=speed.MODEL_ARTIFACTS;body_search_y_scale=1.5;requires_seed_eligibility=True;supports_discovery=True
            validate_discovery_cursor=staticmethod(speed.RealtimePersonDetector.validate_discovery_cursor)
            def __init__(self,value):self.value=value
            def track_objects(self,*args,**kwargs):
                candidate=row()
                if self.value is not None:candidate['seedEligible']=self.value
                return {'people':[candidate],'trackCandidates':[candidate],'phones':[],'roiHints':[],'nextDiscoveryIndex':1}
        image=np.arange(24*32*3,dtype=np.uint8).reshape(24,32,3);ok,jpeg=cv2.imencode('.jpg',image);self.assertTrue(ok)
        grant={'maxLongEdge':1920,'session':'test-session','source':'test-source','tenant':'test-tenant','actor':'test-actor'}
        meta={'generation':1,'sequence':1,'time':1.,'imageSha256':'a'*64}
        for flag in (False,True,None):
            engine=object.__new__(RT);engine.monotonic=lambda:0.;engine.people=FakeCurrentPeople(flag);engine.faces=None;engine.faces_with_people=None
            state={'generation':0,'width':0,'height':0,'body':None,'face':None,'time':0.,'wall':0.,'previousImage':None,'discoveryIndex':0,'phoneROI':None}
            if flag is None:
                with self.assertRaises(ValueError):engine._infer(state,jpeg.tobytes(),meta,grant)
            else:
                packet=engine._infer(state,jpeg.tobytes(),meta,grant)
                self.assertEqual(len(packet['people']),int(flag));self.assertNotIn('seedEligible',str(packet))

    def test_real210_4085_current_candidates_remove_only_spurious_partial_new_seed(self):
        report=json.loads((pathlib.Path(__file__).with_name('fixtures')/'seed-eligibility-2104085.json').read_text(encoding='utf8'))
        legacy=old.RealtimeFrames._tracker();new=RT._tracker();seen=False;prior_near_id=None
        for frame in report['frames']:
            candidates=frame['trackCandidates'];diag=frame['hybridDiagnostics']
            roi_seeds=[r for evidence in diag['roiEvidence'] for r in evidence['seedableRows'] if r['score']>=.6]
            flagged=speed.seed_eligible_candidates(candidates,diag['global832Rows'],roi_seeds)
            if frame['actualSourceTime']==210.4085:
                # 相同真实partial在没有完整全图候选时仍可更新既有人；资格门不得误杀旧轨关联。
                only_current=[r for r in flagged if r['score']!=.8293061852455139]
                associated=RT._rows(copy.deepcopy(new),only_current,1920,1080,frame['session'],'body',body_y_scale=1.5,
                                    new_track_eligible=[r['seedEligible'] for r in only_current])
                near_associated=[r for r in associated if .25<r['box']['x']<.4]
                self.assertEqual(len(near_associated),1);self.assertEqual(near_associated[0]['id'],prior_near_id)
                self.assertEqual(near_associated[0]['score'],.757137656211853)
            a=old.RealtimeFrames._rows(legacy,candidates,1920,1080,frame['session'],'body',body_y_scale=1.5)
            b=RT._rows(new,flagged,1920,1080,frame['session'],'body',body_y_scale=1.5,new_track_eligible=[r['seedEligible'] for r in flagged])
            for current in b:
                self.assertTrue(any(abs(current['score']-raw['score'])<=1e-6 and max(abs(current['box'][k]-raw['box'][k]) for k in ('x','y','w','h'))<=1e-10 for raw in candidates))
            near=[r for r in b if .25<r['box']['x']<.4]
            if frame['actualSourceTime']==210.4085:
                seen=True;self.assertEqual(len(a),4);self.assertEqual(len(b),3);self.assertEqual(len(near),1)
                self.assertEqual(near[0]['id'],prior_near_id);self.assertEqual(near[0]['score'],.8293061852455139)
                partial=next(r for r in flagged if r['score']==.757137656211853);self.assertFalse(partial['seedEligible'])
            if near:prior_near_id=near[0]['id']
        self.assertTrue(seen)


if __name__=='__main__':unittest.main()
