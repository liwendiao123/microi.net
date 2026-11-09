"""R12b original-pixel context guard; fake NN only, actual scheduling snapshots."""
import copy,json,math,pathlib,sys,unittest
from unittest.mock import patch
import cv2,numpy as np
EDGE=pathlib.Path(__file__).resolve().parents[1]/'edge';sys.path.insert(0,str(EDGE))
import speed_person as m
from test_fov_person import encoded,Fake

FIXTURE=json.loads((pathlib.Path(__file__).parent/'fixtures/flip-context-actual-v1122-v1.json').read_text(encoding='utf-8'))

class NeverPhone(Fake):
    def objects(self,*args,**kwargs):raise AssertionError('Body must not call S')

class SnapshotROI:
    sha256=m.REFINER416_SHA
    def __init__(self,case):self.case=case;self.calls=[];self.model='fake-original-current-rows'
    def objects(self,image,**kwargs):
        def xy(pixel):return int(pixel[0])+256*(int(pixel[2])%8),int(pixel[1])+256*(int(pixel[2])//8)
        first,top=xy(image[0,0]);last,_=xy(image[0,-1]);flip=first>last;left=min(first,last);height,width=image.shape[:2]
        region=[left,top,width,height];self.calls.append({'region':region,'flip':flip})
        # The original second ROI at12.592 was not executed in the report. Empty fake
        # output deliberately makes no counterfactual recovery claim.
        source_rows=(self.case['actualMirrorFirstRows'] if flip else self.case['firstRows']) if region==self.case['firstRegion'] else []
        rows=[]
        for row in source_rows:
            b=row['box'];x=b['x']*1920;y=b['y']*1080;w=b['w']*1920;h=b['h']*1080
            if not (left<=x and top<=y and x+w<=left+width and y+h<=top+height):continue
            box={'x':(x-left)/width,'y':(y-top)/height,'w':w/width,'h':h/height}
            if flip:box['x']=1-(box['x']+box['w'])
            rows.append({'box':box,'score':row['score']})
        return {'trackCandidates':rows,'people':[row for row in rows if row['score']>=.5],'phones':[]}

def missing_after_first(case):
    previous=case['previous'];coverage=[row for row in case['globalRows'] if row['score']>=.2]
    covered,_=m.base.body_associations(previous,coverage,vertical_scale=1.5)
    fresh=[i for i,prior in enumerate(previous) if i not in covered and prior['framesSinceSeen']==0 and m.small_far(prior)]
    return m.remaining_fresh_far(previous,fresh,coverage+case['firstRows'])

def replay(case,sha=None):
    refiner=SnapshotROI(case);primary=Fake(sha or m.RECT_GLOBAL_SHA,copy.deepcopy(case['globalRows']))
    detector=m.RealtimePersonDetector(primary,NeverPhone(m.PHONE_S_SHA),refiner=refiner)
    source=encoded(1920,1080);before=source.copy();body=cv2.resize(source,(1280,720),interpolation=cv2.INTER_AREA)
    with patch.object(m.current,'motion_candidates',return_value=copy.deepcopy(case['motion'])):
        result=detector.track_objects(body,copy.deepcopy(case['previous']),case['inputCursor'],source_image=source)
    assert np.array_equal(source,before)
    return detector,refiner,primary,result

class ContextGuard(unittest.TestCase):
    def test_actual_10_942_preserves_first_mirror_and_actual_12_592_preserves_second(self):
        for case in FIXTURE['cases']:
            with self.subTest(time=case['time']):
                missing=missing_after_first(case);self.assertEqual(len(missing),1)
                first=case['firstRegion'];second=case['originalSecond']['region']
                self.assertTrue(m.hint_has_context(first,missing[0],1920,1080))
                self.assertTrue(m.hint_has_context(second,missing[0],1920,1080))
                self.assertEqual(m.mirror_preserves_context(first,second,missing,1920,1080),case['expectedGuardAllowsMirror'])
        a,b=FIXTURE['cases'];prior_a=missing_after_first(a)[0];prior_b=missing_after_first(b)[0]
        self.assertAlmostEqual(m.roi_context_margin(a['firstRegion'],prior_a,1920,1080),.8250521205016476)
        self.assertAlmostEqual(m.roi_context_margin(a['originalSecond']['region'],prior_a,1920,1080),.8236641096188975)
        self.assertAlmostEqual(m.roi_context_margin(b['firstRegion'],prior_b,1920,1080),.6905503107016177)
        self.assertAlmostEqual(m.roi_context_margin(b['originalSecond']['region'],prior_b,1920,1080),.790540632596911)

    def test_actual_input_fake_replay_keeps_two_calls_and_current_scores_without_inventing_b(self):
        for case in FIXTURE['cases']:
            with self.subTest(time=case['time']):
                detector,refiner,primary,result=replay(case);diag=result['hybridDiagnostics']
                self.assertEqual(len(primary.calls),1);self.assertEqual(len(refiner.calls),2)
                self.assertEqual(diag['modelCalls'],{'globalRect':1,'roi416':2,'phoneSBody':0})
                self.assertEqual(refiner.calls[0],{'region':case['firstRegion'],'flip':False})
                expected={'region':case['firstRegion'],'flip':True} if case['expectedGuardAllowsMirror'] else {'region':case['originalSecond']['region'],'flip':False}
                self.assertEqual(refiner.calls[1],expected)
                self.assertEqual(diag['roiHorizontalFlipCalls'],int(case['expectedGuardAllowsMirror']))
                original_scores={row['score'] for row in case['globalRows']+case['firstRows']+case['actualMirrorFirstRows']}
                self.assertTrue(all(row['score'] in original_scores for row in result['trackCandidates']))
                if not case['expectedGuardAllowsMirror']:
                    self.assertIsNone(diag['flipReplacement']);self.assertFalse(any(row['box']['x']>.78 and row['box']['y']<.3 for row in result['trackCandidates']))

    def test_legacy832_never_calls_guard_or_mirror(self):
        for case in FIXTURE['cases']:
            with patch.object(m,'mirror_preserves_context',side_effect=AssertionError('Legacy must not use new guard')):
                detector,refiner,primary,result=replay(case,m.GLOBAL832_SHA)
            self.assertFalse(detector.rect_policy_opt_in);self.assertFalse(detector.uses_narrow_tta);self.assertTrue(detector.body_score_fusion)
            self.assertEqual(len(refiner.calls),2);self.assertTrue(all(not row['flip'] for row in refiner.calls))
            self.assertNotIn('roiHorizontalFlipCalls',result['hybridDiagnostics'])

    def test_guard_checks_every_missing_prior_and_ties_do_not_disable_mirror(self):
        case=FIXTURE['cases'][1];first=case['firstRegion'];second=case['originalSecond']['region']
        b=missing_after_first(case)[0];a=next(prior for prior in case['previous'] if .74<prior['x']<.77)
        self.assertFalse(m.mirror_preserves_context(first,second,[a,b],1920,1080))
        self.assertTrue(m.mirror_preserves_context(first,first,[a,b],1920,1080))
        self.assertFalse(m.mirror_preserves_context(first,second,[],1920,1080))

    def test_legal_source_edges_are_exempt_and_invalid_context_cannot_replace(self):
        body={'x':0.,'y':.2,'w':.03,'h':.07}
        full=(0,0,1920,1080);region=(0,150,192,192)
        self.assertTrue(math.isinf(m.roi_context_margin(full,body,1920,1080)))
        self.assertTrue(m.mirror_preserves_context(full,region,[body],1920,1080))
        self.assertFalse(m.mirror_preserves_context(region,full,[body],1920,1080))
        self.assertLess(m.roi_context_margin((300,150,192,192),body,1920,1080),0)
        self.assertFalse(m.mirror_preserves_context((300,150,192,192),region,[body],1920,1080))
        self.assertIsNone(m.roi_context_margin((0.,150,192,192),body,1920,1080))

    def test_first_contains_and_legal_second_clips_prior_allows_mirror(self):
        body={'x':.2,'y':160/600,'w':.02,'h':.1}
        first=(100,100,192,192);second=(20,100,192,192)
        self.assertTrue(m.current.roi_contains(first,body,1000,600))
        self.assertFalse(m.current.roi_contains(second,body,1000,600))
        self.assertAlmostEqual(m.roi_context_margin(first,body,1000,600),1.)
        self.assertAlmostEqual(m.roi_context_margin(second,body,1000,600),-.4)
        self.assertTrue(m.mirror_preserves_context(first,second,[body],1000,600))

    def test_first_must_contain_even_when_its_negative_context_is_less_bad(self):
        body={'x':.2,'y':160/600,'w':.02,'h':.1}
        first=(20,100,192,192);second=(0,0,192,192)
        self.assertGreater(m.roi_context_margin(first,body,1000,600),m.roi_context_margin(second,body,1000,600))
        self.assertFalse(m.mirror_preserves_context(first,second,[body],1000,600))

    def test_invalid_roi_or_body_fails_closed_and_source_clipping_keeps_visible_body_units(self):
        body={'x':-.01,'y':.2,'w':.04,'h':.07};first=(0,150,192,192)
        self.assertAlmostEqual(m.roi_context_margin(first,body,1920,1080),2/3)
        self.assertTrue(m.mirror_preserves_context(first,first,[body],1920,1080))
        for invalid in ((0.,150,192,192),(-1,150,192,192),(0,150,15,192),(1800,150,192,192),None):
            self.assertIsNone(m.roi_context_margin(invalid,body,1920,1080))
            self.assertFalse(m.mirror_preserves_context(first,invalid,[body],1920,1080))
        for invalid in ({**body,'x':float('nan')},{**body,'h':0},{**body,'w':True},None):
            self.assertIsNone(m.roi_context_margin(first,invalid,1920,1080))
            self.assertFalse(m.mirror_preserves_context(first,first,[invalid],1920,1080))

if __name__=='__main__':unittest.main()
