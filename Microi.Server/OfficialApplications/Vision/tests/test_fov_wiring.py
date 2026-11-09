"""Trusted opt-in, capability and unchanged default contracts; no production config/key read."""
import ast,importlib.util,pathlib,sys,unittest
from types import SimpleNamespace
from unittest.mock import Mock,patch
EDGE=pathlib.Path(__file__).resolve().parents[1]/'edge';sys.path.insert(0,str(EDGE))
import launch
import fov_person as fov
spec=importlib.util.spec_from_file_location('fov_edge_wiring_test',EDGE/'server.py');server=importlib.util.module_from_spec(spec);spec.loader.exec_module(server)
class Wiring(unittest.TestCase):
    def test_shared_s_runtime_selects_nospin_only_for_explicit_fov(self):
        for configured in (False,True):
            with patch.dict(server.CONFIG,{'current_person_model':'trusted-s',**({'realtime_refiner_model':'trusted-fov'} if configured else {})},clear=True),patch.object(server,'PersonDetector',return_value='shared-s') as load:
                self.assertEqual(server.configured_current_person_detector(),'shared-s')
                if configured:load.assert_called_once_with('trusted-s',allow_spinning=False)
                else:load.assert_called_once_with('trusted-s')
    def test_nano_and_refiner_use_nospin_and_existing_s_is_reused(self):
        fallback=SimpleNamespace(sha256=fov.S_SHA);primary=SimpleNamespace(sha256=fov.NANO_SHA);refiner=SimpleNamespace(sha256=fov.FOV_SHA)
        with patch.dict(server.CONFIG,{'realtime_person_model':'trusted-nano','realtime_refiner_model':'trusted-fov'},clear=True),patch.object(server,'PersonDetector',side_effect=[primary,refiner]) as load,patch.object(server,'FovPersonDetector',return_value='fov'):
            self.assertEqual(server.configured_realtime_person_detector(fallback),'fov')
            self.assertEqual(load.call_args_list,[unittest.mock.call('trusted-nano',allow_spinning=False),unittest.mock.call('trusted-fov',allow_spinning=False)])
    def test_node_local_whitelist_is_symmetric_and_request_does_not_pick_model(self):
        config={'data':'data','model':'model.onnx','api':'https://api.example.invalid','tenant':'fixture','signing_key_file':'private/signing.key','realtime_refiner_model':'/models/fov-v1.onnx'}
        args=launch.arguments(config);self.assertEqual(args[args.index('--realtime-refiner-model')+1],'/models/fov-v1.onnx')
        with self.assertRaises(ValueError):launch.arguments({**config,'remote_refiner_url':'https://untrusted.invalid/model'})
        source=(EDGE/'server.py').read_text(encoding='utf-8')
        self.assertIn("parser.add_argument('--realtime-refiner-model')",source)
        self.assertIn("optional['realtime_refiner_model']=pathlib.Path(args.realtime_refiner_model).resolve()",source)
    def test_default_factory_preserves_old_profile_without_loading_fov(self):
        fallback=SimpleNamespace(sha256=fov.S_SHA)
        with patch.dict(server.CONFIG,{},clear=True),patch.object(server,'PersonDetector') as load,patch.object(server,'FovPersonDetector') as f:
            self.assertIs(server.configured_realtime_person_detector(fallback),fallback);load.assert_not_called();f.assert_not_called()
        primary=SimpleNamespace(sha256=fov.NANO_SHA)
        with patch.dict(server.CONFIG,{'realtime_person_model':'trusted-nano'},clear=True),patch.object(server,'PersonDetector',return_value=primary),patch.object(server,'RealtimePersonDetector',return_value='old') as old,patch.object(server,'FovPersonDetector') as f:
            self.assertEqual(server.configured_realtime_person_detector(fallback),'old');old.assert_called_once_with(primary,fallback,spatial_baseline='yolox');f.assert_not_called()
    def test_refiner_requires_explicit_nano_and_fixed_constructor(self):
        fallback=SimpleNamespace(sha256=fov.S_SHA)
        with patch.dict(server.CONFIG,{'realtime_refiner_model':'trusted-fov'},clear=True):
            with self.assertRaises(ValueError):server.configured_realtime_person_detector(fallback)
        primary,refiner=SimpleNamespace(sha256=fov.NANO_SHA),SimpleNamespace(sha256=fov.FOV_SHA)
        with patch.dict(server.CONFIG,{'realtime_person_model':'trusted-nano','realtime_refiner_model':'trusted-fov'},clear=True),patch.object(server,'PersonDetector',side_effect=[primary,refiner]),patch.object(server,'FovPersonDetector',return_value='new') as f:
            self.assertEqual(server.configured_realtime_person_detector(fallback),'new');f.assert_called_once_with(primary,fallback,refiner=refiner,spatial_baseline='yolox')
    def test_capabilities_add_exact_artifacts_only_to_new_profile(self):
        old=SimpleNamespace(algorithm='old',sha256=fov.NANO_SHA)
        with patch.object(server,'REALTIME_FRAMES',SimpleNamespace(people=old)):
            caps=server.realtime_capabilities();self.assertNotIn('realtimeFramesModelArtifacts',caps)
        new=SimpleNamespace(algorithm=fov.ALGORITHM,sha256=fov.NANO_SHA,model_artifacts=dict(fov.MODEL_ARTIFACTS))
        with patch.object(server,'REALTIME_FRAMES',SimpleNamespace(people=new)):
            caps=server.realtime_capabilities();self.assertTrue(caps['realtimeFramesReady'])
            self.assertEqual(caps['realtimeFramesModelArtifacts'],fov.MODEL_ARTIFACTS)
            caps['realtimeFramesModelArtifacts']['refiner']='0'*64
            self.assertEqual(new.model_artifacts,fov.MODEL_ARTIFACTS)
        new.model_artifacts={**fov.MODEL_ARTIFACTS,'refiner':'0'*64}
        with patch.object(server,'REALTIME_FRAMES',SimpleNamespace(people=new)):
            self.assertFalse(server.realtime_capabilities()['realtimeFramesReady'])
    def test_production_modules_have_no_experimental_path_import_or_v2_registration(self):
        for name in ['fov_person.py','motion_regions.py']:
            tree=ast.parse((EDGE/name).read_text(encoding='utf8'))
            modules=[n.module for n in ast.walk(tree) if isinstance(n,ast.ImportFrom)]+[n.names[0].name for n in ast.walk(tree) if isinstance(n,ast.Import)]
            self.assertFalse(any(x and any(bad in x for bad in ['hybrid_','motion_rois','current_rows','grid_schedule']) for x in modules))
        self.assertNotIn('70bc05ff0e51838b259cdb50a3d344ef24d272c5fd7ee53549429dcfe2fa01b7',server.PersonDetector.__init__.__globals__['PERSON_MODELS'])
