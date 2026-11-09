"""Hard07 broad context scheduling; synthetic pixels/fake NN, not recall/ID evidence."""
import copy,json,pathlib,unittest
from unittest.mock import patch
import numpy as np
import speed_person as m
from test_fov_person import encoded,Fake,row

FIXTURE=json.loads((pathlib.Path(__file__).parent/'fixtures/hp07-broad-hint-v3.json').read_text(encoding='utf-8'))


class NeverS(Fake):
    def objects(self,*args,**kwargs):raise AssertionError('Body may not call phone S')


class CapturedROI:
    def __init__(self,sha,empty=False):self.sha256=sha;self.model='fake-captured-current-rows';self.calls=[];self.empty=empty
    def objects(self,image,**kwargs):
        def xy(pixel):return int(pixel[0])+256*(int(pixel[2])%8),int(pixel[1])+256*(int(pixel[2])//8)
        first,top=xy(image[0,0]);last,_=xy(image[0,-1]);flip=first>last;left=min(first,last);height,width=image.shape[:2]
        region=[left,top,width,height];self.calls.append({'region':region,'flip':flip})
        # No unexecuted mirror output is invented. These raw rows are only fake
        # fixtures from the existing same-original-JPEG native receipts.
        evidence=FIXTURE['v3OriginalROI']+[FIXTURE['v2SameOriginalJPEGBroadActualROI']]
        rows=[] if self.empty or flip else next((entry['rows'] for entry in evidence if entry['region']==region),[])
        output=[]
        for actual in rows:
            b=actual['box'];x,y,w,h=b['x']*1920,b['y']*1080,b['w']*1920,b['h']*1080
            if x<left or y<top or x+w>left+width or y+h>top+height:continue
            output.append({'box':{'x':(x-left)/width,'y':(y-top)/height,'w':w/width,'h':h/height},'score':actual['score']})
        return {'trackCandidates':output,'people':[r for r in output if r['score']>=.5],'phones':[]}


def replay(primary=m.RECT_GLOBAL_SHA,refiner=m.HARDPOS_REFINER_SHA,empty=False):
    roi=CapturedROI(refiner,empty);glob=Fake(primary,copy.deepcopy(FIXTURE['globalRows']))
    detector=m.RealtimePersonDetector(glob,NeverS(m.PHONE_S_SHA),refiner=roi)
    source=encoded(1920,1080);before=source.copy()
    with patch.object(m.current,'motion_candidates',return_value=copy.deepcopy(FIXTURE['motion'])):
        output=detector.track_objects(source,copy.deepcopy(FIXTURE['previous']),FIXTURE['cursor'],source_image=source)
    assert np.array_equal(source,before)
    return detector,glob,roi,output


class BroadHint(unittest.TestCase):
    def test_actual_current_a_broad_support_keeps_context_only_when_opted_in(self):
        a=next(p for p in FIXTURE['previous'] if p.get('roiHint')==[1280,0,384,384])
        prior_support=FIXTURE['previousV3CurrentNNBroadSupport']
        self.assertEqual(prior_support['region'],[1280,0,384,384])
        self.assertTrue(any(r['score']==.860779881477356 for r in prior_support['rows']))
        self.assertTrue(m.current.roi_contains(a['roiHint'],a,1920,1080));self.assertTrue(m.hint_has_context(a['roiHint'],a,1920,1080))
        self.assertEqual(m.tight_proposal_region(a,1920,1080),(1376,85,192,192))
        self.assertEqual(m.tight_proposal_region(a,1920,1080,preserve_broad_hint=True),(1280,0,384,384))

    def test_exact_hard_pair_retains_broad_first_with_two_native_roi_calls(self):
        detector,glob,roi,output=replay()
        self.assertEqual(detector.algorithm,m.HARDPOS_RECT_ALGORITHM)
        self.assertEqual(roi.calls[0],{'region':[1280,0,384,384],'flip':False})
        self.assertEqual(len(glob.calls),1);self.assertEqual(len(roi.calls),2)
        self.assertEqual(output['hybridDiagnostics']['modelCalls'],{'globalRect':1,'roi416':2,'phoneSBody':0})
        actual=FIXTURE['globalRows']+[r for entry in FIXTURE['v3OriginalROI']+[FIXTURE['v2SameOriginalJPEGBroadActualROI']] for r in entry['rows']]
        for result in output['trackCandidates']:
            self.assertTrue(any(result['score']==r['score'] and all(abs(result['box'][k]-r['box'][k])<1e-12 for k in ('x','y','w','h')) for r in actual))
        b=next(r for r in output['trackCandidates'] if r['score']==.4032457768917084)
        self.assertFalse(b['seedEligible']);self.assertEqual(output['phones'],[])

    def test_old832_and_rect_e5_keep_actual_tight_first_and_do_not_enable_broad(self):
        for primary in (m.GLOBAL832_SHA,m.RECT_GLOBAL_SHA):
            with self.subTest(primary=primary):
                detector,glob,roi,output=replay(primary,m.REFINER416_SHA)
                self.assertEqual(roi.calls[0]['region'],[1376,85,192,192]);self.assertEqual(len(roi.calls),2)
                self.assertFalse(any(r['score']==.4032457768917084 for r in output['trackCandidates']))

    def test_bad_smaller_missing_or_insufficient_context_hint_recenters(self):
        box={'x':.75,'y':.14,'w':.015,'h':.07}
        for hint in (None,(1280.,0,384,384),(1700,0,384,384),(1280,0,180,384),(1280,150,384,384)):
            prior={**box,'roiHint':hint};expected=m.current.tight_region(prior,1920,1080)
            self.assertEqual(m.tight_proposal_region(prior,1920,1080,preserve_broad_hint=True),expected)
        valid={**box,'roiHint':(1280,0,384,384)}
        self.assertEqual(m.tight_proposal_region(valid,1920,1080,preserve_broad_hint='true'),m.current.tight_region(valid,1920,1080))

    def test_near_and_lost_paths_never_pass_broad_opt_in_to_tight_helper(self):
        source=encoded(1920,1080)
        for prior in (dict(row(x=.3,y=.3,w=.1,height=.3)['box'],framesSinceSeen=0),
                      dict(row(x=.75,y=.14,w=.015,height=.07)['box'],framesSinceSeen=1,roiHint=(1280,0,384,384))):
            roi=CapturedROI(m.HARDPOS_REFINER_SHA,empty=True)
            detector=m.RealtimePersonDetector(Fake(m.RECT_GLOBAL_SHA),NeverS(m.PHONE_S_SHA),refiner=roi)
            with (patch.object(m,'tight_proposal_region',side_effect=AssertionError('Only fresh far opts in')),
                  patch.object(m.current,'motion_candidates',return_value={'regions':[]})):
                output=detector.track_objects(source,[prior],0,source_image=source)
            self.assertEqual(len(roi.calls),2);self.assertEqual(output['trackCandidates'],[])

    def test_trusted_hint_never_creates_current_detection_or_old_bbox(self):
        _,_,roi,output=replay(empty=True)
        self.assertEqual(len(roi.calls),2)
        self.assertFalse(any(r['box']['x']>.7 and r['box']['y']<.3 for r in output['trackCandidates']))
        self.assertEqual(output['roiHints'],[])


if __name__=='__main__':unittest.main(verbosity=2)
