"""Real numpy/OpenCV postprocessing, frozen fake NN outputs; no model or network execution."""
import asyncio
import copy
import gc
import hashlib
import inspect
import json
from pathlib import Path
import threading
import sys
import types
import unittest
from unittest.mock import patch
import weakref
from concurrent.futures import ThreadPoolExecutor

HERE=Path(__file__).resolve().parent
FIXTURE=HERE/'fixtures/infer-image-v9.py'
sys.path.insert(0,str(HERE.parent/'edge'))

import numpy as np
import server as edge
from timeline_service import TimelineService
from file_frame_service import FileFrameService
from file_frame_detector import MODEL as FILE_MODEL, MODEL_SHA256 as FILE_SHA

MAIN_THREAD=threading.get_ident()
MODEL='fixed-model+pipeline-v1'

async def wait_thread_event(event):
    async def poll():
        while not event.is_set():await asyncio.sleep(.001)
    await asyncio.wait_for(poll(),1)

async def infer(service,encoded,cancelled):
    if hasattr(service,'_infer_frame'):return await service._infer_frame(encoded,cancelled)
    # Red arm executes the actual old whole-frame mutex path, rather than failing on a missing API.
    async with service.infer_lock:
        if cancelled.is_set():raise asyncio.CancelledError()
        return await service._blocking(lambda:service.infer(encoded),cancelled)

def configure_steps(service,steps):
    service.infer_steps=steps
    def synchronous(encoded):
        plan=steps(encoded)
        try:
            while True:next(plan)
        except StopIteration as done:return done.value
        finally:plan.close()
    service.infer=synchronous

def fake_result():return {'model':MODEL,'valid':True,'detections':[]}

