"""Fixed new-profile search geometry, current-pixel output conservation; no inference."""
import pathlib,sys,unittest
from types import SimpleNamespace
import numpy as np
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
from person_locations import decode_body_box,body_associations,body_search_iou,validate_body_y_scale
from realtime_frames import RealtimeFrames
from fov_person import RealtimePersonDetector,attach_roi_hints,tracker_priors,track_detection_box

class BodyGeometry(unittest.TestCase):
    def row(self,x=.2,y=.2,w=.1,h=.2):return {'box':dict(x=x,y=y,w=w,h=h),'score':.95}
    def encoded(self,box,scale=1.5,width=1280,height=720):
        x,y,w,h=[box[k] for k in ('x','y','w','h')]
        return np.array([(x-w*.5)*width,(y-h*(scale-1)/2)*height,w*2*width,h*scale*height])
    def assertBox(self,a,b):
        for key in ('x','y','w','h'):self.assertAlmostEqual(a[key],b[key],places=12)
    def test_codec_roundtrip_current_boxes_for_both_registered_scales(self):
        for scale in (1.,1.5):
            for box in [self.row()['box'],self.row(.8,.8,.2,.2)['box'],self.row(.01,.001,.001,.01)['box']]:
                self.assertBox(decode_body_box(self.encoded(box,scale),1280,720,y_scale=scale),box)
    def test_prediction_decode_does_not_clip_prior_but_current_decode_does(self):
        box=self.row(-.1,-.05,.2,.2)['box'];encoded=self.encoded(box)
        self.assertBox(decode_body_box(encoded,1280,720,y_scale=1.5,clip=False),box)
        visible=decode_body_box(encoded,1280,720,y_scale=1.5)
        self.assertEqual(visible['x'],0.);self.assertEqual(visible['y'],0.)
    def test_unregistered_or_boolean_scale_never_silently_falls_back(self):
        for scale in (True,False,0,1.2,2,float('nan'),'1.5',None):
            for call in (lambda:validate_body_y_scale(scale),lambda:decode_body_box([0,0,10,10],10,10,y_scale=scale),lambda:body_associations([],[],vertical_scale=scale),lambda:RealtimeFrames._rows(RealtimeFrames._tracker(),[],10,10,'a','body',body_y_scale=scale)):
                with self.subTest(scale=scale):
                    with self.assertRaises(ValueError):call()
    def test_actual_tracker_rows_remain_current_original_box_and_score(self):
        tracker=RealtimeFrames._tracker();original=self.row()
        for step in range(3):
            current=self.row(y=.2+step*.01)
            result=RealtimeFrames._rows(tracker,[current],1280,720,'a'*32,'body',body_y_scale=1.5)
            self.assertEqual(len(result),1);self.assertBox(result[0]['box'],current['box']);self.assertEqual(result[0]['score'],current['score'])
        self.assertEqual(RealtimeFrames._rows(tracker,[],1280,720,'a'*32,'body',body_y_scale=1.5),[])
    def test_default_and_explicit_old_scale_keep_identical_output_geometry(self):
        a=RealtimeFrames._tracker();b=RealtimeFrames._tracker()
        for step in range(3):
            current=self.row(y=.2+step*.01)
            old=RealtimeFrames._rows(a,[current],1280,720,'x','body');explicit=RealtimeFrames._rows(b,[current],1280,720,'x','body',body_y_scale=1.)
            self.assertEqual([{k:v for k,v in row.items() if k!='id'} for row in old],[{k:v for k,v in row.items() if k!='id'} for row in explicit])
    def test_hint_and_predicted_prior_decode_same_y_scale(self):
        tracker=RealtimeFrames._tracker();row=self.row();region=(0,0,640,720)
        RealtimeFrames._rows(tracker,[row],1280,720,'x','body',body_y_scale=1.5)
        objects={'trackCandidates':[row],'roiHints':[{'box':dict(row['box']),'region':region}]}
        self.assertEqual(attach_roi_hints(tracker,objects,1280,720,1280,720,body_y_scale=1.5),1)
        track=tracker.tracked_stracks[0];self.assertBox(track_detection_box(track,1280,720,body_y_scale=1.5),row['box'])
        prior=tracker_priors(tracker,1280,720,1280,720,body_y_scale=1.5)[0]
        self.assertBox(prior,row['box']);self.assertEqual(prior['roiHint'],region)
        self.assertEqual(prior['framesSinceSeen'],0)
    def test_fov_adequacy_uses_same_registered_vertical_search(self):
        a=self.row()['box'];b=self.row(y=.32)
        self.assertLess(body_search_iou(a,b['box']),.3)
        self.assertGreater(body_search_iou(a,b['box'],vertical_scale=1.5),.3)
        self.assertEqual(body_associations([a],[b]),(set(),set()))
        self.assertEqual(body_associations([a],[b],vertical_scale=1.5),({0},{0}))
    def test_profile_is_fixed_and_invalid_current_geometry_does_not_become_hint(self):
        self.assertEqual(RealtimePersonDetector.body_search_y_scale,1.5)
        for values in ([0,0,-1,2],[0,0,2,0],[0,0,float('nan'),2]):self.assertIsNone(decode_body_box(values,1280,720,y_scale=1.5))
