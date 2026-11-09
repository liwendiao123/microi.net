"""Actual saved candidates + pure matching geometry. No model inference/recovery claim."""
import copy,hashlib,json,pathlib,sys,unittest
from types import SimpleNamespace
from unittest.mock import patch
import numpy as np
ROOT=pathlib.Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'edge'))
from realtime_frames import RealtimeFrames as RT
from realtime_profiles import HARDPOS_RECT_ALGORITHM,RECT_ALGORITHM,RECT_GLOBAL_SHA,artifacts_for
from vendor.bytetrack import matching
from test_fov_realtime import PixelLifecycle
FIXTURE=json.loads((ROOT/'tests/fixtures/hard07-cold-weak-geometry.json').read_text('utf-8'))
def track(pred=(0,0,2,2),last=(0,0,10,10)):
    return SimpleNamespace(tlbr=np.array(pred,dtype=float),last_detection_tlwh=np.array(last,dtype=float))
def det(score=.4):return SimpleNamespace(score=score,tlbr=np.array([-4,-4,6,6],dtype=float))
def fallback(cost,tracks,detections):return matching.unique_body_weak_size_floor(cost,tracks,detections,weak_match_thresh=.7,weak_relaxed_min_score=.2)
def replay(enabled):
    t=RT._tracker(score_fusion=False,weak_size_floor=enabled);result=[];target=None
    for f in FIXTURE['frames']:
        raw=copy.deepcopy(f['candidates']);out=RT._rows(t,raw,1920,1080,f['session'],'body',body_y_scale=1.5,new_track_eligible=[r['seedEligible'] for r in raw])
        if target is None:
            far=[r for r in out if r['box']['x']>.7 and r['box']['y']<.3]
            if len(far)==2:target=max(far,key=lambda r:r['box']['x']+r['box']['w']/2)['id']
        for r in out:
            assert any(r['score']==c['score'] and max(abs(r['box'][k]-c['box'][k]) for k in ('x','y','w','h'))<1e-12 for c in raw)
        result.append({'time':f['sourceTime'],'rows':out,'B':next((r for r in out if r['id']==target),None)})
    return result
