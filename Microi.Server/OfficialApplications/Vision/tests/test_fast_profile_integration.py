"""Isolated same runtime contracts under both exact profiles; fake NN/synthetic pixels only."""
import pathlib,sys,unittest,ast
from types import SimpleNamespace
from unittest.mock import Mock,patch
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
from person_locations import PersonDetector
from face_locations import FaceLocationError

FAST=profiles.FAST_ALGORITHM
ARTIFACTS=profiles.artifacts_for(FAST)
PRIMARY=profiles.primary_for(FAST)

class Registry(unittest.TestCase):
    def test_exact_names_roles_and_defensive_copy(self):
        self.assertEqual(ARTIFACTS,speed_person.MODEL_ARTIFACTS)
        self.assertEqual(PRIMARY,speed_person.GLOBAL832_SHA)
        one=profiles.artifacts_for(FAST);one['global']='0'*64
        self.assertEqual(profiles.artifacts_for(FAST)['global'],PRIMARY)
        self.assertEqual(set(profiles.artifacts_for(profiles.OLD_FOV_ALGORITHM)),{'global','refiner','discovery'})
        for name in (None,{},True,FAST+'x','unknown'):
            self.assertFalse(profiles.source_profile(name));self.assertIsNone(profiles.primary_for(name))
    def test_native_factory_reuses_s_and_loads_only_primary_and_refiner(self):
        fallback=SimpleNamespace(sha256=profiles.PHONE_SHA)
        primary=SimpleNamespace(sha256=PRIMARY);refiner=SimpleNamespace(sha256=profiles.REFINER_SHA)
        with patch.dict(wiring.server.CONFIG,{'realtime_person_model':'trusted832','realtime_refiner_model':'trusted416'},clear=True),patch.object(wiring.server,'PersonDetector',side_effect=[primary,refiner]) as load,patch.object(wiring.server,'FastPersonDetector',return_value='fast') as fast,patch.object(wiring.server,'FovPersonDetector') as old:
            self.assertEqual(wiring.server.configured_realtime_person_detector(fallback),'fast')
            fast.assert_called_once_with(primary,fallback,refiner=refiner,spatial_baseline='yolox');old.assert_not_called()
            self.assertEqual(load.call_args_list,[unittest.mock.call('trusted832',allow_spinning=False),unittest.mock.call('trusted416',allow_spinning=False)])
    def test_server_caps_require_all_three_artifacts_and_correct_primary(self):
        for algorithm in (FAST,profiles.OLD_FOV_ALGORITHM):
            model=SimpleNamespace(algorithm=algorithm,sha256=profiles.primary_for(algorithm),model_artifacts=profiles.artifacts_for(algorithm))
            with patch.object(wiring.server,'REALTIME_FRAMES',SimpleNamespace(people=model)):
                cap=wiring.server.realtime_capabilities();self.assertTrue(cap['realtimeFramesReady']);self.assertEqual(cap['realtimeFramesModelArtifacts'],profiles.artifacts_for(algorithm))
                for invalid in (None,{'global':profiles.PHONE_SHA},dict(model.model_artifacts,unknown='0'*64),dict(model.model_artifacts,refiner='0'*64)):
                    model.model_artifacts=invalid;cap=wiring.server.realtime_capabilities();self.assertFalse(cap['realtimeFramesReady']);self.assertNotIn('realtimeFramesModelArtifacts',cap)
                model.model_artifacts=profiles.artifacts_for(algorithm);model.sha256=profiles.PHONE_SHA
                self.assertFalse(wiring.server.realtime_capabilities()['realtimeFramesReady'])
    def test_production_closure_has_no_temporary_imports_and_two_new_modules_are_copied(self):
        required={'speed_person.py','realtime_profiles.py'}
        for name in required:
            tree=ast.parse((EDGE/name).read_text(encoding='utf8'))
            imports=[n.module for n in ast.walk(tree) if isinstance(n,ast.ImportFrom)]+[x.name for n in ast.walk(tree) if isinstance(n,ast.Import) for x in n.names]
            self.assertFalse(any(x and ('speed832' in x or 'hybrid_' in x) for x in imports))
        for name in ('Dockerfile','Dockerfile.cuda'):
            items={x for line in (EDGE/name).read_text(encoding='utf8').splitlines() if line.startswith('COPY ') and line.endswith(' /app/') for x in line.split()[1:-1]}
            self.assertTrue(required.issubset(items))
        bundle=EDGE.parents[3]/'Microi.Server/tools/vision-deployment/build_bundle.py'
        strings={n.value for n in ast.walk(ast.parse(bundle.read_text(encoding='utf8'))) if isinstance(n,ast.Constant) and isinstance(n.value,str)}
        self.assertTrue(required.issubset(strings))
    def test_fast_global_sha_cannot_claim_ready_under_unknown_algorithm(self):
        model=SimpleNamespace(algorithm='unknown',sha256=PRIMARY,model_artifacts=dict(ARTIFACTS))
        with patch.object(wiring.server,'REALTIME_FRAMES',SimpleNamespace(people=model)):
            cap=wiring.server.realtime_capabilities();self.assertFalse(cap['realtimeFramesReady']);self.assertNotIn('realtimeFramesModelArtifacts',cap)
            del model.algorithm
            self.assertFalse(wiring.server.realtime_capabilities()['realtimeFramesReady'])

