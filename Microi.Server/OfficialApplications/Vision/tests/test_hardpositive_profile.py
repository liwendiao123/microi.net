"""Exact HardPositive416 profile registration/wiring, fake ORT and current pixels only."""
import pathlib,sys,unittest
from types import SimpleNamespace
from unittest.mock import patch
import numpy as np
EDGE=pathlib.Path(__file__).resolve().parents[1]/'edge';sys.path.insert(0,str(EDGE))
import realtime_profiles as profiles
import speed_person as speed
import fov_person
from person_locations import PersonDetector,PERSON_MODELS
from face_locations import FaceLocationError
import test_fov_registration as registration
import test_fov_wiring as wiring
import test_speed_person as fake
import test_fov_realtime as pixels
import test_phone_roi_realtime as phone
import test_low_frequency_phone_roi as budgets
import test_public_trial as public
import test_async_phone_roi as asyncphone

ALGORITHM=profiles.HARDPOS_RECT_ALGORITHM
REFINER=profiles.HARDPOS_REFINER_SHA
PRIMARY=profiles.RECT_GLOBAL_SHA
ARTIFACTS=profiles.artifacts_for(ALGORITHM)

class Registration(unittest.TestCase):
    def load(self,**changes):
        args={'digest':REFINER};args.update(changes)
        path,n,h,s=registration.Registration.stub(self,**args)
        with h,s,patch('person_locations.ort.InferenceSession',return_value=n):d=PersonDetector(path,allow_spinning=False)
        return d,n

    def test_new_refiner_is_exact416_raw3549_full80_fp32_unvalidated_and_phone_false(self):
        d,n=self.load();self.assertEqual(d.input_shape,(1,3,416,416));self.assertEqual(d.spec['bytes'],20258871)
        self.assertEqual(d.spec['rawShape'],[1,3549,85]);self.assertFalse(d.spec['decoded'])
        self.assertFalse(d.spec['accuracyValidated']);self.assertFalse(d.spec['phoneEvidenceEligible']);n.run.assert_not_called()
        self.assertNotEqual(d.spec['key'],PERSON_MODELS[profiles.REFINER_SHA]['key'])

    def test_unknown_sha_wrong_size_shape_classes_dtype_fail(self):
        for changes in ({'digest':'0'*64},{'size':20258870},{'input_shape':[1,3,640,640]},
                        {'shape':[1,3549,6]},{'shape':[1,14280,85]},{'input_type':'tensor(float16)'},{'output_type':'tensor(float16)'}):
            with self.subTest(changes=changes):
                with self.assertRaises(ValueError):self.load(**changes)

    def test_phone_false_and_full80_class_competition_remain_native_guards(self):
        d,n=self.load();out=np.zeros((1,3549,85),np.float32)
        for index,label,score in ((1,67,.95),(100,0,.8),(101,0,.8)):
            out[0,index,:4]=[.5,.5,np.log(2),np.log(8)];out[0,index,4]=1;out[0,index,label+5]=score
        out[0,101,5+79]=.99;n.run.return_value=[out]
        result=d.objects(np.zeros((416,416,3),np.uint8),track_candidates=True)
        self.assertEqual(result['phones'],[]);self.assertEqual(len(result['people']),1);self.assertEqual(len(result['trackCandidates']),1)
        self.assertAlmostEqual(result['people'][0]['score'],.8,places=6)
        for raw in (np.zeros((1,3549,85),np.float64),np.full((1,3549,85),np.nan,np.float32)):
            n.run.return_value=[raw]
            with self.assertRaises(FaceLocationError):d.objects(np.zeros((416,416,3),np.uint8))

