"""Static packaging closure contracts, separately from an actual built image/bundle."""
import ast,pathlib,unittest
APP=pathlib.Path(__file__).resolve().parents[1]
EDGE=APP/'edge';ROOT=APP.parents[2]
REQUIRED={'current_phone_roi.py','low_frequency_phone_roi.py','person_locations.py','realtime_frames.py'}
class Packaging(unittest.TestCase):
    def test_cpu_and_cuda_docker_copy_actual_modules(self):
        for file in ('Dockerfile','Dockerfile.cuda'):
            source=(EDGE/file).read_text(encoding='utf8')
            copies=[line.split()[1:-1] for line in source.splitlines() if line.startswith('COPY ') and line.endswith(' /app/')]
            self.assertTrue(REQUIRED.issubset({name for row in copies for name in row}))
            self.assertIn('COPY THIRD-PARTY-NOTICES.md /app/THIRD-PARTY-NOTICES.md',source)
            for name in REQUIRED:self.assertTrue((EDGE/name).is_file())
    def test_deployment_bundle_explicit_whitelist_has_both_modules(self):
        file=ROOT/'Microi.Server/tools/vision-deployment/build_bundle.py'
        tree=ast.parse(file.read_text(encoding='utf8'))
        strings={node.value for node in ast.walk(tree) if isinstance(node,ast.Constant) and isinstance(node.value,str)}
        self.assertTrue(REQUIRED.issubset(strings))
        self.assertIn('THIRD-PARTY-NOTICES.md',strings)
    def test_scheduler_uses_only_existing_detector_and_has_no_model_loader_or_network(self):
        source=(EDGE/'low_frequency_phone_roi.py').read_text(encoding='utf8')
        tree=ast.parse(source)
        imports={n.module for n in ast.walk(tree) if isinstance(n,ast.ImportFrom)}
        self.assertIn('current_phone_roi',imports)
        self.assertFalse(any(word in source for word in ('InferenceSession(', 'PersonDetector(', 'requests.', 'httpx.', 'create_task(')))

if __name__=='__main__':unittest.main()
