import pathlib,sys
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
import copy
import hashlib
import threading
import unittest
from unittest.mock import patch

import cv2
import numpy as np

from current_phone_roi import S640_SHA256
from low_frequency_phone_roi import FOV_ALGORITHM, SourcePhoneROI, project_current_phone_evidence


def pixels(width=96, height=64):
    yy, xx = np.indices((height, width))
    original = np.stack(((xx*3)%256, (yy*5)%256, ((xx+yy)*7)%256), axis=2).astype(np.uint8)
    ok, raw = cv2.imencode('.jpg', original, [cv2.IMWRITE_JPEG_QUALITY, 90])
    assert ok
    data = raw.tobytes()
    return cv2.imdecode(raw, cv2.IMREAD_COLOR), data


SCOPE = {'tenant': 'itdos', 'actor': 'c'*64, 'session': 'd'*32, 'source': 'e'*32}


def person(identifier='a'*20, x=.05, w=.44, score=.8, **extra):
    return {'id': identifier, 'box': {'x': x, 'y': .05, 'w': w, 'h': .9}, 'score': score,
            'evidenceKind': 'Detection', **extra}


def phone(x=.2, y=.3, w=.12, h=.2, score=.65, **extra):
    return {'box': {'x': x, 'y': y, 'w': w, 'h': h}, 'score': score, **extra}


class Detector:
    sha256 = S640_SHA256

    def __init__(self, callback=None):
        self.calls = []
        self.callback = callback or (lambda image: {'phones': []})

    def objects(self, image):
        self.calls.append(image.copy())
        return self.callback(image)