class ExactProfiles(unittest.TestCase):
    def detector(self,primary=PRIMARY,refiner=REFINER,phone_sha=profiles.PHONE_SHA):
        r=fake.ROI([]);r.sha256=refiner
        return speed.RealtimePersonDetector(fake.Fake(primary,[]),fake.NeverPhone(phone_sha),refiner=r)

    def test_only_ed11_exp02_c5_selects_new_identity_and_exact_artifacts(self):
        d=self.detector();self.assertEqual(d.algorithm,ALGORITHM);self.assertEqual(d.model_artifacts,ARTIFACTS)
        self.assertEqual(ARTIFACTS,{'global':PRIMARY,'refiner':REFINER,'phone':profiles.PHONE_SHA})
        self.assertTrue(d.rect_policy_opt_in);self.assertTrue(d.uses_narrow_tta);self.assertFalse(d.body_score_fusion)
        self.assertIn('hardpositive150',d.model);changed=d.model_artifacts;changed['refiner']='0'*64
        self.assertEqual(d.model_artifacts,ARTIFACTS);self.assertTrue(profiles.source_profile(ALGORITHM))
        self.assertEqual(profiles.primary_for(ALGORITHM),PRIMARY)

    def test_unknown_pair_and_wrong_phone_fail_instead_of_aliasing_e5(self):
        for args in ({'primary':profiles.FAST_GLOBAL_SHA},{'primary':profiles.NANO_SHA},
                     {'refiner':'0'*64},{'phone_sha':REFINER}):
            with self.subTest(args=args):
                with self.assertRaises(ValueError):self.detector(**args)
        with self.assertRaises(ValueError):fov_person.RealtimePersonDetector(fake.Fake(profiles.NANO_SHA,[]),fake.NeverPhone(profiles.PHONE_SHA),refiner=SimpleNamespace(sha256=REFINER))

    def test_artifacts_report_actual_model_tuple_even_if_algorithm_label_is_corrupted(self):
        d=self.detector();d.algorithm=profiles.RECT_ALGORITHM
        self.assertEqual(d.model_artifacts,ARTIFACTS)
        with patch.object(wiring.server,'REALTIME_FRAMES',SimpleNamespace(people=d)):
            self.assertFalse(wiring.server.realtime_capabilities()['realtimeFramesReady'])

    def test_legacy_rect832_nano_e5_defaults_and_model_roles_unchanged(self):
        for primary,algorithm,rect in ((PRIMARY,profiles.RECT_ALGORITHM,True),(profiles.FAST_GLOBAL_SHA,profiles.FAST_ALGORITHM,False)):
            d=self.detector(primary=primary,refiner=profiles.REFINER_SHA)
            self.assertEqual(d.algorithm,algorithm);self.assertEqual(d.model_artifacts,profiles.artifacts_for(algorithm))
            self.assertEqual(d.rect_policy_opt_in,rect);self.assertEqual(d.uses_narrow_tta,rect);self.assertEqual(d.body_score_fusion,not rect)
        n=fov_person.RealtimePersonDetector(fake.Fake(profiles.NANO_SHA,[]),fake.NeverPhone(profiles.PHONE_SHA),refiner=SimpleNamespace(sha256=profiles.REFINER_SHA))
        self.assertEqual(n.algorithm,profiles.OLD_FOV_ALGORITHM);self.assertEqual(n.model_artifacts,profiles.artifacts_for(n.algorithm))

    def test_explicit_refiner_loader_preserves_nospin_and_global_pair_validation(self):
        r=fake.ROI([]);r.sha256=REFINER
        with patch.object(speed,'PersonDetector',return_value=r) as load:
            d=speed.RealtimePersonDetector(fake.Fake(PRIMARY,[]),fake.NeverPhone(profiles.PHONE_SHA),refiner_path='trusted-local-416')
        load.assert_called_once_with('trusted-local-416',allow_spinning=False);self.assertEqual(d.algorithm,ALGORITHM)

    def test_factory_and_caps_match_pair_and_source_hd_without_changing_default(self):
        primary=fake.Fake(PRIMARY,[]);refiner=fake.ROI([]);refiner.sha256=REFINER;fallback=fake.NeverPhone(profiles.PHONE_SHA)
        with patch.dict(wiring.server.CONFIG,{'realtime_person_model':'trusted-rect','realtime_refiner_model':'trusted-new416'},clear=True),patch.object(wiring.server,'PersonDetector',side_effect=[primary,refiner]) as load:
            d=wiring.server.configured_realtime_person_detector(fallback)
        self.assertEqual(load.call_args_list,[unittest.mock.call('trusted-rect',allow_spinning=False),unittest.mock.call('trusted-new416',allow_spinning=False)])
        with patch.object(wiring.server,'REALTIME_FRAMES',SimpleNamespace(people=d)):
            caps=wiring.server.realtime_capabilities();self.assertTrue(caps['realtimeFramesReady']);self.assertEqual(caps['realtimeFramesMaxLongEdge'],1920);self.assertEqual(caps['realtimeFramesModelArtifacts'],ARTIFACTS)
            for bad in (dict(ARTIFACTS,refiner=profiles.REFINER_SHA),dict(ARTIFACTS,phone=PRIMARY),dict(ARTIFACTS,extra='0'*64)):
                with patch.object(type(d),'model_artifacts',property(lambda _:bad)):
                    self.assertFalse(wiring.server.realtime_capabilities()['realtimeFramesReady'])
        with patch.dict(wiring.server.CONFIG,{},clear=True),patch.object(wiring.server,'PersonDetector') as load:
            self.assertIs(wiring.server.configured_realtime_person_detector(fallback),fallback);load.assert_not_called()

    def test_two_current_roi_budget_numeric_thresholds_seed_and_phone_are_not_relaxed(self):
        person=fake.row(score=.59);primary=fake.Fake(PRIMARY,[person]);refiner=fake.ROI([]);refiner.sha256=REFINER
        d=speed.RealtimePersonDetector(primary,fake.NeverPhone(profiles.PHONE_SHA),refiner=refiner)
        source=fake.encoded(1920,1080);out=d.track_objects(np.zeros((720,1280,3),np.uint8),[],0,source_image=source)
        self.assertEqual(out['hybridDiagnostics']['modelCalls'],{'globalRect':1,'roi416':2,'phoneSBody':0})
        self.assertEqual(len(refiner.calls),2);self.assertEqual(out['phones'],[])
        self.assertTrue(all(row['seedEligible'] is False for row in out['trackCandidates']))
        self.assertTrue(all(row['score']<=.59 for row in out['trackCandidates']))

