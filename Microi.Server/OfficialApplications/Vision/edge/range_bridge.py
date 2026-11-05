"""单个解码作业的环回IO桥；只把固定可信RangeReader交给已有FFmpeg。"""
import http.server
import math
import os
import re
import secrets
import socket
import subprocess
import threading
import time
from remote_media import MediaReadError, require


class RangeBridge:
    def __init__(self, reader, *, close_reader=True):
        self.reader = reader
        self.close_reader = close_reader
        self.path = '/' + secrets.token_hex(32) + '.mp4'
        self.lock = threading.Lock()
        self.slots = threading.BoundedSemaphore(2)
        self.requests = self.sent_bytes = self.rejected_paths = 0
        self.stopping = threading.Event()
        self.server = self.thread = None
        self.clients, self.client_lock = set(), threading.Lock()

    def __enter__(self):
        bridge = self
        class Server(http.server.ThreadingHTTPServer):
            daemon_threads = False
            request_queue_size = 2
            def handle_error(self, request, client_address): pass
            def process_request(self,request,client_address):
                if not bridge.slots.acquire(blocking=False):self.shutdown_request(request);return
                try:super().process_request(request,client_address)
                except BaseException:bridge.slots.release();raise
            def process_request_thread(self,request,client_address):
                try:super().process_request_thread(request,client_address)
                finally:bridge.slots.release()
        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = 'HTTP/1.1'
            def log_message(self, *args): pass
            def setup(self):
                super().setup()
                self.connection.settimeout(2)
                with bridge.client_lock: bridge.clients.add(self.connection)
            def finish(self):
                try: super().finish()
                finally:
                    with bridge.client_lock: bridge.clients.discard(self.connection)
            def deny(self, code):
                self.send_response(code); self.send_header('Content-Length','0')
                self.send_header('Connection','close'); self.end_headers()
                self.close_connection = True
            def do_POST(self): self.deny(405)
            do_PUT = do_DELETE = do_OPTIONS = do_POST
            def do_HEAD(self): self.serve(True)
            def do_GET(self): self.serve(False)
            def serve(self, head):
                try:
                    # 绝不把请求路径解释为上游地址，query/双斜线/编码别名均不接受。
                    raw_target = self.requestline.split(' ',2)[1]
                    if self.client_address[0] != '127.0.0.1' or self.path != bridge.path or raw_target != bridge.path:
                        bridge.rejected_paths += 1
                        self.deny(404);return
                    if (self.headers.get('Host') != f'127.0.0.1:{bridge.server.server_port}'
                            or self.headers.get('Content-Length') not in (None,'0')
                            or self.headers.get('Transfer-Encoding')):
                        self.deny(400);return
                    with bridge.lock:
                        bridge.reader._check()
                        if bridge.stopping.is_set() or bridge.requests >= 32:self.deny(429);return
                        bridge.requests += 1
                        raw = self.headers.get('Range')
                        match = re.fullmatch(r'bytes=(\d+)-(\d*)',raw or '')
                        if raw and not match:self.deny(416);return
                        start = int(match[1]) if match else 0
                        end = min(bridge.reader.obj.size-1,int(match[2])) if match and match[2] else bridge.reader.obj.size-1
                        if not 0 <= start <= end < bridge.reader.obj.size:self.deny(416);return
                        self.send_response(206 if match else 200)
                        self.send_header('Content-Length',str(end-start+1))
                        self.send_header('Content-Type','video/mp4')
                        self.send_header('Accept-Ranges','bytes')
                        self.send_header('Cache-Control','no-store')
                        self.send_header('Connection','close')
                        if match:self.send_header('Content-Range',f'bytes {start}-{end}/{bridge.reader.obj.size}')
                        self.end_headers();self.close_connection=True
                        if head:return
                        bridge.reader.seek(start)
                        remaining=end-start+1
                        while remaining and not bridge.stopping.is_set():
                            bridge.reader._check()
                            # 上游下载预算和桥发送预算同时约束，重复seek不能无限重放缓存。
                            if bridge.sent_bytes >= 64*1024**2:raise MediaReadError('BridgeReadBudgetExceeded')
                            block=bridge.reader.read(min(32768,remaining,64*1024**2-bridge.sent_bytes))
                            if not block:raise MediaReadError('BridgeUnexpectedEnd')
                            self.wfile.write(block);self.wfile.flush()
                            remaining-=len(block);bridge.sent_bytes+=len(block)
                except (OSError,MediaReadError):
                    self.close_connection=True
        self.server=Server(('127.0.0.1',0),Handler)
        self.thread=threading.Thread(target=self.server.serve_forever,kwargs={'poll_interval':.05},daemon=True)
        self.thread.start()
        return self

    @property
    def url(self):return f'http://127.0.0.1:{self.server.server_port}{self.path}'

    def __exit__(self,*args):
        self.stopping.set()
        with self.client_lock:
            clients=list(self.clients)
        for client in clients:
            try:client.shutdown(socket.SHUT_RDWR)
            except OSError:pass
            client.close()
        self.server.shutdown();self.server.server_close();self.thread.join(timeout=2)
        if self.close_reader:self.reader.close()


