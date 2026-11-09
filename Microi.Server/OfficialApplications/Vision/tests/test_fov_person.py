"""Current-frame geometry and motion scheduling contracts; synthetic pixels/fake detectors only."""
import pathlib,sys,unittest
from unittest.mock import patch
import cv2
import numpy as np
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
import fov_person as m

def row(x=.2,y=.2,w=.05,height=.2,score=.8):
    return {'box':{'x':x,'y':y,'w':w,'h':height},'score':score}
def encoded(width=1280,height=720):
    yy,xx=np.indices((height,width));return np.stack((xx%256,yy%256,(xx//256)+8*(yy//256)),axis=2).astype('uint8')
class Fake:
    def __init__(self,sha,rows=None,phones=None):
        self.sha256=sha;self.model='fixture';self.rows=rows or [];self.phones=phones or [];self.calls=[]
    def objects(self,image,**_):
        self.calls.append(image.shape)
        return {'trackCandidates':self.rows,'people':[r for r in self.rows if r['score']>=.5],'phones':self.phones}
class Refiner(Fake):
    def __init__(self,rows=None,width=1280,height=720):
        super().__init__(m.FOV_SHA,rows);self.width,self.height=width,height
    def objects(self,image,**_):
        self.calls.append(image.shape);pixel=image[0,0]
        left=int(pixel[0])+256*(int(pixel[2])%8);top=int(pixel[1])+256*(int(pixel[2])//8)
        ih,iw=image.shape[:2];out=[]
        for r in self.rows:
            b=r['box'];x1=b['x']*self.width;y1=b['y']*self.height
            x2=(b['x']+b['w'])*self.width;y2=(b['y']+b['h'])*self.height
            if x1>=left and y1>=top and x2<=left+iw and y2<=top+ih:
                out.append({'box':{'x':(x1-left)/iw,'y':(y1-top)/ih,'w':(x2-x1)/iw,'h':(y2-y1)/ih},'score':r['score']})
        return {'people':out,'trackCandidates':out,'phones':[row(score=.99)]}
class Geometric(Refiner):
    def __init__(self,sha,rows):super().__init__(rows,1920,1080);self.sha256=sha

class Tests(unittest.TestCase):
    def setup_detector(self,coarse=(),tiny=(),nano=()):
        s=Fake(m.S_SHA,list(coarse),[row(score=.31)]);t=Geometric(m.FOV_SHA,list(tiny));n=Geometric(m.NANO_SHA,list(nano))
        d=m.RealtimePersonDetector(n,s,refiner=t);source=encoded(1920,1080);body=cv2.resize(source,(1280,720),interpolation=cv2.INTER_AREA)
        return d,s,t,n,source,body

    def test_no_previous_clip_image_means_no_motion(self):
        current=np.zeros((240,320,3),np.uint8);out=m.motion_candidates(current,None);self.assertFalse(out['previousValid']);self.assertEqual(out['regions'],[])

    def test_identical_real_pixels_have_no_motion(self):
        image=np.full((240,320,3),83,np.uint8);self.assertEqual(m.motion_candidates(image,image.copy())['regions'],[])

    def test_diff_proposal_contains_current_moving_interior_patch(self):
        previous=np.zeros((240,320,3),np.uint8);current=previous.copy();current[80:95,120:130]=200
        out=m.motion_candidates(current,previous);self.assertTrue(out['regions']);self.assertTrue(any(x<=120 and y<=80 and x+w>=130 and y+h>=95 for x,y,w,h in out['regions']))

    def test_native_boundary_motion_uses_small_generic_lattice(self):
        previous=np.zeros((240,320,3),np.uint8);current=previous.copy();current[220:240,280:300]=200
        out=m.motion_candidates(current,previous);self.assertTrue(out['regions']);self.assertTrue(out['components'][0]['boundary']);self.assertEqual(out['components'][0]['gridRatio'],.15)

    def test_camera_wide_motion_falls_back_to_fair_exploration(self):
        previous=np.zeros((240,320,3),np.uint8);current=np.full_like(previous,200);out=m.motion_candidates(current,previous)
        self.assertTrue(out['globalMotion']);self.assertEqual(out['regions'],[])

    def test_wrong_previous_shape_rejected(self):
        with self.assertRaises(ValueError):m.motion_candidates(np.zeros((240,320,3),np.uint8),np.zeros((120,160,3),np.uint8))

    def test_motion_cannot_output_person_without_current_nn(self):
        d,s,t,n,source,body=self.setup_detector();out=d.track_objects(body,[],0,source_image=source,previous_image=np.zeros_like(source))
        self.assertEqual(out['trackCandidates'],[])

    def test_no_new_tiny_no_missing_old_does_not_call_nano(self):
        d,s,t,n,source,body=self.setup_detector();out=d.track_objects(body,[],0,source_image=source)
        self.assertEqual(out['hybridDiagnostics']['modelCalls']['nano'],0);self.assertEqual(n.calls,[])

    def test_s_point65_can_seed_with_real_current_tiny_point4_without_borrowing_score(self):
        actual=row(x=.2,y=.2,w=.03,height=.1,score=.65);d,s,t,n,source,body=self.setup_detector([actual],[dict(actual,score=.4)])
        count=len(m.exploration_plan(1920,1080));out=d.track_objects(body,[],m.encode_cursor(1,0,-1,count),source_image=source)
        self.assertEqual([r for r in out['trackCandidates'] if r['score']>=.6],[actual]);self.assertEqual(n.calls,[])

    def test_s_point32_plus_tiny_point78_is_not_a_new_seed(self):
        actual=row(x=.2,y=.2,w=.03,height=.1,score=.32);d,s,t,n,source,body=self.setup_detector([actual],[dict(actual,score=.78)])
        count=len(m.exploration_plan(1920,1080));cursor=m.encode_cursor(1,0,-1,count)
        out=d.track_objects(body,[],cursor,source_image=source);self.assertFalse(any(r['score']>=.6 for r in out['trackCandidates']))

    def test_actual_complete_current_box_can_replace_shaved_head(self):
        neck=row(x=.2,y=.22,w=.05,height=.18,score=.95);whole=row(x=.2,y=.20,w=.05,height=.20,score=.78)
        d,s,t,n,source,body=self.setup_detector([neck],[whole]);out=d.track_objects(body,[neck['box']],0,source_image=source)
        selected=max(out['trackCandidates'],key=lambda r:r['score']);self.assertEqual(selected['score'],whole['score'])
        for key in whole['box']:self.assertAlmostEqual(selected['box'][key],whole['box'][key])

    def test_old_box_without_current_detection_never_outputs(self):
        d,s,t,n,source,body=self.setup_detector();out=d.track_objects(body,[row()['box']],0,source_image=source)
        self.assertEqual(out['trackCandidates'],[])

    def test_budget_and_deferred_priority_are_explicit(self):
        coarse=[row(x=.02+i*.15,y=.2,w=.02,height=.06,score=.65) for i in range(6)]
        d,s,t,n,source,body=self.setup_detector(coarse);out=d.track_objects(body,[],0,source_image=source);diag=out['hybridDiagnostics']
        self.assertLessEqual(diag['modelCalls']['refiner'],4);self.assertLessEqual(diag['modelCalls']['nano'],1);self.assertGreater(diag['deferredRois'],0);self.assertFalse(diag['personCountKnown']);self.assertTrue(diag['exploredIndices'])

    def test_phones_only_frozen_s(self):
        d,s,t,n,source,body=self.setup_detector();self.assertEqual(d.track_objects(body,[],0,source_image=source)['phones'],s.phones)

    def test_r4_refuses_old_trained_or_unknown_refiner(self):
        for sha in ('8f0a4be0230599c34cc8364c6deb9c9e218d4659848711f339875ccf7c7c20c3','0'*64):
            with self.assertRaises(ValueError):m.RealtimePersonDetector(Fake(m.NANO_SHA),Fake(m.S_SHA),refiner=Fake(sha))

    def test_geometry_plan_is_full_cover_and_includes_boundary_small_tiles(self):
        plan=m.exploration_plan(1920,1080);mask=np.zeros((1080,1920),np.uint8)
        for x,y,w,h in plan:mask[y:y+h,x:x+w]=1
        self.assertTrue(np.all(mask));self.assertTrue(any(w==288 and y+h==1080 for x,y,w,h in plan));self.assertEqual(len(plan),len(set(plan)))

    def test_weak_s_point559_gets_current_tiny_roi_and_independent_nano_seed(self):
        truth=row(x=.2,y=.2,w=.03,height=.1,score=.88);coarse=dict(truth,score=.559)
        d,s,t,n,source,body=self.setup_detector([coarse],[truth],[dict(truth,score=.45)])
        out=d.track_objects(body,[],0,source_image=source)
        self.assertTrue(any(r['kind']=='coarseS03Guide' for r in out['hybridDiagnostics']['roiEvidence']))
        self.assertAlmostEqual(max(r['score'] for r in out['trackCandidates']),.88);self.assertEqual(out['hybridDiagnostics']['confirmedByNano'],1)

    def test_strong_unknown_invokes_one_nano_on_phase1_without_waiting(self):
        truth=row(x=.2,y=.2,w=.03,height=.1,score=.88);d,s,t,n,source,body=self.setup_detector([dict(truth,score=.4)],[truth],[dict(truth,score=.45)])
        count=len(m.exploration_plan(1920,1080));out=d.track_objects(body,[],m.encode_cursor(1,0,-1,count),source_image=source)
        self.assertEqual(out['hybridDiagnostics']['modelCalls']['nano'],1);self.assertEqual(out['hybridDiagnostics']['nanoReason'],'strongUnknownImmediate')
        self.assertTrue(any(r['score']==.88 for r in out['trackCandidates']));self.assertEqual(out['hybridDiagnostics']['pendingGridAfter'],-1)

    def test_weak_unknown_still_does_not_invoke_nano_on_phase1(self):
        truth=row(x=.2,y=.2,w=.03,height=.1,score=.55);d,s,t,n,source,body=self.setup_detector([dict(truth,score=.4)],[truth],[dict(truth,score=.9)])
        count=len(m.exploration_plan(1920,1080));out=d.track_objects(body,[],m.encode_cursor(1,0,-1,count),source_image=source)
        self.assertEqual(out['hybridDiagnostics']['modelCalls']['nano'],0);self.assertFalse(any(r['score']>=.6 for r in out['trackCandidates']))

    def test_coarse_guide_round_robin_first_slot_is_fair(self):
        coarse=[row(x=x,y=.1,w=.02,height=.05,score=score) for x,score in ((.03,.55),(.35,.45),(.68,.35))]
        d,s,t,n,source,body=self.setup_detector(coarse);cursor=0;seen=[]
        for _ in range(3):
            out=d.track_objects(body,[],cursor,source_image=source);cursor=out['nextDiscoveryIndex'];seen.append(tuple(out['hybridDiagnostics']['coarseGuideFirstRegion']))
        self.assertEqual(len(set(seen)),3)

    def test_same_roi_coarse_guides_are_grouped(self):
        coarse=[row(x=.03,y=.1,w=.02,height=.05,score=.55),row(x=.04,y=.11,w=.02,height=.05,score=.45)]
        d,s,t,n,source,body=self.setup_detector(coarse);out=d.track_objects(body,[],0,source_image=source)
        self.assertEqual(len(out['hybridDiagnostics']['coarseGuideGroups']),1);self.assertEqual(len(out['hybridDiagnostics']['coarseGuideGroups'][0]['sourceRows']),2)

    def test_larger_weak_actual_box_cannot_erase_strong_seed_or_borrow_its_score(self):
        strong=row(x=.2,y=.2,w=.05,height=.2,score=.8);weak=row(x=.19,y=.19,w=.07,height=.22,score=.4)
        for rows in ([weak,strong],[strong,weak]):self.assertEqual(m.deduplicate_current(rows),[strong])

    def test_two_actual_strong_boxes_still_choose_more_complete_head(self):
        neck=row(x=.2,y=.22,w=.05,height=.18,score=.95);whole=row(x=.2,y=.2,w=.05,height=.2,score=.78)
        self.assertEqual(m.deduplicate_current([neck,whole]),[whole])

    def test_after_seed_current_old_track_has_no_unknown_and_no_nano(self):
        truth=row(x=.2,y=.2,w=.03,height=.1,score=.88);d,s,t,n,source,body=self.setup_detector([dict(truth,score=.4)],[truth],[dict(truth,score=.45)])
        count=len(m.exploration_plan(1920,1080));first=d.track_objects(body,[],m.encode_cursor(1,0,-1,count),source_image=source)
        second=d.track_objects(body,[truth['box']],first['nextDiscoveryIndex'],source_image=source)
        self.assertEqual(second['hybridDiagnostics']['modelCalls']['nano'],0)

    def test_source_motion_two_strong_far_rows_confirm_in_one_current_nano_roi(self):
        truth=[row(x=.75,y=.14,w=.015,height=.07,score=.86),row(x=.786,y=.145,w=.015,height=.065,score=.89)]
        d,s,t,n,source,body=self.setup_detector([],truth,[dict(r,score=.45) for r in truth]);count=len(m.exploration_plan(1920,1080))
        motion={'regions':[(1280,0,384,384)],'components':[],'motionFraction':.01,'globalMotion':False,'previousValid':True}
        with patch.object(m,'motion_candidates',return_value=motion):out=d.track_objects(body,[],m.encode_cursor(1,0,-1,count),source_image=source,previous_image=source.copy())
        self.assertEqual(out['hybridDiagnostics']['modelCalls']['nano'],1);self.assertEqual(out['hybridDiagnostics']['confirmedByNano'],2)

    def test_v1_only_and_v2_is_not_production_registered(self):
        v2='70bc05ff0e51838b259cdb50a3d344ef24d272c5fd7ee53549429dcfe2fa01b7'
        with self.assertRaises(ValueError):m.RealtimePersonDetector(Fake(m.NANO_SHA),Fake(m.S_SHA),refiner=Fake(v2))
        self.assertNotIn(v2,m.base.PERSON_MODELS)
        self.assertFalse(m.base.PERSON_MODELS[m.FOV_SHA]['phoneEvidenceEligible'])

    def test_one_current_far_a_cannot_declare_both_previous_people_adequate(self):
        # Generic overlapping search windows reproduce the code risk; these are NOT the real12.20 boxes.
        a=row(x=.2,y=.2,w=.06,height=.2,score=.8)['box'];b=dict(a,x=.24)
        current=row(x=.2,y=.2,w=.06,height=.2,score=.8359)
        self.assertTrue(m.base.adequate_body_detection(a,current));self.assertTrue(m.base.adequate_body_detection(b,current))
        d,s,t,n,source,body=self.setup_detector([], [current], []);count=len(m.exploration_plan(1920,1080))
        out=d.track_objects(body,[a,b],m.encode_cursor(1,0,-1,count),source_image=source);diag=out['hybridDiagnostics']
        self.assertEqual(diag['missingPriorCountAfterTiny'],1);self.assertEqual(len(diag['currentAdequatePriorIndices']),1)
        self.assertEqual(diag['modelCalls']['nano'],1);self.assertEqual(diag['nanoReason'],'freshMissingImmediateOneToOne')
        self.assertEqual(diag['nanoRegion'],m.region_for(b,1920,1080))

    def test_coarse_consumed_a_row_cannot_be_reused_for_missing_b_subset(self):
        a=row(x=.2,y=.2,w=.06,height=.2,score=.8)['box'];b=dict(a,x=.24)
        current=row(x=.2,y=.2,w=.06,height=.2,score=.8359)
        subset_used,_=m.base.body_associations([b],[current]);self.assertEqual(subset_used,{0})
        d,s,t,n,source,body=self.setup_detector([current], [current], []);count=len(m.exploration_plan(1920,1080))
        out=d.track_objects(body,[a,b],m.encode_cursor(2,0,-1,count),source_image=source);diag=out['hybridDiagnostics']
        self.assertEqual(diag['missingPriorCountBeforeTiny'],1);self.assertEqual(diag['missingPriorCountAfterTiny'],1);self.assertEqual(diag['modelCalls']['nano'],1)

    def test_real12_20_geometry_missing_b_is_rescanned_on_phase1(self):
        # The actual values prove phase gating of a genuinely missing B, not one-to-many adequate coverage.
        a=row(x=.74848,y=.14017,w=.01423,height=.0664,score=.8)['box'];b=dict(a,x=.77944,w=.01422)
        current=row(x=.752609,y=.14017,w=.01366,height=.06640,score=.8359)
        self.assertFalse(m.base.adequate_body_detection(b,current))
        d,s,t,n,source,body=self.setup_detector([], [current], []);count=len(m.exploration_plan(1920,1080))
        out=d.track_objects(body,[a,b],m.encode_cursor(1,0,-1,count),source_image=source);diag=out['hybridDiagnostics']
        self.assertEqual(diag['missingPriorCountAfterTiny'],1);self.assertEqual(diag['modelCalls']['nano'],1);self.assertEqual(diag['nanoReason'],'freshMissingImmediateOneToOne')

    def test_source_edge_weak_current_row_is_not_adequate_and_is_rescanned_now(self):
        edge=row(x=.87,y=.86,w=.06,height=.14,score=.4);self.assertFalse(m.adequate(edge['box'],edge))
        d,s,t,n,source,body=self.setup_detector([edge],[edge],[]);count=len(m.exploration_plan(1920,1080))
        out=d.track_objects(body,[edge['box']],m.encode_cursor(1,0,-1,count),source_image=source);diag=out['hybridDiagnostics']
        self.assertEqual(diag['missingPriorCountAfterTiny'],1);self.assertEqual(diag['modelCalls']['nano'],1);self.assertEqual(diag['nanoRegion'],m.region_for(edge['box'],1920,1080))
        self.assertEqual(diag['nanoRegion'][2],288)

    def test_existing_missing_person_has_priority_over_strong_new_unknown_and_budget_one(self):
        prior=row(x=.75,y=.14,w=.015,height=.07)['box'];unknown=row(x=.2,y=.2,w=.03,height=.1,score=.9)
        d,s,t,n,source,body=self.setup_detector([dict(unknown,score=.4)],[unknown],[]);count=len(m.exploration_plan(1920,1080))
        out=d.track_objects(body,[prior],m.encode_cursor(1,0,-1,count),source_image=source);diag=out['hybridDiagnostics']
        self.assertEqual(diag['nanoReason'],'freshMissingImmediateOneToOne');self.assertEqual(diag['nanoRegion'],m.region_for(prior,1920,1080));self.assertEqual(diag['modelCalls']['nano'],1)
        self.assertLessEqual(diag['modelCalls']['refiner'],4);self.assertFalse(any(r['score']>=.6 for r in out['trackCandidates']))

    def test_missing_rescan_with_no_current_nano_rows_never_copies_old_bbox(self):
        prior=row(x=.75,y=.14,w=.015,height=.07)['box'];d,s,t,n,source,body=self.setup_detector();count=len(m.exploration_plan(1920,1080))
        out=d.track_objects(body,[prior],m.encode_cursor(2,0,-1,count),source_image=source)
        self.assertEqual(out['hybridDiagnostics']['modelCalls']['nano'],1);self.assertEqual(out['trackCandidates'],[])

    def test_lost_missing_does_not_call_nano_each_frame_but_still_phase0(self):
        prior=dict(row(x=.75,y=.14,w=.015,height=.07)['box'],framesSinceSeen=3)
        d,s,t,n,source,body=self.setup_detector();count=len(m.exploration_plan(1920,1080))
        for phase in (1,2,0):
            out=d.track_objects(body,[prior],m.encode_cursor(phase,0,-1,count),source_image=source);diag=out['hybridDiagnostics']
            self.assertEqual(diag['modelCalls']['nano'],int(phase==0));self.assertEqual(diag['lostMissingPriorCount'],1)
            self.assertEqual(out['trackCandidates'],[])
            if phase==0:self.assertEqual(diag['nanoReason'],'lostMissingPhase0OneToOne')

    def test_explicit_fresh_missing_still_immediate_on_phase1(self):
        prior=dict(row(x=.75,y=.14,w=.015,height=.07)['box'],framesSinceSeen=0)
        d,s,t,n,source,body=self.setup_detector();count=len(m.exploration_plan(1920,1080))
        out=d.track_objects(body,[prior],m.encode_cursor(1,0,-1,count),source_image=source)
        self.assertEqual(out['hybridDiagnostics']['modelCalls']['nano'],1);self.assertEqual(out['hybridDiagnostics']['freshMissingPriorCount'],1)

    def test_lost_priors_still_consume_current_row_one_to_one(self):
        a=dict(row(x=.2,y=.2,w=.06,height=.2)['box'],framesSinceSeen=2);b=dict(a,x=.24,framesSinceSeen=4)
        current=row(x=.2,y=.2,w=.06,height=.2,score=.8);d,s,t,n,source,body=self.setup_detector([current],[current],[]);count=len(m.exploration_plan(1920,1080))
        out=d.track_objects(body,[a,b],m.encode_cursor(1,0,-1,count),source_image=source);diag=out['hybridDiagnostics']
        self.assertEqual(len(diag['currentAdequatePriorIndices']),1);self.assertEqual(diag['lostMissingPriorCount'],1);self.assertEqual(diag['modelCalls']['nano'],0)

    def test_lost_phase0_rotates_fairly_across_missing_priors(self):
        for count_lost in (2,3):
            priors=[dict(row(x=x,y=.14,w=.015,height=.07)['box'],framesSinceSeen=5) for x in (.15,.5,.8)[:count_lost]]
            d,s,t,n,source,body=self.setup_detector();count=len(m.exploration_plan(1920,1080));seen=[]
            for turn in range(0,count_lost*3,3):
                out=d.track_objects(body,priors,m.encode_cursor(0,0,-1,count,turn),source_image=source);seen.append(tuple(out['hybridDiagnostics']['nanoRegion']))
            self.assertEqual(len(set(seen)),count_lost)

    def test_malformed_freshness_is_rejected(self):
        d,s,t,n,source,body=self.setup_detector()
        for bad in (-1,True,1.2,'2'):
            prior=dict(row()['box'],framesSinceSeen=bad)
            with self.assertRaises(ValueError):d.track_objects(body,[prior],0,source_image=source)

    def pending_context_detector(self):
        # Generate a target from generic grid geometry, never a source-video/person coordinate.
        plan=m.exploration_plan(1920,1080);x,y,w,h=plan[0]
        truth=row(x=(x+w*.25)/1920,y=(y+h*.25)/1080,w=w*.1/1920,height=h*.2/1080,score=.45)
        guides=[row(x=xx,y=.4,w=.02,height=.05,score=.65) for xx in (.3,.5,.7)]
        d,s,t,n,source,body=self.setup_detector(guides,[truth],[dict(truth,score=.7)])
        original=t.objects
        def contextual(image,**kwargs):
            result=original(image,**kwargs)
            for value in result['trackCandidates']:value['score']=.55 if image.shape[1]<w else .45
            return result
        t.objects=contextual
        return d,t,source,body,plan

    def test_current_better_weak_roi_replaces_previous_pending_intent(self):
        d,t,source,body,plan=self.pending_context_detector();count=len(plan)
        first=d.track_objects(body,[],m.encode_cursor(1,0,-1,count,1),source_image=source)
        old=first['hybridDiagnostics']['pendingGridAfter'];self.assertGreaterEqual(old,0)
        second=d.track_objects(body,[],first['nextDiscoveryIndex'],source_image=source)
        new=second['hybridDiagnostics']['pendingGridAfter'];self.assertGreaterEqual(new,0);self.assertNotEqual(new,old)
        current_rows=[r for item in second['hybridDiagnostics']['roiEvidence'] if item['gridIndex']==new for r in item['seedableRows']]
        self.assertTrue(current_rows);self.assertEqual(max(r['score'] for r in current_rows),.55)
        self.assertEqual(second['hybridDiagnostics']['modelCalls']['nano'],0)
        third=d.track_objects(body,[],second['nextDiscoveryIndex'],source_image=source)
        self.assertTrue(any(item['kind']=='pending' and item['gridIndex']==new for item in third['hybridDiagnostics']['roiEvidence']))
        self.assertEqual(third['hybridDiagnostics']['modelCalls']['nano'],1)
        self.assertTrue(any(r['score']==.7 for r in third['trackCandidates']))

    def test_no_current_eligible_roi_keeps_previous_pending_intent(self):
        d,t,source,body,plan=self.pending_context_detector();count=len(plan)
        first=d.track_objects(body,[],m.encode_cursor(1,0,-1,count,1),source_image=source);old=first['hybridDiagnostics']['pendingGridAfter']
        t.rows=[];second=d.track_objects(body,[],first['nextDiscoveryIndex'],source_image=source)
        self.assertEqual(second['hybridDiagnostics']['pendingGridAfter'],old);self.assertEqual(second['trackCandidates'],[])

    def test_replacement_keeps_current_budget_and_fair_exploration(self):
        d,t,source,body,plan=self.pending_context_detector();cursor=m.encode_cursor(1,0,-1,len(plan),1)
        for _ in range(3):
            out=d.track_objects(body,[],cursor,source_image=source);cursor=out['nextDiscoveryIndex'];diag=out['hybridDiagnostics']
            self.assertLessEqual(diag['modelCalls']['refiner'],4);self.assertLessEqual(diag['modelCalls']['nano'],1);self.assertTrue(diag['exploredIndices'])

class ProfileContracts(unittest.TestCase):
    def test_artifact_identity_and_cursor_are_fixed_and_not_shared_dict(self):
        d=m.RealtimePersonDetector(Fake(m.NANO_SHA),Fake(m.S_SHA),refiner=Fake(m.FOV_SHA))
        self.assertEqual(d.algorithm,'RFDETR-N384+FOVTiny416+YOLOX-S640-MotionROI/1')
        self.assertEqual(d.sha256,m.NANO_SHA);self.assertEqual(d.model_artifacts,m.MODEL_ARTIFACTS)
        changed=d.model_artifacts;changed['refiner']='0'*64
        self.assertEqual(d.model_artifacts,m.MODEL_ARTIFACTS)
        count=len(m.exploration_plan(1920,1080));limit=3*count*(count+1)*90
        for valid in (0,limit-1):self.assertTrue(d.validate_discovery_cursor(valid,1920,1080))
        for bad in (-1,True,1.0,None,limit):
            with self.assertRaises(ValueError):d.validate_discovery_cursor(bad,1920,1080)
    def test_no_implicit_refiner_load_or_unknown_model_combination(self):
        for kw in ({},{'refiner':Fake('0'*64)}):
            with patch.object(m,'PersonDetector') as load:
                with self.assertRaises(ValueError):m.RealtimePersonDetector(Fake(m.NANO_SHA),Fake(m.S_SHA),**kw)
                load.assert_not_called()
