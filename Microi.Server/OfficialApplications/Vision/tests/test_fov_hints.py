"""Private geometry hints must follow actual current detection, never manufacture rows."""
import sys,pathlib,unittest
from types import SimpleNamespace
import numpy as np
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
from fov_person import attach_roi_hints,tracker_priors
class HintContracts(unittest.TestCase):
    def fixture(self,score=.95):
        track=SimpleNamespace(frame_id=2,last_detection_tlwh=np.array([32.,36.,128.,108.]),tlwh=np.array([32.,36.,128.,108.]),score=score,tlbr=np.array([32.,36.,160.,144.]))
        tracker=SimpleNamespace(frame_id=2,tracked_stracks=[track],lost_stracks=[])
        row={'box':{'x':.2,'y':.2,'w':.2,'h':.6},'score':.95}
        return tracker,track,row
    def test_score_bbox_and_current_frame_must_match_before_binding(self):
        tracker,track,row=self.fixture(.4);region=(32,32,256,144)
        objects={'trackCandidates':[row],'roiHints':[{'box':row['box'],'region':region}]}
        self.assertEqual(attach_roi_hints(tracker,objects,320,180,320,180),0);self.assertFalse(hasattr(track,'roi_hint'))
        track.score=.95;track.frame_id=1
        self.assertEqual(attach_roi_hints(tracker,objects,320,180,320,180),0)
        track.frame_id=2
        self.assertEqual(attach_roi_hints(tracker,objects,320,180,320,180),1)
        prior=tracker_priors(tracker,320,180,320,180)[0]
        self.assertEqual(prior['roiHint'],region);self.assertEqual(prior['framesSinceSeen'],0)
        self.assertNotIn('score',prior)
    def test_one_hint_cannot_attach_two_current_tracks(self):
        tracker,track,row=self.fixture();other=SimpleNamespace(**vars(track));tracker.tracked_stracks.append(other)
        objects={'trackCandidates':[row],'roiHints':[{'box':row['box'],'region':(32,32,256,144)}]}
        self.assertEqual(attach_roi_hints(tracker,objects,320,180,320,180),1)
        self.assertEqual(sum(hasattr(t,'roi_hint') for t in tracker.tracked_stracks),1)
    def test_legal_containing_geometry_retained_without_new_hint_otherwise_cleared(self):
        tracker,track,row=self.fixture();track.roi_hint=(32,32,256,144)
        attach_roi_hints(tracker,{'trackCandidates':[row]},320,180,320,180)
        self.assertEqual(track.roi_hint,(32,32,256,144))
        track.roi_hint=(0,0,16,16)
        attach_roi_hints(tracker,{'trackCandidates':[row]},320,180,320,180)
        self.assertFalse(hasattr(track,'roi_hint'))
