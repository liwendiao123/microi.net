"""固定模型默认选择回归；使用自有小字节夹具，不加载神经网络或下载模型。"""
import hashlib
import os
from pathlib import Path
import stat
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'edge'))
import builtin_models as builtins


class BuiltinModelTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='vision-builtin-model-tests-')
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.root = self.base / 'models'
        self.root.mkdir()
        self.data = {key: ('fixture-'+key).encode() for key in builtins.MODEL_SPECS}
        self.specs = {key: {**value, 'bytes': len(self.data[key]),
                'sha256': hashlib.sha256(self.data[key]).hexdigest()} for key, value in builtins.MODEL_SPECS.items()}
        for key, spec in self.specs.items():
            (self.root / spec['file']).write_bytes(self.data[key])
        self.addCleanup(patch.stopall)
        patch.object(builtins, 'MODEL_ROOT', self.root).start()
        patch.object(builtins, 'MODEL_SPECS', self.specs).start()

    def test_default_only_reads_fixed_model_names_and_does_not_search_siblings(self):
        actual = builtins.optional_models()
        self.assertEqual(actual, {key: self.root / self.specs[key]['file'] for key in ('current_person_model', 'file_frame_person_model')})
        for key, spec in self.specs.items():
            (self.root / spec['file']).unlink()
            (self.base / spec['file']).write_bytes(self.data[key])
        self.assertEqual(builtins.optional_models(), {'current_person_model': None, 'file_frame_person_model': None})

    def test_explicit_paths_and_explicit_empty_values_precede_bundled_files(self):
        external = self.base / 'external.onnx'
        with patch.object(builtins.hashlib, 'file_digest', side_effect=AssertionError('Explicit must not inspect bundled model')):
            self.assertEqual(builtins.optional_model_path('current_person_model', str(external)), external)
            self.assertIsNone(builtins.optional_model_path('current_person_model', ''))
            self.assertEqual(builtins.optional_model_path('file_frame_person_model', str(external), mode='disabled'), external)

    def test_disabled_does_not_touch_existing_or_corrupt_bundled_files(self):
        with patch.object(Path, 'lstat', side_effect=AssertionError('Disabled mode must not inspect model root')):
            self.assertEqual(builtins.optional_models(mode='disabled'), {'current_person_model': None, 'file_frame_person_model': None})

    def test_missing_root_preserves_generic_image_legacy_behavior(self):
        with patch.object(builtins, 'MODEL_ROOT', self.base / 'no-layer' / 'models'):
            self.assertEqual(builtins.optional_models(), {'current_person_model': None, 'file_frame_person_model': None})

    def test_missing_one_model_only_disables_that_model(self):
        (self.root / self.specs['file_frame_person_model']['file']).unlink()
        actual = builtins.optional_models()
        self.assertEqual(actual['current_person_model'], self.root / self.specs['current_person_model']['file'])
        self.assertIsNone(actual['file_frame_person_model'])

    def test_helmet_missing_corrupt_or_explicit_disabled_does_not_replace_people_models(self):
        file = self.root / self.specs['helmet_model']['file']
        self.assertEqual(builtins.optional_model_path('helmet_model'), file)
        file.unlink()
        self.assertIsNone(builtins.optional_model_path('helmet_model'))
        self.assertTrue(all(value is not None for value in builtins.optional_models().values()))
        file.write_bytes(b'wrong')
        with self.assertRaisesRegex(ValueError, 'SizeMismatch'): builtins.optional_model_path('helmet_model')
        self.assertIsNone(builtins.optional_model_path('helmet_model', ''))

    def test_bad_optional_helmet_config_only_disables_ppe(self):
        import server, uvicorn
        key = self.base / 'unit-key'; key.write_text('unit-fixture-only-never-deploy' * 3)
        (self.root / self.specs['helmet_model']['file']).write_bytes(b'bad')
        args = ['server', '--data', str(self.base / 'data'), '--model', str(self.base / 'legacy.onnx'),
                '--api', 'https://api.example.test', '--tenant', 'test', '--signing-key-file', str(key)]
        with patch.dict(server.CONFIG, {}, clear=True), patch.object(uvicorn, 'run'), patch.object(server.app, 'add_middleware'), patch.object(sys, 'argv', args):
            server.main()
            self.assertIsNone(server.CONFIG['helmet_model']); self.assertEqual(server.CONFIG['helmet_candidate_error'], 'HelmetModelRejected')
            self.assertTrue(server.CONFIG['current_person_model']); self.assertTrue(server.CONFIG['file_frame_person_model'])

    def test_wrong_size_is_rejected_before_hashing(self):
        file = self.root / self.specs['current_person_model']['file']
        file.write_bytes(b'x')
        with patch.object(builtins.hashlib, 'file_digest', side_effect=AssertionError('Wrong size must fail before reading')):
            with self.assertRaisesRegex(ValueError, 'SizeMismatch'):
                builtins.optional_model_path('current_person_model')

    def test_wrong_hash_is_rejected_without_falling_back_to_other_path(self):
        file = self.root / self.specs['file_frame_person_model']['file']
        file.write_bytes(b'x' * self.specs['file_frame_person_model']['bytes'])
        with self.assertRaisesRegex(ValueError, 'HashMismatch'):
            builtins.optional_model_path('file_frame_person_model')

    def test_non_regular_model_is_rejected(self):
        file = self.root / self.specs['current_person_model']['file']
        file.unlink(); file.mkdir()
        with self.assertRaisesRegex(ValueError, 'FileRejected'):
            builtins.optional_model_path('current_person_model')

    def test_symlink_file_is_rejected_without_opening(self):
        target = self.root / self.specs['current_person_model']['file']
        original = Path.lstat
        if os.name != 'nt':
            target.unlink(); target.symlink_to(self.root / self.specs['file_frame_person_model']['file'])
            with patch.object(builtins.os, 'open', side_effect=AssertionError('Link must not open')):
                with self.assertRaisesRegex(ValueError, 'FileRejected'):
                    builtins.optional_model_path('current_person_model')
        else:
            # Windows无symlink权限也要验证拒绝分支；Linux正式镜像运行相同用例会创建真实链接。
            def lstat(file):
                return SimpleNamespace(st_mode=stat.S_IFLNK) if file == target else original(file)
            with patch.object(Path, 'lstat', lstat), patch.object(builtins.os, 'open', side_effect=AssertionError('Link must not open')):
                with self.assertRaisesRegex(ValueError, 'FileRejected'):
                    builtins.optional_model_path('current_person_model')

    def test_symlink_root_is_rejected_without_opening_models(self):
        original = Path.lstat
        if os.name != 'nt':
            alias = self.base / 'alias'; alias.symlink_to(self.root, target_is_directory=True)
            with patch.object(builtins, 'MODEL_ROOT', alias):
                with self.assertRaisesRegex(ValueError, 'DirectoryRejected'):
                    builtins.optional_models()
        else:
            def lstat(file):
                return SimpleNamespace(st_mode=stat.S_IFLNK) if file == self.root else original(file)
            with patch.object(Path, 'lstat', lstat):
                with self.assertRaisesRegex(ValueError, 'DirectoryRejected'):
                    builtins.optional_models()

    def test_model_changed_while_hashing_is_rejected(self):
        file = self.root / self.specs['current_person_model']['file']
        def change(_source, _algorithm):
            file.write_bytes(self.data['current_person_model'] + b'x')
            return SimpleNamespace(hexdigest=lambda: self.specs['current_person_model']['sha256'])
        with patch.object(builtins.hashlib, 'file_digest', change):
            with self.assertRaisesRegex(ValueError, 'ChangedDuringValidation'):
                builtins.optional_model_path('current_person_model')

    def test_unknown_mode_kind_or_explicit_type_is_rejected(self):
        for key, explicit, mode in [('other', None, 'auto'), ('current_person_model', None, 'enabled'),
                ('current_person_model', True, 'auto')]:
            with self.assertRaises(ValueError):
                builtins.optional_model_path(key, explicit, mode=mode)

    def test_launch_legacy_args_unchanged_and_disabled_is_explicit(self):
        import launch
        config = {'data': '/data', 'model': '/models/rfdetr_large.onnx', 'api': 'https://api.example.test',
                  'tenant': 'test', 'signing_key_file': '/run/secrets/signing.key'}
        expected = ['--data', '/data', '--model', '/models/rfdetr_large.onnx', '--api', 'https://api.example.test',
                    '--tenant', 'test', '--signing-key-file', '/run/secrets/signing.key']
        self.assertEqual(launch.arguments(config), expected)
        self.assertEqual(launch.arguments({**config, 'bundled_models': 'disabled'}), expected + ['--bundled-models', 'disabled'])
        for mode in (True, None, 'download', 'validated'):
            with self.assertRaises(ValueError): launch.arguments({**config, 'bundled_models': mode})
        # null沿用旧入口省略语义；可靠关闭必须用disabled，而不是把省略说成关闭。
        self.assertEqual(launch.arguments({**config, 'current_person_model': None}), expected)

    def test_server_cli_default_and_disabled_select_models_without_loading(self):
        import server, uvicorn
        key = self.base / 'fixture-signing-key'; key.write_text('unit-fixture-key-only-never-deploy' * 2)
        args = ['server', '--data', str(self.base / 'data'), '--model', str(self.base / 'legacy.onnx'),
                '--api', 'https://api.example.test', '--tenant', 'test', '--signing-key-file', str(key)]
        with patch.dict(server.CONFIG, {}, clear=True), patch.object(uvicorn, 'run') as run, \
                patch.object(server.app, 'add_middleware'), patch.object(sys, 'argv', args):
            server.main()
            self.assertEqual(server.CONFIG['current_person_model'], self.root / self.specs['current_person_model']['file'])
            self.assertEqual(server.CONFIG['file_frame_person_model'], self.root / self.specs['file_frame_person_model']['file'])
            run.assert_called_once()
        with patch.dict(server.CONFIG, {}, clear=True), patch.object(uvicorn, 'run'), \
                patch.object(server.app, 'add_middleware'), patch.object(sys, 'argv', args + ['--bundled-models', 'disabled']):
            server.main()
            self.assertIsNone(server.CONFIG['current_person_model']); self.assertIsNone(server.CONFIG['file_frame_person_model'])


class FixedMetadataTests(unittest.TestCase):
    def test_two_production_model_bytes_and_hashes_are_fixed(self):
        self.assertEqual(builtins.MODEL_ROOT.as_posix(), '/opt/microi-vision/models')
        self.assertEqual(set(builtins.MODEL_SPECS), {'current_person_model', 'file_frame_person_model', 'helmet_model'})
        self.assertEqual(builtins.MODEL_SPECS['current_person_model']['bytes'], 35858002)
        self.assertEqual(builtins.MODEL_SPECS['current_person_model']['sha256'], 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063')
        self.assertEqual(builtins.MODEL_SPECS['file_frame_person_model']['bytes'], 35897058)
        self.assertEqual(builtins.MODEL_SPECS['file_frame_person_model']['sha256'], 'b043286f955262e16f5a7dbf09f35511bf0cecc9591285ee71cfa1d71a956110')
        self.assertEqual(builtins.MODEL_SPECS['helmet_model']['bytes'], 65303296)
        self.assertEqual(builtins.MODEL_SPECS['helmet_model']['sha256'], 'ff2a83c668d520ca0fbd4d7cb420cfdfaf42f8fc8e6e4a33efd0146754f5d4f6')


if __name__ == '__main__':
    unittest.main()
