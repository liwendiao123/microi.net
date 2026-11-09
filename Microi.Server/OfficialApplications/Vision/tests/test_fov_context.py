"""Current context binding and fallback contracts; no actual NN/model accuracy."""
from types import SimpleNamespace
import unittest
import numpy as np
import test_fov_person as fixtures
import fov_person as m

row=fixtures.row

def track_for(candidate,frame_id=5,score=None):
    b=candidate['box'];x=b['x']*1280;y=b['y']*720;w=b['w']*1280;h=b['h']*720
    values=np.asarray([x-w*.5,y,w*2,h],float)
    return SimpleNamespace(last_detection_tlwh=values,tlwh=values.copy(),tlbr=np.asarray([values[0],y,values[0]+values[2],y+h]),frame_id=frame_id,
                           score=candidate['score'] if score is None else score)

class Tests(unittest.TestCase):
    def test_valid_context_is_retained_when_bbox_picker_would_oscillate(self):
        box={'x':.72,'y':500/600,'w':.05,'h':99.5/600};hint=(700,400,200,200)
        self.assertTrue(m.roi_contains(hint,box,1000,600))
        for dx in (0.,.001,.002):
            shifted=dict(box,x=box['x']+dx,roiHint=hint)
            self.assertEqual(m.region_for(shifted,1000,600),hint)

    def test_moving_outside_hint_reselects_fresh_roi(self):
        box={'x':.92,'y':500/600,'w':.05,'h':99.5/600};hint=(700,400,200,200)
        self.assertFalse(m.roi_contains(hint,box,1000,600))
        self.assertEqual(m.region_for(dict(box,roiHint=hint),1000,600),m.region_for(box,1000,600));self.assertNotEqual(m.region_for(box,1000,600),hint)

    def test_malformed_context_is_rejected_as_hint_with_fresh_fallback(self):
        box={'x':.4,'y':.3,'w':.05,'h':.1};fresh=m.region_for(box,1000,600)
        for bad in ((-1,0,200,200),(0,0,1001,600),(True,0,200,200),(0.,0,200,200),(0,0,8,8),(0,0,200),'raw-image',None):
            self.assertFalse(m.valid_roi_hint(bad,1000,600));self.assertEqual(m.region_for(dict(box,roiHint=bad),1000,600),fresh)

    def test_hint_is_best_actual_current_tiny_roi_not_nano_context(self):
        candidate=row(x=.74,y=500/600,w=.05,height=99.5/600,score=.7);a=(600,400,200,200);b=(700,400,200,200)
        evidence=[{'region':a,'rows':[dict(candidate,score=.4)]},{'region':b,'rows':[dict(candidate,score=.55)]}]
        hints=m.current_roi_hints([candidate],evidence,1000,600)
        self.assertEqual(hints,[{'box':candidate['box'],'region':b}]);self.assertEqual(set(hints[0]),{'box','region'})

    def test_tiny_roi_that_cannot_contain_final_candidate_is_not_held(self):
        candidate=row(x=.7,y=.8,w=.2,height=.2,score=.8)
        evidence=[{'region':(600,400,200,200),'rows':[row(x=.7,y=.8,w=.1,height=.2,score=.95)]}]
        self.assertEqual(m.current_roi_hints([candidate],evidence,1000,600),[])

    def test_exact_current_detection_binds_only_region_to_track(self):
        candidate=row(x=.2,y=.3,w=.05,height=.2,score=.75);region=(300,300,384,384);track=track_for(candidate)
        tracker=SimpleNamespace(frame_id=5,tracked_stracks=[track],lost_stracks=[])
        objects={'trackCandidates':[candidate],'roiHints':[{'box':candidate['box'],'region':region}]}
        self.assertEqual(m.attach_roi_hints(tracker,objects,1280,720,1920,1080),1);self.assertEqual(track.roi_hint,region)
        previous=m.tracker_priors(tracker,1280,720,1920,1080);self.assertEqual(previous[0]['roiHint'],region);self.assertEqual(previous[0]['framesSinceSeen'],0)
        self.assertNotIn('score',previous[0])

    def test_wrong_current_score_or_old_detection_cannot_bind(self):
        candidate=row(x=.2,y=.3,w=.05,height=.2,score=.75);objects={'trackCandidates':[candidate],'roiHints':[{'box':candidate['box'],'region':(300,300,384,384)}]}
        for track in (track_for(candidate,score=.74),track_for(candidate,frame_id=4)):
            tracker=SimpleNamespace(frame_id=5,tracked_stracks=[track],lost_stracks=[])
            self.assertEqual(m.attach_roi_hints(tracker,objects,1280,720,1920,1080),0);self.assertFalse(hasattr(track,'roi_hint'))

    def test_a_current_hint_cannot_bind_two_tracks(self):
        candidate=row(x=.2,y=.3,w=.05,height=.2,score=.75);tracks=[track_for(candidate),track_for(candidate)]
        tracker=SimpleNamespace(frame_id=5,tracked_stracks=tracks,lost_stracks=[])
        objects={'trackCandidates':[candidate],'roiHints':[{'box':candidate['box'],'region':(300,300,384,384)}]}
        self.assertEqual(m.attach_roi_hints(tracker,objects,1280,720,1920,1080),1);self.assertEqual(sum(hasattr(t,'roi_hint') for t in tracks),1)

    def test_unmatched_current_hint_retains_only_still_valid_previous_context(self):
        candidate=row(x=.2,y=.3,w=.05,height=.2,score=.75);track=track_for(candidate);track.roi_hint=(300,300,384,384)
        tracker=SimpleNamespace(frame_id=5,tracked_stracks=[track],lost_stracks=[])
        self.assertEqual(m.attach_roi_hints(tracker,{'trackCandidates':[candidate],'roiHints':[]},1280,720,1920,1080),0);self.assertEqual(track.roi_hint,(300,300,384,384))
        track.roi_hint=(0,0,200,200);m.attach_roi_hints(tracker,{'trackCandidates':[candidate],'roiHints':[]},1280,720,1920,1080);self.assertFalse(hasattr(track,'roi_hint'))

    def test_empty_current_nn_does_not_output_hint_or_old_person(self):
        case=fixtures.Tests();d,s,t,n,source,body=case.setup_detector();prior=dict(row(x=.75,y=.14,w=.015,height=.07)['box'],roiHint=(1280,0,384,384))
        out=d.track_objects(body,[prior],0,source_image=source)
        self.assertEqual(out['trackCandidates'],[]);self.assertEqual(out['roiHints'],[])
        self.assertLessEqual(out['hybridDiagnostics']['modelCalls']['refiner'],4);self.assertLessEqual(out['hybridDiagnostics']['modelCalls']['nano'],1)

    def test_bad_hint_is_sanitized_before_scheduling(self):
        case=fixtures.Tests();d,s,t,n,source,body=case.setup_detector();prior=dict(row()['box'],roiHint=(-1,0,200,200))
        out=d.track_objects(body,[prior],0,source_image=source);self.assertEqual(out['hybridDiagnostics']['rejectedPriorROIHints'],1);self.assertEqual(out['trackCandidates'],[])

    def test_new_tracker_has_no_context_from_another_source(self):
        candidate=row(x=.2,y=.3,w=.05,height=.2,score=.75);old=track_for(candidate);old.roi_hint=(300,300,384,384)
        fresh=track_for(candidate);tracker=SimpleNamespace(frame_id=5,tracked_stracks=[fresh],lost_stracks=[])
        self.assertNotIn('roiHint',m.tracker_priors(tracker,1280,720,1920,1080)[0]);self.assertFalse(hasattr(fresh,'roi_hint'))

    def test_raw_hint_output_is_bounded(self):
        candidate=row(x=.2,y=.3,w=.05,height=.2,score=.75);evidence=[{'region':(300,300,384,384),'rows':[candidate]}]
        self.assertEqual(len(m.current_roi_hints([candidate]*40,evidence,1920,1080)),30)

if __name__=='__main__':unittest.main()
