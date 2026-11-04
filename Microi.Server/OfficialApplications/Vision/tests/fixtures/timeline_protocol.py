"""仅协议夹具：真实Python签名/队列与Node中的V8入口互通，不连接网络或加载模型。"""
import asyncio,base64,json,sys,tempfile
import traceback
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'edge'))
from timeline_service import TimelineService
from behavior_jobs import BehaviorJobs,MODEL_ALIAS
from timeline_faces import TimelineFaces


def emit(value):print(json.dumps(value,separators=(',',':')),flush=True)


async def main():
    setup=json.loads(sys.stdin.readline());config={'api':'https://api.example.test','tenant':'itdos',
        'signing_key':setup['key'],'ollama':'http://behavior:11434','behavior_model':MODEL_ALIAS,
        'behavior_digest':'d'*64,'behavior_mode':'candidate'}
    accepted=[];release=asyncio.Event();entered=asyncio.Event()
    async def platform(context,payload):
        emit({'kind':'platform','request':payload});reply=json.loads(await asyncio.to_thread(sys.stdin.readline))
        if reply.get('Code')!=1:raise RuntimeError('PlatformFixtureRejected:'+str(reply.get('Msg')))
        if payload['Action']=='AcceptFrame':accepted.append(payload)
        return reply['Data']
    async def review(image,frame):
        entered.set();await release.wait()
        assert image==base64.b64encode(b'\xff\xd8protocol-fixture').decode()
        return {'detections':[dict(d,helmet=True,phoneUse=None,photographing=None,behaviorScore=.94) for d in frame['detections']],
                'behaviorModel':MODEL_ALIAS,'behaviorDigest':config['behavior_digest']}
    class NoNetwork:
        def __init__(self,obj):pass
        def fetch(self,*args):raise AssertionError('NoNetworkInProtocolFixture')
    def decode(*args,**kwargs):return {'jpeg':b'\xff\xd8protocol-fixture','time':1.04}
    private_calls=[]
    def extract(image,detections,capture):
        assert setup.get('faces') is True and capture is True
        return [{'index':0,'embedding':[1]+[0]*127,'cropBase64':'private-fixture-image'}]
    async def private(owner,context,payload):
        private_calls.append(payload)
        if payload['action']=='MatchFaces':return {'Matches':[{'index':0,'subjectId':'employee-1','identityQuality':'Qualified','similarity':.82}]}
        return {'Matches':[{'index':0,'gallerySubjectId':'gallery-1'}],'samplesAdded':1}
    with tempfile.TemporaryDirectory(prefix='vision-protocol-') as directory,ThreadPoolExecutor(max_workers=1) as pool:
        jobs=BehaviorJobs(config,Path(directory)/'jobs.sqlite',review,{})
        await jobs.start()
        service=TimelineService(config,lambda image:{'model':setup['model'],'valid':True,'detections':[setup['detection']]},
            asyncio.Lock(),pool,lambda:setup['model'],'fixture',platform_call=platform,decoder=decode,transport=NoNetwork,behavior_jobs=lambda:jobs,
            faces=TimelineFaces(extract,private,RuntimeError))
        # 仅测试夹具输出合成合同错误，生产节点继续只返回固定错误码。
        original_prepare=service.jobs.prepare_frame
        prepared=[]
        async def diagnosed(*args):
            try:
                value=await original_prepare(*args);prepared.append(value);return value
            except Exception:traceback.print_exc(file=sys.stderr);raise
        service.jobs.prepare_frame=diagnosed
        await service.jobs.start()
        try:
            created=await service.submit('user',{'assetId':setup['asset'],'session':'session-one','generation':1,'sequenceStart':1,'times':[1]},'Bearer fixture-only')
            await asyncio.wait_for(service.jobs.queue.join(),5)
            window=service.jobs.read('user',created['id'])
            assert window['status']=='Completed',(window.get('error'),prepared)
            await asyncio.wait_for(entered.wait(),1)
            candidate=window['frames'][0]['behaviorReview']['job']
            assert jobs.read('user',candidate['id'])['status']=='Running'
            release.set()
            for _ in range(200):
                result=jobs.read('user',candidate['id'])
                if result['status']=='Completed':break
                await asyncio.sleep(.005)
            assert result['status']=='Completed'
            emit({'kind':'done','window':window,'candidate':candidate,'review':result,'original':accepted[0],
                  'personCompletedBeforeBehavior':True,'imageReleased':not jobs._images,
                  'privateActions':[p['action'] for p in private_calls],
                  'privateFrameId':next((p['frameId'] for p in private_calls if p['action']=='CaptureFaces'),None)})
        finally:release.set();await service.jobs.close();await jobs.close()


asyncio.run(main())