class PlanParityTests(unittest.TestCase):
    def test_original_ast_fixture_still_matches_gate_baseline(self):
        import ast
        origin=json.loads((HERE/'fixtures/origin.json').read_text(encoding='utf-8'))
        raw=FIXTURE.read_bytes()
        self.assertEqual(origin['publicCommit'],'6d1e90b03602d54ea8779df7b27e01fae5b8084c')
        self.assertEqual(origin['sourceFileSha256'],'97fe8c0bddb3789d8e5ef66d2574a30c508f525a6224ca23b62de3d0e9b4c341')
        self.assertEqual(hashlib.sha256(raw).hexdigest(),origin['fragmentSha256'])
        self.assertEqual(origin['fragmentSha256'],'f22edf2f5de75f0e4797462465ae4c6865369849ef6edb0cc5f34dbea826fa09')
        original=ast.parse(raw).body[0]
        def canonical(node):
            # Empty type_params was added in Python 3.12; its absence has the same meaning.
            if isinstance(node,ast.AST):
                return {'type':type(node).__name__,'fields':{key:canonical(value) for key,value in ast.iter_fields(node) if not (key=='type_params' and value==[])}}
            if isinstance(node,list):return [canonical(value) for value in node]
            return node
        serialized=json.dumps(canonical(original),ensure_ascii=False,sort_keys=True,separators=(',',':')).encode('utf-8')
        self.assertEqual(hashlib.sha256(serialized).hexdigest(),origin['canonicalAstSha256'])
        self.assertEqual(origin['canonicalAstSha256'],'83603274717001f19d6b59eebb91b7eec7a36598711477382206b4901bf83d19')
        # Only scheduling yields and its intent docstring may differ from the frozen original body.
        helper=ast.parse(inspect.getsource(edge.infer_image_steps)).body[0]
        helper.name='infer_image'
        if isinstance(helper.body[0],ast.Expr) and isinstance(helper.body[0].value,ast.Constant) and isinstance(helper.body[0].value.value,str):helper.body.pop(0)
        class StripSchedulingYields(ast.NodeTransformer):
            def visit_Expr(self,node):return None if isinstance(node.value,ast.Yield) else self.generic_visit(node)
        helper=StripSchedulingYields().visit(helper)
        self.assertEqual(ast.dump(original,include_attributes=False),ast.dump(helper,include_attributes=False))

    def test_frozen_sync_and_plan_match_all_pixels_order_faces_nms_and_quality(self):
        scenarios=[(640,360,False,False),(1280,720,False,False),(2560,1440,False,False),(640,360,True,False),(640,360,False,True)]
        for width,height,blank,partial in scenarios:
            with self.subTest(width=width,height=height,blank=blank,partial=partial):
                image=np.zeros((height,width,3),np.uint8) if blank else np.random.default_rng(47).integers(0,256,(height,width,3),dtype=np.uint8)
                calls=1 if width<1280 else 1+len(set((0,max(0,(width-min(960,height,width))//2),max(0,width-min(960,height,width)))))*len(set((0,max(0,height-min(960,height,width)))))
                body={'label':'person','score':.92,'box':{'x':.28,'y':.2,'w':.30,'h':.65},'helmet':None,'phoneUse':None,'photographing':None,'identityQuality':'Unknown'}
                if partial:body['box']={'x':0.,'y':.5,'w':1.,'h':.5}
                phone={'label':'cell phone','score':.7,'box':{'x':.4,'y':.5,'w':.03,'h':.04}}
                small={'label':'person','score':.8,'box':{'x':.4,'y':.3,'w':.08,'h':.12}}
                edge_cut={'label':'person','score':.89,'box':{'x':0,'y':.3,'w':.07,'h':.12}}
                frozen=[{'detections':[body,{**copy.deepcopy(body),'score':.91},phone]}]+[{'detections':[small,edge_cut,phone]} for _ in range(calls-1)]
                faces=[] if partial else [{'box':{'x':.4,'y':.22,'w':.06,'h':.1},'score':.99}]
                arm_values=[]
                for arm in ('original','synchronous','plan'):
                    trace=[];slot=[0]
                    def native(crop):
                        trace.append({'shape':list(crop.shape),'sha256':hashlib.sha256(crop.tobytes()).hexdigest()})
                        value=copy.deepcopy(frozen[slot[0]]);slot[0]+=1;return value
                    with patch.dict(edge.CONFIG,{'detector_key':edge.rfdetr.MODEL_KEY}),patch.object(edge,'decode_image',return_value=image),patch.object(edge,'infer_pixels',side_effect=native),patch.object(edge,'detect_visible_faces',return_value=copy.deepcopy(faces)),patch.object(edge,'FACE_DETECTOR',object()):
                        if arm=='original':
                            scope=dict(edge.__dict__)
                            exec(compile(FIXTURE.read_text(encoding='utf-8'),'frozen-infer-image','exec'),scope)
                            value=scope['infer_image']('fixture')
                        elif arm=='synchronous':value=edge.infer_image('fixture')
                        else:
                            plan=edge.infer_image_steps('fixture')
                            try:
                                while True:next(plan)
                            except StopIteration as completed:value=completed.value
                            finally:plan.close()
                    self.assertEqual(slot[0],calls)
                    arm_values.append((value,trace))
                self.assertEqual(arm_values[0],arm_values[1])
                self.assertEqual(arm_values[0],arm_values[2])
                self.assertEqual(arm_values[2][0]['quality'],'Unusable' if blank else 'PartialBody' if partial else 'Usable')
                if not blank and not partial:
                    self.assertTrue(any(x.get('faceBox') for x in arm_values[2][0]['detections'] if x['label']=='person'))
                    self.assertTrue(any(x['label']=='cell phone' for x in arm_values[2][0]['detections']))

class ArbitrationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.pool=ThreadPoolExecutor(max_workers=2)
        self.lock=asyncio.Lock()
        self.service=TimelineService({'tenant':'tenant','signing_key':'fixture-signing-only','api':'https://api.example.test'},lambda _:fake_result(),self.lock,self.pool,lambda:MODEL,'candidate')
        self.file=FileFrameService({'tenant':'tenant','api':'https://api.example.test'},types.SimpleNamespace(sha256=FILE_SHA,model=FILE_MODEL),'candidate',infer_lock=self.lock)
        self.file_job={'nativeDrained':True,'cancelled':threading.Event()}
    async def asyncTearDown(self):
        await self.file.close();await self.service.jobs.close();self.pool.shutdown(wait=True)

    async def test_waiting_file_gets_lock_between_full_and_tile_without_native_overlap(self):
        full_entered=threading.Event();release_full=threading.Event();tile_entered=threading.Event();release_tile=threading.Event();file_entered=threading.Event()
        trace=[];active=[0];peak=[0];counter=threading.Lock()
        def native(name,entered,release=None):
            with counter:active[0]+=1;peak[0]=max(peak[0],active[0]);trace.append(name)
            try:
                self.assertTrue(self.lock.locked());self.assertNotEqual(threading.get_ident(),MAIN_THREAD);entered.set()
                if release:self.assertTrue(release.wait(2))
            finally:
                with counter:active[0]-=1
        def plan(_):
            native('full',full_entered,release_full);yield
            native('tile',tile_entered,release_tile);yield
            return fake_result()
        configure_steps(self.service,plan)
        timeline=asyncio.create_task(infer(self.service,'fixture',threading.Event()))
        file_task=None
        try:
            await wait_thread_event(full_entered)
            async def file_waiter():
                async with self.file.infer_lock:
                    await self.file._blocking(self.file_job,lambda:native('file',file_entered))
            file_task=asyncio.create_task(file_waiter());await asyncio.sleep(.01)
            release_full.set()
            try:await wait_thread_event(file_entered)
            except TimeoutError:self.fail('File waiter remained blocked behind the entire Timeline group')
            self.assertEqual(trace[:2],['full','file'])
            await wait_thread_event(tile_entered)
            self.assertEqual(peak[0],1)
        finally:
            release_full.set();release_tile.set()
            await asyncio.gather(timeline,*([file_task] if file_task else []),return_exceptions=True)
        self.assertTrue(self.file_job['nativeDrained']);self.assertFalse(self.lock.locked())

    async def test_plan_factory_decode_all_nn_and_final_mutable_face_run_in_pool_under_lock(self):
        if not hasattr(edge,'infer_image_steps'):self.fail('staged image plan is absent')
        trace=[]
        image=np.random.default_rng(8).integers(0,256,(360,640,3),dtype=np.uint8)
        def check(name):
            self.assertTrue(self.lock.locked());self.assertNotEqual(threading.get_ident(),MAIN_THREAD);trace.append(name)
        def factory(encoded):check('factory');return edge.infer_image_steps(encoded)
        def decode(_):check('decode');return image.copy()
        def native(_):check('nn');return {'detections':[]}
        def face(_):check('mutable-face');return []
        self.service.infer_steps=factory
        with patch.object(edge,'decode_image',side_effect=decode),patch.object(edge,'infer_pixels',side_effect=native),patch.object(edge,'detect_visible_faces',side_effect=face),patch.dict(edge.CONFIG,{'detector_key':edge.rfdetr.MODEL_KEY}):
            result=await infer(self.service,'fixture',threading.Event())
        self.assertTrue(result['valid']);self.assertEqual(trace,['factory','decode','nn','mutable-face'])

    async def test_repeated_file_work_does_not_starve_already_queued_timeline_step(self):
        entered=threading.Event();release=threading.Event();trace=[]
        def plan(_):
            for index in range(5):
                trace.append('timeline-'+str(index))
                if index==0:entered.set();self.assertTrue(release.wait(2))
                yield
            return fake_result()
        configure_steps(self.service,plan)
        task=asyncio.create_task(infer(self.service,'fixture',threading.Event()));later=None
        try:
            await wait_thread_event(entered)
            async def file_loop():
                for index in range(8):
                    async with self.file.infer_lock:
                        await self.file._blocking(self.file_job,lambda i=index:trace.append('file-'+str(i)))
            later=asyncio.create_task(file_loop());await asyncio.sleep(.005);release.set()
            await asyncio.wait_for(asyncio.gather(task,later),2)
            self.assertEqual(trace[:5],['timeline-0','file-0','timeline-1','file-1','timeline-2'])
            self.assertLess(trace.index('timeline-4'),trace.index('file-7'))
        finally:
            release.set();await asyncio.gather(task,*([later] if later else []),return_exceptions=True)

    async def test_repeated_cancel_at_each_step_drains_before_file_and_closes_without_next(self):
        for selected in range(4):
            with self.subTest(step=selected):
                entered=threading.Event();release=threading.Event();closed=threading.Event();file_entered=threading.Event();calls=[];refs=[]
                def plan(_):
                    image=np.empty((32,32,3),np.uint8);refs.append(weakref.ref(image))
                    try:
                        for index in range(4):
                            self.assertTrue(self.lock.locked());calls.append(index)
                            if index==selected:entered.set();self.assertTrue(release.wait(2))
                            yield
                        return fake_result()
                    finally:
                        self.assertTrue(self.lock.locked());self.assertNotEqual(threading.get_ident(),MAIN_THREAD);closed.set()
                configure_steps(self.service,plan);cancelled=threading.Event()
                task=asyncio.create_task(infer(self.service,'fixture',cancelled));later=None
                try:
                    await wait_thread_event(entered);task.cancel();await asyncio.sleep(.005);task.cancel()
                    async def waiting_file():
                        async with self.file.infer_lock:
                            await self.file._blocking(self.file_job,file_entered.set)
                    later=asyncio.create_task(waiting_file());await asyncio.sleep(.01)
                    self.assertTrue(self.lock.locked());self.assertFalse(file_entered.is_set());self.assertFalse(closed.is_set());self.assertFalse(task.done())
                    release.set()
                    with self.assertRaises(asyncio.CancelledError):await task
                    await later
                finally:
                    release.set();await asyncio.gather(task,*([later] if later else []),return_exceptions=True)
                self.assertTrue(closed.is_set());self.assertTrue(cancelled.is_set());self.assertEqual(calls,list(range(selected+1)));self.assertFalse(self.lock.locked())
                gc.collect();self.assertTrue(all(ref() is None for ref in refs))

    async def test_step_error_at_each_phase_closes_frame_and_releases_lock(self):
        for selected in range(4):
            with self.subTest(step=selected):
                calls=[];closed=[];refs=[]
                def plan(_):
                    image=np.empty((32,32,3),np.uint8);refs.append(weakref.ref(image))
                    try:
                        for index in range(4):
                            calls.append(index)
                            if index==selected:raise ValueError('fixture-step-failure')
                            yield
                        return fake_result()
                    finally:closed.append(self.lock.locked())
                configure_steps(self.service,plan)
                with self.assertRaisesRegex(ValueError,'fixture-step-failure'):await infer(self.service,'fixture',threading.Event())
                self.assertEqual(calls,list(range(selected+1)));self.assertEqual(closed,[True]);self.assertFalse(self.lock.locked())
                gc.collect();self.assertTrue(all(ref() is None for ref in refs))

    async def test_repeated_cancel_while_close_waits_for_lock_does_not_abandon_close(self):
        entered=threading.Event();release=threading.Event();closed=threading.Event();file_holds=asyncio.Event();release_file=asyncio.Event()
        def plan(_):
            try:
                entered.set();self.assertTrue(release.wait(2));yield
                return fake_result()
            finally:closed.set()
        configure_steps(self.service,plan);task=asyncio.create_task(infer(self.service,'fixture',threading.Event()))
        later=None
        try:
            await wait_thread_event(entered)
            async def file_waiter():
                async with self.lock:file_holds.set();await release_file.wait()
            later=asyncio.create_task(file_waiter());await asyncio.sleep(.005);task.cancel();release.set();await asyncio.wait_for(file_holds.wait(),1)
            await asyncio.sleep(.005);task.cancel();await asyncio.sleep(.005);task.cancel();await asyncio.sleep(.005)
            self.assertFalse(task.done());self.assertFalse(closed.is_set())
            release_file.set()
            with self.assertRaises(asyncio.CancelledError):await task
            await later;self.assertTrue(closed.is_set())
        finally:
            release.set();release_file.set();await asyncio.gather(task,*([later] if later else []),return_exceptions=True)

    async def test_factory_error_and_already_cancelled_do_not_start_native_or_hold_lock(self):
        calls=[]
        def broken(_):calls.append('factory');raise ValueError('fixture-factory-error')
        self.service.infer_steps=broken
        with self.assertRaisesRegex(ValueError,'fixture-factory-error'):await infer(self.service,'fixture',threading.Event())
        cancelled=threading.Event();cancelled.set()
        with self.assertRaises(asyncio.CancelledError):await infer(self.service,'fixture',cancelled)
        self.assertEqual(calls,['factory']);self.assertFalse(self.lock.locked())

class CompleteFrameTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        from test_timeline_service import TimelineServiceTests
        await TimelineServiceTests.asyncSetUp(self)
    async def asyncTearDown(self):
        from test_timeline_service import TimelineServiceTests
        await TimelineServiceTests.asyncTearDown(self)

    async def test_complete_plan_is_accepted_exactly_once_with_original_binding_and_hmac(self):
        from test_timeline_service import BODY
        calls=[]
        def plan(_):
            for phase in range(4):calls.append(phase);yield
            return fake_result()
        self.service.infer_steps=plan
        created=await self.service.submit('owner',{**BODY,'times':[1]},'Bearer fixture-token')
        await asyncio.wait_for(self.service.jobs.queue.join(),2)
        result=self.service.jobs.read('owner',created['id'])
        self.assertEqual(result['status'],'Completed');self.assertEqual(len(result['frames']),1)
        self.assertEqual([x['Action'] for x in self.calls],['Grant','AcceptFrame']);self.assertEqual(calls,[0,1,2,3])
        self.assertTrue(all(not x for x in self.contexts));self.assertTrue(all(x.closed for x in self.decoded))
        self.assertEqual(result['frames'][0]['time'],1.04)

    async def test_each_step_failure_never_accepts_partial_and_clears_private_context(self):
        from test_timeline_service import BODY
        for selected in range(4):
            with self.subTest(step=selected):
                self.calls.clear();closed=[]
                def plan(_):
                    try:
                        for phase in range(4):
                            if phase==selected:raise ValueError('fixture-step-failure')
                            yield
                        return fake_result()
                    finally:closed.append(True)
                self.service.infer_steps=plan
                created=await self.service.submit('owner',{**BODY,'times':[1]},'Bearer fixture-token')
                await asyncio.wait_for(self.service.jobs.queue.join(),2)
                result=self.service.jobs.read('owner',created['id'])
                self.assertEqual(result['status'],'Failed');self.assertEqual(result['frames'],[]);self.assertEqual([x['Action'] for x in self.calls],['Grant'])
                self.assertEqual(closed,[True]);self.assertTrue(all(not x for x in self.contexts));self.assertTrue(all(x.closed for x in self.decoded))

    async def test_cancelled_plan_is_drained_and_never_accepted(self):
        from test_timeline_service import BODY
        entered=threading.Event();release=threading.Event();closed=[]
        def plan(_):
            try:
                entered.set();self.assertTrue(release.wait(2));yield
                self.fail('cancelled plan must not advance')
            finally:closed.append(True)
        self.service.infer_steps=plan
        created=await self.service.submit('owner',{**BODY,'times':[1]},'Bearer fixture-token')
        try:
            await wait_thread_event(entered);self.service.jobs.cancel('owner',created['id']);self.service.jobs.current[1].cancel()
            await asyncio.sleep(.01);self.assertTrue(self.service.infer_lock.locked());self.assertEqual(closed,[])
        finally:
            release.set();await asyncio.wait_for(self.service.jobs.queue.join(),2)
        result=self.service.jobs.read('owner',created['id'])
        self.assertEqual(result['status'],'Cancelled');self.assertEqual(result['frames'],[]);self.assertEqual([x['Action'] for x in self.calls],['Grant']);self.assertEqual(closed,[True])
        self.assertTrue(all(not x for x in self.contexts));self.assertTrue(all(x.closed for x in self.decoded))

