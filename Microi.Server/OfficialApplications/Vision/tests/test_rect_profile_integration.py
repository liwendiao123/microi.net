"""Fixed rectangle resource through actual source-HD/public/phone contracts; no real NN."""
import pathlib,sys,unittest
from types import SimpleNamespace
from unittest.mock import patch
import numpy as np
EDGE=pathlib.Path(__file__).resolve().parents[1]/'edge';sys.path.insert(0,str(EDGE))
import realtime_profiles as profiles
import speed_person
import test_fov_registration as registration
import test_fov_wiring as wiring
import test_fov_realtime as pixel_fixture
import test_low_frequency_phone_roi as budget_fixture
import test_phone_roi_realtime as phone_fixture
import test_public_trial as public_fixture
import test_speed_person as speed_fixture
from person_locations import PersonDetector
from face_locations import FaceLocationError

RECT=profiles.RECT_ALGORITHM
PRIMARY=profiles.RECT_GLOBAL_SHA
ARTIFACTS=profiles.artifacts_for(RECT)

class Registry(unittest.TestCase):
    def test_three_exact_roles_defensive_copy_and_old_profiles_stay_registered(self):
        self.assertEqual(ARTIFACTS,{'global':PRIMARY,'refiner':profiles.REFINER_SHA,'phone':profiles.PHONE_SHA})
        for algorithm in (RECT,profiles.FAST_ALGORITHM,profiles.OLD_FOV_ALGORITHM):
            original=profiles.artifacts_for(algorithm);copy=profiles.artifacts_for(algorithm);copy['global']='0'*64
            self.assertEqual(profiles.artifacts_for(algorithm),original)
            self.assertTrue(profiles.source_profile(algorithm))
        self.assertEqual(profiles.primary_for(RECT),PRIMARY)
        for invalid in (RECT+'x','unknown',None,{},True):
            self.assertIsNone(profiles.artifacts_for(invalid));self.assertFalse(profiles.source_profile(invalid))

    def test_trusted_factory_uses_canonical_loader_twice_reuses_unchanged_s(self):
        fallback=SimpleNamespace(sha256=profiles.PHONE_SHA)
        primary=SimpleNamespace(sha256=PRIMARY);refiner=SimpleNamespace(sha256=profiles.REFINER_SHA)
        with patch.dict(wiring.server.CONFIG,{'realtime_person_model':'trusted-rect','realtime_refiner_model':'trusted416'},clear=True),patch.object(wiring.server,'PersonDetector',side_effect=[primary,refiner]) as load,patch.object(wiring.server,'FastPersonDetector',return_value='rect') as fast,patch.object(wiring.server,'FovPersonDetector') as old:
            self.assertEqual(wiring.server.configured_realtime_person_detector(fallback),'rect')
            self.assertEqual(load.call_args_list,[unittest.mock.call('trusted-rect',allow_spinning=False),unittest.mock.call('trusted416',allow_spinning=False)])
            fast.assert_called_once_with(primary,fallback,refiner=refiner,spatial_baseline='yolox');old.assert_not_called()

    def test_caps_require_rectangle_sha_algorithm_and_exact_three_roles_together(self):
        model=SimpleNamespace(algorithm=RECT,sha256=PRIMARY,model_artifacts=ARTIFACTS)
        with patch.object(wiring.server,'REALTIME_FRAMES',SimpleNamespace(people=model)):
            cap=wiring.server.realtime_capabilities();self.assertTrue(cap['realtimeFramesReady']);self.assertEqual(cap['realtimeFramesModelArtifacts'],ARTIFACTS)
            for invalid in (None,{},dict(ARTIFACTS,refiner=profiles.PHONE_SHA),dict(ARTIFACTS,phone=PRIMARY),dict(ARTIFACTS,extra='0'*64),profiles.artifacts_for(profiles.FAST_ALGORITHM),profiles.artifacts_for(profiles.OLD_FOV_ALGORITHM)):
                model.model_artifacts=invalid;cap=wiring.server.realtime_capabilities();self.assertFalse(cap['realtimeFramesReady']);self.assertNotIn('realtimeFramesModelArtifacts',cap)
            model.model_artifacts=ARTIFACTS
            for name in ('unknown',profiles.FAST_ALGORITHM,profiles.OLD_FOV_ALGORITHM):
                model.algorithm=name;self.assertFalse(wiring.server.realtime_capabilities()['realtimeFramesReady'])
            model.algorithm=RECT;model.sha256=profiles.FAST_GLOBAL_SHA
            self.assertFalse(wiring.server.realtime_capabilities()['realtimeFramesReady'])

