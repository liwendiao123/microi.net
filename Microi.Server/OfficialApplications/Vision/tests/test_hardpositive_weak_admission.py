"""Actual v2 current ROI fixture; fake NN scheduling and original BYTE only, no new NN."""
import copy,json,pathlib,sys,unittest
from unittest.mock import patch
import cv2,numpy as np
EDGE=pathlib.Path(__file__).resolve().parents[1]/'edge';sys.path.insert(0,str(EDGE))
import speed_person as m
from realtime_frames import RealtimeFrames
from test_fov_person import Fake,encoded

FIXTURE=json.loads((pathlib.Path(__file__).parent/'fixtures/hp07-weak-admission-actual-v2.json').read_text(encoding='utf-8'))
TARGET=next(f for f in FIXTURE['frames'] if abs(f['time']-13.1955)<.0001)

def same(a,b):return a['score']==b['score'] and all(a['box'][k]==b['box'][k] for k in ('x','y','w','h'))

def filter_rows(frame,min_score):
    d=frame['bodyResult']['hybridDiagnostics'];previous=frame['input']['priors'];evidence=d['roiEvidence']
    actual=m.current.deduplicate_current([row for item in evidence for row in item['rows']])
    _,matched=m.base.body_associations(previous,actual,vertical_scale=1.5)
    global_rows=d['globalRectRows'];seeds=[row for item in evidence for row in item['seedableRows'] if row['score']>=.6]
    candidates=global_rows+seeds+[actual[i] for i in sorted(matched)]
    hint=m.hint_association_only_candidates(previous,actual,matched,evidence,candidates,1920,1080,min_score=min_score)
    return m.seed_eligible_candidates(m.current.deduplicate_current(candidates+hint),global_rows,seeds),hint,actual,matched

