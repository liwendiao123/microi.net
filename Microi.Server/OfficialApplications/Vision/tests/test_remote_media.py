import base64
from dataclasses import replace
import hashlib
import hmac
import io
import json
from pathlib import Path
import sys
import unittest
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'edge'))
from remote_media import verify_grant, RangeReader, MediaReadError, HttpsRangeTransport

KEY = 'fixture-key-only-not-a-runtime-secret'
BLOCK = 1024 * 1024
DATA = b'a' * BLOCK + b'b' * BLOCK + b'c' * 31
SOURCE = dict(schema='VisionRemoteObject/1', tenant='iTdos', owner='owner-a', assetId='a'*32, objectId='object-'+ 'a'*32,
              storageBindingHash='b'*64, expiresAt=110,
              object=dict(origin='https://media.example.test:1120', path='/public/video.mp4',
                          size=len(DATA), sha256=hashlib.sha256(DATA).hexdigest(), blockBytes=BLOCK,
                          blockHashes=[hashlib.sha256(DATA[i:i+BLOCK]).hexdigest() for i in range(0, len(DATA), BLOCK)], duration=60,timelineStartSeconds=0))

SOURCE['binding']=dict(assetId=SOURCE['assetId'],objectId=SOURCE['objectId'],sourceSha256=SOURCE['object']['sha256'],session='fixture',generation=1,sequenceStart=1,rulesSha256='d'*64,model='fixed-model')

def grant(change=None):
    value = json.loads(json.dumps(SOURCE))
    if change: change(value)
    raw = json.dumps(value)
    signature = base64.b64encode(hmac.new(KEY.encode(), b'VisionRemoteObject/1\n'+raw.encode(), hashlib.sha256).digest()).decode()
    return verify_grant(raw, signature, tenant='itdos', owner='owner-a', key=KEY,
                        origin='https://media.example.test:1120', storage_binding='b'*64, now=10)

class Fetch:
    def __init__(self, data=DATA): self.data, self.calls = data, []
    def fetch(self, start, end):
        self.calls.append((start, end))
        return self.data[start:end+1]