class Registration(unittest.TestCase):
    def load(self,**changes):
        args={'shape':[1,14280,85],'input_shape':[1,3,640,1088],'digest':PRIMARY};args.update(changes)
        path,n,h,s=registration.Registration.stub(self,**args)
        with h,s,patch('person_locations.ort.InferenceSession',return_value=n):det=PersonDetector(path,allow_spinning=False)
        return det,n

    def test_fixed_registered_shape_and_full80_fp32_no_phone_evidence(self):
        d,n=self.load();self.assertEqual(d.spec['inputShape'],[1,3,640,1088]);self.assertEqual(d.input_shape,(1,3,640,1088))
        self.assertEqual(d.spec['rawShape'],[1,14280,85]);self.assertEqual(d.spec['bytes'],20258871)
        self.assertFalse(d.spec['phoneEvidenceEligible']);self.assertFalse(d.spec['accuracyValidated']);n.run.assert_not_called()
        with self.assertRaises(TypeError):PersonDetector('unused',input_shape=[1,3,640,1088])

    def test_input_transpose_square_raw_class_precision_and_size_negatives(self):
        for kw in ({'input_shape':[1,3,1088,640]},{'input_shape':[1,3,832,832]},{'shape':[1,14196,85]},
                   {'shape':[1,14280,6]},{'input_type':'tensor(float16)'},{'output_type':'tensor(float16)'},{'size':20258870}):
            with self.subTest(kw=kw):
                with self.assertRaises(ValueError):self.load(**kw)

    def test_runtime_bgr_top_left_padding_and_all_rectangular_heads_decode(self):
        d,n=self.load();out=np.zeros((1,14280,85),np.float32);n.run.return_value=[out]
        image=np.empty((1080,1920,3),np.uint8);image[:]=[7,33,129]
        self.assertEqual(d.objects(image),{'people':[],'phones':[]})
        tensor=n.run.call_args.args[1]['images'];self.assertEqual(tensor.shape,(1,3,640,1088));self.assertEqual(tensor.dtype,np.float32)
        np.testing.assert_array_equal(tensor[0,:,611,1087],[7,33,129]);np.testing.assert_array_equal(tensor[0,:,612,1087],[114,114,114])
        for index,score,bw,bh,stride in [(10*136+100,.8,16,32,8),(10880+20*68+30,.4,64,96,16),(13600+10*34+20,.9,128,128,32)]:
            out[0,index,:4]=[0,0,np.log(bw/stride),np.log(bh/stride)];out[0,index,4]=score;out[0,index,5]=1
        # Other-class win remains excluded even with a strong person score.
        out[0,1,4]=.99;out[0,1,5]=.8;out[0,1,5+79]=.95
        # Tiny weight is not a source of phone evidence.
        out[0,2,4]=1;out[0,2,5+67]=.95
        result=d.objects(np.zeros((640,1088,3),np.uint8),track_candidates=True)
        self.assertEqual(len(result['people']),2);self.assertEqual(len(result['trackCandidates']),3);self.assertEqual(result['phones'],[])
        expected=[(.9,[576/1088,256/640,128/1088,128/640]),(.8,[792/1088,64/640,16/1088,32/640])]
        for row,(score,box) in zip(result['people'],expected):
            self.assertAlmostEqual(row['score'],score,places=6);np.testing.assert_allclose(list(row['box'].values()),box,atol=1e-7)
        for raw in (np.zeros((1,14196,85),np.float32),np.zeros((1,14280,85),np.float64),np.full((1,14280,85),np.nan,np.float32)):
            n.run.return_value=[raw]
            with self.assertRaises(FaceLocationError):d.objects(image)

