"""HP07 cadence contracts use real scheduler/frame code with synthetic JPEG/fake S only."""
import asyncio,hashlib,pathlib,sys,unittest
from unittest.mock import patch

from low_frequency_phone_roi import SourcePhoneROI, project_current_phone_evidence
from realtime_profiles import HARDPOS_RECT_ALGORITHM,OLD_FOV_ALGORITHM,FAST_ALGORITHM,RECT_ALGORITHM,RECT_GLOBAL_SHA,artifacts_for
import test_low_frequency_phone_roi as budget_tests
import test_phone_roi_realtime as lifecycle_tests
from test_low_frequency_phone_roi import Detector,person


def positive(image):
    h,w=image.shape[:2]
    return {'phones':[{'box':{'x':12/w,'y':20/h,'w':20/w,'h':20/h},'score':.65}]}


class HardCadence(unittest.TestCase):
    setUp=budget_tests.SourceBudgetTests.setUp
    binding=budget_tests.SourceBudgetTests.binding
    def offer(self,**kwargs):
        kwargs.setdefault('profile',HARDPOS_RECT_ALGORITHM)
        return budget_tests.SourceBudgetTests.offer(self,**kwargs)

    def test_phone_enters_after_first_negative_and_is_offered_at_two_seconds_without_behavior(self):
        self.people=[person()]
        self.assertEqual(self.offer()['detectorCalls'],1)
        self.detector.callback=positive
        self.assertEqual(self.offer(binding=self.binding(2,.5))['reason'],'PhoneROICooldown')
        result=self.offer(binding=self.binding(3,2.))
        self.assertEqual(len(self.detector.calls),2);self.assertEqual(result['status'],'Candidate')
        projected=project_current_phone_evidence(self.people,{},result,self.binding(3,2.))
        row=projected['people'][0];self.assertEqual(row['phoneCandidate']['state'],'PhoneVisible')
        self.assertIsNone(row['phoneUse']);self.assertIsNone(row['photographing'])
        self.assertIsNone(result['phoneUse']);self.assertIsNone(result['photographing']);self.assertEqual(result['formalBehaviorCount'],0)

    def test_all_existing_profiles_still_wait_thirty_seconds(self):
        for profile in (OLD_FOV_ALGORITHM,FAST_ALGORITHM,RECT_ALGORITHM):
            with self.subTest(profile=profile):
                scheduler=SourcePhoneROI(self.scope);detector=Detector()
                self.offer(scheduler=scheduler,detector=detector,profile=profile)
                for n,now in enumerate((2.,29.999),2):
                    self.assertEqual(self.offer(scheduler=scheduler,detector=detector,profile=profile,binding=self.binding(n,now))['reason'],'PhoneROICooldown')
                self.assertEqual(self.offer(scheduler=scheduler,detector=detector,profile=profile,binding=self.binding(4,30.))['detectorCalls'],1)
                self.assertEqual(len(detector.calls),2)

    def test_seek_and_clear_cannot_reset_two_second_due(self):
        self.offer()
        for i in range(1,8):
            self.scheduler.clear()
            result=self.offer(binding=self.binding(i+1,i/4,generation=i+1))
            self.assertEqual(result['reason'],'PhoneROICooldown')
        self.scheduler.clear()
        self.assertEqual(self.offer(binding=self.binding(9,2.,generation=9))['detectorCalls'],1)
        self.assertEqual(len(self.detector.calls),2)

    def test_native_failure_keeps_two_second_reservation(self):
        def fail(_):raise RuntimeError('fake native failure')
        self.detector.callback=fail
        self.assertEqual(self.offer()['reason'],'PhoneROIDetectorFailure')
        self.assertEqual(self.offer(binding=self.binding(2,1.999))['reason'],'PhoneROICooldown')
        self.assertEqual(self.offer(binding=self.binding(3,2.))['reason'],'PhoneROIDetectorFailure')
        self.assertEqual(len(self.detector.calls),2)

    def test_unknown_helper_failure_keeps_two_second_reservation(self):
        with patch('low_frequency_phone_roi.detect_phone_in_person_roi',side_effect=RuntimeError('unknown fake native outcome')) as call:
            self.assertEqual(self.offer()['reason'],'PhoneROIHelperFailure')
            self.assertEqual(self.offer(binding=self.binding(2,1.999))['reason'],'PhoneROICooldown')
            self.assertEqual(self.offer(binding=self.binding(3,2.))['reason'],'PhoneROIHelperFailure')
        self.assertEqual(call.call_count,2)

    def test_hard_close_and_clear_inflight_retain_real_busy_and_discard_late_result(self):
        budget_tests.SourceBudgetTests.test_close_or_clear_inflight_discards_result_and_no_second_native(self)

    def test_current_one_second_budget_denial_does_not_reserve_two_second_slot(self):
        self.assertEqual(self.offer(allow_inference=False)['reason'],'PhoneROICurrentBudget')
        self.assertEqual(self.offer(binding=self.binding(2,.2))['detectorCalls'],1)


class HardFov(lifecycle_tests.Fov):
    algorithm=HARDPOS_RECT_ALGORITHM;sha256=RECT_GLOBAL_SHA;model_artifacts=artifacts_for(HARDPOS_RECT_ALGORITHM)


class HardFrameLifecycle(unittest.IsolatedAsyncioTestCase):
    tick=lifecycle_tests.Lifecycle.tick;send=lifecycle_tests.Lifecycle.send
    async def asyncSetUp(self):
        await lifecycle_tests.Lifecycle.asyncSetUp(self)
        self.det=HardFov();self.service.people=self.det
        # Fake NN adapter; shared production S admission is exercised separately with PersonDetector.
        self.det.fallback.enable_single_flight=lambda:None

    async def settle(self):
        await self.service.states[self.grant['session']]['phoneNativeTask']
        if self.service.phone_task:await self.service.phone_task

    async def test_current_phone_after_first_negative_is_reachable_without_phoneuse_claim(self):
        self.det.fallback.positive=False
        packet=await self.send();await self.settle();self.assertNotIn('phoneCandidate',packet['people'][0]);self.assertEqual(self.det.fallback.calls,1)
        self.det.fallback.positive=True;self.tick(.5)
        packet=await self.send(2,1.5);self.assertNotIn('phoneCandidate',packet['people'][0]);self.assertEqual(self.det.fallback.calls,1)
        self.tick(1.5);packet=await self.send(3,3.);await self.settle()
        self.assertEqual(self.det.fallback.calls,2);self.assertNotIn('phoneCandidate',packet['people'][0])
        self.assertIsNone(packet['people'][0]['phoneUse']);self.assertIsNone(packet['people'][0]['photographing'])
        self.assertEqual(packet['formalBehaviorCount'],0)
        self.assertEqual(len(self.offers),1)

    async def test_frequent_s_does_not_change_external_thirty_second_gate(self):
        await self.send();await self.settle();self.assertEqual(len(self.offers),1)
        self.tick(2.);packet=await self.send(2,3.);await self.settle()
        self.assertEqual(self.det.fallback.calls,2);self.assertEqual(len(self.offers),1)
        self.assertNotIn('phoneCandidate',packet['people'][0])
        self.assertIsNone(packet['people'][0]['phoneUse'])
        self.tick(28.);await self.send(3,31.);await self.settle()
        self.assertEqual(self.det.fallback.calls,3);self.assertEqual(len(self.offers),2)


if __name__=='__main__':unittest.main(verbosity=2)