def command(ffmpeg, url, seconds):
    # 输入固定为本作业环回URL，禁外部dref和其它demuxer；输出只允许管道。
    require(re.fullmatch(r'http://127\.0\.0\.1:\d{1,5}/[a-f0-9]{64}\.mp4',url), 'BridgeUrlInvalid')
    require(type(seconds) in (int,float) and math.isfinite(seconds) and 0<=seconds<=86400, 'InvalidFrameTime')
    return [str(ffmpeg),'-nostdin','-hide_banner','-loglevel','info','-max_alloc','67108864',
            '-threads','2','-filter_threads','1','-max_pixels','8294400',
            '-protocol_whitelist','http,tcp','-format_whitelist','mov','-f','mov',
            '-enable_drefs','0','-use_absolute_path','0','-rw_timeout','10000000','-ss',str(seconds),
            '-copyts','-i',url,'-map','0:v:0','-frames:v','1','-an','-sn','-dn',
            '-vf',r'scale=min(3840\,iw):-2,showinfo','-fps_mode','passthrough',
            '-protocol_whitelist','pipe','-f','image2pipe','-c:v','mjpeg','-q:v','2','pipe:1']

def frame_timestamp(log):
    # showinfo 的 pts_time 使用有限有效位；长录像必须由整数PTS和有理time_base还原，
    # 否则数毫秒截断可能错过浏览器实际解码帧，不能把日志近似值当精确时间戳。
    base=re.search(rb'config in time_base:\s*(\d+)/(\d+)',log)
    stamp=re.search(rb'\bn:\s*0\s+pts:\s*(\d+)\s+pts_time:',log)
    require(base is not None and stamp is not None,'MissingFrameTimestamp')
    numerator,denominator,pts=map(int,(base[1],base[2],stamp[1]))
    require(0<numerator<=10**9 and 0<denominator<=10**9 and 0<=pts<2**63,'InvalidFrameTimestamp')
    return pts*numerator/denominator


def decode_via_bridge(ffmpeg, reader, seconds, *, timeout=20, close_reader=True):
    require(0<=seconds<reader.obj.duration,'InvalidFrameTime')
    environment={k:v for k,v in os.environ.items() if k.lower() not in ('http_proxy','https_proxy','all_proxy','no_proxy')}
    process=None;readers=[]
    with RangeBridge(reader,close_reader=close_reader) as bridge:
        output,error=bytearray(),bytearray();overflow=threading.Event()
        def collect(pipe,target,limit):
            try:
                while True:
                    data=pipe.read(8192)
                    if not data:break
                    if len(target)+len(data)>limit:overflow.set();break
                    target.extend(data)
            finally:pipe.close()
        try:
            process=subprocess.Popen(command(ffmpeg,bridge.url,seconds),stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=environment,shell=False)
            readers=[threading.Thread(target=collect,args=(process.stdout,output,8*1024**2),daemon=True),
                     threading.Thread(target=collect,args=(process.stderr,error,256*1024),daemon=True)]
            for thread in readers:thread.start()
            deadline=time.monotonic()+timeout
            while process.poll() is None:
                reader._check()
                require(not overflow.is_set(),'DecodeOutputExceeded')
                require(time.monotonic()<deadline,'DecodeTimeout')
                time.sleep(.02)
            for thread in readers:thread.join(timeout=2)
            require(not any(t.is_alive() for t in readers) and not overflow.is_set(),'DecodeOutputExceeded')
            require(process.returncode==0 and output[:2]==b'\xff\xd8','RemoteFrameDecodeFailed')
            actual=frame_timestamp(error)
            require(0<=actual-seconds<=.15,'FrameTimestampGap')
            return {'time':actual,'requestedTime':seconds,'jpeg':bytes(output),
                    'assetId':reader.obj.asset_id,'objectId':reader.obj.object_id,'sourceSha256':reader.obj.sha256,
                    'downloadedBytes':reader.downloaded_bytes,'bridgeBytes':bridge.sent_bytes}
        finally:
            # 只结束本函数直接创建的解码进程，绝不按进程名清理其它FFmpeg/用户服务。
            if process is not None and process.poll() is None:
                process.kill();process.wait(timeout=3)
            for thread in readers:thread.join(timeout=3)


