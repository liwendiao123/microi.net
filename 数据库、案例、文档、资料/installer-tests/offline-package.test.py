"""不安装服务的离线制品回归；真实断网安装另由 Hyper-V 验收。"""
import hashlib
import importlib.util
import http.server
import io
import json
from pathlib import Path
import tarfile
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'offline' / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


prepare, verify, extract = (load(name) for name in ['prepare', 'verify', 'extract'])


class OfflinePackageTests(unittest.TestCase):
    def setUp(self):
        # 所有夹具归当前 TemporaryDirectory；正常、失败退出均由 cleanup 回收。
        self.temporary = tempfile.TemporaryDirectory(prefix='microi-offline-regression-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)

    def fixture(self):
        path = self.root / 'installer.sh'
        path.write_bytes(b'#!/bin/sh\nexit 0\n')
        manifest = {'schema': 1, 'architecture': 'x86_64', 'files': {'installer.sh': {'bytes': path.stat().st_size, 'sha256': prepare.sha(path)}}}
        prepare.write_json(self.root / 'manifest.json', manifest)
        return path

    def test_complete_package_passes_and_corruption_fails(self):
        path = self.fixture()
        verify.verify(self.root)
        path.write_bytes(b'#!/bin/sh\nexit 1\n')
        with self.assertRaisesRegex(ValueError, '损坏'):
            verify.verify(self.root)

    def test_missing_asset_fails_before_installation(self):
        self.fixture().unlink()
        with self.assertRaisesRegex(ValueError, '缺失'):
            verify.verify(self.root)

    def test_manifest_cannot_read_outside_package(self):
        self.fixture()
        manifest = json.loads((self.root / 'manifest.json').read_text())
        manifest['files']['../outside'] = {'bytes': 0, 'sha256': hashlib.sha256(b'').hexdigest()}
        prepare.write_json(self.root / 'manifest.json', manifest)
        with self.assertRaisesRegex(ValueError, '越界'):
            verify.verify(self.root)

    def test_runtime_rejects_symlink_escape(self):
        target = self.root / 'malicious.tar'
        with tarfile.open(target, 'w') as archive:
            item = tarfile.TarInfo('escape'); item.type = tarfile.SYMTYPE; item.linkname = '../../etc'
            archive.addfile(item)
        with self.assertRaisesRegex(ValueError, '链接越界'):
            extract.extract(target, self.root)
        self.assertFalse((self.root / 'escape').exists())

    def test_runtime_preserves_internal_symlink(self):
        target = self.root / 'runtime.tar'
        with tarfile.open(target, 'w') as archive:
            data = b'example'
            item = tarfile.TarInfo('program'); item.mode = 0o755; item.size = len(data)
            archive.addfile(item, io.BytesIO(data))
            item = tarfile.TarInfo('alias'); item.type = tarfile.SYMTYPE; item.linkname = 'program'
            archive.addfile(item)
        # Windows 无开发者模式时 symlink 权限与实际 Linux 解压能力无关。
        try:
            extract.extract(target, self.root)
        except OSError as error:
            if getattr(error, 'winerror', None) == 1314:
                self.skipTest('Windows 无 symlink 权限；该项在 Linux 真机验收')
            raise
        self.assertEqual((self.root / 'alias').read_bytes(), b'example')

    def test_sfx_is_standard_zip_with_exact_bootstrap_offsets(self):
        runtime = self.root / 'runtime.tar.gz'; runtime.write_bytes(b'runtime-bytes')
        output = self.root / 'installer.zip'
        busybox = b'busybox-fixture'
        prepare.add_sfx(output, runtime, busybox)
        with zipfile.ZipFile(output, 'a', allowZip64=True) as archive:
            archive.writestr('manifest.json', '{}')
        with zipfile.ZipFile(output) as archive:
            self.assertEqual(archive.read('manifest.json'), b'{}')
            self.assertIsNone(archive.testzip())
        raw = output.read_bytes(); header_end = raw.index(busybox)
        header = raw[:header_end].decode()
        self.assertIn(str(header_end).zfill(12), header)
        self.assertNotIn('@HEADER_SIZE@', header)
        self.assertEqual(raw[header_end:header_end + len(busybox)], busybox)

    def test_image_export_validates_raw_layers_and_config_identity(self):
        cache = self.root / 'cache'; cache.mkdir()
        layer = cache / 'layer'; layer.write_bytes(b'raw-layer-fixture')
        config = cache / 'config'
        config.write_text(json.dumps({'os': 'linux', 'architecture': 'amd64', 'rootfs': {'diff_ids': ['sha256:' + prepare.sha(layer)]}}))
        digest = 'sha256:' + prepare.sha(config)
        manifest = {'config': {'digest': digest}, 'layers': [{'digest': 'layer'}]}
        references = []
        class FakeRegistry:
            def __init__(self, image): self.tag = '1'
            def manifest(self, reference): references.append(reference); return 'sha256:fixture', manifest
            def blob(self, value, folder): return layer if value == 'layer' else config
        with patch.object(prepare, 'Registry', FakeRegistry):
            result = prepare.save_image('registry.invalid/example:1', self.root / 'image.tar.gz', cache)
            pinned = 'sha256:' + 'a' * 64
            prepare.save_image('registry.invalid/example:1', self.root / 'pinned.tar.gz', cache, pinned)
        self.assertEqual(references, ['1', pinned])
        self.assertEqual(result['imageId'], digest)
        with tarfile.open(self.root / 'image.tar.gz') as archive:
            saved = json.load(archive.extractfile('manifest.json'))[0]
            self.assertEqual(saved['RepoTags'], ['registry.invalid/example:1'])
            self.assertEqual(archive.extractfile(saved['Layers'][0]).read(), layer.read_bytes())

    def test_required_services_come_from_current_online_installer(self):
        images = prepare.discover_images()
        self.assertEqual(len(images), 9)
        self.assertTrue(any('/mysql:5.7' in image for image in images))
        self.assertTrue(any('/microi-panel:' in image for image in images))
        self.assertTrue(all(image.startswith('registry.cn-hangzhou.aliyuncs.com/microios/') for image in images))

    def test_docker_classic_and_containerd_ids_accept_the_same_pinned_image(self):
        row = {'image': 'example:1', 'imageId': 'sha256:config', 'digest': 'sha256:manifest'}
        for identity in [row['imageId'], row['digest']]:
            result = SimpleNamespace(returncode=0, stdout=json.dumps([{'Id': identity, 'Os': 'linux', 'Architecture': 'amd64'}]))
            with patch.object(verify.subprocess, 'run', return_value=result):
                self.assertTrue(verify.image_matches('docker', row))
        result.stdout = json.dumps([{'Id': row['digest'], 'Os': 'linux', 'Architecture': 'arm64'}])
        with patch.object(verify.subprocess, 'run', return_value=result):
            self.assertFalse(verify.image_matches('docker', row))

    def test_repacked_manifest_requires_config_bytes_and_real_layer_identity(self):
        config = {'os': 'linux', 'architecture': 'amd64', 'rootfs': {'diff_ids': ['sha256:layer']}}
        raw = json.dumps(config).encode(); digest = hashlib.sha256(raw).hexdigest()
        row = {'image': 'example:1', 'imageId': 'sha256:' + digest, 'digest': 'sha256:source-manifest'}
        saved = io.BytesIO()
        with tarfile.open(fileobj=saved, mode='w') as archive:
            info = tarfile.TarInfo('blobs/sha256/' + digest); info.size = len(raw)
            archive.addfile(info, io.BytesIO(raw))
        for layers, expected in [(['sha256:layer'], True), (['sha256:other-layer'], False)]:
            inspected = SimpleNamespace(returncode=0, stdout=json.dumps([{'Id': 'sha256:repacked', 'Os': 'linux', 'Architecture': 'amd64', 'RootFS': {'Layers': layers}}]))
            process = SimpleNamespace(stdout=io.BytesIO(saved.getvalue()), poll=lambda: 0, wait=lambda: 0)
            with patch.object(verify.subprocess, 'run', return_value=inspected), patch.object(verify.subprocess, 'Popen', return_value=process):
                self.assertEqual(verify.image_matches('docker', row), expected)

    def test_interrupted_download_resumes_the_verified_prefix(self):
        raw = b'0123456789abcdef' * 2048
        requests = []
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass
            def do_GET(self):
                requested = self.headers.get('Range'); requests.append(requested)
                if requested is None and len(requests) == 1:
                    self.send_response(200); self.send_header('Content-Length', str(len(raw)))
                    self.send_header('ETag', '"same-source"'); self.end_headers()
                    self.wfile.write(raw[:8192]); self.wfile.flush(); self.close_connection = True
                else:
                    offset = int(requested.removeprefix('bytes=').removesuffix('-'))
                    self.send_response(206); self.send_header('Content-Range', f'bytes {offset}-{len(raw)-1}/{len(raw)}')
                    self.send_header('Content-Length', str(len(raw)-offset)); self.send_header('ETag', '"same-source"')
                    self.end_headers(); self.wfile.write(raw[offset:])
        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
        self.addCleanup(server.shutdown)
        url = f'http://127.0.0.1:{server.server_port}/asset'
        with patch.object(prepare.time, 'sleep'):
            target = prepare.fetch(url, self.root / 'asset', hashlib.sha256(raw).hexdigest())
        self.assertEqual(target.read_bytes(), raw)
        self.assertEqual(requests, [None, 'bytes=8192-'])
        self.assertFalse((self.root / 'asset.partial.json').exists())


if __name__ == '__main__':
    unittest.main()
