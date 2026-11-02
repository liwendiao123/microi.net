"""Exercise real shell parsing and lexical/ancestor guards without NAS/Docker access."""
import os
from pathlib import Path
import shutil
import shlex
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[3]
HELPERS = ROOT / 'microi.doc/docs/public/downloads/vision'


def shell():
    if os.name != 'nt':
        return shutil.which('bash') or shutil.which('sh')
    git = shutil.which('git')
    candidate = Path(git).parents[1] / 'bin/bash.exe' if git else Path('missing')
    return str(candidate) if candidate.is_file() else None


class NasHelperTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.shell = shell()
        if not cls.shell:
            raise unittest.SkipTest('A local POSIX shell is required; no containers are started by these tests')

    def run_shell(self, args, code=None):
        return subprocess.run([self.shell, *args], input=code, text=True, capture_output=True, timeout=10)

    def test_helpers_parse_and_accept_explicit_volume2_options(self):
        for name in ('prepare-nas.sh', 'import-nas.sh'):
            with self.subTest(helper=name):
                source = (HELPERS / name).read_text(encoding='utf-8')
                self.assertEqual(self.run_shell(['-n'], source).returncode, 0)
                result = self.run_shell(['-s', '--', '--data-dir', '/volume2/ssd/docker/microi-vision',
                                         '--installer-dir', '/volume2/ssd/docker/microi-vision-installer-1.9.3', '--help'], source)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn('--data-dir', result.stdout)
                self.assertIn('DATA=/volume1/docker/microi-vision', source)

    def test_missing_path_and_unknown_options_fail_before_docker(self):
        for name in ('prepare-nas.sh', 'import-nas.sh'):
            source = (HELPERS / name).read_text(encoding='utf-8')
            for args in (['--data-dir'], ['--unexpected']):
                with self.subTest(helper=name, args=args):
                    result = self.run_shell(['-s', '--', *args], source)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertNotIn('docker', result.stdout.lower())

    def test_real_guard_rejects_traversal_special_paths_and_linked_ancestors(self):
        # Filesystem predicates are explicit fixture doubles. We execute the exact
        # production shell guard, but do not create fake /volume roots on the host.
        predicate = '''[() {
  if test "$1" = -d; then return 0; fi
  if test "$1" = -L; then test "$2" = /volume2/linked; return; fi
  if test "$1" = '!' && test "$2" = -L; then test "$3" != /volume2/linked; return; fi
  builtin [ "$@"
}
'''
        paths = {
            '/volume2/ssd/docker/microi-vision': True,
            '/volume1/docker/microi-vision': True,
            '/volume2/linked/docker/new': False,
            '/volume2/ssd/../existing': False,
            '/volume2/ssd/./existing': False,
            '/volume2/ssd/new/': False,
            '/volume2/ssd/new\nbad': False,
            '/volume2/ssd/new space': False,
            '/volume2/ssd': False,
            '/volume2': False,
            'relative/path': False,
            '/': False,
        }
        for name in ('prepare-nas.sh', 'import-nas.sh'):
            source = (HELPERS / name).read_text(encoding='utf-8')
            start = source.index('check_named_path() {')
            guard = source[start:source.index('\n}', start) + 2]
            code = "set -eu\nfail() { printf '%s\\n' \"$1\" >&2; exit 1; }\n" + predicate + guard
            for path, valid in paths.items():
                with self.subTest(helper=name, path=path):
                    result = self.run_shell(['-s'], code + '\ncheck_named_path ' + shlex.quote(path) + '\n')
                    self.assertEqual(result.returncode == 0, valid, result.stderr)


if __name__ == '__main__':
    unittest.main()
