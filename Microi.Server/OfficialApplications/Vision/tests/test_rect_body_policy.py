"""Rect-only current-pixel association/TTA contracts; fake models and real BYTE, no NN."""
import pathlib,sys,unittest
from unittest.mock import patch
import numpy as np
EDGE=pathlib.Path(__file__).resolve().parents[1]/'edge';sys.path.insert(0,str(EDGE))
import speed_person as m
from test_fov_person import row,encoded,Fake,Refiner
class ROI(Refiner):
    def __init__(self,rows):super().__init__(rows,1920,1080);self.sha256=m.REFINER416_SHA

class NeverPhone(Fake):
    def objects(self,image,**kwargs):raise AssertionError('body must never call S phone provider')

class FlipAwareROI(ROI):
    def __init__(self,original,flipped):super().__init__([]);self.original=original;self.flipped=flipped;self.orientations=[]
    def objects(self,image,**kwargs):
        self.calls.append(image.shape)
        def xy(pixel):return int(pixel[0])+256*(int(pixel[2])%8),int(pixel[1])+256*(int(pixel[2])//8)
        first,top=xy(image[0,0]);last,_=xy(image[0,-1]);flipped=first>last;left=min(first,last);ih,iw=image.shape[:2]
        self.orientations.append(flipped);rows=[]
        for actual in self.flipped if flipped else self.original:
            b=actual['box'];x=b['x']*1920;y=b['y']*1080;w=b['w']*1920;h=b['h']*1080
            if x>=left and y>=top and x+w<=left+iw and y+h<=top+ih:
                local={'x':(x-left)/iw,'y':(y-top)/ih,'w':w/iw,'h':h/ih}
                if flipped:local['x']=1-(local['x']+local['w'])
                rows.append({'box':local,'score':actual['score']})
        return {'trackCandidates':rows,'people':[r for r in rows if r['score']>=.5],'phones':[]}

class RectPolicy(unittest.TestCase):

    def test_flip_second_call_only_when_first_contains_remaining_fresh_far(self):
            a=row(x=.5,y=.2,w=.015,height=.07,score=.82);b=row(x=.53,y=.2,w=.015,height=.07,score=.4)
            original=encoded(1920,1080);source_copy=original.copy();refiner=FlipAwareROI([a],[dict(a,score=.85),b])
            detector=m.RealtimePersonDetector(Fake(m.RECT_GLOBAL_SHA),NeverPhone(m.PHONE_S_SHA),refiner=refiner)
            out=detector.track_objects(original,[a['box'],b['box']],0,source_image=original)
            diag=out['hybridDiagnostics'];self.assertEqual(refiner.orientations,[False,True]);self.assertEqual(len(refiner.calls),2)
            self.assertEqual(diag['roiHorizontalFlipCalls'],1);self.assertEqual(diag['roiEvidence'][0]['region'],diag['roiEvidence'][1]['region'])
            self.assertTrue(np.array_equal(original,source_copy));self.assertEqual(diag['modelCalls'],{'globalRect':1,'roi416':2,'phoneSBody':0})
            actual_b=next(r for r in out['trackCandidates'] if abs(r['box']['x']-b['box']['x'])<1e-10)
            self.assertEqual(actual_b['score'],.4);self.assertFalse(actual_b['seedEligible'])

    def test_no_fresh_far_keeps_original_fair_sequence_and_no_flip(self):
            source=encoded(1920,1080);refiner=FlipAwareROI([],[])
            detector=m.RealtimePersonDetector(Fake(m.RECT_GLOBAL_SHA),NeverPhone(m.PHONE_S_SHA),refiner=refiner)
            out=detector.track_objects(source,[],0,source_image=source)
            self.assertEqual(refiner.orientations,[False,False]);self.assertEqual(out['hybridDiagnostics']['roiHorizontalFlipCalls'],0)
            self.assertEqual([e['region'] for e in out['hybridDiagnostics']['roiEvidence']],m.exploration_plan(1920,1080)[:2])

    def test_remaining_prior_outside_first_roi_keeps_original_second_context(self):
            a=row(x=.2,y=.2,w=.015,height=.07,score=.8);b=row(x=.75,y=.2,w=.015,height=.07,score=.4)
            source=encoded(1920,1080);refiner=FlipAwareROI([a],[b])
            detector=m.RealtimePersonDetector(Fake(m.RECT_GLOBAL_SHA),NeverPhone(m.PHONE_S_SHA),refiner=refiner)
            out=detector.track_objects(source,[a['box'],b['box']],0,source_image=source)
            self.assertEqual(refiner.orientations,[False,False]);self.assertEqual(out['hybridDiagnostics']['roiHorizontalFlipCalls'],0)
            self.assertNotEqual(out['hybridDiagnostics']['roiEvidence'][0]['region'],out['hybridDiagnostics']['roiEvidence'][1]['region'])

    def test_first_current_roi_covering_all_far_does_not_flip(self):
            a=row(x=.5,y=.2,w=.015,height=.07,score=.82);b=row(x=.53,y=.2,w=.015,height=.07,score=.4)
            source=encoded(1920,1080);refiner=FlipAwareROI([a,b],[])
            detector=m.RealtimePersonDetector(Fake(m.RECT_GLOBAL_SHA),NeverPhone(m.PHONE_S_SHA),refiner=refiner)
            out=detector.track_objects(source,[a['box'],b['box']],0,source_image=source)
            self.assertEqual(refiner.orientations,[False,False]);self.assertEqual(out['hybridDiagnostics']['roiHorizontalFlipCalls'],0)

    def test_mirrored_bbox_maps_to_current_hd_and_original_score(self):
            class Local:
                def __init__(self):self.pixels=None
                def objects(self,image,**kwargs):
                    self.pixels=image.copy();return {'people':[],'phones':[],'trackCandidates':[row(x=.2,y=.3,w=.25,height=.2,score=.4)]}
            source=encoded(1920,1080);region=(100,50,192,192);local=Local()
            out=m.base.regional_objects(m.HorizontalFlipView(local),source,region,0)['trackCandidates'][0]
            self.assertTrue(np.array_equal(local.pixels,source[50:242,100:292][:,::-1]));self.assertEqual(out['score'],.4)
            self.assertAlmostEqual(out['box']['x'],(100+.55*192)/1920,places=12)
            self.assertAlmostEqual(out['box']['y'],(50+.3*192)/1080,places=12)
            self.assertAlmostEqual(out['box']['w'],.25*192/1920,places=12)

    def test_mirror_internal_edge_is_checked_after_inverse_mapping_and_cannot_seed(self):
            class Local:
                def objects(self,image,**kwargs):return {'people':[],'phones':[],'trackCandidates':[row(x=0,y=.2,w=.1,height=.3,score=.9)]}
            source=encoded(1920,1080);region=(100,50,192,192)
            actual=m.base.regional_objects(m.HorizontalFlipView(Local()),source,region,0)['trackCandidates'][0]
            self.assertTrue(m.current.internal_edge(actual,region,1920,1080))
            self.assertFalse(m.seed_eligible_candidates([actual],[],[])[0]['seedEligible'])

    def test_one_current_detection_cannot_cover_two_fresh_priors(self):
            priors=[row(x=x,y=.2,w=.02,height=.07)['box'] for x in (.1,.115)]
            actual=row(x=.105,y=.2,w=.02,height=.07,score=.8)
            remaining=m.remaining_fresh_far(priors,[0,1],[actual])
            self.assertEqual(len(remaining),1);self.assertIs(remaining[0],priors[1])

    def test_missing_current_in_both_views_never_outputs_old_person(self):
            source=encoded(1920,1080);refiner=FlipAwareROI([],[]);prior=row(x=.5,y=.2,w=.015,height=.07)['box']
            detector=m.RealtimePersonDetector(Fake(m.RECT_GLOBAL_SHA),NeverPhone(m.PHONE_S_SHA),refiner=refiner)
            out=detector.track_objects(source,[prior],0,source_image=source)
            self.assertEqual(refiner.orientations,[False,False]);self.assertEqual(out['trackCandidates'],[]);self.assertEqual(out['roiHints'],[])

    def test_original_point552_and_lower_flip_score_are_never_promoted(self):
            a=row(x=.5,y=.2,w=.015,height=.07,score=.82);prior_b=row(x=.53,y=.2,w=.015,height=.07)['box']
            partial=row(x=.53,y=.2,w=.015,height=.035,score=.552)
            source=encoded(1920,1080);refiner=FlipAwareROI([a,partial],[a,dict(partial,score=.4)])
            detector=m.RealtimePersonDetector(Fake(m.RECT_GLOBAL_SHA),NeverPhone(m.PHONE_S_SHA),refiner=refiner)
            out=detector.track_objects(source,[a['box'],prior_b],0,source_image=source)
            self.assertEqual(refiner.orientations,[False,True])
            self.assertTrue(all(r['score']<=.552 for r in out['trackCandidates'] if r['box']['x']>.52))

    def test_original_motion_second_slot_is_preserved_even_if_flip_would_be_eligible(self):
            a=row(x=.5,y=.2,w=.015,height=.07,score=.82);b=row(x=.53,y=.2,w=.015,height=.07,score=.4)
            shared=m.current.tight_region(a['box'],1920,1080);priors=[dict(x['box'],roiHint=shared) for x in (a,b)]
            self.assertTrue(all(m.hint_has_context(shared,p,1920,1080) for p in priors))
            source=encoded(1920,1080);refiner=FlipAwareROI([a],[b]);motion=(256,512,384,384)
            detector=m.RealtimePersonDetector(Fake(m.RECT_GLOBAL_SHA),NeverPhone(m.PHONE_S_SHA),refiner=refiner)
            with patch.object(m.current,'motion_candidates',return_value={'regions':[motion],'components':[],'globalMotion':False,'motionFraction':.01,'previousValid':True}):
                out=detector.track_objects(source,priors,0,source_image=source)
            diag=out['hybridDiagnostics'];self.assertEqual(refiner.orientations,[False,False]);self.assertEqual(diag['roiHorizontalFlipCalls'],0)
            self.assertEqual(diag['roiEvidence'][1]['kind'],'currentMotion');self.assertEqual(tuple(diag['roiEvidence'][1]['region']),motion)
            self.assertIsNone(diag['flipReplacement'])

    def test_original_fair_second_slot_is_not_replaced_for_one_shared_far_context(self):
            a=row(x=.5,y=.2,w=.015,height=.07,score=.82);b=row(x=.53,y=.2,w=.015,height=.07,score=.4)
            shared=m.current.tight_region(a['box'],1920,1080);priors=[dict(x['box'],roiHint=shared) for x in (a,b)]
            source=encoded(1920,1080);refiner=FlipAwareROI([a],[b])
            detector=m.RealtimePersonDetector(Fake(m.RECT_GLOBAL_SHA),NeverPhone(m.PHONE_S_SHA),refiner=refiner)
            out=detector.track_objects(source,priors,0,source_image=source);diag=out['hybridDiagnostics']
            self.assertEqual(refiner.orientations,[False,False]);self.assertEqual(diag['roiHorizontalFlipCalls'],0)
            self.assertEqual(diag['roiEvidence'][1]['kind'],'fairExploration');self.assertIsNone(diag['flipReplacement'])

    def test_inadequate_point552_current_roi_inside_existing_hint_is_association_only(self):
            prior=row(x=.5,y=.2,w=.015,height=.07)['box'];hint=m.current.tight_region(prior,1920,1080)
            prior=dict(prior,roiHint=hint);partial=row(x=.5,y=.2,w=.015,height=.035,score=.552)
            self.assertFalse(m.base.adequate_body_detection(prior,partial,vertical_scale=1.5))
            source=encoded(1920,1080);refiner=FlipAwareROI([partial],[])
            detector=m.RealtimePersonDetector(Fake(m.RECT_GLOBAL_SHA),NeverPhone(m.PHONE_S_SHA),refiner=refiner)
            out=detector.track_objects(source,[prior],0,source_image=source)
            actual=out['trackCandidates'][0];self.assertEqual(actual['score'],.552);self.assertFalse(actual['seedEligible'])
            for key in ('x','y','w','h'):self.assertAlmostEqual(actual['box'][key],partial['box'][key],places=12)
            self.assertEqual(len(out['hybridDiagnostics']['hintAssociationOnlyRows']),1)

    def test_hint_only_path_requires_current_floor_hint_containment_and_noninternal_source(self):
            raw=row(x=.5,y=.2,w=.015,height=.035,score=.552);prior=row(x=.5,y=.2,w=.015,height=.07)['box']
            hint=m.current.tight_region(prior,1920,1080);prior=dict(prior,roiHint=hint)
            evidence=[{'seedableRows':[raw],'region':hint}]
            self.assertEqual(m.hint_association_only_candidates([prior],[raw],set(),evidence,[],1920,1080),[raw])
            self.assertEqual(m.hint_association_only_candidates([dict(prior,roiHint=None)],[raw],set(),evidence,[],1920,1080),[])
            self.assertEqual(m.hint_association_only_candidates([prior],[raw],set(),[{'seedableRows':[],'region':hint}],[],1920,1080),[])
            self.assertEqual(m.hint_association_only_candidates([prior],[raw],{0},evidence,[],1920,1080),[])
            self.assertEqual(m.hint_association_only_candidates([prior],[raw],set(),evidence,[raw],1920,1080),[])
            low=dict(raw,score=.4999)
            self.assertEqual(m.hint_association_only_candidates([prior],[low],set(),[{'seedableRows':[low],'region':hint}],[],1920,1080),[])
            outside=row(x=.8,y=.2,w=.015,height=.035,score=.552)
            self.assertEqual(m.hint_association_only_candidates([prior],[outside],set(),[{'seedableRows':[outside],'region':hint}],[],1920,1080),[])
            self.assertEqual(m.hint_association_only_candidates([prior],[raw],set(),[{'seedableRows':[raw],'region':(0,0,192,192)}],[],1920,1080),[])

    def test_source_hint_and_current_roi_may_differ_when_original_partial_is_contained(self):
            raw=row(x=.8030818581581116,y=.15048163378680193,w=.010190408428509934,height=.041507593790690106,score=.5522730350494385)
            prior=dict(row(x=.788,y=.148,w=.0107,height=.0639)['box'],roiHint=(1280,0,384,384))
            evidence=[{'seedableRows':[raw],'region':(1427,99,192,192)}]
            self.assertEqual(m.hint_association_only_candidates([prior],[raw],set(),evidence,[],1920,1080),[raw])

    def test_hint_does_not_create_person_without_current_nn(self):
            prior=row(x=.5,y=.2,w=.015,height=.07)['box'];prior=dict(prior,roiHint=m.current.tight_region(prior,1920,1080))
            source=encoded(1920,1080);detector=m.RealtimePersonDetector(Fake(m.RECT_GLOBAL_SHA),NeverPhone(m.PHONE_S_SHA),refiner=FlipAwareROI([],[]))
            out=detector.track_objects(source,[prior],0,source_image=source);self.assertEqual(out['trackCandidates'],[])

    def test_only_exact_rect_selects_new_policy_legacy832_remains_unchanged(self):
        a=row(x=.5,y=.2,w=.015,height=.07,score=.82);b=row(x=.53,y=.2,w=.015,height=.07,score=.4)
        source=encoded(1920,1080)
        for sha,flip in ((m.RECT_GLOBAL_SHA,True),(m.GLOBAL832_SHA,False)):
            refiner=FlipAwareROI([a],[b]);d=m.RealtimePersonDetector(Fake(sha),NeverPhone(m.PHONE_S_SHA),refiner=refiner)
            out=d.track_objects(source,[a['box'],b['box']],0,source_image=source)
            self.assertEqual(d.rect_policy_opt_in,flip);self.assertEqual(d.uses_narrow_tta,flip);self.assertEqual(d.body_score_fusion,not flip)
            self.assertEqual(refiner.orientations,[False,flip]);self.assertEqual(len(refiner.calls),2)
            if not flip:self.assertNotIn('roiHorizontalFlipCalls',out['hybridDiagnostics'])

    def test_legacy832_does_not_add_inadequate_hint_association_row(self):
        prior=row(x=.5,y=.2,w=.015,height=.07)['box'];prior=dict(prior,roiHint=m.current.tight_region(prior,1920,1080))
        partial=row(x=.5,y=.2,w=.015,height=.035,score=.552);source=encoded(1920,1080)
        d=m.RealtimePersonDetector(Fake(m.GLOBAL832_SHA),NeverPhone(m.PHONE_S_SHA),refiner=FlipAwareROI([partial],[]))
        out=d.track_objects(source,[prior],0,source_image=source);self.assertEqual(out['trackCandidates'],[])

    def test_body_geometry_policy_keeps_face_and_all_numeric_thresholds(self):
        from realtime_frames import RealtimeFrames
        body=RealtimeFrames._tracker('body',score_fusion=False);legacy=RealtimeFrames._tracker('body');face=RealtimeFrames._tracker('face')
        self.assertTrue(body.args.mot20);self.assertFalse(legacy.args.mot20);self.assertFalse(face.args.mot20)
        for tracker in (body,legacy):
            self.assertEqual((tracker.args.track_thresh,tracker.args.match_thresh,tracker.args.weak_match_thresh,tracker.args.weak_relaxed_min_score,tracker.det_thresh),(.5,.8,.7,.2,.6))
        with self.assertRaises(ValueError):RealtimeFrames._tracker('face',score_fusion=False)

if __name__=='__main__':unittest.main()