class Registration(unittest.TestCase):
    def load(self,**changes):
        args={'shape':[1,14196,85],'input_shape':[1,3,832,832],'digest':PRIMARY};args.update(changes)
        path,n,h,s=registration.Registration.stub(self,**args)
        with h,s,patch('person_locations.ort.InferenceSession',return_value=n):det=PersonDetector(path,allow_spinning=False)
        return det,n
    def test_fixed_832_size_fp32_full80_no_phone_evidence(self):
        d,n=self.load();self.assertEqual(d.spec['bytes'],20258871);self.assertEqual(d.spec['size'],832);self.assertFalse(d.spec['phoneEvidenceEligible']);self.assertFalse(d.spec['accuracyValidated']);n.run.assert_not_called()
    def test_invalid_shape_dtype_and_size_are_rejected(self):
        for kw in ({'shape':[1,3549,85]},{'shape':[1,14196,6]},{'input_shape':[1,3,416,416]},{'input_type':'tensor(float16)'},{'output_type':'tensor(float16)'},{'size':20258870}):
            with self.subTest(kw=kw):
                with self.assertRaises(ValueError):self.load(**kw)
    def test_actual_832_preprocess_grid_full80_competition_and_phone67_disabled(self):
        d,n=self.load();out=np.zeros((1,14196,85),np.float32)
        for index,label,score in ((1,67,.95),(100,0,.8),(101,0,.8)):
            out[0,index,:4]=[.5,.5,np.log(16/8),np.log(64/8)];out[0,index,4]=1;out[0,index,label+5]=score
        out[0,101,5+79]=.99;n.run.return_value=[out]
        result=d.objects(np.zeros((416,416,3),np.uint8),track_candidates=True)
        self.assertEqual(result['phones'],[]);self.assertEqual(len(result['people']),1);self.assertEqual(len(result['trackCandidates']),1)
        tensor=n.run.call_args.args[1]['images'];self.assertEqual(tensor.shape,(1,3,832,832));self.assertEqual(tensor.dtype,np.float32)
        for invalid in (np.zeros((1,3549,85),np.float32),np.zeros((1,14196,85),np.float16),np.full((1,14196,85),np.nan,np.float32)):
            n.run.return_value=[invalid]
            with self.assertRaises(FaceLocationError):d.objects(np.zeros((16,16,3),np.uint8))

class FastPixelLifecycle(pixel_fixture.PixelLifecycle):
    async def asyncSetUp(self):
        p=patch.multiple(pixel_fixture,ALGORITHM=FAST,MODEL_ARTIFACTS=ARTIFACTS,NANO_SHA=PRIMARY);p.start();self.addCleanup(p.stop)
        await super().asyncSetUp();self.det.algorithm=FAST;self.det.sha256=PRIMARY;self.det.model_artifacts=dict(ARTIFACTS)

class FastSourceBudget(budget_fixture.SourceBudgetTests):
    def setUp(self):
        p=patch.object(budget_fixture,'FOV_ALGORITHM',FAST);p.start();self.addCleanup(p.stop);super().setUp()

class FastPhoneLifecycle(phone_fixture.Lifecycle):
    async def asyncSetUp(self):
        p=patch.multiple(phone_fixture,ALGORITHM=FAST,MODEL_ARTIFACTS=ARTIFACTS,NANO_SHA=PRIMARY);p.start();self.addCleanup(p.stop)
        await super().asyncSetUp();self.det.algorithm=FAST;self.det.sha256=PRIMARY;self.det.model_artifacts=dict(ARTIFACTS)

class PublicCaps(unittest.IsolatedAsyncioTestCase):
    setUp=public_fixture.Contract.setUp
    make=public_fixture.Contract.make
    grant=public_fixture.Contract.grant
    result=public_fixture.Contract.result
    asyncTearDown=public_fixture.Contract.asyncTearDown
    async def test_actual_signed_capabilities_keep_fast_roles_without_private_values(self):
        self.service.capabilities=lambda:{'realtimeFramesReady':True,'realtimeFramesAlgorithm':FAST,'realtimeFramesModelSha256':PRIMARY,'realtimeFramesModelArtifacts':dict(ARTIFACTS),'secret':'never-export'}
        result=self.result(await self.service.handle(self.grant('Capabilities')))
        self.assertTrue(result['realtimeFramesReady']);self.assertEqual(result['realtimeFramesModelArtifacts'],ARTIFACTS);self.assertNotIn('secret',result)
    async def test_missing_extra_and_old_role_names_fail_closed(self):
        for invalid in (None,{'global':PRIMARY},{**ARTIFACTS,'secret':'private'},{**ARTIFACTS,'phone':'0'*64},profiles.artifacts_for(profiles.OLD_FOV_ALGORITHM)):
            self.service.capabilities=lambda:{'realtimeFramesReady':True,'realtimeFramesAlgorithm':FAST,'realtimeFramesModelArtifacts':invalid}
            result=self.result(await self.service.handle(self.grant('Capabilities')))
            self.assertFalse(result['realtimeFramesReady']);self.assertNotIn('realtimeFramesModelArtifacts',result)

if __name__=='__main__':unittest.main()