class Geometry(unittest.TestCase):
    def test_actual16_baseline_matches_saved_original_boxes_scores_with_default_policy(self):
        r=replay(False)
        for a,b in zip(r,FIXTURE['frames']):self.assertEqual([(x['box'],x['score']) for x in a['rows']],[(x['box'],x['score']) for x in b['originalPeople']])
    def test_actual_13_743_current_point403_and14_265_point161_retain_same_B_without_new_seed(self):
        old={r['time']:r for r in replay(False)};new={r['time']:r for r in replay(True)}
        self.assertIsNotNone(old[13.1391]['B']);self.assertIsNone(old[13.7437]['B']);self.assertIsNone(old[14.2651]['B'])
        self.assertAlmostEqual(new[13.7437]['B']['score'],.4032457768917084,places=14);self.assertAlmostEqual(new[14.2651]['B']['score'],.16104751825332642,places=14)
        self.assertEqual(new[13.1391]['B']['id'],new[13.7437]['B']['id']);self.assertEqual(new[13.7437]['B']['id'],new[14.2651]['B']['id'])
        self.assertAlmostEqual(new[14.7149]['B']['score'],.1220114529132843,places=14)
    def test_original_feasible_rows_and_columns_remain_exact_and_old_assignment_kept(self):
        cost=np.array([[.2,.9,.9],[.9,.9,.9],[.9,.9,.9]])
        floor=np.array([[.1,.1,.1],[.1,.1,.9],[.1,.9,.9]])
        with patch.object(matching,'iou_distance',return_value=floor):out=fallback(cost,[track(),track(),track()],[det(),det(),det()])
        np.testing.assert_array_equal(out[0],cost[0]);np.testing.assert_array_equal(out[:,0],cost[:,0]);self.assertEqual(out[1,1],.1);self.assertEqual(matching.linear_assignment(out,.7)[0].tolist(),[[0,0],[1,1]])
    def test_two_nearby_tracks_competing_for_one_new_edge_are_not_patched(self):
        cost=np.full((2,1),.9)
        with patch.object(matching,'iou_distance',return_value=np.full((2,1),.4)):out=fallback(cost,[track(),track()],[det()])
        np.testing.assert_array_equal(out,cost);self.assertEqual(matching.linear_assignment(out,.7)[0].tolist(),[])
    def test_one_track_ambiguous_between_two_current_weak_rows_is_not_patched(self):
        cost=np.full((1,2),.9)
        with patch.object(matching,'iou_distance',return_value=np.full((1,2),.4)):out=fallback(cost,[track()],[det(),det()])
        np.testing.assert_array_equal(out,cost)
    def test_unique_new_pairs_are_still_one_to_one_and_never_mutate_boxes_or_input_cost(self):
        a,b=track(),det();old=copy.deepcopy((a.tlbr,a.last_detection_tlwh,b.tlbr));cost=matching.iou_distance([a],[b]);out=fallback(cost,[a],[b]);self.assertGreater(cost[0,0],.7);self.assertLessEqual(out[0,0],.7)
        for now,prior in zip((a.tlbr,a.last_detection_tlwh,b.tlbr),old):np.testing.assert_array_equal(now,prior)
        self.assertAlmostEqual(cost[0,0],.96)
    def test_original_point1_and_point2_score_boundaries_preserve_strict_column_gates(self):
        for score,allowed in ((.1,False),(.1000001,False),(.199999,False),(.2,True),(.49999,True),(.5,False)):
            with self.subTest(score=score),patch.object(matching,'iou_distance',return_value=np.array([[.6]])):
                value=fallback(np.array([[.9]]),[track()],[det(score)])[0,0];self.assertEqual(value==.6,allowed)
        with patch.object(matching,'iou_distance',return_value=np.array([[.5]])):self.assertEqual(fallback(np.array([[.9]]),[track()],[det(.19999)])[0,0],.5)
    def test_bad_last_detection_and_nonfinite_fallback_do_not_create_edges(self):
        for last in ((0,0,0,10),(0,0,float('nan'),10),(1,2,3)):
            a=track(last=last)
            with patch.object(matching,'iou_distance',return_value=np.array([[0.]])):np.testing.assert_array_equal(fallback(np.array([[.9]]),[a],[det()]),[[.9]])
        with patch.object(matching,'iou_distance',return_value=np.array([[float('nan')]])):np.testing.assert_array_equal(fallback(np.array([[.9]]),[track()],[det()]),[[.9]])
        with self.assertRaises(ValueError):fallback(np.zeros((2,2)),[track()],[det()])
    def test_empty_tracker_weak_true_and_false_masks_never_seed_and_strong_false_mask_still_rejects(self):
        for score,mask in ((.403,False),(.403,True),(.55,True),(.9,False)):
            t=RT._tracker(score_fusion=False,weak_size_floor=True);row={'box':{'x':.2,'y':.2,'w':.04,'h':.1},'score':score}
            self.assertEqual(RT._rows(t,[row],1920,1080,'seed','body',body_y_scale=1.5,new_track_eligible=[mask]),[])
    def test_lost_track_cannot_be_weak_reconnected_by_old_size(self):
        t=RT._tracker(score_fusion=False,weak_size_floor=True);row={'box':{'x':.2,'y':.2,'w':.04,'h':.1},'score':.9};RT._rows(t,[row],1920,1080,'lost','body',body_y_scale=1.5,new_track_eligible=[True]);RT._rows(t,[],1920,1080,'lost','body',body_y_scale=1.5,new_track_eligible=[])
        self.assertEqual(RT._rows(t,[{**row,'score':.403}],1920,1080,'lost','body',body_y_scale=1.5,new_track_eligible=[False]),[])
    def test_default_legacy_face_and_invalid_policy_flags_are_closed(self):
        self.assertFalse(RT._tracker().weak_size_floor);self.assertFalse(RT._tracker('face').weak_size_floor)
        for args in ({'weak_size_floor':1},{'weak_size_floor':'true'},{'kind':'face','score_fusion':False,'weak_size_floor':True},{'weak_size_floor':True}):
            with self.assertRaises(ValueError):RT._tracker(**args)
        t=RT._tracker(score_fusion=False,weak_size_floor=True);self.assertEqual((t.args.track_thresh,t.args.match_thresh,t.weak_match_thresh,t.weak_relaxed_min_score,t.det_thresh),(.5,.8,.7,.2,.6))

class FactoryLifecycle(unittest.IsolatedAsyncioTestCase):
    tick=PixelLifecycle.tick;meta=PixelLifecycle.meta;send=PixelLifecycle.send
    async def asyncSetUp(self):
        await PixelLifecycle.asyncSetUp(self);self.det.algorithm=HARDPOS_RECT_ALGORITHM;self.det.sha256=RECT_GLOBAL_SHA;self.det.model_artifacts=artifacts_for(HARDPOS_RECT_ALGORITHM);self.det.rect_policy_opt_in=True;self.det.body_score_fusion=False
    async def test_exact_Hard_body_optin_face_off_and_generation_close_clear_state(self):
        await self.send();state=self.s.states[self.grant['session']];first=state['body'];self.assertTrue(first.weak_size_floor);self.assertFalse(state['face'].weak_size_floor)
        self.tick();await self.send(2,1.2,g=2);self.assertIsNot(state['body'],first);self.assertTrue(state['body'].weak_size_floor)
        self.tick(3.1);await self.send(3,1.4,g=2);self.assertTrue(state['body'].weak_size_floor)
        done=await self.s.close_session(self.grant);self.assertTrue(done['nativeDrained']);self.assertIsNone(state['body']);self.assertIsNone(state['faceParent'])
    async def test_other_rect_tuple_and_legacy_algorithms_do_not_enable_new_geometry(self):
        self.det.algorithm=RECT_ALGORITHM;self.det.model_artifacts=artifacts_for(RECT_ALGORITHM);await self.send();self.assertFalse(self.s.states[self.grant['session']]['body'].weak_size_floor)
        self.tick();self.det.algorithm=HARDPOS_RECT_ALGORITHM;self.det.model_artifacts=artifacts_for(RECT_ALGORITHM)
        with self.assertRaisesRegex(Exception,'RealtimeModelArtifactsInvalid'):await self.send(2,1.2,g=2)
        state=self.s.states[self.grant['session']];self.assertTrue(state['body'] is None or state['body'].weak_size_floor is False)

if __name__=='__main__':unittest.main()
