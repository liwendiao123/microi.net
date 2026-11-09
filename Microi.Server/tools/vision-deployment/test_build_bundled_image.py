"""模型层构建边界回归；自有小字节夹具，不加载/下载任何真实模型。"""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import build_bundled_image as build


class BundledImageContextTests(unittest.TestCase):
    def test_actual_canonical_runtime_copy_covers_all_python_and_vendor_dependencies(self):
        # 使用真正发行Dockerfile，不能让简化夹具的一行COPY掩盖发行闭包已漂移。
        files=build.runtime_files(build.EDGE)
        self.assertEqual({name for name in files if '/' not in name and name.endswith('.py')},
                         {file.name for file in build.EDGE.glob('*.py')})
        self.assertIn('realtime_frames.py',files);self.assertIn('visible_faces.py',files)
        # Async HP07 uses existing modules: shared-S admission and worker lifecycle must ship.
        self.assertIn('current_phone_roi.py',files);self.assertIn('low_frequency_phone_roi.py',files)
        self.assertIn('person_locations.py',files)
        self.assertIn('fov_person.py',files);self.assertIn('motion_regions.py',files)
        self.assertIn('behavior_provider.py',files);self.assertIn('vendor/bytetrack/LICENSE',files)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='vision-model-layer-tests-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.edge = self.root / 'edge'; self.edge.mkdir()
        self.supplied = {}
        self.models = []
        specs = {}
        for number, key in enumerate(('current_person_model', 'file_frame_person_model')):
            data = ('fake-public-model-' + str(number)).encode()
            profile, name = 'registered-profile-' + str(number), 'fixed-model-' + str(number) + '.onnx'
            file = self.root / name; file.write_bytes(data)
            digest = hashlib.sha256(data).hexdigest()
            model = {'profile': profile, 'configKey': key, 'file': name, 'bytes': len(data),
                     'sha256': digest, 'license': 'Apache-2.0', 'accuracyValidated': False}
            self.models.append(model); self.supplied[profile] = file
            specs[key] = {field: model[field] for field in ('file', 'bytes', 'sha256')}
        self.lock = {'schemaVersion': 1, 'modelDirectory': '/opt/microi-vision/models',
                     'activeProfiles': [model['profile'] for model in self.models], 'models': self.models}
        self.write_lock()
        (self.edge / 'builtin_models.py').write_text('MODEL_SPECS = ' + repr(specs) + '\n', 'utf-8')
        (self.edge / 'server.py').write_text('# runtime fixture\n', 'utf-8')
        (self.edge / 'requirements.txt').write_text('# unchanged dependencies\n', 'utf-8')
        (self.edge / 'Dockerfile').write_text('COPY server.py builtin_models.py /app/\n', 'utf-8')
        (self.edge / 'Dockerfile.bundled').write_text('ARG CPU_IMAGE\nFROM ${CPU_IMAGE}\nCOPY runtime/ /app/\nUSER 0:0\nRUN mkdir -p /opt/microi-vision/models && chmod 0555 /opt/microi-vision/models\nUSER 10001:10001\nCOPY --chown=0:0 --chmod=0444 models/*.onnx models/NOTICE.txt /opt/microi-vision/models/\n', 'utf-8')
        (self.edge / 'BUNDLED-MODEL-NOTICE.txt').write_text('Apache License\nCopyright 2021 Megvii, Base Detection\n' + '\n'.join(model['sha256'] for model in self.models), 'utf-8')

    def write_lock(self):
        (self.edge / 'bundled-models.lock.json').write_text(json.dumps(self.lock), 'utf-8')

    def test_context_is_exact_registered_runtime_and_models_with_independent_byte_readback(self):
        target = self.root / 'context'
        result = build.prepare_context(target, self.supplied, edge=self.edge)
        self.assertEqual(result['runtimePy'], 2); self.assertEqual(result['models'], 2)
        self.assertFalse(result['networkModelDownload']); self.assertFalse(result['built'])
        self.assertEqual({file.name for file in target.iterdir()}, {'runtime', 'models', 'Dockerfile', '.dockerignore'})
        self.assertEqual({file.name for file in (target / 'models').iterdir()}, {'fixed-model-0.onnx', 'fixed-model-1.onnx', 'NOTICE.txt'})
        for row in result['files']:
            data = (target / row['path']).read_bytes()
            self.assertEqual(len(data), row['bytes']); self.assertEqual(hashlib.sha256(data).hexdigest(), row['sha256'])

    def test_bad_model_size_or_hash_never_creates_context(self):
        file = next(iter(self.supplied.values())); original = file.read_bytes()
        for value in (b'x', b'x' * len(original)):
            file.write_bytes(value)
            with self.assertRaisesRegex(ValueError, 'ModelInput(Size|Digest)Mismatch'):
                build.prepare_context(self.root / 'rejected', self.supplied, edge=self.edge)
            self.assertFalse((self.root / 'rejected').exists())
        file.write_bytes(original)

    def test_nested_vendor_closure_and_license_are_included_but_unknown_files_rejected(self):
        names=['vendor/__init__.py']+['vendor/bytetrack/'+name for name in (
            '__init__.py','basetrack.py','byte_tracker.py','kalman_filter.py','matching.py','LICENSE','UPSTREAM.json')]
        for name in names:
            target=self.edge/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_text('# fixture\n','utf-8')
        result=build.prepare_context(self.root/'context',self.supplied,edge=self.edge)
        self.assertTrue((self.root/'context/runtime/vendor/bytetrack/LICENSE').is_file())
        self.assertIn('!runtime/vendor/bytetrack/\n',(self.root/'context/.dockerignore').read_text())
        self.assertEqual(result['runtimePy'],8)
        (self.edge/'vendor/private.txt').write_text('do not ship')
        with self.assertRaisesRegex(ValueError,'CanonicalVendorClosureInvalid'):
            build.prepare_context(self.root/'rejected',self.supplied,edge=self.edge)

    def test_updated_runtime_requires_base_dependency_proof_before_copy_build(self):
        (self.edge/'requirements.txt').write_text('scipy==1.16.3\n','utf-8')
        with patch.object(build.subprocess,'run') as run:
            build.validate_base_dependencies(build.BASE_IMAGE,self.edge)
            args=run.call_args.args[0]
            self.assertIn('--read-only',args);self.assertIn('--network',args);self.assertIn('none',args)
            self.assertIn(build.BASE_IMAGE,args);self.assertIn('1.16.3',args[-1])

    def test_missing_extra_or_unknown_profile_and_ambiguous_registry_rejected(self):
        for supplied in ({}, {**self.supplied, 'unknown': self.root / 'secret'}, {'other': self.root / 'x'}):
            with self.assertRaisesRegex(ValueError, 'ExactActiveModelInputsRequired'):
                build.prepare_context(self.root / 'rejected', supplied, edge=self.edge)
        self.lock['activeProfiles'].append(self.lock['activeProfiles'][0]); self.write_lock()
        with self.assertRaisesRegex(ValueError, 'ActiveProfilesInvalid'):
            build.prepare_context(self.root / 'rejected', self.supplied, edge=self.edge)

    def test_registry_can_hold_inactive_candidate_without_shipping_or_loading_it(self):
        self.lock['models'].append({**self.models[0], 'profile': 'future-unvalidated', 'file': 'future.onnx'})
        self.write_lock()
        result = build.prepare_context(self.root / 'context', self.supplied, edge=self.edge)
        self.assertEqual(result['models'], 2); self.assertNotIn('future-unvalidated', result['activeProfiles'])
        self.assertFalse((self.root / 'context/models/future.onnx').exists())

    def test_path_traversal_loader_mismatch_or_floating_base_rejected(self):
        for base in ('python:latest', build.BASE_IMAGE.split('@')[0], 'http://example.test/model'):
            with self.assertRaisesRegex(ValueError, 'ImmutableApprovedCpuBaseRequired'):
                build.prepare_context(self.root / 'rejected', self.supplied, edge=self.edge, base_image=base)
        self.models[0]['file'] = '../private.onnx'; self.write_lock()
        with self.assertRaisesRegex(ValueError, 'ModelRegistrationInvalid'):
            build.prepare_context(self.root / 'rejected', self.supplied, edge=self.edge)
        self.models[0]['file'] = 'other.onnx'; self.write_lock()
        with self.assertRaisesRegex(ValueError, 'ActiveLoaderRegistrationMismatch'):
            build.prepare_context(self.root / 'rejected', self.supplied, edge=self.edge)

    def test_existing_context_evidence_license_omission_or_run_recipe_rejected(self):
        existing = self.root / 'existing'; existing.mkdir()
        with self.assertRaisesRegex(ValueError, 'NewAbsoluteContextRequired'):
            build.prepare_context(existing, self.supplied, edge=self.edge)
        (self.root / 'context.manifest.json').write_text('preserve', 'utf-8')
        with self.assertRaisesRegex(ValueError, 'ExistingContextEvidenceRejected'):
            build.prepare_context(self.root / 'context', self.supplied, edge=self.edge)
        notice = self.edge / 'BUNDLED-MODEL-NOTICE.txt'
        original = notice.read_text('utf-8'); notice.write_text('missing license', 'utf-8')
        with self.assertRaisesRegex(ValueError, 'ModelLicenseNoticeIncomplete'):
            build.prepare_context(self.root / 'rejected', self.supplied, edge=self.edge)
        notice.write_text(original, 'utf-8')
        recipe = self.edge / 'Dockerfile.bundled'
        recipe.write_text(recipe.read_text('utf-8') + 'RUN curl https://invalid.example/model\n', 'utf-8')
        with self.assertRaisesRegex(ValueError, 'BundledRecipeBoundaryInvalid'):
            build.prepare_context(self.root / 'rejected', self.supplied, edge=self.edge)


if __name__ == '__main__':
    unittest.main()
