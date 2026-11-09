"""Bounded current-pixel contracts; fake models, no local neural inference."""
import pathlib,sys,unittest
import cv2
import numpy as np
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
import speed_person as m
from test_fov_person import row,encoded,Fake,Refiner

class ROI(Refiner):
    def __init__(self,rows):super().__init__(rows,1920,1080);self.sha256=m.REFINER416_SHA

class NeverPhone(Fake):
    def objects(self,image,**kwargs):raise AssertionError('body must never call S phone provider')

class Tests(unittest.TestCase):
    def setup_detector(self,global_rows=(),roi_rows=()):
        glob=Fake(m.GLOBAL832_SHA,list(global_rows),[row(score=.99)]);refiner=ROI(list(roi_rows));phone=NeverPhone(m.PHONE_S_SHA)
        d=m.RealtimePersonDetector(glob,phone,refiner=refiner);source=encoded(1920,1080)
        return d,glob,refiner,phone,source

    def test_one_global_two_roi_budget_and_no_phone_body_inference(self):
        d,g,r,s,source=self.setup_detector();out=d.track_objects(source,[],0,source_image=source)
        self.assertEqual(len(g.calls),1);self.assertLessEqual(len(r.calls),2);self.assertEqual(out['hybridDiagnostics']['modelCalls'],{'global832':1,'roi416':2,'phoneSBody':0});self.assertEqual(out['phones'],[])

    def test_global_strong_box_keeps_original_score_and_bbox(self):
        actual=row(score=.83);d,g,r,s,source=self.setup_detector([actual]);out=d.track_objects(source,[],0,source_image=source)
        self.assertIn({**actual,'seedEligible':True},out['trackCandidates'])

    def test_current_roi_strong_person_can_seed_without_nano_or_second_model(self):
        person=row(x=.786,y=.145,w=.015,height=.065,score=.86);d,g,r,s,source=self.setup_detector([dict(person,score=.131)],[person])
        out=d.track_objects(source,[],0,source_image=source);strong=[r for r in out['trackCandidates'] if r['score']>=.6]
        self.assertTrue(strong);self.assertAlmostEqual(strong[0]['score'],.86)
        for key in person['box']:self.assertAlmostEqual(strong[0]['box'][key],person['box'][key])

    def test_weak_scores_are_never_promoted_to_new_seed(self):
        person=row(x=.786,y=.145,w=.015,height=.065,score=.4);d,g,r,s,source=self.setup_detector([person],[dict(person,score=.5)])
        out=d.track_objects(source,[],0,source_image=source);self.assertFalse(any(r['score']>=.6 for r in out['trackCandidates']))

    def test_current_global_weak_support_does_not_force_old_track_roi(self):
        person=row(score=.2);d,g,r,s,source=self.setup_detector([person]);out=d.track_objects(source,[person['box']],0,source_image=source)
        self.assertEqual(out['hybridDiagnostics']['missingPriorCount'],0);self.assertTrue(out['hybridDiagnostics']['exploredIndices'])
        self.assertFalse(any(e['kind'].startswith('freshMissing') for e in out['hybridDiagnostics']['roiEvidence']))

    def test_no_current_detections_cannot_output_old_person_or_hint(self):
        d,g,r,s,source=self.setup_detector();prior=dict(row()['box'],roiHint=(300,100,384,384));out=d.track_objects(source,[prior],0,source_image=source)
        self.assertEqual(out['trackCandidates'],[]);self.assertEqual(out['roiHints'],[])

    def test_original_hd_is_global_input_and_roi_domain_not_body1280(self):
        person=row(x=.786,y=.145,w=.015,height=.065,score=.86);d,g,r,s,source=self.setup_detector([dict(person,score=.13)],[person]);body=np.zeros((720,1280,3),np.uint8)
        out=d.track_objects(body,[],0,source_image=source);self.assertEqual(g.calls,[(1080,1920,3)]);self.assertFalse(out['hybridDiagnostics']['bodyImageUsedForInference'])
        best=max(out['trackCandidates'],key=lambda r:r['score']);self.assertAlmostEqual(best['box']['x'],person['box']['x'])

    def test_missing_far_may_use_two_slots_but_reports_deferred(self):
        priors=[row(x=x,y=.1,w=.01,height=.05)['box'] for x in (.1,.45,.8)];d,g,r,s,source=self.setup_detector();out=d.track_objects(source,priors,0,source_image=source)
        self.assertEqual(out['hybridDiagnostics']['modelCalls']['roi416'],2);self.assertGreater(out['hybridDiagnostics']['deferredRois'],0);self.assertFalse(out['hybridDiagnostics']['fairSlotRequired'])

    def test_no_missing_far_keeps_at_least_one_fair_slot(self):
        prior=row(x=.3,y=.3,w=.1,height=.3)['box'];d,g,r,s,source=self.setup_detector();out=d.track_objects(source,[prior],0,source_image=source)
        self.assertTrue(out['hybridDiagnostics']['fairSlotRequired']);self.assertTrue(any(e['kind']=='fairExploration' for e in out['hybridDiagnostics']['roiEvidence']))

    def test_unknown_models_are_refused(self):
        for sha in ('0'*64,m.current.NANO_SHA):
            with self.assertRaises(ValueError):m.RealtimePersonDetector(Fake(sha),Fake(m.PHONE_S_SHA),refiner=ROI([]))
        with self.assertRaises(ValueError):m.RealtimePersonDetector(Fake(m.GLOBAL832_SHA),Fake(m.PHONE_S_SHA),refiner=Fake('0'*64))

    def test_profile_only_claims_actual_global_refiner_phone_artifacts(self):
        d,*_=self.setup_detector();self.assertEqual(set(d.model_artifacts),{'global','refiner','phone'});self.assertNotIn(m.current.NANO_SHA,d.model_artifacts.values());self.assertEqual(d.body_search_y_scale,1.5)

    def test_fixed832_spec_raw80_shape_and_phone_rejection(self):
        spec=m.base.PERSON_MODELS[m.GLOBAL832_SHA];self.assertEqual(spec['rawShape'],[1,14196,85]);self.assertEqual(spec['size'],832);self.assertFalse(spec['phoneEvidenceEligible'])

    def test_coarse_guide_first_region_round_robin_does_not_stick_to_one_background(self):
        rows=[row(x=x,y=.1,w=.01,height=.05,score=.15) for x in (.1,.45,.8)];d,g,r,s,source=self.setup_detector(rows);cursor=0;seen=[]
        for _ in range(3):
            out=d.track_objects(source,[],cursor,source_image=source);cursor=out['nextDiscoveryIndex'];seen.append(tuple(out['hybridDiagnostics']['guideRegions'][0]))
        self.assertEqual(len(set(seen)),3)

    def test_bad_previous_freshness_and_current_dimensions_rejected(self):
        d,g,r,s,source=self.setup_detector()
        with self.assertRaises(ValueError):d.track_objects(source,[dict(row()['box'],framesSinceSeen=True)],0,source_image=source)
        with self.assertRaises(ValueError):d.track_objects(np.zeros((0,10,3),np.uint8),[],0,source_image=source)

    def test_weak_global_far_guide_uses_current_existing_tight_crop(self):
        person=row(x=.786,y=.145,w=.015,height=.065,score=.13);d,g,r,s,source=self.setup_detector([person])
        out=d.track_objects(source,[],0,source_image=source);guide=next(e for e in out['hybridDiagnostics']['roiEvidence'] if e['kind']=='current832WeakGuide')
        self.assertEqual(tuple(guide['region']),tuple(m.current.tight_region(person['box'],1920,1080)));self.assertEqual(guide['region'][2],192)

    def test_wide_old_context_does_not_lock_missing_small_person_to384(self):
        box=dict(row(x=.75,y=.14,w=.015,height=.07)['box'],roiHint=(1280,0,384,384))
        d,g,r,s,source=self.setup_detector();out=d.track_objects(source,[box],0,source_image=source)
        missing=next(e for e in out['hybridDiagnostics']['roiEvidence'] if e['kind']=='freshMissingFar')
        self.assertEqual(missing['region'][2:],(192,192));self.assertNotEqual(tuple(missing['region']),box['roiHint'])

    def test_same_tight_size_private_context_remains_stable(self):
        box=row(x=.75,y=.14,w=.015,height=.07)['box'];hint=m.current.tight_region(box,1920,1080)
        shifted=dict(box,x=box['x']+.001,roiHint=hint)
        self.assertEqual(m.tight_proposal_region(shifted,1920,1080),tuple(hint))

    def test_near_missing_context_stays_original_rule(self):
        box=row(x=.3,y=.3,w=.1,height=.3)['box'];d,g,r,s,source=self.setup_detector();out=d.track_objects(source,[box],0,source_image=source)
        missing=next(e for e in out['hybridDiagnostics']['roiEvidence'] if e['kind']=='freshMissingOther')
        self.assertEqual(tuple(missing['region']),tuple(m.current.region_for(box,1920,1080)))

    def test_horizontal_context_shortfall_recenters_both_internal_sides(self):
        for x in (.305,.375):
            with self.subTest(x=x):
                box={'x':x,'y':230/700,'w':.02,'h':30/700,'roiHint':(300,200,100,100)}
                self.assertTrue(m.current.roi_contains(box['roiHint'],box,1000,700))
                self.assertFalse(m.hint_has_context(box['roiHint'],box,1000,700))
                self.assertEqual(m.tight_proposal_region(box,1000,700),m.current.tight_region(box,1000,700))

    def test_vertical_context_shortfall_recenters_both_internal_sides(self):
        for y in (205/700,265/700):
            with self.subTest(y=y):
                box={'x':.335,'y':y,'w':.02,'h':30/700,'roiHint':(300,200,100,100)}
                self.assertTrue(m.current.roi_contains(box['roiHint'],box,1000,700))
                self.assertFalse(m.hint_has_context(box['roiHint'],box,1000,700))
                self.assertEqual(m.tight_proposal_region(box,1000,700),m.current.tight_region(box,1000,700))

    def test_all_four_source_edges_ignore_only_unavailable_external_context(self):
        cases=[
            ({'x':0.,'y':230/700,'w':.02,'h':30/700},(0,200,100,100)),
            ({'x':.98,'y':230/700,'w':.02,'h':30/700},(900,200,100,100)),
            ({'x':.335,'y':0.,'w':.02,'h':30/700},(300,0,100,100)),
            ({'x':.335,'y':670/700,'w':.02,'h':30/700},(300,600,100,100))]
        for box,hint in cases:
            with self.subTest(hint=hint):
                box=dict(box,roiHint=hint)
                self.assertTrue(m.hint_has_context(hint,box,1000,700))
                self.assertEqual(m.tight_proposal_region(box,1000,700),hint)
        # A source-edge exemption cannot excuse inadequate space on another internal side.
        box={'x':0.,'y':205/700,'w':.02,'h':30/700,'roiHint':(0,200,100,100)}
        self.assertFalse(m.hint_has_context(box['roiHint'],box,1000,700))

    def test_visible_prior_dimensions_are_clipped_at_source_edge(self):
        box={'x':-.01,'y':230/700,'w':.03,'h':30/700,'roiHint':(0,200,100,100)}
        self.assertTrue(m.hint_has_context(box['roiHint'],box,1000,700))
        self.assertEqual(m.tight_proposal_region(box,1000,700),box['roiHint'])

    def test_exact_half_body_context_is_retained(self):
        box={'x':.31,'y':225/700,'w':.02,'h':30/700,'roiHint':(300,200,100,100)}
        self.assertTrue(m.hint_has_context(box['roiHint'],box,1000,700))
        self.assertEqual(m.tight_proposal_region(box,1000,700),box['roiHint'])

    def test_stationary_recenter_then_private_hint_does_not_oscillate(self):
        box={'x':.375,'y':230/700,'w':.02,'h':30/700,'roiHint':(300,200,100,100)}
        centered=m.current.tight_region(box,1000,700)
        self.assertNotEqual(m.tight_proposal_region(box,1000,700),box['roiHint'])
        for _ in range(12):
            box['roiHint']=m.tight_proposal_region(box,1000,700)
            self.assertEqual(box['roiHint'],centered)

    def test_fair_all_big_regions_precede_edge_regions_with_original_group_order(self):
        width,height=1920,1080
        big=m.current.spread(m.current.lattice(width,height,.2),width,height)
        edge=m.current.spread([r for r in m.current.lattice(width,height,.15)
                              if r[0]==0 or r[1]==0 or r[0]+r[2]==width or r[1]+r[3]==height],width,height)
        self.assertEqual(m.exploration_plan(width,height),big+[r for r in edge if r not in big])
        self.assertEqual(len(big),28);self.assertEqual(len(m.exploration_plan(width,height)),56)

    def test_fair_region_multiset_is_identical_across_landscape_portrait_and_small_sources(self):
        from collections import Counter
        for width,height in ((1920,1080),(1280,720),(1080,1920),(416,416),(16,16),(1025,577)):
            with self.subTest(size=(width,height)):
                old=m.current.exploration_plan(width,height);new=m.exploration_plan(width,height)
                self.assertEqual(Counter(old),Counter(new));self.assertEqual(len(new),len(set(new)))

    def test_empty_current_results_visit_exactly_same56_regions_once_in28_frames(self):
        d,g,r,s,source=self.setup_detector();cursor=0;seen=[]
        for _ in range(28):
            out=d.track_objects(source,[],cursor,source_image=source);cursor=out['nextDiscoveryIndex']
            self.assertEqual(out['trackCandidates'],[]);self.assertEqual(out['hybridDiagnostics']['modelCalls']['roi416'],2)
            self.assertTrue(all(e['kind']=='fairExploration' for e in out['hybridDiagnostics']['roiEvidence']))
            seen.extend(tuple(e['region']) for e in out['hybridDiagnostics']['roiEvidence'])
        self.assertEqual(seen,m.exploration_plan(1920,1080));self.assertEqual(len(g.calls),28);self.assertEqual(len(r.calls),56)

    def test_current_guide_with_one_fair_slot_still_finishes_same_region_set(self):
        guide=row(x=.8,y=.1,w=.01,height=.05,score=.13)
        d,g,r,s,source=self.setup_detector([guide]);cursor=0;seen=set()
        for _ in range(56):
            out=d.track_objects(source,[],cursor,source_image=source);cursor=out['nextDiscoveryIndex']
            self.assertLessEqual(out['hybridDiagnostics']['modelCalls']['roi416'],2)
            self.assertTrue(out['hybridDiagnostics']['fairSlotRequired'])
            seen.update(tuple(e['region']) for e in out['hybridDiagnostics']['roiEvidence'])
        self.assertTrue(set(m.exploration_plan(1920,1080)).issubset(seen))

    def test_extremely_weak_current_global_cannot_suppress_fresh_roi_recheck(self):
        person=row(score=.108);d,g,r,s,source=self.setup_detector([person])
        out=d.track_objects(source,[person['box']],0,source_image=source)
        self.assertEqual(out['hybridDiagnostics']['missingPriorCount'],1)
        self.assertTrue(any(e['kind']=='freshMissingOther' for e in out['hybridDiagnostics']['roiEvidence']))
        self.assertEqual(out['trackCandidates'],[{**person,'seedEligible':False}]);self.assertEqual(out['trackCandidates'][0]['score'],.108)
        self.assertEqual(out['people'],[]);self.assertEqual(out['roiHints'],[])

    def test_coverage_score_boundary_keeps_point2_and_rechecks_just_below(self):
        for score,missing in ((.199999,1),(.2,0),(.3,0)):
            with self.subTest(score=score):
                person=row(score=score);d,g,r,s,source=self.setup_detector([person])
                out=d.track_objects(source,[person['box']],0,source_image=source)
                self.assertEqual(out['hybridDiagnostics']['missingPriorCount'],missing)
                self.assertIn({**person,'seedEligible':False},out['trackCandidates'])

    def test_coverage_used_indices_map_back_to_original_global_rows_for_guide(self):
        extreme=row(x=.1,y=.1,w=.01,height=.05,score=.108)
        supported=row(x=.75,y=.15,w=.015,height=.06,score=.3)
        d,g,r,s,source=self.setup_detector([extreme,supported])
        out=d.track_objects(source,[supported['box']],0,source_image=source)
        self.assertEqual(out['hybridDiagnostics']['missingPriorCount'],0)
        self.assertEqual(out['hybridDiagnostics']['guideRegions'],[m.tight_proposal_region(extreme['box'],1920,1080)])
        self.assertIn({**extreme,'seedEligible':False},out['trackCandidates']);self.assertIn({**supported,'seedEligible':False},out['trackCandidates'])

    def test_failed_recheck_never_outputs_old_prior_as_current_evidence(self):
        weak=row(x=.2,y=.2,w=.08,height=.25,score=.108)
        prior=dict(weak['box'],x=weak['box']['x']+.001)
        d,g,r,s,source=self.setup_detector([weak]);out=d.track_objects(source,[prior],0,source_image=source)
        self.assertEqual(out['trackCandidates'],[{**weak,'seedEligible':False}]);self.assertNotIn({'box':prior,'score':.108},out['trackCandidates'])
        self.assertEqual(out['people'],[]);self.assertLessEqual(out['hybridDiagnostics']['modelCalls']['roi416'],2)

if __name__=='__main__':unittest.main()