class BodyPolicy(unittest.TestCase):
    def test_new_identity_is_only_global_resource_and_truthful_labels(self):
        person=speed_fixture.row(score=.83)
        primary=speed_fixture.Fake(PRIMARY,[person]);refiner=speed_fixture.ROI([]);phone=speed_fixture.NeverPhone(profiles.PHONE_SHA)
        d=speed_person.RealtimePersonDetector(primary,phone,refiner=refiner)
        self.assertEqual(d.algorithm,RECT);self.assertEqual(d.model_artifacts,ARTIFACTS)
        self.assertTrue(d.rect_policy_opt_in);self.assertTrue(d.uses_narrow_tta);self.assertFalse(d.body_score_fusion)
        legacy=speed_person.RealtimePersonDetector(speed_fixture.Fake(profiles.FAST_GLOBAL_SHA,[]),phone,refiner=refiner)
        self.assertFalse(legacy.rect_policy_opt_in);self.assertFalse(legacy.uses_narrow_tta);self.assertTrue(legacy.body_score_fusion)
        self.assertEqual(legacy.algorithm,profiles.FAST_ALGORITHM)
        source=speed_fixture.encoded(1920,1080);out=d.track_objects(np.zeros((720,1280,3),np.uint8),[],0,source_image=source)
        self.assertEqual(primary.calls,[(1080,1920,3)]);self.assertEqual(out['hybridDiagnostics']['modelCalls'],{'globalRect':1,'roi416':2,'phoneSBody':0})
        self.assertEqual(out['trackCandidates'],[{**person,'seedEligible':True}]);self.assertIn('globalRectRows',out['hybridDiagnostics'])
        self.assertNotIn('global832Rows',out['hybridDiagnostics']);self.assertFalse(out['hybridDiagnostics']['bodyImageUsedForInference'])

class RectPixelLifecycle(pixel_fixture.PixelLifecycle):
    async def asyncSetUp(self):
        p=patch.multiple(pixel_fixture,ALGORITHM=RECT,MODEL_ARTIFACTS=ARTIFACTS,NANO_SHA=PRIMARY);p.start();self.addCleanup(p.stop)
        await super().asyncSetUp();self.det.algorithm=RECT;self.det.sha256=PRIMARY;self.det.model_artifacts=dict(ARTIFACTS)

class RectSourceBudget(budget_fixture.SourceBudgetTests):
    def setUp(self):
        p=patch.object(budget_fixture,'FOV_ALGORITHM',RECT);p.start();self.addCleanup(p.stop);super().setUp()

class RectPhoneLifecycle(phone_fixture.Lifecycle):
    async def asyncSetUp(self):
        p=patch.multiple(phone_fixture,ALGORITHM=RECT,MODEL_ARTIFACTS=ARTIFACTS,NANO_SHA=PRIMARY);p.start();self.addCleanup(p.stop)
        await super().asyncSetUp();self.det.algorithm=RECT;self.det.sha256=PRIMARY;self.det.model_artifacts=dict(ARTIFACTS)

class PublicCaps(unittest.IsolatedAsyncioTestCase):
    setUp=public_fixture.Contract.setUp
    make=public_fixture.Contract.make
    grant=public_fixture.Contract.grant
    result=public_fixture.Contract.result
    asyncTearDown=public_fixture.Contract.asyncTearDown
    async def test_signed_capability_projection_preserves_rect_roles_without_secrets(self):
        self.service.capabilities=lambda:{'realtimeFramesReady':True,'realtimeFramesAlgorithm':RECT,'realtimeFramesModelSha256':PRIMARY,'realtimeFramesModelArtifacts':dict(ARTIFACTS),'secret':'never-export'}
        result=self.result(await self.service.handle(self.grant('Capabilities')))
        self.assertTrue(result['realtimeFramesReady']);self.assertEqual(result['realtimeFramesModelArtifacts'],ARTIFACTS);self.assertNotIn('secret',result)
        for invalid in (None,{},dict(ARTIFACTS,extra='private'),profiles.artifacts_for(profiles.FAST_ALGORITHM),dict(ARTIFACTS,phone=PRIMARY)):
            self.service.capabilities=lambda:{'realtimeFramesReady':True,'realtimeFramesAlgorithm':RECT,'realtimeFramesModelArtifacts':invalid}
            result=self.result(await self.service.handle(self.grant('Capabilities')))
            self.assertFalse(result['realtimeFramesReady']);self.assertNotIn('realtimeFramesModelArtifacts',result)

if __name__=='__main__':unittest.main()
