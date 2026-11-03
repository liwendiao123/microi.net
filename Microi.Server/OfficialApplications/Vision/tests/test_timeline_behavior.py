from dataclasses import replace
from pathlib import Path
import sys,unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'edge'))
from timeline_behavior import TimelineBehavior
from remote_media import TrustedObject

OBJ=TrustedObject('t','o','a'*32,'https://m.example.test','/x.mp4',1,'b'*64,1048576,('c'*64,),60,9999999999,
    review_policy=tuple(sorted({'enabled':True,'helmet':True,'phoneUse':True,'photographing':True}.items())))
FRAME={'valid':True,'session':'s','time':2,'generation':1,'detections':[{'label':'person'}]}
class Jobs:
    def __init__(self):self.calls=[];self.status='Queued'
    def submit(self,owner,body):self.calls.append((owner,body));return {'id':str(len(self.calls)),'status':'Queued','sourceTime':2}
    def read(self,owner,identifier):return {'status':self.status,'sourceTime':2}

class TimelineBehaviorTests(unittest.TestCase):
    def test_same_jpeg_policy_cooldown_and_active_single_job(self):
        jobs=Jobs();clock=[0];scheduler=TimelineBehavior(lambda:jobs,clock=lambda:clock[0])
        first=scheduler.submit('o',OBJ,FRAME,{'observation':'signed','signature':'sig'},'same-jpeg-base64',True)
        self.assertEqual(first['status'],'Queued');self.assertEqual(jobs.calls[0][1]['image'],'same-jpeg-base64')
        clock[0]=31;self.assertEqual(scheduler.submit('o',OBJ,FRAME,{},'x',True)['status'],'Busy')
        jobs.status='Completed';clock[0]=10;self.assertEqual(scheduler.submit('o',OBJ,FRAME,{},'x',True)['status'],'Cooldown')
        clock[0]=32;self.assertEqual(scheduler.submit('o',OBJ,FRAME,{},'x',True)['status'],'Queued');self.assertEqual(len(jobs.calls),2)
    def test_disabled_invalid_empty_and_failure_never_invoke_or_block_person(self):
        jobs=Jobs();scheduler=TimelineBehavior(lambda:jobs)
        for obj,frame,enabled in [(replace(OBJ,review_policy=()),FRAME,True),(OBJ,FRAME,False),(OBJ,{**FRAME,'valid':False},True),(OBJ,{**FRAME,'detections':[]},True)]:
            self.assertIn(scheduler.submit('o',obj,frame,{},'x',enabled)['status'],('Disabled','NotRequired'))
        self.assertEqual(jobs.calls,[])
        jobs.submit=lambda *args:(_ for _ in ()).throw(RuntimeError('private connection string'))
        self.assertEqual(scheduler.submit('o',OBJ,FRAME,{},'x',True),{'status':'Unavailable','errorCode':'CandidateQueueUnavailable'})

    def test_provider_and_previous_job_read_failures_preserve_person_frame(self):
        def fail(*args):raise RuntimeError('private database path')
        scheduler=TimelineBehavior(fail)
        expected={'status':'Unavailable','errorCode':'CandidateQueueUnavailable'}
        self.assertEqual(scheduler.submit('o',OBJ,FRAME,{},'x',True),expected)
        jobs=Jobs();scheduler=TimelineBehavior(lambda:jobs)
        self.assertEqual(scheduler.submit('o',OBJ,FRAME,{},'x',True)['status'],'Queued')
        jobs.read=fail
        self.assertEqual(scheduler.submit('o',OBJ,FRAME,{},'x',True),expected)
        self.assertEqual(len(jobs.calls),1)

if __name__=='__main__':unittest.main()