class FrozenROI:
    def __init__(self,sha):self.sha256=sha;self.calls=[]
    def objects(self,image,**kwargs):
        def xy(pixel):return int(pixel[0])+256*(int(pixel[2])%8),int(pixel[1])+256*(int(pixel[2])//8)
        first,top=xy(image[0,0]);last,_=xy(image[0,-1]);flip=first>last;left=min(first,last);height,width=image.shape[:2]
        region=[left,top,width,height];self.calls.append((region,flip));out=[]
        evidence=next((e for e in TARGET['bodyResult']['hybridDiagnostics']['roiEvidence'] if e['region']==region and bool(e.get('horizontalFlip',False))==flip),None)
        if evidence:
            for row in evidence['rows']:
                b=row['box'];box={'x':(b['x']*1920-left)/width,'y':(b['y']*1080-top)/height,'w':b['w']*1920/width,'h':b['h']*1080/height}
                if flip:box['x']=1-(box['x']+box['w'])
                out.append({'box':box,'score':row['score']})
        return {'trackCandidates':out,'people':[r for r in out if r['score']>=.5],'phones':[]}

class NeverPhone(Fake):
    def objects(self,*a,**kw):raise AssertionError('Body must never call S')

class ActualWeakAdmission(unittest.TestCase):
    def test_default_point5_reproduces_all_twelve_actual_v2_candidate_lists(self):
        for frame in FIXTURE['frames']:
            with self.subTest(time=frame['time']):self.assertEqual(filter_rows(frame,.5)[0],frame['bodyResult']['trackCandidates'])

    def test_actual13_195_adds_original_point3578_only_association_seed_false(self):
        candidates,hint,actual,matched=filter_rows(TARGET,.1)
        added=[r for r in candidates if not any(same(r,old) for old in TARGET['bodyResult']['trackCandidates'])]
        self.assertEqual(len(added),1);row=added[0]
        self.assertAlmostEqual(row['score'],.35783520340919495,places=12);self.assertFalse(row['seedEligible'])
        self.assertTrue(any(same(row,r) for r in hint));self.assertTrue(any(same(row,r) for r in actual))
        self.assertTrue(any(same(row,r) and not m.current.internal_edge(r,e['region'],1920,1080) for e in TARGET['bodyResult']['hybridDiagnostics']['roiEvidence'] for r in e['seedableRows']))
        self.assertTrue(any(m.current.roi_contains(p.get('roiHint'),row['box'],1920,1080) for p in TARGET['input']['priors']))

    def test_new_admission_does_not_seed_empty_tracker_or_change_original_weak_score(self):
        candidates=filter_rows(TARGET,.1)[0];weak=[r for r in candidates if .1<=r['score']<.5]
        self.assertTrue(weak);self.assertTrue(all(r['seedEligible'] is False for r in weak))
        out=RealtimeFrames._rows(RealtimeFrames._tracker(score_fusion=False),weak,1920,1080,'fixture','body',body_y_scale=1.5,new_track_eligible=[False]*len(weak))
        self.assertEqual(out,[])

    def test_missing_invalid_or_disjoint_owned_hint_and_nonseedable_edge_are_rejected(self):
        row=next(r for r in filter_rows(TARGET,.1)[1] if r['score']<.5)
        e={'region':[1426,96,192,192],'rows':[row],'seedableRows':[row]}
        good=[{'roiHint':[1426,96,192,192]}]
        for priors,evidence in [([], [e]),([{'roiHint':None}],[e]),([{'roiHint':[1426,96,192.0,192]}],[e]),([{'roiHint':[0,0,192,192]}],[e]),(good,[{**e,'seedableRows':[]}]),(good,[{**e,'region':[0,0,192,192]}])]:
            self.assertEqual(m.hint_association_only_candidates(priors,[row],set(),evidence,[],1920,1080,min_score=.1),[])
        for score in (.0999,float('nan')):
            r={**row,'score':score};self.assertEqual(m.hint_association_only_candidates(good,[r],set(),[{**e,'seedableRows':[r]}],[],1920,1080,min_score=.1),[])
        for minimum in (0,.2,.49,None,'0.1',True):
            with self.assertRaises(ValueError):m.hint_association_only_candidates(good,[row],set(),[e],[],1920,1080,min_score=minimum)

    def test_hp07_only_caller_uses_point1_while_original_e5_rectangle_keeps_point5(self):
        source=encoded(1920,1080);body=cv2.resize(source,(1280,720),interpolation=cv2.INTER_AREA)
        for refiner_sha,expected in ((m.HARDPOS_REFINER_SHA,.1),(m.REFINER416_SHA,.5)):
            refiner=FrozenROI(refiner_sha);d=m.RealtimePersonDetector(Fake(m.RECT_GLOBAL_SHA,copy.deepcopy(TARGET['bodyResult']['hybridDiagnostics']['globalRectRows'])),NeverPhone(m.PHONE_S_SHA),refiner=refiner)
            with patch.object(m.current,'motion_candidates',return_value=copy.deepcopy(TARGET['bodyResult']['hybridDiagnostics']['motion'])):
                out=d.track_objects(body,copy.deepcopy(TARGET['input']['priors']),TARGET['input']['discoveryIndex'],source_image=source)
            self.assertEqual(out['hybridDiagnostics']['hintAssociationOnlyMinScore'],expected)
            self.assertEqual(len(refiner.calls),2);self.assertEqual(out['hybridDiagnostics']['modelCalls'],{'globalRect':1,'roi416':2,'phoneSBody':0})
            weak=[r for r in out['trackCandidates'] if abs(r['score']-.35783520340919495)<1e-12]
            self.assertEqual(bool(weak),expected==.1)
            if weak:self.assertFalse(weak[0]['seedEligible'])

    def test_r7_and_original_byte_numeric_gates_unchanged(self):
        t=RealtimeFrames._tracker(score_fusion=False)
        self.assertEqual((t.args.track_thresh,t.args.match_thresh,t.args.weak_match_thresh,t.args.weak_relaxed_min_score,t.det_thresh),(.5,.8,.7,.2,.6))
        self.assertTrue(t.args.mot20);self.assertFalse(RealtimeFrames._tracker('face').args.mot20)

    def test_fixed_current_candidate_replay_uses_only_real_rows_no_weak_new_id(self):
        tracker=RealtimeFrames._tracker(score_fusion=False);first_ids=set();last_b=None
        for frame in FIXTURE['frames']:
            if frame['reset']:tracker=RealtimeFrames._tracker(score_fusion=False);first_ids=set()
            rows=filter_rows(frame,.1)[0]
            out=RealtimeFrames._rows(tracker,rows,1920,1080,'actual-fixture','body',body_y_scale=1.5,new_track_eligible=[r['seedEligible'] for r in rows])
            for row in out:self.assertTrue(any(abs(row['score']-r['score'])<1e-6 and all(abs(row['box'][k]-r['box'][k])<1e-9 for k in ('x','y','w','h')) for r in rows))
            if frame['time']<13:first_ids.update(r['id'] for r in out)
            for row in out:
                if row['score']<.5:self.assertIn(row['id'],first_ids)
                if row['box']['x']>.78 and row['box']['y']<.3:
                    if frame['time']<13:last_b=row['id']
                    elif row['score']<.5:self.assertEqual(row['id'],last_b)

if __name__=='__main__':unittest.main()