class RemoteMediaTests(unittest.TestCase):
    def test_private_policies_require_signed_boolean_shape(self):
        self.assertEqual(dict(grant().capture_policy),{'enabled':False})
        obj=grant(lambda v:v.update(capturePolicy={'enabled':True},identityPolicy={'enabled':True}))
        self.assertTrue(dict(obj.capture_policy)['enabled']);self.assertTrue(dict(obj.identity_policy)['enabled'])
        for value in ({'enabled':1},{'enabled':True,'admin':True},True,None):
            with self.subTest(value=value),self.assertRaises(MediaReadError):grant(lambda v:v.update(capturePolicy=value))
    def test_only_signed_same_owner_binding_origin(self):
        self.assertEqual(grant().asset_id, 'a'*32)
        for change in [lambda v:v.update(owner='other'), lambda v:v.update(tenant='other'),
                       lambda v:v.update(storageBindingHash='c'*64), lambda v:v.update(expiresAt=10),
                       lambda v:v.update(objectId=''),lambda v:v['object'].update(timelineStartSeconds=5),
                       lambda v:v['object'].update(origin='https://evil.test')]:
            with self.subTest(change=change), self.assertRaises(MediaReadError): grant(change)

    def test_url_credentials_query_traversal_encoded_path_rejected(self):
        for path in ['/public/../secret', '//evil/a', '/a%2fb', '/a?token=x', '/a#x', '/a\\b', '/a\nb']:
            with self.subTest(path=path), self.assertRaises(MediaReadError): grant(lambda v:v['object'].update(path=path))
        with self.assertRaises(MediaReadError): grant(lambda v:v['object'].update(origin='https://x:y@media.example.test:1120'))

    def test_hashes_required_and_name_case_preserved(self):
        self.assertEqual(grant(lambda v:v['object'].update(path='/public/D22_A.mp4')).path, '/public/D22_A.mp4')
        with self.assertRaises(MediaReadError): grant(lambda v:v['object'].update(blockHashes=[]))

    def test_seek_downloads_only_needed_blocks_and_reuses_cache(self):
        transport = Fetch()
        with RangeReader(grant(), transport, clock=lambda:10) as reader:
            reader.seek(BLOCK+4)
            self.assertEqual(reader.read(7), b'b'*7)
            reader.seek(BLOCK+2); self.assertEqual(reader.read(3), b'bbb')
            self.assertEqual(transport.calls, [(BLOCK, BLOCK*2-1)])
            self.assertEqual(reader.downloaded_bytes, BLOCK)
            self.assertEqual(reader.cached_bytes, BLOCK)
        self.assertEqual(reader.cached_bytes, 0)

    def test_cross_block_tail_seek_and_readinto(self):
        with RangeReader(grant(), Fetch(), clock=lambda:10) as reader:
            reader.seek(-34, io.SEEK_END)
            target=bytearray(34); self.assertEqual(reader.readinto(target), 34)
            self.assertEqual(target, b'b'*3+b'c'*31)
            self.assertEqual(reader.read(1), b'')

    def test_whole_file_and_seek_outside_rejected(self):
        obj=replace(grant(), size=5*BLOCK)
        with RangeReader(obj, Fetch(), clock=lambda:10) as reader:
            with self.assertRaisesRegex(MediaReadError,'ReadRequestTooLarge'): reader.read()
            for offset in [-1, obj.size+1]:
                with self.assertRaises(MediaReadError): reader.seek(offset)

    def test_total_budget_lru_corruption_deadline_cancel(self):
        with RangeReader(grant(), Fetch(), cache_bytes=BLOCK, total_bytes=BLOCK, clock=lambda:10) as reader:
            reader.read(1); reader.seek(BLOCK)
            with self.assertRaisesRegex(MediaReadError,'ReadBudgetExceeded'): reader.read(1)
        with RangeReader(grant(), Fetch(DATA.replace(b'b',b'z')), clock=lambda:10) as reader:
            reader.seek(BLOCK)
            with self.assertRaisesRegex(MediaReadError,'ObjectBlockDigestMismatch'): reader.read(1)
            self.assertEqual(reader.cached_bytes,0)
        now=[10]
        with RangeReader(grant(), Fetch(), clock=lambda:now[0], timeout=1) as reader:
            now[0]=12
            with self.assertRaisesRegex(MediaReadError,'ReadDeadlineExceeded'): reader.read(1)
        with RangeReader(grant(), Fetch(), clock=lambda:10, cancelled=lambda:True) as reader:
            with self.assertRaisesRegex(MediaReadError,'ReaderCancelled'): reader.read(1)

    def test_public_dns_pinned_private_or_mixed_dns_rejected(self):
        def resolver(*args,**kwargs):return [(2,1,6,'',('8.8.8.8',1120))]
        transport=HttpsRangeTransport(grant(),resolver=resolver)
        self.assertEqual(transport.address,'8.8.8.8')
        for addr in ['127.0.0.1','169.254.169.254','10.0.0.1','::1','::ffff:127.0.0.1']:
            with self.subTest(addr=addr),self.assertRaises(MediaReadError):
                HttpsRangeTransport(grant(),resolver=lambda *a,**k:[(2,1,6,'',(addr,1120))])

    def test_range_validation_rejects_before_read_and_closes(self):
        for status, headers in [(302,{}),(200,{}),(206,{'Content-Range':'bytes 0-1/5','Content-Length':'2'}),
                                (206,{'Content-Range':f'bytes 0-1/{len(DATA)}','Content-Length':'100'})]:
            state={'read':False,'closed':False}
            class Response:
                def getheader(self,k,default=None):return headers.get(k,default)
                def read(self,n):state['read']=True;return b'aa'
            Response.status=status
            class Connection:
                def __init__(self,*args):pass
                def connect(self):self.sock=None
                def request(self,*args,**kwargs):pass
                def getresponse(self):return Response()
                def close(self):state['closed']=True
            transport=HttpsRangeTransport(grant(),resolver=lambda *a,**k:[(2,1,6,'',('8.8.8.8',1120))],connection=Connection)
            with self.assertRaises(MediaReadError):transport.fetch(0,1)
            self.assertFalse(state['read']);self.assertTrue(state['closed'])

if __name__=='__main__':unittest.main()
