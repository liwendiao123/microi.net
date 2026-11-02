"""只调用 Compose config 解析：不连接服务、不拉镜像、不创建或启停容器。"""
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('vision_deploy', Path(__file__).with_name('deploy.py'))
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)


@unittest.skipUnless(shutil.which('docker'), 'Docker Compose CLI 未安装')
class ComposeProfileTests(unittest.TestCase):
    def test_cpu_and_cuda_default_optional_and_import_mounts(self):
        with tempfile.TemporaryDirectory(prefix='microi-vision-compose-test-') as directory:
            root = Path(directory)
            prepare = root / 'compose.prepare.yaml'
            prepare.write_text('services:\n  behavior:\n    volumes: ["./runtime/ollama-models:/models:rw"]\n', encoding='utf-8')
            for provider in ('cpu', 'cuda'):
                path = root / 'compose.yaml'
                path.write_text(deploy.compose_text('microi-profile-test', 'a' * 32, 'registry.example.com/vision@sha256:' + 'b' * 64, provider), encoding='utf-8')
                for mode in ('default', 'behavior', 'import'):
                    with self.subTest(provider=provider, mode=mode):
                        command = ['docker', 'compose', '--project-directory', str(root), '-f', str(path)]
                        if mode != 'default':
                            command += ['--profile', 'behavior']
                        if mode == 'import':
                            command += ['-f', str(prepare)]
                        result = subprocess.run([*command, 'config', '--format', 'json'], text=True, capture_output=True, timeout=30, check=True)
                        parsed = json.loads(result.stdout)
                        services = parsed['services']
                        self.assertEqual(set(services), {'vision', 'media'} if mode == 'default' else {'vision', 'media', 'behavior'})
                        self.assertEqual(set(services['vision']['depends_on']), {'media'})
                        self.assertEqual(services['vision']['ports'][0]['host_ip'], '127.0.0.1')
                        for name, service in services.items():
                            self.assertEqual(service['platform'], 'linux/amd64')
                            self.assertEqual(bool(service.get('gpus')), provider == 'cuda' and name != 'media')
                            if name != 'vision':
                                self.assertNotIn('ports', service)
                        if mode != 'default':
                            mount = next(volume for volume in services['behavior']['volumes'] if volume['target'] == '/models')
                            self.assertEqual(mount.get('read_only', False), mode != 'import')
                            self.assertEqual(services['behavior']['profiles'], ['behavior'])


if __name__ == '__main__':
    unittest.main()
