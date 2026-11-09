import pathlib,sys
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
import copy
import unittest

import numpy as np

from current_phone_roi import (PHONE_CLASS_INDEX, S640_SHA256, PhoneROIContractError,
                               detect_phone_in_person_roi, new_source_cursor)


def image():
    return np.arange(400*600*3, dtype=np.uint32).reshape(400,600,3).astype(np.uint8)


def person(identifier='a', x=.2, y=.2, w=.4, h=.6, score=.8, **extra):
    return {'id': identifier, 'box': {'x': x, 'y': y, 'w': w, 'h': h}, 'score': score, **extra}


def phone_pixels(padded, *, x=50., y=50., w=20., h=30., score=.6734531, **extra):
    height,width=padded.shape[:2]
    return {'box': {'x': x/width, 'y': y/height, 'w': w/width, 'h': h/height}, 'score': score, **extra}


class Detector:
    sha256=S640_SHA256
    def __init__(self, callback=None):
        self.callback=callback or (lambda pixels: {'people': [], 'phones': []})
        self.calls=[]
    def objects(self, pixels):
        self.calls.append(pixels.copy())
        return self.callback(pixels)


class PhoneROITests(unittest.TestCase):
    def setUp(self):
        self.image=image();self.cursor=new_source_cursor('source-A',1)

    def run_roi(self, detector, people=None, cursor=None, pixels=None):
        return detect_phone_in_person_roi(self.image if pixels is None else pixels,
                                         [person()] if people is None else people,
                                         detector,self.cursor if cursor is None else cursor)

    def test_fixed_coco80_s_and_no_alternate_or_trained_model(self):
        for sha in ('3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2',
                    '8f0a4be0230599c34cc8364c6deb9c9e218d4659848711f339875ccf7c7c20c3', 'wrong'):
            detector=Detector();detector.sha256=sha
            with self.assertRaises(PhoneROIContractError):self.run_roi(detector)
            self.assertEqual(detector.calls,[])

    def test_no_current_person_never_calls_detector_or_claims_no_phone(self):
        detector=Detector();result=self.run_roi(detector,[])
        self.assertEqual(detector.calls,[]);self.assertEqual(result['status'],'Unknown')
        self.assertIsNone(result['phoneUse']);self.assertEqual(result['nextCursor'],self.cursor)

    def test_weak_predicted_foreign_people_do_not_seed(self):
        people=[person(score=.49),person('b',evidenceKind='Tracking'),person('c',source='other'),person('d',generation=2)]
        detector=Detector();result=self.run_roi(detector,people)
        self.assertEqual(detector.calls,[]);self.assertEqual(result['phones'],[])

    def test_one_person_one_actual_method_call_at_original_pixels(self):
        detector=Detector();result=self.run_roi(detector,[person('a'),person('b',x=.7,w=.2)])
        self.assertEqual(len(detector.calls),1);self.assertEqual(result['selectedPersonIndex'],0)
        crop=detector.calls[0];roi=result['roiOriginalPixels'];pad=result['paddingPixels']
        self.assertEqual(crop.shape,(roi['h']+2*pad['y'],roi['w']+2*pad['x'],3))
        np.testing.assert_array_equal(crop[pad['y']:pad['y']+roi['h'],pad['x']:pad['x']+roi['w']],
                                      self.image[roi['y']:roi['y']+roi['h'],roi['x']:roi['x']+roi['w']])
        self.assertTrue((crop[:pad['y']]==114).all())

    def test_exact_remap_and_original_score_preserved(self):
        score=.673453198765
        detector=Detector(lambda pixels:{'phones':[phone_pixels(pixels,score=score)]})
        result=self.run_roi(detector);row=result['phones'][0];roi=result['roiOriginalPixels'];pad=result['paddingPixels']
        self.assertAlmostEqual(row['box']['x'],(roi['x']+50-pad['x'])/600)
        self.assertAlmostEqual(row['box']['y'],(roi['y']+50-pad['y'])/400)
        self.assertAlmostEqual(row['box']['w'],20/600);self.assertAlmostEqual(row['box']['h'],30/400)
        self.assertEqual(row['score'],score);self.assertEqual(row['sourcePersonIndex'],0)
        self.assertEqual(result['phoneClassIndex'],67)

    def test_fair_round_robin_is_not_global_and_stable_against_score_order(self):
        a,b=new_source_cursor('A',1),new_source_cursor('B',1)
        people=[person('b'),person('a')];detector=Detector()
        first=self.run_roi(detector,people,a)
        self.assertEqual(first['selectedPersonIndex'],1)
        other=self.run_roi(detector,people,b)
        self.assertEqual(other['selectedPersonIndex'],1)
        second=self.run_roi(detector,list(reversed(people)),first['nextCursor'])
        self.assertEqual(second['selectedPersonIndex'],1)  # stable id b despite list reversal
        self.assertEqual(other['nextCursor']['source'],'B')
        self.assertEqual(a,new_source_cursor('A',1))

    def test_new_source_generation_cursor_starts_fresh(self):
        detector=Detector();people=[person('a'),person('b')]
        advanced=self.run_roi(detector,people)['nextCursor']
        self.assertEqual(advanced['nextIndex'],1)
        reset=self.run_roi(detector,people,new_source_cursor('source-A',2))
        self.assertEqual(reset['selectedPersonIndex'],0);self.assertEqual(reset['generation'],2)

    def test_padding_hallucination_rejected(self):
        detector=Detector(lambda pixels:{'phones':[phone_pixels(pixels,x=0,y=0,w=12,h=12)]})
        result=self.run_roi(detector);self.assertEqual(result['phones'],[]);self.assertEqual(result['status'],'Unknown')

    def test_partial_padding_cannot_inflate_native_ten_pixel_gate(self):
        detector=Detector(lambda pixels:{'phones':[phone_pixels(pixels,x=22,y=50,w=10,h=20)]})
        # pad_x=24, clipped width is8 even though native prediction width10.
        self.assertEqual(self.run_roi(detector)['phones'],[])

    def test_minimum_native_phone_edge_remains_ten(self):
        detector=Detector(lambda pixels:{'phones':[phone_pixels(pixels,w=9.99,h=20),phone_pixels(pixels,w=10,h=10)]})
        rows=self.run_roi(detector)['phones'];self.assertEqual(len(rows),1)
        self.assertAlmostEqual(rows[0]['box']['w']*600,10)
        self.assertAlmostEqual(rows[0]['box']['h']*400,10)

    def test_person_box_and_pixels_never_expanded_or_mutated(self):
        original=self.image.copy();people=[person(x=.2001,y=.201,w=.4003,h=.599)];before=copy.deepcopy(people)
        detector=Detector(lambda pixels:{'phones':[phone_pixels(pixels)]})
        result=self.run_roi(detector,people);roi=result['roiOriginalPixels'];body=people[0]['box']
        self.assertGreaterEqual(roi['x']/600,body['x']);self.assertGreaterEqual(roi['y']/400,body['y'])
        self.assertLessEqual((roi['x']+roi['w'])/600,body['x']+body['w'])
        self.assertEqual(people,before);np.testing.assert_array_equal(self.image,original)

    def test_phone_inside_person_remains_candidate_without_behavior(self):
        result=self.run_roi(Detector(lambda pixels:{'phones':[phone_pixels(pixels)]}))
        self.assertEqual(result['status'],'Candidate');self.assertIsNone(result['phoneUse']);self.assertIsNone(result['photographing'])
        self.assertEqual(result['formalBehaviorCount'],0);self.assertFalse(result['accuracyValidated'])

    def test_people_output_or_wrong_explicit_class_cannot_become_phone(self):
        detector=Detector(lambda pixels:{'people':[phone_pixels(pixels)],'phones':[phone_pixels(pixels,classId=0)]})
        self.assertEqual(self.run_roi(detector)['phones'],[])

    def test_malformed_and_below_existing_point_three_phone_scores_rejected(self):
        detector=Detector(lambda pixels:{'phones':[phone_pixels(pixels,score=.2999),phone_pixels(pixels,score=float('nan')),
                                                 {'box':{'x':0,'y':0,'w':float('inf'),'h':.2},'score':.9}]})
        self.assertEqual(self.run_roi(detector)['phones'],[])

    def test_bad_image_or_person_count_rejected_without_inference(self):
        detector=Detector()
        for pixels in (np.zeros((20,20),np.uint8),np.zeros((20,20,4),np.uint8),np.zeros((20,20,3),np.float32),np.zeros((1081,1920,3),np.uint8)):
            with self.assertRaises(PhoneROIContractError):self.run_roi(detector,pixels=pixels)
        with self.assertRaises(PhoneROIContractError):self.run_roi(detector,[person(str(i)) for i in range(31)])
        self.assertEqual(detector.calls,[])

    def test_detector_error_is_unknown_and_never_retried(self):
        def failing(_):raise RuntimeError('simulated native failure')
        detector=Detector(failing);result=self.run_roi(detector)
        self.assertEqual(len(detector.calls),1);self.assertEqual(result['reason'],'PhoneROIDetectorFailure')
        self.assertEqual(result['status'],'Unknown')

    def test_bad_detector_output_is_unknown_without_retry(self):
        detector=Detector(lambda _: {'phones':None});result=self.run_roi(detector)
        self.assertEqual(len(detector.calls),1);self.assertEqual(result['status'],'Unknown')

    def test_cursor_contract_and_output_limit(self):
        with self.assertRaises(PhoneROIContractError):self.run_roi(Detector(),cursor={'source':'x','generation':1,'nextIndex':-1})
        detector=Detector(lambda pixels:{'phones':[phone_pixels(pixels) for _ in range(30)]})
        self.assertEqual(len(self.run_roi(detector)['phones']),6);self.assertEqual(len(detector.calls),1)


if __name__=='__main__':
    unittest.main()
