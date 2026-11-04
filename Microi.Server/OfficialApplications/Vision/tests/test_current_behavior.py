"""当前原帧候选的真实队列边界；使用合成复核器，不宣称视觉准确率。"""
import asyncio,base64,hashlib,json,pathlib,sys,tempfile,time,unittest
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
from behavior_jobs import BehaviorJobs,BehaviorJobError,MODEL_ALIAS
from current_behavior import CurrentBehavior

class CurrentBehaviorTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp=tempfile.TemporaryDirectory();self.frames={};self.config={'tenant':'test-tenant','ollama':'http://test','behavior_model':MODEL_ALIAS,'behavior_digest':'a'*64,'signing_key':'synthetic-key','behavior_mode':'candidate'}
        self.error=None
        async def review(image,data):return {**data,'behaviorModel':MODEL_ALIAS,'behaviorDigest':'a'*64,'reviewedPeople':0 if self.error else 1,**({'behaviorErrorCode':self.error} if self.error else {})}
        self.jobs=BehaviorJobs(self.config,pathlib.Path(self.temp.name)/'jobs.sqlite',review,self.frames);await self.jobs.start();self.bridge=CurrentBehavior(self.config,self.jobs,self.frames)
    async def asyncTearDown(self):await self.jobs.close();self.temp.cleanup()
    def remember(self,width=.3,height=.7):
        image=base64.b64encode(b'synthetic image').decode();located={'valid':True,'session':'session-current','sequence':1,'time':935.,'wallTimeMs':round(time.time()*1000),'frameId':'b'*32,'imageSha256':hashlib.sha256(image.encode()).hexdigest(),'model':'person-test','modelSha256':'c'*64,'width':1280,'height':720,'people':[{'box':{'x':.1,'y':.1,'w':width,'h':height},'score':.95}],'phones':[]}
        return self.bridge.remember('alice',{'behavior':True,'image':image},located)
    async def terminal(self,id):
        for _ in range(100):
            value=self.jobs.read('alice',id)
            if value['status'] not in ('Queued','Running'):return value
            await asyncio.sleep(.005)
        self.fail('not terminal')
    async def test_owner_cache_binding_and_current_result_never_promoted(self):
        id=self.remember()
        with self.assertRaises(BehaviorJobError):self.bridge.submit('bob',{'reviewFrameId':id})
        with self.assertRaises(BehaviorJobError):self.bridge.submit('alice',{'reviewFrameId':id,'detections':[]})
        result=self.bridge.submit('alice',{'reviewFrameId':id});self.assertEqual(result['kind'],'CurrentFrame');self.assertEqual(result['sourceTime'],935.)
        done=await self.terminal(result['id']);self.assertEqual(done['status'],'Completed');frame=json.loads(done['result']['observation']);self.assertEqual(frame['action'],'ReviewCurrent');self.assertEqual(frame['time'],935.);self.assertEqual(frame['validationStatus'],'Unvalidated');self.assertEqual(frame['frameId'],id)
    async def test_distant_head_is_detail_insufficient_without_job(self):
        id=self.remember(.03,.1);state=self.bridge.submit('alice',{'reviewFrameId':id});self.assertEqual(state['status'],'DetailInsufficient');self.assertNotIn('id',state);self.assertEqual(len(self.jobs._images),0)
    async def test_timeout_is_not_reported_as_missing_model_or_completed(self):
        self.error='ReviewTimedOut';state=self.bridge.submit('alice',{'reviewFrameId':self.remember()});done=await self.terminal(state['id']);self.assertEqual(done['status'],'Failed');self.assertEqual(done['errorCode'],'ReviewTimedOut');self.assertNotIn('result',done)
    async def test_expired_frame_cannot_be_reused(self):
        id=self.remember();self.frames[id]['expires']=0
        with self.assertRaises(BehaviorJobError):self.bridge.submit('alice',{'reviewFrameId':id})
if __name__=='__main__':unittest.main()
