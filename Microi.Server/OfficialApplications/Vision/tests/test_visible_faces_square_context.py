"""Current-native square context guard contracts; fake YuNet only, not face accuracy."""
import pathlib,sys,unittest
from unittest.mock import patch
import numpy as np
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
import visible_faces as module
from test_visible_faces import ScriptedDetector,face,confirmation_rows

class SquareContext(unittest.TestCase):
    def common(self,outputs):
        detector=ScriptedDetector(outputs);service=module.VisibleFaces(detector)
        image=np.zeros((240,320,3),np.uint8)
        person={'box':{'x':.25,'y':.25,'w':.2,'h':.5},'score':.8}
        return detector,service,image,[person]
    def test_pipeline_identifies_new_context_policy(self):
        self.assertEqual(module.FACE_PIPELINE,'yunet-global-and-roi-agreement-v3')
    def test_square_keeps_current_context_and_source_clamped_pixels(self):
        self.assertEqual(module.square_context_region((1002,639,1170,785),1920,1080),(1002,628,1170,796))
        self.assertEqual(module.square_context_region((0,5,10,25),100,100),(0,5,20,25))
        self.assertIsNone(module.square_context_region((0,0,20,10),10,30))
    def test_native_raw_zero_allows_one_extra_current_square(self):
        detector,service,image,people=self.common([None,None,None])
        self.assertEqual(service.locations(image,people),[]);self.assertEqual(service.last_calls,3)
        self.assertEqual(detector.thresholds,[.9,.6,.6,.9])
    def test_zero_length_raw_is_same_true_empty_native_case(self):
        detector,service,image,people=self.common([None,[],None]);service.locations(image,people)
        self.assertEqual(service.last_calls,3)
    def test_nonempty_native_rejected_by_twenty_pixels_never_retries_square(self):
        for raw in ([face(5,5,19,19,.99)],[face(5,5,30,30,float('nan'))],[face(5,5,30,30,.5)]):
            with self.subTest(raw=raw):
                detector,service,image,people=self.common([None,raw]);self.assertEqual(service.locations(image,people),[]);self.assertEqual(service.last_calls,2)
    def test_old_region_override_without_current_raw_marker_never_enables_fallback(self):
        class OldFake(module.VisibleFaces):
            def _region(self,image,bounds,**kwargs):self.requests.append(tuple(bounds));return []
        service=OldFake(ScriptedDetector([]));service.requests=[];service._native_raw_empty=True
        _,_,image,people=self.common([]);self.assertEqual(service.locations(image,people),[])
        self.assertEqual(len(service.requests),2)
    def test_three_square_native_detections_output_original_anchor_and_minimum_score(self):
        detector,service,image,people=self.common([None,None,[face(5,5,20,20,.7)],[face(10,10,40,40,.91)],[face(20,20,80,80,.88)]])
        rows=service.locations(image,people);self.assertEqual(len(rows),1);self.assertEqual(rows[0]['score'],.7)
        rect=module.native_head_rois(image.shape,people,[])[0];square=module.square_context_region(rect,320,240)
        self.assertEqual(rows[0]['box'],{'x':(square[0]+5)/320,'y':(square[1]+5)/240,'w':20/320,'h':20/240})
        self.assertEqual(service.last_calls,5);self.assertEqual(detector.thresholds[-4:],[.6,.85,.85,.9])
    def test_square_native_under_twenty_stays_unknown_without_scaled_retry(self):
        detector,service,image,people=self.common([None,None,[face(5,5,19,19,.99)]])
        self.assertEqual(service.locations(image,people),[]);self.assertEqual(service.last_calls,3)
    def test_medium_large_missing_below_score_or_geometric_mismatch_reject(self):
        anchor=[face(5,5,20,20,.7)];medium=[face(10,10,40,40,.91)];large=[face(20,20,80,80,.88)]
        for tail in ([None],[anchor,None],[anchor,medium,None],[anchor,[face(10,10,40,40,.84)],large],[anchor,medium,[face(150,20,80,80,.95)]]):
            detector,service,image,people=self.common([None,None,*tail]);self.assertEqual(service.locations(image,people),[])
    def test_positive_original_body_is_not_put_in_empty_pool_or_replaced(self):
        detector,service,image,people=self.common([]);rect=module.native_head_rois(image.shape,people,[])[0]
        anchor=[face(5,5,20,20,.81563)];detector.outputs=[None,anchor,confirmation_rows([face(5,5,20,20,.91)],rect,2),confirmation_rows([face(5,5,20,20,.93)],rect,4)]
        rows=service.locations(image,people);self.assertEqual(service.last_calls,4);self.assertEqual(len(rows),1);self.assertAlmostEqual(rows[0]['score'],.81563,places=5)
        self.assertEqual(rows[0]['box']['x'],(rect[0]+5)/320)
    def test_already_square_is_not_retested(self):
        detector=ScriptedDetector([None,None]);service=module.VisibleFaces(detector);image=np.zeros((200,200,3),np.uint8)
        people=[{'box':{'x':.2,'y':.2,'w':.15,'h':.35},'score':.8}]
        self.assertEqual(service.locations(image,people),[]);self.assertEqual(service.last_calls,2)
    def test_four_original_selected_rois_never_grow_to_five(self):
        detector=ScriptedDetector([None]*10);service=module.VisibleFaces(detector);image=np.zeros((1080,1920,3),np.uint8)
        people=[{'box':{'x':x,'y':.2,'w':.05,'h':.4},'score':.8} for x in (.1,.3,.5,.7)]
        self.assertEqual(service.locations(image,people),[]);self.assertEqual(service.last_calls,5)
    def test_individual_square_and_total_original_pixel_limits_are_not_extended(self):
        for rects in ([(0,0,600,400)],[(0,0,500,400),(600,0,1100,400)]):
            detector=ScriptedDetector([None]*10);service=module.VisibleFaces(detector);image=np.zeros((720,1280,3),np.uint8)
            with patch.object(module,'native_head_rois',return_value=rects):self.assertEqual(service.locations(image,[]),[])
            self.assertEqual(service.last_calls,1+len(rects))
    def test_largest_raw_zero_native_roi_wins_despite_rotation(self):
        detector=ScriptedDetector([None]*6);service=module.VisibleFaces(detector);image=np.zeros((480,640,3),np.uint8)
        people=[{'box':{'x':.2,'y':.2,'w':.2,'h':.5},'score':.8},{'box':{'x':.7,'y':.2,'w':.1,'h':.25},'score':.8}]
        rects=module.native_head_rois(image.shape,people,[],sequence=2);expected=module.square_context_region(max(rects,key=lambda b:(b[2]-b[0])*(b[3]-b[1])),640,480)
        service.locations(image,people,sequence=2);self.assertEqual(service.last_calls,4)
        shape=detector.images[-1].shape;self.assertEqual(shape[:2],(((expected[3]-expected[1]+31)//32)*32,((expected[2]-expected[0]+31)//32)*32))
    def test_only_one_alternate_is_tried_even_when_all_empty(self):
        detector=ScriptedDetector([None]*10);service=module.VisibleFaces(detector);image=np.zeros((480,640,3),np.uint8)
        people=[{'box':{'x':x,'y':.2,'w':.1,'h':.3},'score':.8} for x in (.1,.4,.7)]
        service.locations(image,people);self.assertEqual(service.last_calls,5)
    def test_native_failure_restores_threshold_and_clears_current_raw_flag(self):
        detector,service,image,people=self.common([None,None,RuntimeError('synthetic square failure')])
        with self.assertRaises(RuntimeError):service.locations(image,people)
        self.assertEqual(detector.thresholds[-1],.9);self.assertIsNone(service._native_raw_empty)
    def test_no_diagnostic_proxy_raw_records_or_pixel_history_is_required(self):
        detector,service,image,people=self.common([None,None,None]);service.locations(image,people)
        self.assertIsNone(service._native_raw_empty)
        for key in ('region_history','last_square_diagnostics','rawFoundCount','previousImage','image'):self.assertFalse(hasattr(service,key))
    def test_global_positive_remains_same_when_another_raw_empty_body_has_no_square_face(self):
        detector=ScriptedDetector([[face(80,60,30,30,.95)],None,None]);service=module.VisibleFaces(detector)
        image=np.zeros((240,320,3),np.uint8);people=[{'box':{'x':.2,'y':.2,'w':.3,'h':.6},'score':.8},{'box':{'x':.7,'y':.2,'w':.15,'h':.5},'score':.8}]
        faces=service.locations(image,people);self.assertEqual(service.last_calls,3);self.assertEqual(len(faces),1);self.assertEqual(faces[0],{'box':{'x':80/320,'y':60/240,'w':30/320,'h':30/240},'score':.95})
    def test_square_native_reads_exact_current_source_pixels_without_resizing(self):
        detector,service,_,people=self.common([None,None,None]);image=np.random.default_rng(31).integers(0,256,(240,320,3),dtype=np.uint8)
        bounds=module.native_head_rois(image.shape,people,[])[0];x1,y1,x2,y2=module.square_context_region(bounds,320,240)
        service.locations(image,people);np.testing.assert_array_equal(detector.images[-1][:y2-y1,:x2-x1],image[y1:y2,x1:x2])

if __name__=='__main__':unittest.main()
