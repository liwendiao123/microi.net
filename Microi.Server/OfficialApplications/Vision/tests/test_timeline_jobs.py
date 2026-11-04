import asyncio
from dataclasses import replace
from pathlib import Path
import sys
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'edge'))
from timeline_jobs import TimelineWindows, TimelineError
from remote_media import TrustedObject

OBJ=TrustedObject('tenant','owner','a'*32,'https://example.test','/public/v.mp4',1024,'b'*64,1024,('c'*64,),60,9999999999)
BINDING=dict(assetId=OBJ.asset_id,objectId=OBJ.object_id,sourceSha256=OBJ.sha256,session='test-session',generation=1,sequenceStart=1,rulesSha256='d'*64,model='fixed-model')
OBJ=replace(OBJ,binding=tuple(sorted(BINDING.items())))
def frame(obj,binding,t):return dict(accepted=True,assetId=obj.asset_id,objectId=obj.object_id,sourceSha256=obj.sha256,
    session=binding['session'],generation=binding['generation'],sequence=binding['sequence'],rulesSha256=binding['rulesSha256'],model=binding['model'],time=t,valid=True,result={'time':t,'sequence':binding['sequence'],'people':[]})

class TimelineTests(unittest.IsolatedAsyncioTestCase):
    async def test_submit_immediate_ordered_single_concurrency(self):
        active=maximum=0
        async def prepare(owner,obj,binding,t,context,cancelled):
            nonlocal active,maximum
            active+=1;maximum=max(maximum,active)
            await asyncio.sleep(.001);active-=1
            return frame(obj,binding,t)
        queue=TimelineWindows(prepare,tenant=OBJ.tenant);await queue.start()
        try:
            job=queue.submit('owner',OBJ,BINDING,[0,1,2]);self.assertEqual(job['status'],'Queued')
            await queue.queue.join()
            result=queue.read('owner',job['id']);self.assertEqual(result['status'],'Completed')
            self.assertEqual([f['sequence'] for f in result['frames']],[1,2,3]);self.assertEqual(maximum,1)
            self.assertFalse(result['accuracyValidated'])
        finally:await queue.close()

    async def test_owner_window_limit_and_cancellation_no_late_completion(self):
        started=asyncio.Event();release=asyncio.Event()
        async def prepare(owner,obj,binding,t,context,cancelled):
            started.set()
            try:await release.wait()
            except asyncio.CancelledError:pass
            return frame(obj,binding,t)
        queue=TimelineWindows(prepare,tenant=OBJ.tenant);await queue.start()
        try:
            job=queue.submit('owner',OBJ,BINDING,[0]);await started.wait()
            with self.assertRaises(TimelineError):queue.read('other',job['id'])
            with self.assertRaises(TimelineError):queue.cancel('other',job['id'])
            with self.assertRaises(TimelineError):queue.submit('owner',OBJ,BINDING,[1])
            with self.assertRaises(TimelineError):queue.submit('owner',replace(OBJ,tenant='other'),BINDING,[1])
            queue.cancel('owner',job['id']);await queue.queue.join()
            self.assertEqual(queue.read('owner',job['id'])['status'],'Cancelled')
            self.assertEqual(queue.read('owner',job['id'])['frames'],[])
        finally:await queue.close()

    async def test_bad_return_binding_and_expiry_fail_closed(self):
        async def prepare(owner,obj,binding,t,context,cancelled):return {**frame(obj,binding,t),'sourceSha256':'0'*64}
        now=[0];queue=TimelineWindows(prepare,tenant=OBJ.tenant,clock=lambda:now[0],ttl=1);await queue.start()
        try:
            job=queue.submit('owner',OBJ,BINDING,[0]);await queue.queue.join()
            self.assertEqual(queue.read('owner',job['id'])['status'],'Failed')
            for times in [[2,1],[0,.1],[0,31],[float('nan')],list(range(9))]:
                with self.subTest(times=times),self.assertRaises(TimelineError):queue.submit('owner',OBJ,BINDING,times)
            later=queue.submit('owner',OBJ,BINDING,[0]);now[0]=2
            self.assertEqual(queue.read('owner',later['id'])['status'],'Expired')
            await queue.queue.join()
        finally:await queue.close()

    async def test_upstream_self_cancel_never_completes_zero_or_partial_window(self):
        for cancel_at in [0,1]:
            async def prepare(owner,obj,binding,t,context,cancelled):
                if t==cancel_at:raise asyncio.CancelledError()
                return frame(obj,binding,t)
            queue=TimelineWindows(prepare,tenant=OBJ.tenant);await queue.start()
            try:
                job=queue.submit('owner',OBJ,BINDING,[0,1,2]);await queue.queue.join()
                read=queue.read('owner',job['id'])
                self.assertEqual(read['status'],'Failed');self.assertEqual(read['frames'],[])
                self.assertEqual(read['error'],'TimelineFrameCancelled')
            finally:await queue.close()

if __name__=='__main__':unittest.main()