class SourceBudgetTests(unittest.TestCase):
    # 旧方案明确30秒，新HP07明确2秒；复用同一绑定、轮转与不可绕过的预算合同。
    interval_seconds = 30
    def setUp(self):
        self.image, self.raw = pixels()
        self.scope = dict(SCOPE)
        self.scheduler = SourcePhoneROI(self.scope)
        self.people = [person(), person('b'*20, x=.52, w=.43)]
        self.detector = Detector()

    def binding(self, sequence=1, time=0., generation=1, raw=None, image=None, **extra):
        raw = self.raw if raw is None else raw
        image = self.image if image is None else image
        return {**self.scope, 'generation': generation, 'sequence': sequence, 'time': time,
                'width': image.shape[1], 'height': image.shape[0], 'imageSha256': hashlib.sha256(raw).hexdigest(), **extra}

    def offer(self, *, binding=None, now=None, people=None, detector=None, scheduler=None, image=None, raw=None, **kw):
        binding = self.binding() if binding is None else binding
        return (scheduler or self.scheduler).offer(self.image if image is None else image, self.people if people is None else people,
                   detector or self.detector, binding, body_binding=kw.pop('body_binding', copy.deepcopy(binding)),
                   raw=self.raw if raw is None else raw, now=binding['time'] if now is None else now,
                   profile=kw.pop('profile', FOV_ALGORITHM), **kw)

    def walk(self, end, start=1):
        result = None
        for i in range(start, end+1):
            result = self.offer(binding=self.binding(sequence=i+1, time=float(i)))
        return result

    def test_only_one_call_per_registered_interval_on_continuous_source(self):
        first = self.offer()
        self.assertEqual(first['detectorCalls'], 1)
        self.walk(self.interval_seconds-1)
        self.assertEqual(len(self.detector.calls), 1)
        due = self.walk(self.interval_seconds, self.interval_seconds)
        self.assertEqual(due['detectorCalls'], 1)
        self.assertEqual(len(self.detector.calls), 2)
        self.assertEqual(first['selectedPersonId'], 'a'*20)
        self.assertEqual(due['selectedPersonId'], 'b'*20)

    def test_source_and_owner_cursors_are_independent_not_global(self):
        first = self.offer()
        other_scope = {**self.scope, 'session': 'f'*32, 'source': '1'*32}
        other = SourcePhoneROI(other_scope)
        b = {**self.binding(), **other_scope}
        result = other.offer(self.image, self.people, self.detector, b, body_binding=dict(b), raw=self.raw, now=0., profile=FOV_ALGORITHM)
        self.assertEqual(first['selectedPersonId'], result['selectedPersonId'])
        self.assertEqual(len(self.detector.calls), 2)

    def test_body_binding_raw_sha_pixels_and_foreign_source_reject_without_nn(self):
        wrong = {**self.binding(), 'sequence': 2}
        self.assertEqual(self.offer(body_binding=wrong)['reason'], 'PhoneROIFrameBindingRejected')
        foreign = {**self.binding(), 'source': '2'*32}
        self.assertEqual(self.offer(binding=foreign)['reason'], 'PhoneROIFrameBindingRejected')
        self.assertEqual(self.offer(raw=self.raw+b'x')['reason'], 'PhoneROIRawBindingRejected')
        wrong_pixels = self.image.copy(); wrong_pixels[2,3] ^= 1
        self.assertEqual(self.offer(image=wrong_pixels)['reason'], 'PhoneROIPixelsRejected')
        self.assertEqual(self.detector.calls, [])

    def test_non_fov_wrong_model_and_inference_budget_skip_without_reservation(self):
        self.assertEqual(self.offer(profile='old')['reason'], 'PhoneROIProfileDisabled')
        detector = Detector(); detector.sha256 = '0'*64
        self.assertEqual(self.offer(detector=detector)['reason'], 'PhoneROIModelRejected')
        self.assertEqual(self.offer(allow_inference=False)['reason'], 'PhoneROICurrentBudget')
        self.assertEqual(self.offer(binding=self.binding(sequence=2, time=.2))['detectorCalls'], 1)

    def test_prediction_weak_unbound_or_duplicate_person_never_seeds(self):
        for rows in ([person(score=.49)], [person(evidenceKind='Tracking')],
                     [{k:v for k,v in person().items() if k != 'evidenceKind'}],
                     [person(source='wrong')], [person(generation=2)]):
            fresh = SourcePhoneROI(self.scope)
            self.assertEqual(self.offer(people=rows, scheduler=fresh)['reason'], 'PhoneROINoCurrentStrongPerson')
        self.assertEqual(self.offer(people=[person(), person()])['reason'], 'PhoneROIPersonBindingRejected')
        self.assertEqual(self.detector.calls, [])

    def test_generation_seek_frame_gap_dimensions_and_idle_clear_cursor_but_not_cpu_budget(self):
        for changed in ({'generation': 2, 'sequence': 2, 'time': .5},
                        {'sequence': 3, 'time': .5}, {'sequence': 2, 'time': 0.}, {'sequence': 2, 'time': 4.}):
            fresh = SourcePhoneROI(self.scope)
            self.offer(scheduler=fresh)
            result = self.offer(scheduler=fresh, binding=self.binding(**changed), now=min(4.,self.interval_seconds/4))
            self.assertEqual(result['reason'], 'PhoneROICooldown')
            result = self.offer(scheduler=fresh, binding=self.binding(sequence=4,time=31.,generation=changed.get('generation',1)),now=self.interval_seconds+1.)
            self.assertEqual(result['selectedPersonId'], 'a'*20)
            self.assertEqual(result['detectorCalls'], 1)
        fresh = SourcePhoneROI(self.scope);self.offer(scheduler=fresh)
        image, raw = pixels(100, 80)
        result = self.offer(scheduler=fresh, image=image, raw=raw,
                            binding=self.binding(sequence=2, time=.5, image=image, raw=raw), now=.5)
        self.assertEqual(result['reason'], 'PhoneROICooldown')
        result = self.offer(scheduler=fresh, image=image, raw=raw,
                            binding=self.binding(sequence=3,time=31.,image=image,raw=raw),now=31.)
        self.assertEqual(result['selectedPersonId'], 'a'*20)

    def test_explicit_reanchor_does_not_allow_repeated_cpu_attempts(self):
        self.offer()
        for i in range(1,self.interval_seconds):
            self.scheduler.clear()
            result=self.offer(binding=self.binding(sequence=i+1,time=float(i),generation=i+1))
            self.assertEqual(result['reason'],'PhoneROICooldown')
        self.assertEqual(len(self.detector.calls),1)
        self.scheduler.clear()
        self.assertEqual(self.offer(binding=self.binding(sequence=self.interval_seconds+1,time=float(self.interval_seconds),generation=self.interval_seconds+1))['detectorCalls'],1)

    def test_duplicate_sequence_old_generation_and_backward_clock_are_rejected(self):
        self.offer(binding=self.binding(generation=2), now=10.)
        self.assertEqual(self.offer(binding=self.binding(generation=2), now=11.)['reason'], 'PhoneROISequenceRejected')
        self.assertEqual(self.offer(binding=self.binding(sequence=2, time=1., generation=1), now=11.)['reason'], 'PhoneROIGenerationRejected')
        self.assertEqual(self.offer(binding=self.binding(sequence=2, time=1., generation=2), now=9.)['reason'], 'PhoneROIClockRejected')
        self.assertEqual(len(self.detector.calls), 1)

    def test_detector_failure_keeps_budget_and_unknown_not_retry_loop(self):
        def fail(_):raise RuntimeError('native fault')
        self.detector.callback = fail
        self.assertEqual(self.offer()['reason'], 'PhoneROIDetectorFailure')
        self.assertEqual(self.offer(binding=self.binding(sequence=2, time=.5))['reason'], 'PhoneROICooldown')
        self.assertEqual(len(self.detector.calls), 1)

    def test_unexpected_helper_failure_does_not_automatically_retry_unknown_native(self):
        with patch('low_frequency_phone_roi.detect_phone_in_person_roi', side_effect=RuntimeError('unknown native outcome')) as invoke:
            self.assertEqual(self.offer()['reason'], 'PhoneROIHelperFailure')
            self.assertEqual(self.offer(binding=self.binding(sequence=2, time=.5))['reason'], 'PhoneROICooldown')
        self.assertEqual(invoke.call_count, 1)

    def test_close_or_clear_inflight_discards_result_and_no_second_native(self):
        for close in (True, False):
            entered, release = threading.Event(), threading.Event()
            def wait(_):
                entered.set();self.assertTrue(release.wait(2));return {'phones': []}
            detector, scheduler = Detector(wait), SourcePhoneROI(self.scope)
            outputs = []
            worker = threading.Thread(target=lambda: outputs.append(self.offer(detector=detector, scheduler=scheduler)))
            worker.start()
            try:
                self.assertTrue(entered.wait(2))
                self.assertEqual(self.offer(detector=detector, scheduler=scheduler, binding=self.binding(sequence=2,time=.5))['reason'], 'PhoneROIBusy')
                scheduler.close() if close else scheduler.clear()
            finally:
                release.set();worker.join(2)
            self.assertFalse(worker.is_alive())
            self.assertEqual(outputs[0]['reason'], 'PhoneROIResultInvalidated')
            self.assertEqual(outputs[0]['phones'], [])
            self.assertEqual(len(detector.calls), 1)
            if close:self.assertEqual(self.offer(detector=detector,scheduler=scheduler,binding=self.binding(sequence=2,time=.5))['reason'], 'PhoneROIClosed')

    def test_no_raw_pixels_people_or_candidate_cache_retained(self):
        self.offer()
        self.assertEqual(set(self.scheduler.__dict__), {'_scope','_lock','_epoch','_closed','_inflight','_last','_cursor','_due'})
        self.assertFalse(any(isinstance(value,(bytes,np.ndarray)) for value in self.scheduler.__dict__.values()))
        self.scheduler.clear()
        self.assertIsNone(self.scheduler._last);self.assertIsNone(self.scheduler._cursor)

    def test_original_people_index_survives_weak_filter_and_no_phone_use_inference(self):
        def found(image):
            h,w=image.shape[:2]
            return {'phones':[{'box':{'x':10/w,'y':12/h,'w':12/w,'h':12/h},'score':.61}]}
        rows=[person(score=.49),person('b'*20,x=.52,w=.43)]
        result=self.offer(people=rows,detector=Detector(found))
        self.assertEqual(result['selectedPersonIndex'],1);self.assertEqual(result['selectedPersonId'],'b'*20)
        self.assertEqual(result['phones'][0]['sourcePersonIndex'],1)
        self.assertIsNone(result['phoneUse']);self.assertFalse(result['accuracyValidated'])


