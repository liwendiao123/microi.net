"""验证实际分发 ZIP 的构建闭包与内容边界；不启动容器或导入推理依赖。"""
import ast
import contextlib
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

import build_bundle


class BuildBundleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # 独占worktree可能没有.tmp；只创建测试父目录，退出时仅回收本次创建且仍为空的目录。
        cls.temp_parent = build_bundle.HERE.parents[2] / '.tmp'
        cls.created_temp_parent = not cls.temp_parent.exists()
        cls.temp_parent.mkdir(exist_ok=True)

    @classmethod
    def tearDownClass(cls):
        if cls.created_temp_parent:
            cls.temp_parent.rmdir()

    def build(self, target, include_edge=True):
        with contextlib.redirect_stdout(io.StringIO()):
            build_bundle.build(target, include_edge)
        with zipfile.ZipFile(target) as archive:
            self.assertIsNone(archive.testzip())
            prefix = 'microi-vision-deployment/'
            self.assertTrue(all(name.startswith(prefix) for name in archive.namelist()))
            return {name[len(prefix):]: archive.read(name) for name in archive.namelist()}

    def test_real_archive_is_reproducible_and_manifest_matches_all_bytes(self):
        with tempfile.TemporaryDirectory(prefix='vision-bundle-test-', dir=build_bundle.HERE.parents[2] / '.tmp') as directory:
            first, second = Path(directory) / 'first.zip', Path(directory) / 'second.zip'
            contents = self.build(first)
            self.build(second)
            self.assertEqual(first.read_bytes(), second.read_bytes())
            manifest = json.loads(contents.pop('bundle-manifest.json'))
            self.assertFalse(manifest['containsModels'])
            self.assertFalse(manifest['containsSecrets'])
            self.assertEqual(set(contents), {row['path'] for row in manifest['files']})
            for row in manifest['files']:
                raw = contents[row['path']]
                self.assertEqual(len(raw), row['bytes'])
                self.assertEqual(hashlib.sha256(raw).hexdigest(), row['sha256'])

    def test_packaged_docker_copy_and_python_imports_are_closed(self):
        with tempfile.TemporaryDirectory(prefix='vision-bundle-test-', dir=build_bundle.HERE.parents[2] / '.tmp') as directory:
            contents = self.build(Path(directory) / 'node.zip')
            edge = {name.removeprefix('edge-source/'): raw for name, raw in contents.items()
                    if name.startswith('edge-source/')}
            source = build_bundle.HERE.parent.parent / 'OfficialApplications/Vision/edge'
            local_modules = {file.stem for file in source.glob('*.py')}
            runtime_modules = {name.removesuffix('.py') for name in edge if name.endswith('.py')}
            self.assertEqual(len(runtime_modules), 24)
            allowed = {line[1:] for line in edge['.dockerignore'].decode().splitlines()
                       if line.startswith('!')}
            for dockerfile in ('Dockerfile', 'Dockerfile.cuda'):
                for line in edge[dockerfile].decode().splitlines():
                    if line.startswith('COPY '):
                        for name in line.split()[1:-1]:
                            self.assertIn(name, edge, f'{dockerfile} 缺少 {name}')
                            self.assertIn(name, allowed, f'.dockerignore 排除了 {name}')
            for name, raw in edge.items():
                self.assertEqual(raw, (source / name).read_bytes())
                if not name.endswith('.py'):
                    continue
                for item in ast.walk(ast.parse(raw, filename=name)):
                    imports = [alias.name for alias in item.names] if isinstance(item, ast.Import) else (
                        [item.module] if isinstance(item, ast.ImportFrom) and item.module else [])
                    for module in imports:
                        if module.split('.')[0] in local_modules:
                            self.assertIn(module.split('.')[0], runtime_modules)

    def test_default_archive_has_no_edge_sources_or_runtime_data(self):
        with tempfile.TemporaryDirectory(prefix='vision-bundle-test-', dir=build_bundle.HERE.parents[2] / '.tmp') as directory:
            contents = self.build(Path(directory) / 'small.zip', include_edge=False)
            self.assertEqual(set(contents), {'deploy.py', 'models.lock.json', 'README.md',
                                             'licenses/THIRD-PARTY-NOTICES.md', 'bundle-manifest.json'})

    def test_explicit_archive_has_only_reviewed_text_source_types(self):
        with tempfile.TemporaryDirectory(prefix='vision-bundle-test-', dir=build_bundle.HERE.parents[2] / '.tmp') as directory:
            contents = self.build(Path(directory) / 'source.zip')
            self.assertEqual(len(contents), 34)
            for name, raw in contents.items():
                self.assertNotIn('..', Path(name).parts)
                self.assertNotIn('private', Path(name).parts)
                self.assertNotIn('runtime', Path(name).parts)
                self.assertTrue(name.endswith(('.py', '.json', '.md', '.txt')) or
                                Path(name).name in ('Dockerfile', 'Dockerfile.cuda', '.dockerignore'))
                raw.decode('utf-8')

    def test_existing_or_relative_output_is_rejected_without_overwrite(self):
        with tempfile.TemporaryDirectory(prefix='vision-bundle-test-', dir=build_bundle.HERE.parents[2] / '.tmp') as directory:
            target = Path(directory) / 'keep.zip'
            target.write_bytes(b'owned-existing-archive')
            with self.assertRaises(ValueError):
                self.build(target)
            self.assertEqual(target.read_bytes(), b'owned-existing-archive')
        with self.assertRaises(ValueError):
            build_bundle.build('relative.zip')


if __name__ == '__main__':
    unittest.main()