class HardPositivePixels(pixels.PixelLifecycle):
    async def asyncSetUp(self):
        p=patch.multiple(pixels,ALGORITHM=ALGORITHM,MODEL_ARTIFACTS=ARTIFACTS,NANO_SHA=PRIMARY);p.start();self.addCleanup(p.stop)
        await super().asyncSetUp();self.det.algorithm=ALGORITHM;self.det.sha256=PRIMARY;self.det.model_artifacts=dict(ARTIFACTS)
        self.det.rect_policy_opt_in=True;self.det.body_score_fusion=False

    async def test_geometry_body_explicit_new_algorithm_primary_keeps_face_and_numeric_gates(self):
        await self.send();state=self.s.states[self.grant['session']]
        self.assertTrue(state['body'].args.mot20);self.assertFalse(state['face'].args.mot20)
        for tracker in (state['body'],state['face']):
            self.assertEqual(tracker.args.track_thresh,.5);self.assertEqual(tracker.args.match_thresh,.8)
        self.assertEqual(state['body'].args.weak_match_thresh,.7);self.assertEqual(state['body'].det_thresh,.6)

class HardPositivePhoneBudget(budgets.SourceBudgetTests):
    interval_seconds = 2
    def setUp(self):
        p=patch.object(budgets,'FOV_ALGORITHM',ALGORITHM);p.start();self.addCleanup(p.stop);super().setUp()

class HardPositivePhoneLifecycle(asyncphone.AsyncLifecycle):
    # Explicit HP07 policy changed to original-PTS async review. Legacy sync tests remain
    # in test_phone_roi_realtime; never retain its synchronous assertion under this profile.
    pass

class PublicCaps(unittest.IsolatedAsyncioTestCase):
    setUp=public.Contract.setUp;make=public.Contract.make;grant=public.Contract.grant;result=public.Contract.result;asyncTearDown=public.Contract.asyncTearDown
    async def test_public_projection_preserves_new_exact_artifacts_and_rejects_e5_alias(self):
        self.service.capabilities=lambda:{'realtimeFramesReady':True,'realtimeFramesAlgorithm':ALGORITHM,'realtimeFramesModelSha256':PRIMARY,'realtimeFramesModelArtifacts':dict(ARTIFACTS),'secret':'never-export'}
        result=self.result(await self.service.handle(self.grant('Capabilities')))
        self.assertTrue(result['realtimeFramesReady']);self.assertEqual(result['realtimeFramesModelArtifacts'],ARTIFACTS);self.assertNotIn('secret',result)
        self.service.capabilities=lambda:{'realtimeFramesReady':True,'realtimeFramesAlgorithm':ALGORITHM,'realtimeFramesModelArtifacts':profiles.artifacts_for(profiles.RECT_ALGORITHM)}
        result=self.result(await self.service.handle(self.grant('Capabilities')));self.assertFalse(result['realtimeFramesReady']);self.assertNotIn('realtimeFramesModelArtifacts',result)

if __name__=='__main__':unittest.main()
