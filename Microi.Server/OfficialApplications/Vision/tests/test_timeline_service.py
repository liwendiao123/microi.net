import asyncio,base64,hashlib,hmac,json,time,sys,unittest
import tempfile
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'edge'))
from timeline_service import TimelineService
from timeline_jobs import TimelineError
from remote_media import MediaReadError,RangeReader,verify_grant

KEY='fixture-signing-only-not-runtime-secret'
DATA=b'fixed-fixture-not-video'
MODEL='fixed-model+pipeline-v1'
BODY={'assetId':'a'*32,'session':'test-session','generation':1,'sequenceStart':1,'times':[1,2]}

class TimelineServiceTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.pool=ThreadPoolExecutor(max_workers=1);self.calls=[];self.contexts=[];self.decoded=[]
        self.review_policy=None
        async def platform(context,payload):
            self.calls.append(payload);self.contexts.append(context)
            if payload['Action']=='Grant':
                raw=payload['NodeRequest'];self.assertEqual(payload['Signature'],base64.b64encode(hmac.new(KEY.encode(),('VisionMediaGrant/1\n'+raw).encode(),hashlib.sha256).digest()).decode())
                request=json.loads(raw);self.assertEqual(request['Model'],MODEL)
                binding={'assetId':request['AssetId'],'objectId':'object-'+'a'*32,'sourceSha256':hashlib.sha256(DATA).hexdigest(),
                    'session':request['SessionNo'],'generation':request['Generation'],'sequenceStart':request['SequenceStart'],'model':MODEL,'rulesSha256':'b'*64}
                value={'schema':'VisionRemoteObject/1','tenant':'tenant','owner':'owner','assetId':request['AssetId'],'objectId':binding['objectId'],
                    'storageBindingHash':'c'*64,'expiresAt':int(time.time())+110,'binding':binding,
                    'object':{'origin':'https://media.example.test:1120','path':'/public/D22_A.mp4','size':len(DATA),'sha256':binding['sourceSha256'],
                              'blockBytes':16777216,'blockHashes':[binding['sourceSha256']],'duration':60,'timelineStartSeconds':0}}
                if self.review_policy is not None:value['reviewPolicy']=self.review_policy
                raw=json.dumps(value);return {'grant':raw,'signature':base64.b64encode(hmac.new(KEY.encode(),('VisionRemoteObject/1\n'+raw).encode(),hashlib.sha256).digest()).decode(),'binding':binding}
            raw=payload['Observation'];self.assertEqual(payload['Signature'],base64.b64encode(hmac.new(KEY.encode(),raw.encode(),hashlib.sha256).digest()).decode())
            frame=json.loads(raw);self.assertEqual(frame['action'],'TimelineFrame')
            self.assertNotIn('image',frame);self.assertNotIn('embedding',raw)
            return {'accepted':True,**{key:frame[key] for key in ['assetId','objectId','sourceSha256','session','generation','sequence','model','rulesSha256','time','valid']},
                    'result':{'sequence':frame['sequence'],'time':frame['time'],'people':[],'formalBehaviorCount':0}}
        class Transport:
            def __init__(self,obj):self.obj=obj
            def fetch(self,start,end):return DATA[start:end+1]
        def decoder(ff,reader,t,**kwargs):
            reader.seek(0);self.assertEqual(reader.read(2),DATA[:2]);self.decoded.append(reader)
            return {'jpeg':b'\xff\xd8fixture','time':t+.04}
        self.service=TimelineService({'tenant':'tenant','signing_key':KEY,'api':'https://api.example.test'},
            lambda encoded:{'model':MODEL,'valid':True,'detections':[]},asyncio.Lock(),self.pool,lambda:MODEL,'candidate',
            platform_call=platform,decoder=decoder,transport=Transport)
        await self.service.jobs.start()
    async def asyncTearDown(self):
        await self.service.jobs.close();self.pool.shutdown()
    async def test_real_adapter_signed_grant_frame_accept_and_private_context_cleanup(self):
        submitted=await self.service.submit('owner',BODY,'Bearer fixture-token')
        self.assertEqual(submitted['status'],'Queued');await self.service.jobs.queue.join()
        result=self.service.jobs.read('owner',submitted['id'])
        self.assertEqual(result['status'],'Completed');self.assertEqual(len(result['frames']),2)
        self.assertEqual([x['Action'] for x in self.calls],['Grant','AcceptFrame','AcceptFrame'])
        self.assertEqual(result['frames'][0]['time'],1.04);self.assertNotIn('fixture-token',json.dumps(result))
        self.assertTrue(all(not ctx for ctx in self.contexts));self.assertTrue(all(r.closed for r in self.decoded))
        self.assertIs(self.decoded[0],self.decoded[1]);self.assertEqual(self.decoded[0].downloaded_bytes,len(DATA))
    async def test_browser_url_model_or_missing_direct_auth_rejected_before_platform(self):
        for body,auth in [({**BODY,'model':'evil'},'Bearer fixture'),({**BODY,'url':'https://evil'},'Bearer fixture'),(BODY,'')]:
            with self.assertRaises(TimelineError):await self.service.submit('owner',body,auth)
        self.assertEqual(self.calls,[])
    async def test_busy_before_second_platform_grant(self):
        original=self.service.jobs.prepare_frame;gate=asyncio.Event()
        async def wait(*args):await gate.wait();return await original(*args)
        self.service.jobs.prepare_frame=wait
        first=await self.service.submit('owner',BODY,'Bearer fixture')
        with self.assertRaisesRegex(TimelineError,'TimelineBusy'):await self.service.submit('owner',BODY,'Bearer fixture')
        self.assertEqual(len(self.calls),1)
        self.service.jobs.cancel('owner',first['id']);await self.service.jobs.queue.join()

    async def test_terminal_ack_releases_node_record_but_not_platform_projection(self):
        first=await self.service.submit('owner',BODY,'Bearer fixture');await self.service.jobs.queue.join()
        self.assertEqual(self.service.jobs.cancel('owner',first['id'])['status'],'Completed')
        self.assertEqual(len(self.service.jobs.records),0)
        self.assertEqual(len([c for c in self.calls if c['Action']=='AcceptFrame']),2)
        with self.assertRaises(TimelineError):self.service.jobs.read('owner',first['id'])

    async def test_actual_asgi_routes_owner_and_no_relay_token_transport(self):
        import server,httpx
        from unittest.mock import patch
        from fastapi import HTTPException
        async def identity(request):
            if not request.headers.get('authorization'):raise HTTPException(401,'login')
            return 'other' if request.headers.get('authorization')=='Bearer other' else 'owner'
        with patch.object(server,'TIMELINE_SERVICE',self.service),patch.object(server,'identity',identity):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=server.app),base_url='http://test') as client:
                self.assertEqual((await client.post('/timeline-jobs',json=BODY)).status_code,401)
                created=await client.post('/timeline-jobs',json=BODY,headers={'authorization':'Bearer fixture'})
                self.assertEqual(created.status_code,202);self.assertEqual(created.headers['cache-control'],'no-store')
                path='/timeline-jobs/'+created.json()['id']
                self.assertEqual((await client.get(path,headers={'authorization':'Bearer other'})).status_code,404)
                await self.service.jobs.queue.join()
                self.assertEqual((await client.get(path,headers={'authorization':'Bearer fixture'})).json()['status'],'Completed')
                self.assertEqual((await client.delete(path,headers={'authorization':'Bearer fixture'})).status_code,200)
            async def relay_app(scope,receive,send):
                scope['vision_relay_actor']={'Id':'owner'};await server.app(scope,receive,send)
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=relay_app),base_url='http://test') as client:
                self.assertEqual((await client.post('/timeline-jobs',json=BODY,headers={'authorization':'Bearer fixture'})).status_code,409)

    async def test_repeated_cancellation_drains_native_work_before_shared_lock_release(self):
        import threading
        entered=threading.Event();release=threading.Event();cancelled=threading.Event();second=asyncio.Event()
        def native():entered.set();release.wait(3);return 'finished'
        async def held():
            async with self.service.infer_lock:return await self.service._blocking(native,cancelled)
        first=asyncio.create_task(held())
        while not entered.is_set():await asyncio.sleep(.001)
        first.cancel();await asyncio.sleep(.005);first.cancel()
        async def next_job():
            async with self.service.infer_lock:second.set()
        later=asyncio.create_task(next_job());await asyncio.sleep(.01)
        self.assertTrue(cancelled.is_set());self.assertTrue(self.service.infer_lock.locked());self.assertFalse(second.is_set())
        release.set();await asyncio.gather(first,return_exceptions=True);await later
        self.assertTrue(first.cancelled());self.assertTrue(second.is_set());self.assertFalse(self.service.infer_lock.locked())

    async def test_shared_real_candidate_queue_preserves_jpeg_and_does_not_block_person_window(self):
        from behavior_jobs import BehaviorJobs,MODEL_ALIAS
        self.review_policy={'enabled':True,'helmet':True,'phoneUse':True,'photographing':True}
        gate,entered=asyncio.Event(),asyncio.Event();seen=[]
        async def reviewer(image,frame):
            seen.append((image,frame));entered.set();await gate.wait()
            return dict(frame,behaviorModel=MODEL_ALIAS,behaviorDigest='d'*64)
        self.service.infer=lambda image:{'model':MODEL,'valid':True,'detections':[{'label':'person','score':.95,'box':{'x':.1,'y':.1,'w':.5,'h':.8}}]}
        with tempfile.TemporaryDirectory(prefix='microi-timeline-behavior-') as directory:
            config={**self.service.config,'ollama':'http://behavior:11434','behavior_model':MODEL_ALIAS,'behavior_digest':'d'*64,'behavior_mode':'candidate'}
            jobs=BehaviorJobs(config,Path(directory)/'jobs.sqlite',reviewer,{})
            await jobs.start();self.service.candidates.jobs=lambda:jobs
            try:
                created=await self.service.submit('owner',BODY,'Bearer fixture')
                await asyncio.wait_for(self.service.jobs.queue.join(),2)
                done=self.service.jobs.read('owner',created['id'])
                self.assertEqual(done['status'],'Completed');self.assertEqual(len(done['frames']),2)
                await asyncio.wait_for(entered.wait(),1);self.assertFalse(gate.is_set())
                candidate=done['frames'][0]['behaviorReview']['job']
                self.assertEqual(done['frames'][1]['behaviorReview']['status'],'Busy')
                self.assertEqual(jobs.read('owner',candidate['id'])['status'],'Running')
                self.assertEqual(seen[0][0],base64.b64encode(b'\xff\xd8fixture').decode())
                original=json.loads(self.calls[1]['Observation'])
                self.assertEqual(hashlib.sha256(seen[0][0].encode()).hexdigest(),original['imageSha256'])
                self.assertEqual(seen[0][1]['detections'],original['detections'])
                self.assertEqual(candidate['originalObservationSha256'],hashlib.sha256(self.calls[1]['Observation'].encode()).hexdigest())
                gate.set()
                for _ in range(100):
                    reviewed=jobs.read('owner',candidate['id'])
                    if reviewed['status']=='Completed':break
                    await asyncio.sleep(.005)
                self.assertEqual(reviewed['status'],'Completed')
                frame=json.loads(reviewed['result']['observation'])
                for key in ('generation','sequence','time','requestedTime','imageSha256','assetId','objectId','sourceSha256','rulesSha256'):
                    self.assertEqual(frame[key],original[key])
                self.assertEqual((frame['action'],frame['behaviorAssurance'],frame['validationStatus']),('ReviewTimeline','Candidate','Unvalidated'))
                self.assertEqual(frame['originalObservationSha256'],candidate['originalObservationSha256'])
                signature=base64.b64encode(hmac.new(KEY.encode(),reviewed['result']['observation'].encode(),hashlib.sha256).digest()).decode()
                self.assertEqual(reviewed['result']['signature'],signature)
                self.assertEqual(jobs._images,{})
            finally:gate.set();await jobs.close()

if __name__=='__main__':unittest.main()
