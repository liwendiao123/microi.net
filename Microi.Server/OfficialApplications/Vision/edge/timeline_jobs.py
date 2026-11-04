"""有界录像前瞻窗口；仅技术缓存，业务完成事实必须由注入的权威保存器返回。"""
import asyncio
import copy
import json
import math
import re
import secrets
import time
import threading


class TimelineError(ValueError):
    def __init__(self, status, code):
        super().__init__(code)
        self.status = status


class TimelineWindows:
    def __init__(self, prepare_frame, *, tenant, ttl=120, max_active=2, max_records=16,
                 clock=time.monotonic):
        # prepare_frame负责实际解码/人员推理/签名验真与平台持久化；不调用Qwen。
        self.prepare_frame, self.ttl = prepare_frame, ttl
        # 一个节点固定一个可信租户，不能仅因不同租户恰好有相同UserId而共享作业。
        if not isinstance(tenant, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', tenant):
            raise TimelineError(400, 'TimelineTenantInvalid')
        self.tenant = tenant.lower()
        self.max_active, self.max_records, self.clock = max_active, max_records, clock
        self.records, self.queue = {}, asyncio.Queue(maxsize=max_active)
        self.worker = self.current = None
        self.closed = False

    def _expire(self):
        now = self.clock()
        for job in self.records.values():
            if job['expires'] <= now and job['status'] in ('Queued', 'Running', 'Completed'):
                job['status'], job['frames'] = 'Expired', []
                job['cancelled'].set()
                if self.current and self.current[0] == job['id']:
                    self.current[1].cancel()
        for key in list(self.records):
            job = self.records[key]
            if job['expires'] + self.ttl < now:
                del self.records[key]

    def admit(self,owner):
        self._expire()
        active=[j for j in self.records.values() if j['status'] in ('Queued','Running')]
        if self.closed:raise TimelineError(503,'TimelineClosed')
        if any(j['owner']==owner for j in active) or len(active)>=self.max_active or self.queue.full():raise TimelineError(429,'TimelineBusy')
        if len(self.records)>=self.max_records:raise TimelineError(429,'TimelineCacheFull')

    def submit(self, owner, obj, binding, times, *, context=None):
        self._expire()
        if self.closed:
            raise TimelineError(503, 'TimelineClosed')
        if obj.tenant.lower() != self.tenant or owner != obj.owner or not owner:
            raise TimelineError(403, 'TimelineOwnerMismatch')
        if (not isinstance(binding, dict) or set(binding) != {'assetId','objectId','sourceSha256','session', 'generation', 'sequenceStart', 'rulesSha256', 'model'}
                or dict(obj.binding)!=binding
                or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', str(binding.get('session', '')))
                or type(binding.get('generation')) is not int or not 1 <= binding['generation'] <= 2**31 - 1
                or type(binding.get('sequenceStart')) is not int or not 1 <= binding['sequenceStart'] <= 2**31 - 9
                or not re.fullmatch(r'[a-f0-9]{64}', str(binding.get('rulesSha256', '')))
                or not isinstance(binding.get('model'), str) or not 1 <= len(binding['model']) <= 180):
            raise TimelineError(400, 'TimelineBindingInvalid')
        if (not isinstance(times, list) or not 1 <= len(times) <= 8
                or any(type(t) not in (int, float) or not math.isfinite(t) or not 0 <= t < obj.duration for t in times)
                or any(b - a < .5 for a, b in zip(times, times[1:])) or times[-1] - times[0] > 30):
            raise TimelineError(400, 'TimelineTimesInvalid')
        self.admit(owner)
        job = {'id': secrets.token_hex(16), 'owner': owner, 'object': obj, 'binding': dict(binding),
               'times': tuple(times), 'frames': [], 'status': 'Queued', 'error': '',
               'expires': self.clock() + self.ttl,'context':context or {},'cancelled':threading.Event()}
        self.records[job['id']] = job
        self.queue.put_nowait(job['id'])
        return self.read(owner, job['id'])

    def _owned(self, owner, job_id):
        self._expire()
        job = self.records.get(job_id)
        if not job or job['owner'] != owner:
            raise TimelineError(404, 'TimelineNotFound')
        return job

    def read(self, owner, job_id):
        job = self._owned(owner, job_id)
        return {'id': job['id'], 'status': job['status'], 'assetId': job['object'].asset_id,'objectId':job['object'].object_id,
                'sourceSha256': job['object'].sha256, **job['binding'],
                'frames': copy.deepcopy(job['frames']), 'error': job['error'],
                'ephemeral': True, 'accuracyValidated': False}

    def cancel(self, owner, job_id):
        job = self._owned(owner, job_id)
        terminal=job['status'] in ('Completed','Failed','Expired','Cancelled')
        if job['status'] in ('Queued', 'Running'):
            job['status'], job['frames'] = 'Cancelled', []
            job['cancelled'].set()
            if self.current and self.current[0] == job_id:
                self.current[1].cancel()
        value=self.read(owner, job_id)
        # 业务帧已经由平台持久化；确认完成窗口只释放节点技术缓存，避免长期填满记录上限。
        if terminal and (not self.current or self.current[0]!=job_id):
            del self.records[job_id]
        return value

    async def start(self):
        if self.worker is None:
            self.closed = False
            self.worker = asyncio.create_task(self._run())

    async def close(self):
        self.closed = True
        for job in self.records.values():
            if job['status'] in ('Queued', 'Running'):
                job['status'], job['frames'] = 'Cancelled', []
                job['cancelled'].set()
        if self.current:
            self.current[1].cancel()
        if self.worker:
            self.worker.cancel()
            await asyncio.gather(self.worker, return_exceptions=True)
            self.worker = None
        self.records.clear()

    async def _run(self):
        while not self.closed:
            job_id = await self.queue.get()
            try:
                self._expire()
                job = self.records.get(job_id)
                if not job or job['status'] != 'Queued':
                    continue
                job['status'] = 'Running'
                for index, requested in enumerate(job['times']):
                    self._expire()
                    if job['status'] != 'Running':
                        break
                    task = asyncio.create_task(self.prepare_frame(job['owner'], job['object'],
                        {**job['binding'], 'sequence': job['binding']['sequenceStart'] + index}, requested,
                        job['context'],job['cancelled']))
                    self.current = (job_id, task)
                    try:
                        frame = await asyncio.wait_for(task, max(.001, job['expires'] - self.clock()))
                    except asyncio.CancelledError:
                        if self.closed:
                            raise
                        # 上游自取消并非整个窗口已完成；仅显式取消/到期保留既有终态。
                        if job['status'] == 'Running':
                            job['status'], job['frames'] = 'Failed', []
                            job['error'] = 'TimelineFrameCancelled'
                        break
                    finally:
                        self.current = None
                    self._expire()
                    if job['status'] != 'Running':
                        break
                    # 缓存仅接受后端已验签并保存的逐时刻投影，不能把裸模型输出当可信UI事实。
                    if (not isinstance(frame, dict) or frame.get('accepted') is not True
                            or len(json.dumps(frame, ensure_ascii=False, allow_nan=False).encode()) > 100000
                            or set(frame) - {'accepted','assetId','objectId','sourceSha256','session','generation','sequence','model','rulesSha256','time','valid','result','behaviorReview','frameId','identityModel','galleryModel','captureStatus','samplesAdded'}
                            or frame.get('assetId') != job['object'].asset_id
                            or frame.get('objectId') != job['object'].object_id
                            or frame.get('sourceSha256') != job['object'].sha256
                            or frame.get('session') != job['binding']['session']
                            or frame.get('generation') != job['binding']['generation']
                            or frame.get('sequence') != job['binding']['sequenceStart'] + index
                            or frame.get('model') != job['binding']['model']
                            or frame.get('rulesSha256') != job['binding']['rulesSha256']
                            or type(frame.get('time')) not in (int, float)
                            or not math.isfinite(frame['time']) or not -.0000005 <= frame['time'] - requested <= .1500005
                            or type(frame.get('valid')) is not bool
                            or not isinstance(frame.get('result'), dict)
                            or frame['result'].get('time') != frame['time']
                            or frame['result'].get('sequence') != frame['sequence']
                            or '__backend' in frame['result']):
                        raise TimelineError(502, 'TimelineFrameBindingRejected')
                    job['frames'].append(copy.deepcopy(frame))
                if job['status'] == 'Running':
                    job['status'] = 'Completed'
            except asyncio.CancelledError:
                raise
            except Exception:
                if job_id in self.records and self.records[job_id]['status'] == 'Running':
                    self.records[job_id]['status'] = 'Failed'
                    self.records[job_id]['error'] = 'TimelineFrameUnavailable'
            finally:
                if job_id in self.records:
                    context=self.records[job_id]['context']
                    reader=context.pop('reader',None)
                    if reader:reader.close()
                    context.clear() # In-memory DiyToken is never part of a job projection.
                self.queue.task_done()
