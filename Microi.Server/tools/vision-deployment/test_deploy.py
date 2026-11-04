"""部署工具回归：拒绝覆盖/错模型，保留私密边界，失败后恢复只读挂载。"""
import argparse
import contextlib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('vision_deploy', Path(__file__).with_name('deploy.py'))
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)


class PreparationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='microi-vision-deployment-test-')
        self.base = Path(self.temp.name).resolve()
        self.root = self.base / 'node'
        self.key = self.base / 'relay.key'
        self.key.write_text('test-secret-' * 4)
        self.args = argparse.Namespace(root=str(self.root), api='https://api.example.com', origin='https://pc.example.com', tenant='tenant1', image='registry.example.com/vision:1.9.2@sha256:' + 'a' * 64, provider='cuda', relay_key_file=str(self.key))
        self.permission = patch.object(deploy, 'secure_mode')
        self.permission.start()
        self.require_root = patch.object(deploy, 'require_linux_root')
        self.require_root.start()

    def tearDown(self):
        self.permission.stop()
        self.require_root.stop()
        self.temp.cleanup()

    def init(self):
        with contextlib.redirect_stdout(io.StringIO()) as output:
            deploy.initialize(self.args)
        return output.getvalue()

    def test_initialization_defines_two_default_services_and_optional_behavior(self):
        output = self.init()
        node = json.loads((self.root / 'runtime/private/node.json').read_text())
        compose = (self.root / 'compose.yaml').read_text()
        self.assertNotIn('ollama', node)
        self.assertEqual(compose.count('    platform: linux/amd64'), 3)
        self.assertEqual(compose.count('    gpus: all'), 2)
        self.assertIn('OLLAMA_NOPRUNE: "true"', compose)
        self.assertIn('    depends_on: [media]', compose)
        self.assertIn('  behavior:\n    profiles: [behavior]', compose)
        self.assertNotIn('depends_on: [behavior', compose)
        self.assertIn('./runtime/ollama-models:/models:ro', compose)
        self.assertNotIn(self.key.read_text(), compose + output)
        secret = (self.root / 'runtime/private/signing.key').read_text()
        self.assertGreaterEqual(len(secret.strip()), 32)
        self.assertNotIn(secret.strip(), output)

    def test_refuses_existing_configuration_and_preserves_bytes(self):
        self.init()
        path = self.root / 'runtime/private/node.json'
        before = path.read_bytes()
        with self.assertRaisesRegex(ValueError, '拒绝覆盖'):
            self.init()
        self.assertEqual(path.read_bytes(), before)

    def test_initialization_prepares_both_ollama_catalog_roots_for_read_only_mount(self):
        self.init()
        models = self.root / 'runtime/ollama-models'
        # Ollama 0.40.13 枚举模型时同时访问新旧目录；只读挂载后不能再补目录。
        for name in ('manifests', 'manifests-v2'):
            with self.subTest(name=name):
                self.assertTrue((models / name).is_dir())
                self.assertFalse((models / name).is_symlink())

    def test_catalog_preparation_is_idempotent_and_preserves_existing_files_and_permissions(self):
        self.init()
        models = self.root / 'runtime/ollama-models'
        blob = models / 'blobs/sha256-test-model'
        alias = models / 'manifests-v2/installed-model'
        blob.write_bytes(b'existing model')
        alias.write_bytes(b'existing manifest')
        paths = [blob, alias, self.root / 'runtime/private/signing.key',
                 self.root / 'runtime/private/relay.key', self.root / 'runtime/private/node.json',
                 self.root / 'compose.yaml', self.root / 'deployment.json']
        before = [(p.read_bytes(), p.stat().st_mode, p.stat().st_mtime_ns) for p in paths]
        catalogs = [models / n for n in ('manifests', 'manifests-v2')]
        before_dirs = [(p.stat().st_ino, p.stat().st_mode, p.stat().st_mtime_ns) for p in catalogs]
        with patch.object(deploy, 'secure_mode') as permissions:
            deploy.prepare_ollama_catalog_directories(self.root)
            deploy.prepare_ollama_catalog_directories(self.root)
        permissions.assert_not_called()
        self.assertEqual([(p.read_bytes(), p.stat().st_mode, p.stat().st_mtime_ns) for p in paths], before)
        self.assertEqual([(p.stat().st_ino, p.stat().st_mode, p.stat().st_mtime_ns) for p in catalogs], before_dirs)
        with self.assertRaisesRegex(ValueError, '拒绝覆盖'):
            self.init()
        self.assertEqual([(p.read_bytes(), p.stat().st_mode, p.stat().st_mtime_ns) for p in paths], before)

    def test_catalog_preparation_sets_permissions_only_for_new_directories(self):
        models = self.root / 'runtime/ollama-models'
        models.mkdir(parents=True)
        with patch.object(deploy, 'secure_mode') as permissions:
            deploy.prepare_ollama_catalog_directories(self.root)
        self.assertEqual([c.args[0] for c in permissions.call_args_list],
                         [models / 'manifests', models / 'manifests-v2'])
        self.assertTrue(all(not c.kwargs for c in permissions.call_args_list))

    def test_catalog_preparation_rejects_missing_or_file_model_root_without_writes(self):
        with self.assertRaisesRegex(ValueError, '模型根'):
            deploy.prepare_ollama_catalog_directories(self.root)
        self.assertFalse(self.root.exists())
        models = self.root / 'runtime/ollama-models'
        models.parent.mkdir(parents=True)
        models.write_bytes(b'not a directory')
        with self.assertRaisesRegex(ValueError, '模型根'):
            deploy.prepare_ollama_catalog_directories(self.root)
        self.assertEqual(models.read_bytes(), b'not a directory')

    def test_catalog_preparation_rejects_non_directory_before_creating_either_catalog(self):
        for name in ('manifests', 'manifests-v2'):
            with self.subTest(name=name):
                root = self.base / ('file-' + name)
                models = root / 'runtime/ollama-models'
                models.mkdir(parents=True)
                target = models / name
                target.write_bytes(b'keep original bytes')
                with patch.object(deploy, 'secure_mode') as permissions, self.assertRaisesRegex(ValueError, '普通目录'):
                    deploy.prepare_ollama_catalog_directories(root)
                permissions.assert_not_called()
                self.assertEqual(target.read_bytes(), b'keep original bytes')
                self.assertEqual(list(models.iterdir()), [target])

    def test_catalog_preparation_rejects_catalog_symlinks_without_replacing_them(self):
        for name in ('manifests', 'manifests-v2'):
            with self.subTest(name=name):
                root = self.base / ('link-' + name)
                models = root / 'runtime/ollama-models'
                models.mkdir(parents=True)
                outside = self.base / ('outside-' + name)
                outside.mkdir()
                protected = outside / 'keep'
                protected.write_bytes(b'outside original')
                target = models / name
                try:
                    target.symlink_to(outside, target_is_directory=True)
                except OSError:
                    self.skipTest('当前操作系统不允许测试用户建立符号链接')
                with patch.object(deploy, 'secure_mode') as permissions, self.assertRaisesRegex(ValueError, '链接'):
                    deploy.prepare_ollama_catalog_directories(root)
                permissions.assert_not_called()
                self.assertTrue(target.is_symlink())
                self.assertEqual(protected.read_bytes(), b'outside original')
                self.assertEqual(list(models.iterdir()), [target])

    def test_catalog_preparation_rejects_linked_model_root(self):
        models = self.root / 'runtime/ollama-models'
        models.parent.mkdir(parents=True)
        outside = self.base / 'outside-model-root'
        outside.mkdir()
        try:
            models.symlink_to(outside, target_is_directory=True)
        except OSError:
            self.skipTest('当前操作系统不允许测试用户建立符号链接')
        with patch.object(deploy, 'secure_mode') as permissions, self.assertRaisesRegex(ValueError, '链接'):
            deploy.prepare_ollama_catalog_directories(self.root)
        permissions.assert_not_called()
        self.assertTrue(models.is_symlink())
        self.assertEqual(list(outside.iterdir()), [])

    def test_catalog_preparation_rechecks_link_inserted_after_preflight(self):
        models = self.root / 'runtime/ollama-models'
        models.mkdir(parents=True)
        outside = self.base / 'concurrent-outside'
        outside.mkdir()
        first, second = models / 'manifests', models / 'manifests-v2'
        # 在第一目录创建后模拟第二路径被替换，不能把新链接当成可复用目录。
        original_mkdir = Path.mkdir
        def insert_link(path, *args, **kwargs):
            result = original_mkdir(path, *args, **kwargs)
            if path == first:
                second.symlink_to(outside, target_is_directory=True)
            return result
        with patch.object(Path, 'mkdir', insert_link), patch.object(deploy, 'secure_mode') as permissions:
            with self.assertRaisesRegex(ValueError, '链接'):
                deploy.prepare_ollama_catalog_directories(self.root)
        self.assertEqual([c.args[0] for c in permissions.call_args_list], [first])
        self.assertTrue(second.is_symlink())
        self.assertEqual(list(outside.iterdir()), [])

    def test_rejects_unpinned_image_before_creating_directory(self):
        self.args.image = 'registry.example.com/vision:latest'
        with self.assertRaises(ValueError):
            self.init()
        self.assertFalse(self.root.exists())

    def test_reuses_existing_tenant_signing_key_without_output(self):
        source = self.base / 'existing-signing.key'
        source.write_text('existing-signature-value-' * 3)
        self.args.signing_key_file = str(source)
        output = self.init()
        self.assertEqual((self.root / 'runtime/private/signing.key').read_text().strip(), source.read_text())
        self.assertNotIn(source.read_text(), output)

    def test_rejects_control_character_credentials_before_writes(self):
        for value in ('x' * 31, 'x' * 501, 'x' * 40 + '\x00'):
            self.key.write_text(value)
            with self.subTest(length=len(value)), self.assertRaises(ValueError):
                self.init()
            self.assertFalse(self.root.exists())

    def test_rejects_insecure_or_credentialed_origins(self):
        for value in ('http://api.example.com', 'https://u:p@api.example.com', 'https://api.example.com/path', 'https://api.example.com?q=1'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                deploy.validate_origin(value)

    def test_cpu_compose_does_not_request_gpu(self):
        text = deploy.compose_text('test', 'a' * 32, self.args.image, 'cpu')
        self.assertNotIn('gpus:', text)
        self.assertNotIn('11434:11434', text)
        self.assertNotIn('8554:8554', text)

    def test_existing_correct_model_is_reused_without_network(self):
        data = b'known model data'
        path = self.base / 'model'
        path.write_bytes(data)
        row = {'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'file': 'model'}
        with patch.object(deploy.urllib.request, 'urlopen') as network:
            self.assertEqual(deploy.fetch_one(path, row), 'reused')
        network.assert_not_called()

    def test_wrong_existing_model_is_not_overwritten(self):
        path = self.base / 'model'
        path.write_bytes(b'wrong')
        with self.assertRaisesRegex(ValueError, '未覆盖'):
            deploy.fetch_one(path, {'file': 'model', 'bytes': 5, 'sha256': 'a' * 64})
        self.assertEqual(path.read_bytes(), b'wrong')

    def test_download_checks_size_hash_before_install(self):
        data = b'verified'
        row = {'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'file': 'model', 'url': 'https://example.com/model'}
        stream = io.BytesIO(data)
        stream.status = 200
        stream.headers = {}
        with patch.object(deploy.urllib.request, 'urlopen', return_value=stream), patch.object(deploy.shutil, 'disk_usage', return_value=argparse.Namespace(free=10 * 1024**3)):
            self.assertEqual(deploy.fetch_one(self.base / 'model', row), 'downloaded')
        self.assertEqual((self.base / 'model').read_bytes(), data)

    def test_corrupt_download_stays_uninstalled(self):
        row = {'bytes': 8, 'sha256': 'a' * 64, 'file': 'model', 'url': 'https://example.com/model'}
        stream = io.BytesIO(b'bad-data')
        stream.status = 200
        stream.headers = {}
        with patch.object(deploy.urllib.request, 'urlopen', return_value=stream), patch.object(deploy.shutil, 'disk_usage', return_value=argparse.Namespace(free=10 * 1024**3)), self.assertRaisesRegex(ValueError, '未安装'):
            deploy.fetch_one(self.base / 'model', row)
        self.assertFalse((self.base / 'model').exists())
        self.assertTrue((self.base / 'model.download').exists())

    def test_changed_lock_is_rejected(self):
        self.init()
        path = self.root / 'deployment.json'
        marker = json.loads(path.read_text())
        marker['modelsLockSha256'] = '0' * 64
        path.write_text(json.dumps(marker))
        with self.assertRaisesRegex(ValueError, '模型锁'):
            deploy.deployment(str(self.root))

    def test_old_marker_is_read_without_rewriting_configuration(self):
        self.init()
        paths = [self.root / name for name in ('deployment.json', 'compose.yaml', 'runtime/private/node.json')]
        before = [path.read_bytes() for path in paths]
        root, marker = deploy.deployment(str(self.root))
        self.assertEqual(root, self.root)
        self.assertEqual(marker['schemaVersion'], 1)
        self.assertEqual([path.read_bytes() for path in paths], before)

    def test_default_fetch_only_downloads_three_vision_models(self):
        self.init()
        with patch.object(deploy, 'fetch_one', return_value='reused') as fetch, contextlib.redirect_stdout(io.StringIO()):
            deploy.fetch_models(self.args)
        self.assertEqual(len(fetch.call_args_list), 3)
        self.assertTrue(all(call.args[1]['kind'] == 'vision' for call in fetch.call_args_list))

    def test_explicit_behavior_opt_in_downloads_five_models(self):
        self.init()
        self.args.include_behavior = True
        with patch.object(deploy, 'fetch_one', return_value='reused') as fetch, contextlib.redirect_stdout(io.StringIO()):
            deploy.fetch_models(self.args)
        self.assertEqual(len(fetch.call_args_list), 5)
        self.assertEqual(sum(call.args[1]['kind'] == 'behavior' for call in fetch.call_args_list), 2)

    def test_legacy_all_requires_explicit_behavior_opt_in(self):
        self.init()
        self.args.only = 'all'
        with patch.object(deploy, 'fetch_one') as fetch, self.assertRaisesRegex(ValueError, 'include-behavior'):
            deploy.fetch_models(self.args)
        fetch.assert_not_called()

    def test_import_failure_restores_read_only_mount(self):
        self.init()
        calls = []
        def invoke(root, command, source=None):
            calls.append(command)
            if 'run' in command:
                self.assertIn("'renderer': 'qwen3-vl-instruct'", source)
                raise RuntimeError('candidate rejected')
            return ''
        with patch.object(deploy, 'verify', return_value=True), patch.object(deploy, 'check_owner'), patch.object(deploy, 'docker', side_effect=invoke), self.assertRaisesRegex(RuntimeError, 'candidate rejected'):
            deploy.import_behavior(self.args)
        self.assertIn('compose.prepare.yaml', ' '.join(calls[0]))
        self.assertNotIn('compose.prepare.yaml', ' '.join(calls[-1]))
        self.assertEqual(calls[-1][-4:], ['up', '-d', '--no-deps', 'behavior'])
        self.assertEqual(calls[0][:2], ['--profile', 'behavior'])

    def test_import_client_waits_for_readiness_before_create(self):
        payload = {'model': deploy.LOCK['behaviorAlias']}
        replies = [OSError('not listening'), io.BytesIO(b'{"version":"0.40.13"}'), io.BytesIO(b'{"status":"success"}'), io.BytesIO(json.dumps({'models': [{'name': payload['model'], 'digest': 'a' * 64}]}).encode())]
        with patch.object(deploy.urllib.request, 'urlopen', side_effect=replies) as network, patch.object(deploy.time, 'sleep') as wait, contextlib.redirect_stdout(io.StringIO()) as output:
            exec(deploy.import_client(payload), {})
        self.assertEqual(network.call_count, 4)
        self.assertEqual(network.call_args_list[0].args[0], 'http://behavior:11434/api/version')
        self.assertEqual(network.call_args_list[2].args[0].full_url, 'http://behavior:11434/api/create')
        wait.assert_called_once()
        self.assertTrue(json.loads(output.getvalue())['imported'])

    def test_import_client_deadline_prevents_model_create(self):
        with patch.object(deploy.urllib.request, 'urlopen', side_effect=OSError('not listening')) as network, patch.object(deploy.time, 'monotonic', side_effect=[0, 1, 60, 61]), patch.object(deploy.time, 'sleep'), self.assertRaisesRegex(RuntimeError, 'readiness timed out'):
            exec(deploy.import_client({'model': deploy.LOCK['behaviorAlias']}), {})
        self.assertEqual(network.call_count, 1)

    def test_enable_refuses_unvalidated_receipt(self):
        self.init()
        (self.root / 'behavior-import.json').write_text(json.dumps({'model': deploy.LOCK['behaviorAlias'], 'digest': 'a' * 64, 'imported': True}))
        evidence = self.base / 'acceptance.json'
        evidence.write_text(json.dumps({'modelDigest': 'a' * 64, 'passed': True, 'independentHoldout': False}))
        self.args.acceptance = str(evidence)
        self.args.gpu_layers = None
        with self.assertRaises(ValueError):
            deploy.enable_behavior(self.args)
        node = json.loads((self.root / 'runtime/private/node.json').read_text())
        self.assertNotIn('ollama', node)

    def test_enable_pins_validated_digest_and_preserves_backup(self):
        self.init()
        (self.root / 'behavior-import.json').write_text(json.dumps({'model': deploy.LOCK['behaviorAlias'], 'digest': 'a' * 64, 'imported': True}))
        evidence = self.base / 'acceptance.json'
        evidence.write_text(json.dumps(self.acceptance()))
        self.args.acceptance = str(evidence)
        self.args.gpu_layers = 16
        with contextlib.redirect_stdout(io.StringIO()):
            deploy.enable_behavior(self.args)
        node = json.loads((self.root / 'runtime/private/node.json').read_text())
        previous = json.loads((self.root / 'runtime/private/node.before-behavior.json').read_text())
        self.assertEqual(node['behavior_digest'], 'a' * 64)
        self.assertEqual(node['behavior_gpu_layers'], 16)
        self.assertEqual(node['behavior_mode'], 'validated')
        self.assertNotIn('ollama', previous)

    def prepare_candidate(self):
        self.init()
        (self.root / 'behavior-import.json').write_text(json.dumps({'model': deploy.LOCK['behaviorAlias'], 'digest': 'a' * 64, 'imported': True}))
        self.args.gpu_layers = 0

    def test_candidate_runs_without_accuracy_claim_and_preserves_backup(self):
        self.prepare_candidate()
        with patch.object(deploy, 'verify', return_value=True), contextlib.redirect_stdout(io.StringIO()) as output:
            deploy.configure_behavior_candidate(self.args)
        node = json.loads((self.root / 'runtime/private/node.json').read_text())
        self.assertEqual(node['behavior_mode'], 'candidate')
        self.assertEqual(node['behavior_model'], deploy.LOCK['behaviorAlias'])
        self.assertEqual(node['behavior_digest'], 'a' * 64)
        self.assertEqual(node['behavior_gpu_layers'], 0)
        self.assertNotIn('accuracyValidated', node)
        self.assertNotIn(self.key.read_text(), output.getvalue())
        self.assertNotIn('ollama', json.loads((self.root / 'runtime/private/node.before-behavior.json').read_text()))

    def test_candidate_rejects_bad_model_files_before_configuration(self):
        self.prepare_candidate()
        path = self.root / 'runtime/private/node.json'
        before = path.read_bytes()
        with patch.object(deploy, 'verify', return_value=False), self.assertRaisesRegex(ValueError, '模型文件'):
            deploy.configure_behavior_candidate(self.args)
        self.assertEqual(path.read_bytes(), before)
        self.assertFalse(path.with_name('node.before-behavior.json').exists())

    def test_candidate_refuses_wrong_alias_or_missing_import(self):
        self.prepare_candidate()
        path = self.root / 'behavior-import.json'
        path.write_text(json.dumps({'model': 'qwen3-vl:4b', 'digest': 'a' * 64, 'imported': True}))
        with self.assertRaisesRegex(ValueError, '导入回执'):
            deploy.configure_behavior_candidate(self.args)

    def test_candidate_same_configuration_is_idempotent(self):
        self.prepare_candidate()
        with patch.object(deploy, 'verify', return_value=True), contextlib.redirect_stdout(io.StringIO()):
            deploy.configure_behavior_candidate(self.args)
            path = self.root / 'runtime/private/node.json'
            before = path.read_bytes()
            deploy.configure_behavior_candidate(self.args)
        self.assertEqual(path.read_bytes(), before)

    def test_candidate_to_validated_still_requires_full_acceptance(self):
        self.prepare_candidate()
        with patch.object(deploy, 'verify', return_value=True), contextlib.redirect_stdout(io.StringIO()):
            deploy.configure_behavior_candidate(self.args)
        evidence = self.base / 'acceptance.json'
        evidence.write_text(json.dumps({'modelDigest': 'a' * 64, 'passed': True}))
        self.args.acceptance = str(evidence)
        with self.assertRaises(ValueError):
            deploy.enable_behavior(self.args)
        self.assertEqual(json.loads((self.root / 'runtime/private/node.json').read_text())['behavior_mode'], 'candidate')
        evidence.write_text(json.dumps(self.acceptance()))
        with contextlib.redirect_stdout(io.StringIO()):
            deploy.enable_behavior(self.args)
        self.assertEqual(json.loads((self.root / 'runtime/private/node.json').read_text())['behavior_mode'], 'validated')
        backup = self.root / 'runtime/private/node.before-validated-behavior.json'
        self.assertEqual(json.loads(backup.read_text())['behavior_mode'], 'candidate')
        with patch.object(deploy, 'verify', return_value=True), self.assertRaisesRegex(ValueError, '拒绝覆盖'):
            deploy.configure_behavior_candidate(self.args)

    @staticmethod
    def acceptance():
        # 合成样本只验证门禁代码，绝不作为真实模型验收回执。
        rows = []
        for name in ('noHelmet', 'phoneUse', 'photography'):
            for index in range(60):
                rows.append({'id': name + str(index), 'capability': name, 'sourceSha256': str(index % 3) * 64, 'group': 'group-' + str(index % 3), 'expected': index < 30, 'predicted': index < 30})
        return {'protocol': 'VisionAccuracy/1', 'modelDigest': 'a' * 64, 'split': 'holdout', 'independentLabels': True, 'cases': rows}

    def test_acceptance_rejects_small_or_single_group_dataset(self):
        for mutate in (
            lambda evidence: evidence.update(cases=evidence['cases'][1:]),
            lambda evidence: [row.update(group='same') for row in evidence['cases']],
            lambda evidence: evidence.update(independentLabels=False),
            lambda evidence: evidence.update(modelDigest='b' * 64),
            lambda evidence: evidence['cases'][0].update(id=evidence['cases'][1]['id']),
            lambda evidence: evidence['cases'][0].update(sourceSha256=''),
            lambda evidence: evidence['cases'][0].update(predicted=1),
        ):
            evidence = self.acceptance()
            mutate(evidence)
            with self.subTest(mutate=mutate), self.assertRaises(ValueError):
                deploy.evaluate_behavior_accuracy(evidence, 'a' * 64)

    def test_unknown_and_exact_ninety_percent_cannot_pass(self):
        evidence = self.acceptance()
        for row in evidence['cases'][:3]:
            row['predicted'] = None
        with self.assertRaisesRegex(ValueError, '90%'):
            deploy.evaluate_behavior_accuracy(evidence, 'a' * 64)
        evidence['cases'][2]['predicted'] = True
        metric = deploy.evaluate_behavior_accuracy(evidence, 'a' * 64)['noHelmet']
        self.assertEqual(metric['unknown'], 2)
        self.assertAlmostEqual(metric['recall'], 28 / 30)
        self.assertAlmostEqual(metric['coverage'], 58 / 60)

    def test_legacy_aggregate_one_positive_one_negative_cannot_enable(self):
        evidence = {'modelDigest': 'a' * 64, 'passed': True, 'independentHoldout': True, 'metrics': {name: {'positives': 1, 'negatives': 1, 'accuracy': 1, 'precision': 1, 'recall': 1, 'specificity': 1, 'coverage': 1} for name in ('helmet', 'phoneUse', 'photographing')}}
        with self.assertRaises(ValueError):
            deploy.evaluate_behavior_accuracy(evidence, 'a' * 64)

    def test_symlink_deployment_root_rejected(self):
        target = self.base / 'target'
        target.mkdir()
        link = self.base / 'link'
        try:
            link.symlink_to(target, target_is_directory=True)
        except OSError:
            self.skipTest('当前操作系统不允许测试用户建立符号链接')
        with self.assertRaisesRegex(ValueError, '链接'):
            deploy.plain_path(link)


if __name__ == '__main__':
    unittest.main()
