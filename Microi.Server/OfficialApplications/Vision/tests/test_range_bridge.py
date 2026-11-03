import hashlib
import http.client
from pathlib import Path
import socket
import struct
import subprocess
import sys
import tempfile
import time
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'edge'))
from range_bridge import RangeBridge, decode_via_bridge, command, frame_timestamp
from remote_media import TrustedObject, RangeReader

class Source:
    def __init__(self,data):self.data=data
    def fetch(self,start,end):return self.data[start:end+1]

def reader(data):
    size=1024*1024
    obj=TrustedObject('tenant','owner','a'*32,'https://example.test','/fixture.mp4',len(data),
        hashlib.sha256(data).hexdigest(),size,tuple(hashlib.sha256(data[i:i+size]).hexdigest() for i in range(0,len(data),size)),2,time.time()+90)
    return RangeReader(obj,Source(data))

def atom(kind,payload):return struct.pack('>I',len(payload)+8)+kind+payload
def external_dref(data):
    def rewrite(blob):
        result=b'';offset=0
        while offset<len(blob):
            size,kind=struct.unpack('>I4s',blob[offset:offset+8]);payload=blob[offset+8:offset+size]
            if kind in (b'moov',b'trak',b'mdia',b'minf',b'dinf'):payload=rewrite(payload)
            if kind==b'dref':
                path=b'external.mp4'
                alias=b'\0'*10+b'\0'*28+b'\0'*12+bytes([len(path)])+path.ljust(63,b'\0')+b'\0'*16+struct.pack('>HH',1,1)+b'\0'*16
                alias+=struct.pack('>HH',2,len(path))+path+(b'\0' if len(path)%2 else b'')+struct.pack('>HH',65535,0)
                payload=b'\0'*4+struct.pack('>I',1)+atom(b'alis',b'\0'*4+alias)
            result+=atom(kind,payload);offset+=size
        return result
    return rewrite(data)

class RangeBridgeTests(unittest.TestCase):
    def test_long_video_pts_uses_integer_timebase_not_lossy_log_decimal(self):
        log=b'config in time_base: 1/90000, frame_rate: 15/1\nn: 0 pts: 307122000 pts_time:3412.47'
        self.assertAlmostEqual(frame_timestamp(log),3412.466666666667,places=10)
        with self.assertRaises(ValueError):frame_timestamp(b'n: 0 pts: 307122000 pts_time:3412.47')
    def test_fixed_path_only_ranges_methods_cleanup(self):
        data=b'fixture-contents'
        with RangeBridge(reader(data)) as bridge:
            address=bridge.server.server_address
            def request(method,path,headers={}):
                c=http.client.HTTPConnection(*address,timeout=2)
                try:c.request(method,path,headers=headers);r=c.getresponse();return r.status,r.read()
                finally:c.close()
            self.assertEqual(request('GET',bridge.path,{'Range':'bytes=2-6'}),(206,data[2:7]))
            self.assertEqual(request('HEAD',bridge.path),(200,b''))
            for path in [bridge.path+'?url=x','/other','//'+bridge.path[1:]]:
                self.assertEqual(request('GET',path)[0],404)
            self.assertEqual(request('POST',bridge.path)[0],405)
            self.assertEqual(request('GET',bridge.path,{'Range':'bytes=0-2,4-6'})[0],416)
        self.assertFalse(bridge.thread.is_alive());self.assertTrue(bridge.reader.closed)
        with self.assertRaises(OSError):socket.create_connection(address,timeout=.1)

    def test_real_ffmpeg_seek_pts_and_external_dref_disabled(self):
        import imageio_ffmpeg
        ff=imageio_ffmpeg.get_ffmpeg_exe()
        # 两秒320x180协议夹具，非客户录像/识别准确率；临时文件随用例退出回收。
        with tempfile.TemporaryDirectory(prefix='vision-1911-bridge-') as folder:
            video=Path(folder)/'fixture.mp4'
            generated=subprocess.run([ff,'-nostdin','-hide_banner','-loglevel','error','-f','lavfi',
                '-i','testsrc2=size=320x180:rate=25','-t','2','-c:v','libx264','-preset','ultrafast',
                '-threads','1','-g','25','-pix_fmt','yuv420p',str(video)],capture_output=True,timeout=10)
            self.assertEqual(generated.returncode,0)
            data=video.read_bytes()
            result=decode_via_bridge(ff,reader(data),1.01)
            self.assertAlmostEqual(result['time'],1.04,places=3)
            self.assertTrue(result['jpeg'].startswith(b'\xff\xd8'))
            crafted=external_dref(data)
            with RangeBridge(reader(crafted)) as safe:
                r=subprocess.run(command(ff,safe.url,0),capture_output=True,timeout=10)
                self.assertIn(b'Skipped opening external track',r.stderr)
                self.assertEqual(safe.rejected_paths,0)
            # 正对照证明夹具真的包含可解析外链：仅在用例打开dref，桥仍拒绝固定路径之外访问。
            with RangeBridge(reader(crafted)) as control:
                args=command(ff,control.url,0);args[args.index('-enable_drefs')+1]='1'
                r=subprocess.run(args,capture_output=True,timeout=10)
                self.assertGreater(control.rejected_paths,0)
                self.assertNotEqual(r.returncode,0)

if __name__=='__main__':unittest.main()