def native_command(ffmpeg, url, seconds):
    """与旧JPEG通道隔离；检测前只变换像素格式，不缩放、不做有损编码。"""
    args = command(ffmpeg, url, seconds)
    args.insert(args.index('-i'), '-noautorotate')
    args[args.index('-vf') + 1] = 'format=bgr24,showinfo'
    start = args.index('-f', args.index('-vf'))
    args[start:] = ['-f', 'rawvideo', '-c:v', 'rawvideo', '-pix_fmt', 'bgr24', '-threads:v', '1', 'pipe:1']
    return args


def native_metadata(log):
    # 仅支持已登记的H264方形像素播放件，拒绝猜测旋转/edit-list的坐标含义。
    require(re.search(rb'Video:\s*h264\b', log) is not None, 'NativeCodecUnsupported')
    rotations = re.findall(rb'rotation of\s+(-?[\d.]+)\s+degrees', log)
    require(all(float(value) == 0 for value in rotations), 'NativeRotationUnsupported')
    line = re.search(rb'\bn:\s*0\s+pts:\s*(\d+)\s+pts_time:[^\n]+', log)
    base = re.search(rb'config in time_base:\s*(\d+)/(\d+)', log)
    require(line is not None and base is not None, 'MissingFrameTimestamp')
    dimensions = re.search(rb'\bs:(\d+)x(\d+)\b', line[0])
    sar = re.search(rb'\bsar:(\d+)/(\d+)\b', line[0])
    require(re.search(rb'\bfmt:bgr24\b', line[0]) is not None, 'NativePixelFormatUnsupported')
    require(dimensions is not None and sar is not None and sar[1] == sar[2]
            and int(sar[1]) > 0, 'NativeAspectUnsupported')
    width, height = map(int, dimensions.groups())
    numerator, denominator, pts = map(int, (base[1], base[2], line[1]))
    require(16 <= min(width, height) and max(width, height) <= 8192
            and width * height <= 8294400, 'NativeFrameDimensionsInvalid')
    require(0 < numerator <= 10**9 and 0 < denominator <= 10**9 and 0 <= pts < 2**63,
            'InvalidFrameTimestamp')
    return {'width': width, 'height': height, 'pts': pts,
            'timeBase': {'num': numerator, 'den': denominator}, 'time': pts * numerator / denominator}


def decode_native_via_bridge(ffmpeg, reader, seconds, *, timeout=20, close_reader=True):
    require(type(seconds) in (int, float) and math.isfinite(seconds)
            and 0 <= seconds < reader.obj.duration, 'InvalidFrameTime')
    require(type(timeout) in (int, float) and 0 < timeout <= 20, 'InvalidDecodeTimeout')
    environment = {k: v for k, v in os.environ.items()
                   if k.lower() not in ('http_proxy', 'https_proxy', 'all_proxy', 'no_proxy')}
    process, threads = None, []
    with RangeBridge(reader, close_reader=close_reader) as bridge:
        output, error, overflow = bytearray(), bytearray(), threading.Event()

        def collect(pipe, target, limit):
            try:
                while True:
                    block = pipe.read(8192)
                    if not block:
                        break
                    if len(target) + len(block) > limit:
                        overflow.set()
                        break
                    target.extend(block)
            finally:
                pipe.close()

        try:
            process = subprocess.Popen(native_command(ffmpeg, bridge.url, seconds),
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                env=environment, shell=False)
            threads = [threading.Thread(target=collect, args=(process.stdout, output, 8294400 * 3), daemon=True),
                       threading.Thread(target=collect, args=(process.stderr, error, 256 * 1024), daemon=True)]
            for thread in threads:
                thread.start()
            deadline = time.monotonic() + timeout
            while process.poll() is None:
                reader._check()
                require(not overflow.is_set(), 'DecodeOutputExceeded')
                require(time.monotonic() < deadline, 'DecodeTimeout')
                time.sleep(.02)
            for thread in threads:
                thread.join(timeout=2)
            require(not any(thread.is_alive() for thread in threads) and not overflow.is_set(), 'DecodeOutputExceeded')
            require(process.returncode == 0, 'NativeFrameDecodeFailed')
            metadata = native_metadata(error)
            require(len(output) == metadata['width'] * metadata['height'] * 3, 'NativeFrameBytesMismatch')
            require(0 <= metadata['time'] - seconds <= .15, 'FrameTimestampGap')
            return {**metadata, 'requestedTime': seconds, 'bgr': bytes(output),
                    'assetId': reader.obj.asset_id, 'objectId': reader.obj.object_id,
                    'sourceSha256': reader.obj.sha256, 'downloadedBytes': reader.downloaded_bytes,
                    'bridgeBytes': bridge.sent_bytes}
        finally:
            # HTTP取消只能协作标记；必须回收本作业FFmpeg及读线程后才允许下一原帧。
            if process is not None and process.poll() is None:
                process.kill()
                process.wait(timeout=3)
            for thread in threads:
                thread.join(timeout=3)
