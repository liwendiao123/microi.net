"""固定宿主采集器的CPU替身测试；不运行nvidia-smi/不读取真实宿主/proc。"""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('host_collector',Path(__file__).parents[1]/'host-collector.py')
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)

class HostCollectorTests(unittest.TestCase):
    def test_cpu_first_reset_idle_and_guest_not_double_counted(self):
        a=c.cpu_counters('cpu 10 0 10 60 10 0 0 10 2 0\ncpu0 1')
        b=c.cpu_counters('cpu 30 0 20 110 20 0 0 20 7 0')
        self.assertEqual((100,60,10,10),a)
        self.assertIsNone(c.cpu_percent(None,a));self.assertEqual(30,c.cpu_percent(a,b))
        self.assertIsNone(c.cpu_percent(b,a));self.assertIsNone(c.cpu_counters('cpu -1 0 0 0 0 0 0 0'))
    def test_memory_available_not_free_and_invalid_is_unknown(self):
        self.assertEqual((70*1024,100*1024),c.memory('MemTotal: 100 kB\nMemFree: 2 kB\nMemAvailable: 30 kB'))
        for raw in [None,'MemTotal: 100 kB','MemTotal: 1 kB\nMemAvailable: 2 kB','MemTotal: 99999999999999999 kB\nMemAvailable: 0 kB']:
            self.assertEqual((None,None),c.memory(raw))
    def test_gpu_only_fixed_args_bounded_exact_rows(self):
        class Result:returncode=0;stdout='0, 100, 1024, 2048, 73\n'
        with patch.object(c.subprocess,'run',return_value=Result()) as run:
            self.assertEqual([(0,100,1073741824,2147483648,73)],c.gpu())
            self.assertEqual('nvidia-smi',run.call_args.args[0][0]);self.assertFalse(run.call_args.kwargs.get('shell',False));self.assertEqual(2,run.call_args.kwargs['timeout'])
        for text in ['0, 101, 1, 2, 20','0, 0, 3, 2, 20','0, 0, 1, 2, 20\n0, 0, 1, 2, 20','N/A','x'*8193]:
            Result.stdout=text
            with patch.object(c.subprocess,'run',return_value=Result()):self.assertEqual([],c.gpu())
        with patch.object(c.subprocess,'run',side_effect=FileNotFoundError()):self.assertEqual([],c.gpu())
    def test_disk_unavailable_does_not_become_zero(self):
        with patch.object(c.os,'statvfs',side_effect=OSError(),create=True):self.assertEqual((None,None),c.disk('/probe/system'))
    def test_sample_requires_real_mount_and_labels_each_scope(self):
        def read(path,*args):
            return {'/host/boot_id':'1'*36,'/host/proc/stat':'cpu 1 0 1 8 0 0 0 0','/host/proc/meminfo':'MemTotal: 100 kB\nMemAvailable: 30 kB'}.get(path)
        with patch.object(c,'read_small',side_effect=read),patch.object(c,'disk',return_value=(50,100)),patch.object(c,'gpu',return_value=[]):
            value,_=c.sample(None)
        self.assertEqual('host',value['resource']['sourceScope']);self.assertIsNone(value['metrics'][0]['value'])
        self.assertTrue(all(m['sourceScope']=='host' for m in value['metrics']))
        self.assertEqual('/data',value['metrics'][5]['mountPoint']);self.assertEqual('unavailable',value['metrics'][-1]['status'])
        self.assertIsNone(value['metrics'][-1]['value']);self.assertIsNone(value['metrics'][-1]['observedAtUtc'])
        with patch.object(c,'read_small',return_value=None):
            with self.assertRaisesRegex(RuntimeError,'HostIdentityMountMissing'):c.sample(None)
    def test_atomic_write_and_failed_rename_preserve_previous_and_only_own_cleanup(self):
        with tempfile.TemporaryDirectory() as td,patch.object(c,'OUTPUT',Path(td)/'host.snapshot.json'):
            c.write_snapshot({'revision':1});self.assertEqual({'revision':1},json.loads(c.OUTPUT.read_bytes()))
            unknown=Path(td)/'host.snapshot.unknown.pending';unknown.write_text('untouched')
            with patch.object(c.os,'replace',side_effect=OSError('synthetic')):
                with self.assertRaises(OSError):c.write_snapshot({'revision':2})
            self.assertEqual({'revision':1},json.loads(c.OUTPUT.read_bytes()));self.assertEqual('untouched',unknown.read_text())
            self.assertEqual([unknown],list(Path(td).glob('*.pending')))
    def test_budget_rejected_before_file_mutation(self):
        with tempfile.TemporaryDirectory() as td,patch.object(c,'OUTPUT',Path(td)/'host.snapshot.json'):
            with self.assertRaisesRegex(RuntimeError,'HostSnapshotBudgetExceeded'):c.write_snapshot({'x':'a'*32768})
            self.assertEqual([],list(Path(td).iterdir()))

if __name__=='__main__':unittest.main()
