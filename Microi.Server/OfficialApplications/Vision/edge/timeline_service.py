"""仅直连的可信录像时间轴；浏览器不得指定对象URL、存储密钥或模型。"""
import asyncio
import base64
import hashlib
import hmac
import json
import math
import re
import secrets
import time
import httpx
import imageio_ffmpeg
from remote_media import verify_grant,RangeReader,HttpsRangeTransport,MediaReadError
from range_bridge import decode_via_bridge
from timeline_jobs import TimelineWindows,TimelineError
from timeline_behavior import TimelineBehavior


class TimelineService:
    def __init__(self,config,infer,infer_lock,pool,model,version,*,platform_call=None,decoder=decode_via_bridge,transport=HttpsRangeTransport,behavior_jobs=lambda:None,faces=None,infer_steps=None):
        self.config,self.infer,self.infer_lock,self.pool,self.model,self.version=config,infer,infer_lock,pool,model,version
        self.platform_call=platform_call or self._platform
        self.decoder,self.transport=decoder,transport
        self.jobs=TimelineWindows(self._prepare,tenant=config['tenant'])
        self.submit_lock=asyncio.Lock()
        self.candidates=TimelineBehavior(behavior_jobs)
        self.faces=faces
        self.infer_steps=infer_steps

    def signed(self,value,prefix=''):
        raw=json.dumps(value,ensure_ascii=False,separators=(',',':'),allow_nan=False)
        signature=base64.b64encode(hmac.new(self.config['signing_key'].encode(),(prefix+raw).encode(),hashlib.sha256).digest()).decode()
        return raw,signature

    async def _platform(self,context,payload):
        # 平台地址由部署配置持有，请求不能更换固定路由或来源。
        async with httpx.AsyncClient(timeout=20,follow_redirects=False,trust_env=False) as client:
            async with client.stream('POST',self.config['api'].rstrip('/')+'/apiengine/platform-vision-media',
                    headers={'Authorization':context['authorization'],'osclient':self.config['tenant'],'apiengine':'1'},json=payload) as response:
                if response.status_code!=200:raise TimelineError(502,'TimelinePlatformUnavailable')
                raw=bytearray()
                async for chunk in response.aiter_bytes():
                    raw.extend(chunk)
                    if len(raw)>512*1024:raise TimelineError(502,'TimelinePlatformResponseTooLarge')
                try:value=json.loads(raw)
                except ValueError:raise TimelineError(502,'TimelinePlatformInvalid') from None
                if not isinstance(value,dict) or (type(value.get('Code')) is not int or value.get('Code')!=1) or not isinstance(value.get('Data'),dict):
                    raise TimelineError(403,'TimelinePlatformRejected')
                renewed=response.headers.get('authorization')
                if renewed:context['authorization']=renewed
                return value['Data']

    async def submit(self,owner,body,authorization):
        if not isinstance(authorization,str) or not authorization.lower().startswith('bearer ') or len(authorization)>16384:
            raise TimelineError(401,'TimelineDirectSessionRequired')
        if (not isinstance(body,dict) or set(body)-{'assetId','session','generation','sequenceStart','times','behavior'}
                or not {'assetId','session','generation','sequenceStart','times'}<=set(body)
                or 'behavior' in body and type(body['behavior']) is not bool):
            raise TimelineError(400,'TimelineRequestInvalid')
        if (not isinstance(body['assetId'],str) or not re.fullmatch(r'[a-f0-9]{32}',body['assetId'])
                or not isinstance(body['session'],str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}',body['session'])
                or type(body['generation']) is not int or not 1<=body['generation']<=2**31-1
                or type(body['sequenceStart']) is not int or not 1<=body['sequenceStart']<=2**31-9
                or not isinstance(body['times'],list) or not 1<=len(body['times'])<=8
                or any(type(t) not in (int,float) or not math.isfinite(t) or not 0<=t<=86400 for t in body['times'])
                or any(b-a<.5 for a,b in zip(body['times'],body['times'][1:])) or body['times'][-1]-body['times'][0]>30):
            raise TimelineError(400,'TimelineRequestInvalid')
        # 入队检查与签发串行：先拒绝本人已有作业，再修改平台游标，避免忙碌请求改变代次。
        async with self.submit_lock:
            self.jobs.admit(owner)
            model=self.model()
            if not model:raise TimelineError(503,'TimelineDetectorUnavailable')
            raw,signature=self.signed({'owner':owner,'tenant':self.config['tenant'],'wallTimeMs':round(time.time()*1000),
                'AssetId':body['assetId'],'SessionNo':body['session'],'Generation':body['generation'],
                'SequenceStart':body['sequenceStart'],'Model':model},'VisionMediaGrant/1\n')
            context={'authorization':authorization,'behaviorEnabled':body.get('behavior',True)}
            try:
                result=await self.platform_call(context,{'Action':'Grant','NodeRequest':raw,'Signature':signature})
                obj=verify_grant(result.get('grant'),result.get('signature'),tenant=self.config['tenant'],owner=owner,key=self.config['signing_key'])
                binding=dict(obj.binding)
                if (binding!=result.get('binding') or obj.asset_id!=body['assetId'] or binding['session']!=body['session']
                        or binding['generation']!=body['generation'] or binding['sequenceStart']!=body['sequenceStart'] or binding['model']!=model):
                    raise TimelineError(502,'TimelineGrantBindingMismatch')
                return self.jobs.submit(owner,obj,binding,body['times'],context=context)
            except BaseException:
                context.clear();raise

    async def _blocking(self,call,cancelled):
        # 取消await不会结束原生解码/推理；先设置协作停止标志，再等本次future结束才释放锁。
        future=asyncio.get_running_loop().run_in_executor(self.pool,call)
        try:return await asyncio.shield(future)
        except asyncio.CancelledError:
            cancelled.set()
            # 卸载、TTL与wait_for可能重复取消；原生调用仍在运行时不能提前释放共享推理锁。
            while not future.done():
                try:await asyncio.shield(future)
                except asyncio.CancelledError:continue
                except Exception:break
            if future.done() and not future.cancelled():future.exception()
            raise

    async def _infer_frame(self,encoded,cancelled):
        if self.infer_steps is None:
            # 未提供计划的旧调用者继续保持原来的整帧互斥与取消排空语义。
            async with self.infer_lock:
                if cancelled.is_set():raise asyncio.CancelledError()
                return await self._blocking(lambda:self.infer(encoded),cancelled)
        state={'steps':None}
        def advance():
            # 工厂及 next 均在池内：StopIteration 不可穿过 asyncio Future。
            if state['steps'] is None:state['steps']=self.infer_steps(encoded)
            try:
                next(state['steps'])
                return False,None
            except StopIteration as completed:
                return True,completed.value
        async def close():
            async with self.infer_lock:
                await self._blocking(state['steps'].close,cancelled)
        try:
            while True:
                async with self.infer_lock:
                    if cancelled.is_set():raise asyncio.CancelledError()
                    completed,result=await self._blocking(advance,cancelled)
                if cancelled.is_set():raise asyncio.CancelledError()
                if completed:return result
        finally:
            if state['steps'] is not None:
                # next 已排空才关闭；清理等待锁时的重复取消不能丢掉图像释放。
                closing=asyncio.create_task(close())
                interrupted=False
                try:
                    while not closing.done():
                        try:await asyncio.shield(closing)
                        except asyncio.CancelledError:
                            cancelled.set();interrupted=True
                    closing.result()
                finally:
                    state.clear()
                if interrupted:raise asyncio.CancelledError()

    async def _prepare(self,owner,obj,binding,requested,context,cancelled):
        if cancelled.is_set():raise asyncio.CancelledError()
        reader=context.get('reader')
        if reader is None:
            reader=await self._blocking(lambda:RangeReader(obj,self.transport(obj),cancelled=cancelled.is_set),cancelled)
            context['reader']=reader
        decoded=await self._blocking(lambda:self.decoder(imageio_ffmpeg.get_ffmpeg_exe(),reader,requested,close_reader=False),cancelled)
        if cancelled.is_set():raise asyncio.CancelledError()
        encoded=base64.b64encode(decoded['jpeg']).decode()
        # 每一步仍复用原生互斥锁；整帧计划完成后才进入原有签名与正式接收路径。
        result=await self._infer_frame(encoded,cancelled)
        if cancelled.is_set():raise asyncio.CancelledError()
        if result.get('model')!=binding['model']:raise TimelineError(502,'TimelineDetectorChanged')
        actual=round(decoded['time'],6)
        value={'owner':owner,'tenant':self.config['tenant'],'wallTimeMs':round(time.time()*1000),
            'action':'TimelineFrame','assetId':obj.asset_id,'objectId':obj.object_id,'sourceSha256':obj.sha256,
            'session':binding['session'],'generation':binding['generation'],'sequence':binding['sequence'],
            'rulesSha256':binding['rulesSha256'],'model':binding['model'],'requestedTime':requested,'time':actual,
            'valid':result['valid'],'detections':result['detections'],'nodeVersion':self.version,
            'faceModel':result.get('faceModel'),'imageSha256':hashlib.sha256(encoded.encode()).hexdigest(),
            'frameId':secrets.token_hex(16),'captureStatus':'Disabled','samplesAdded':0}
        if self.faces:
            await self.faces.enrich(owner,obj,value,encoded,context,self._blocking,self.infer_lock,cancelled)
        elif dict(obj.capture_policy).get('enabled') or dict(obj.identity_policy).get('enabled'):
            raise TimelineError(503,'TimelinePrivateFacesUnavailable')
        else:
            for detection in value['detections']:
                for key in ('identityQuality','subjectId','subjectName','similarity','gallerySubjectId','gallerySubjectName','authorized'):
                    detection.pop(key,None)
        if cancelled.is_set():raise asyncio.CancelledError()
        raw,signature=self.signed(value)
        accepted=await self.platform_call(context,{'Action':'AcceptFrame','Observation':raw,'Signature':signature})
        # 仅权威帧验收后排队；Qwen使用既有独立单并发队列，不阻塞人员窗口返回。
        if not cancelled.is_set() and accepted.get('accepted') is True:
            accepted['behaviorReview']=self.candidates.submit(owner,obj,value,{'observation':raw,'signature':signature},encoded,context['behaviorEnabled'])
        return accepted