class ProjectionTests(unittest.TestCase):
    def setUp(self):
        self.image,self.raw=pixels()
        self.binding={**SCOPE,'generation':1,'sequence':1,'time':4.,'width':96,'height':64,'imageSha256':hashlib.sha256(self.raw).hexdigest()}
        self.people=[person(),person('b'*20,x=.52,w=.43)]

    def project(self, phones=None, roi=None, people=None, **global_changes):
        return project_current_phone_evidence(self.people if people is None else people,
            {'binding':dict(self.binding),'phones':phones or [],**global_changes},roi,self.binding)

    def roi(self,index=1, **extra):
        return {'binding':dict(self.binding),'status':'Candidate','modelSha256':S640_SHA256,
                'selectedPersonIndex':index,'selectedPersonId':self.people[index]['id'],
                'phones':[phone(x=.65,sourcePersonIndex=index)],**extra}

    def test_current_roi_only_attaches_its_person_even_if_bodies_overlap(self):
        overlap=[person(x=0,w=.99),person('b'*20,x=0,w=.99)]
        result=self.project(roi=self.roi(),people=overlap)
        self.assertNotIn('phoneCandidate',result['people'][0]);self.assertIn('phoneCandidate',result['people'][1])
        self.assertEqual(result['reviewPersonId'],'b'*20);self.assertEqual(len(result['phoneEvidence']),1)

    def test_old_roi_wrong_person_sha_pts_generation_do_not_transfer(self):
        for changes in ({'binding':{**self.binding,'time':3.}}, {'binding':{**self.binding,'imageSha256':'0'*64}},
                        {'binding':{**self.binding,'generation':2}}, {'selectedPersonId':'c'*20}, {'modelSha256':'0'*64}):
            result=self.project(roi=self.roi(**changes))
            self.assertIsNone(result['reviewPersonId']);self.assertEqual(result['phoneEvidence'],[])

    def test_global_tail_phone_is_not_lost_by_preassociation_first_six_truncation(self):
        unusable=[phone(x=.01,y=.01,w=.01,h=.01) for _ in range(6)]
        valid=phone(x=.65)
        result=self.project(phones=unusable+[valid])
        self.assertEqual(result['reviewPersonId'],'b'*20)
        self.assertEqual(result['phoneEvidence'],[valid])

    def test_first_candidate_person_and_private_evidence_match_existing_offer_gate(self):
        first=phone();second=phone(x=.65,score=.8)
        result=self.project(phones=[second,first],roi=self.roi())
        self.assertEqual(result['reviewPersonId'],'a'*20)
        self.assertEqual(result['phoneEvidence'],[first])
        self.assertTrue(all(set(row)=={'box','score'} for row in result['phoneEvidence']))

    def test_original_score_bbox_pair_is_preserved_while_deduplicating(self):
        high=phone(x=.65,score=.8);low=phone(x=.651,score=.6)
        roi=self.roi(phones=[{**low,'sourcePersonIndex':1}])
        result=self.project(phones=[high],roi=roi)
        self.assertEqual(result['phoneEvidence'],[high]);self.assertEqual(result['people'][1]['phoneCandidate']['score'],.8)

    def test_input_not_mutated_stale_candidate_and_behavior_are_cleared(self):
        people=copy.deepcopy(self.people);people[0].update(phoneUse=True,photographing=True,phoneCandidate={'state':'PhoneVisible','score':.9,'sourceTime':3.})
        before=copy.deepcopy(people);result=self.project(people=people)
        self.assertEqual(people,before);self.assertIsNone(result['people'][0]['phoneUse']);self.assertIsNone(result['people'][0]['photographing'])
        self.assertNotIn('phoneCandidate',result['people'][0]);self.assertEqual(result['phoneEvidence'],[])

    def test_no_native_ten_pixel_gate_or_score_gate_relaxation(self):
        for row in (phone(w=9.99/96),phone(h=9.99/64),phone(score=.29999),phone(classId=0),phone(x=.46)):
            self.assertEqual(self.project(phones=[row])['phoneEvidence'],[])
        self.assertEqual(len(self.project(phones=[phone(w=10/96,h=10/64)])['phoneEvidence']),1)

    def test_wrong_global_binding_or_roi_malformed_does_not_invent_candidate(self):
        self.assertEqual(self.project(phones=[phone()],binding={**self.binding,'time':3.})['phoneEvidence'],[])
        self.assertEqual(self.project(roi=self.roi(phones=[None]))['phoneEvidence'],[])


if __name__ == '__main__':
    unittest.main()
