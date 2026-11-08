"""独立实时显示通道：视频播放不等待推理，节点只返回有界的定位元数据。

短授权由平台签发，图像不经 V8/Base64 中转；本通道不读身份库、私有媒体、
图库或考勤。仅当前帧真实检测可更新轨迹，丢失轨迹不作为当前人员输出。
"""
import asyncio
import hashlib
import hmac
import json
import math
import re
import secrets
import time
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from types import SimpleNamespace
import base64

import cv2
import numpy as np
from PIL import Image

from vendor.bytetrack.byte_tracker import BYTETracker

GRANT_PROTOCOL = 'VisionRealtimeGrant/1'
PRIVATE_GRANT_PROTOCOL = 'VisionPrivateRealtimeGrant/1'
PROTOCOL = 'VisionRealtimeFrame/1'
ALGORITHM = 'YOLOX-S640+ByteTrack-body-face/2'
MAX_IMAGE_BYTES = 512*1024
MAX_RECORDS = 8


class RealtimeError(ValueError):
    def __init__(self, status, code):
        super().__init__(code)
        self.status = status


def need(value, status, code):
    if not value:
        raise RealtimeError(status, code)


def finite(value, low, high):
    return type(value) in (int, float) and math.isfinite(value) and low <= value <= high


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('DuplicateKey')
        result[key] = value
    return result


class RealtimeFrames:
    def __init__(self, config, people, faces, *, helmet=None, phone=None, clock=time.time, monotonic=time.monotonic):
        self.config, self.people, self.faces = config, people, faces
        self.clock, self.monotonic = clock, monotonic
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix='vision-realtime')
        self.lock = asyncio.Lock()
        self.states = {}
        self.closed = False
        self.active = None
        self.last_started = -math.inf
        self.reaper = None
        self.helmet = helmet or (lambda:None)
        self.phone=phone
        self.phone_task=None

    def grant(self, raw, signature, *, cleanup=False):
        need(isinstance(raw, str) and len(raw.encode()) <= 4096 and isinstance(signature, str), 403, 'RealtimeGrantInvalid')
        domains=[domain for domain in (GRANT_PROTOCOL,PRIVATE_GRANT_PROTOCOL) if hmac.compare_digest(signature,
            base64.b64encode(hmac.new(self.config['signing_key'].encode(),(domain+'\n'+raw).encode(),hashlib.sha256).digest()).decode())]
        need(len(domains)==1,403,'RealtimeGrantRejected')
        try:
            value = json.loads(raw, object_pairs_hook=unique)
        except (ValueError, TypeError, RecursionError):
            raise RealtimeError(403, 'RealtimeGrantInvalid') from None
        fields = {'protocol','tenant','session','source','actor','issuedAtMs','expiresAtMs',
                  'sessionExpiresAtMs','maxFrames','minIntervalMs','maxLongEdge','nonce'}
        private=domains[0]==PRIVATE_GRANT_PROTOCOL
        if private:fields|={'owner','identity'}
        need(isinstance(value, dict) and set(value) == fields and value['protocol'] == domains[0]
             and value['tenant'] == self.config['tenant'].lower(), 403, 'RealtimeScopeRejected')
        if private:need(isinstance(value['owner'],str) and 1<=len(value['owner'])<=100 and type(value['identity']) is bool,403,'RealtimeScopeRejected')
        need(all(isinstance(value[k], str) and re.fullmatch('[a-f0-9]{32}', value[k]) for k in ('session','nonce'))
             and isinstance(value['actor'], str) and re.fullmatch('[a-f0-9]{64}', value['actor'])
             and (value['source'] == 'camera' or isinstance(value['source'], str) and re.fullmatch('[a-f0-9]{32}', value['source'])), 403, 'RealtimeScopeRejected')
        need(all(type(value[k]) is int for k in ('issuedAtMs','expiresAtMs','sessionExpiresAtMs','maxFrames','minIntervalMs','maxLongEdge'))
             and value['maxFrames'] == 1200 and value['minIntervalMs'] == 200 and value['maxLongEdge'] == 1280
             and value['issuedAtMs'] <= self.clock()*1000+5000
             and value['issuedAtMs'] < value['expiresAtMs'] <= value['issuedAtMs']+30000
             and value['expiresAtMs'] <= value['sessionExpiresAtMs'] <= value['issuedAtMs']+300000,
             403, 'RealtimeGrantInvalid')
        # 清理权只允许停止既有会话；标签页长期隐藏后也能排空，不授予任何新推理权。
        deadline = value['sessionExpiresAtMs']+120000 if cleanup else value['expiresAtMs']
        need(self.clock()*1000 < deadline, 403, 'RealtimeGrantExpired')
        return value

    def _state(self, grant, *, create=True):
        # 活跃流只租用短期显示缓存，不是业务完成事实源；重启后客户端须重新取授权。
        now = self.clock()
        for key, state in list(self.states.items()):
            if key != self.active and state['expires']+120 < now:
                self.states.pop(key, None)
        key = grant['session']
        state = self.states.get(key)
        if state is None and create:
            need(len(self.states) < MAX_RECORDS, 429, 'RealtimeSessionCapacity')
            state = {'actor': grant['actor'], 'source': grant['source'],'grantProtocol':grant['protocol'],
                     'identity':grant.get('identity',False),'owner':grant.get('owner'),
                     'expires': grant['sessionExpiresAtMs']/1000, 'closed': False,
                     'sequence': 0, 'generation': 0, 'time': -1, 'wall': -math.inf,
                     'frames': 0, 'body': None, 'face': None, 'future': None,
                     'width': 0, 'height': 0, 'digest': None, 'result': None, 'lastStart': -math.inf,
                     'auxTask':None,'auxResult':None,'auxAt':-math.inf,
                     'identityTask':None,'identityResult':None,'identityAt':-math.inf,
                     'phoneAt':-math.inf,'phoneResult':None}
            self.states[key] = state
        if state:
            need(state['actor'] == grant['actor'] and state['source'] == grant['source']
                 and state['grantProtocol']==grant['protocol'] and state['identity']==grant.get('identity',False) and state['owner']==grant.get('owner')
                 and abs(state['expires']-grant['sessionExpiresAtMs']/1000) < .001, 403, 'RealtimeScopeRejected')
        return state

    @staticmethod
    def _tracker():
        return BYTETracker(SimpleNamespace(track_thresh=.5, match_thresh=.8,
                           track_buffer=30, mot20=False), frame_rate=5)

    @staticmethod
    def _rows(tracker, detections, width, height, session, kind):
        # 低检测帧率下，快走目标可能一帧移动一个身宽。仅关联搜索框扩宽；输出仍是
        # 本次真实检测的原框，不把搜索窗/预测/已丢失轨迹画成人，也不增加统计。
        original=np.asarray([[p['box']['x']*width,p['box']['y']*height,
                              (p['box']['x']+p['box']['w'])*width,(p['box']['y']+p['box']['h'])*height,p['score']]
                             for p in detections],dtype=float).reshape(-1,5)
        values=original.copy()
        if kind=='body' and len(values):
            half=(values[:,2]-values[:,0])*.5;values[:,0]-=half;values[:,2]+=half
        tracks = tracker.update(values, (height, width), (height, width))
        # 已有真实强检测不等于确认了稳定身份。立即显示本帧新目标，不能因两帧确认
        # 的IoU门而让快走者直到站定才出框；ID/行为仍只作Candidate。
        tracks=[track for track in tracker.tracked_stracks if track.frame_id==tracker.frame_id]
        # 上游调试历史不需要长期保留；当前 lost 集合在原生 update 中已移除 retired IDs。
        tracker.removed_stracks = tracker.removed_stracks[-64:]
        rows = []
        for track in tracks:
            x1,y1,w,h=track.last_detection_tlwh.copy()
            if kind=='body':x1+=w*.25;w*=.5
            x2,y2=x1+w,y1+h
            track.is_activated=True
            x1, x2 = max(0, x1/width), min(1, x2/width)
            y1, y2 = max(0, y1/height), min(1, y2/height)
            if x2 <= x1 or y2 <= y1:
                continue
            rows.append({'id': hashlib.sha256((session+':'+kind+':'+str(track.track_id)).encode()).hexdigest()[:20],
                         'box': {'x':float(x1),'y':float(y1),'w':float(x2-x1),'h':float(y2-y1)},
                         'score':float(track.score), 'evidenceKind': 'Detection' if track.tracklet_len == 0 else 'AssociatedDetection'})
        return sorted(rows, key=lambda row: row['score'], reverse=True)[:6]

    def _infer(self, state, raw, meta, grant):
        started = self.monotonic()
        try:
            with Image.open(BytesIO(raw)) as probe:
                width, height = probe.size
                need(probe.format == 'JPEG' and 16 <= width <= 1280 and 16 <= height <= 1280
                     and width*height <= 1280*720, 400, 'RealtimeImageInvalid')
                probe.verify()
            image = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
            need(image is not None and image.shape[:2] == (height, width), 400, 'RealtimeImageInvalid')
        except RealtimeError:
            raise
        except Exception:
            raise RealtimeError(400, 'RealtimeImageInvalid') from None
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        # NumPy 比较产生 np.bool_；协议必须返回标准 JSON bool，不能等 HTTP 序列化时失败。
        usable = bool(float(gray.std()) > 2 and cv2.Laplacian(gray, cv2.CV_32F).var() > 3)
        gap = meta['time']-state['time']
        reset = (state['generation'] != meta['generation'] or state['body'] is None
                 or gap <= 0 or gap > 1 or self.monotonic()-state['wall'] > 3
                 or (width, height) != (state['width'], state['height']))
        if reset:
            state['body'], state['face'] = self._tracker(), self._tracker()
        previous=[]
        if usable and hasattr(self.people,'track_objects'):
            for track in (state['body'].tracked_stracks+state['body'].lost_stracks)[:30]:
                x1,y1,x2,y2=track.tlbr
                center=(x1+x2)/2;half=(x2-x1)/4;x1,x2=center-half,center+half
                previous.append({'x':float(x1/width),'y':float(y1/height),'w':float((x2-x1)/width),'h':float((y2-y1)/height)})
        objects = (self.people.track_objects(image,previous) if hasattr(self.people,'track_objects')
                   else self.people.objects(image, track_candidates=True)) if usable else {'people': [],'trackCandidates': [],'phones': []}
        faces = self.faces(image) if usable and self.faces else []
        people_rows = self._rows(state['body'], objects['trackCandidates'], width, height, grant['session'], 'body')
        face_rows = self._rows(state['face'], faces, width, height, grant['session'], 'face')
        if not usable:
            state['body'], state['face'] = None, None
            people_rows, face_rows = [], []
        for person in people_rows:
            person.update(phoneUse=None, photographing=None, helmet=None)
            box=person['box']
            phones=[phone for phone in objects['phones'] if phone['box']['w']*width>=10 and phone['box']['h']*height>=10
                    and box['x']<=phone['box']['x'] and box['y']<=phone['box']['y']
                    and phone['box']['x']+phone['box']['w']<=box['x']+box['w'] and phone['box']['y']+phone['box']['h']<=box['y']+box['h']]
            if phones:person['phoneCandidate']={'state':'PhoneVisible','score':max(p['score'] for p in phones),'sourceTime':meta['time']}
        return {'protocol':PROTOCOL, 'session':grant['session'], 'source':grant['source'],
                'generation':meta['generation'], 'sequence':meta['sequence'], 'sourceTime':meta['time'],
                'imageSha256':meta['imageSha256'], 'width':width, 'height':height, 'valid':usable,
                'people':people_rows, 'faces':face_rows, 'personCountKnown':False,
                'algorithm':getattr(self.people,'algorithm',ALGORITHM),'model':self.people.model,'modelSha256':self.people.sha256,
                'elapsedMs':round((self.monotonic()-started)*1000,3), 'assurance':'Candidate',
                'accuracyValidated':False,'formalBehaviorCount':0,'reset':reset,'phoneEvidence':objects['phones'][:6]}

    def _offer_phone(self,state,value,raw):
        if (self.phone is None or state['closed'] or self.monotonic()-state['phoneAt']<30
                or self.phone_task and not self.phone_task.done()):return
        person=next((row for row in value['people'] if row['score']>=.5 and row.get('phoneCandidate')),None)
        if person is None:return
        state['phoneAt']=self.monotonic()
        state['phoneResult']={'status':'Running','sourceTime':value['sourceTime'],'generation':value['generation'],'id':person['id']}
        async def review():
            try:result=await self.phone(raw,person,value['phoneEvidence'])
            except Exception:result={'status':'Unknown','reason':'ProviderUnavailable'}
            if not self.closed and not state['closed'] and state['generation']==value['generation']:
                state['phoneResult']={**state['phoneResult'],**result}
        # 外部行为任务独立于本地原生定位槽。全节点只留一个任务，无队列；换源撤销输出，
        # 即使旧复核尚未返回也不暂停主视频，新输入不能再启动第二个外部模型任务。
        self.phone_task=asyncio.create_task(review(),name='vision-realtime-phone-review')

    def _offer_helmet(self,state,value,raw):
        provider=self.helmet()
        if (provider is None or not value['valid'] or not value['people']
                or self.monotonic()-state['auxAt'] < 2
                or state['auxTask'] and not state['auxTask'].done()):
            return
        people=[{**row,'trackId':row['id']} for row in value['people'] if row['score']>=.5]
        if not people:return
        state['auxAt']=self.monotonic()
        async def review():
            try:
                if self.closed or state['closed']:return
                binding={'session':value['session'],'source':value['source'],'generation':value['generation'],
                         'sequence':value['sequence'],'time':value['sourceTime'],'width':value['width'],
                         'height':value['height'],'imageSha256':value['imageSha256']}
                candidate=await provider.evaluate(lambda:cv2.imdecode(np.frombuffer(raw,np.uint8),cv2.IMREAD_COLOR),
                     binding,people,valid=True,person_known=True,sequence=value['sequence'])
                # PPE 超时可把 native 交给 provider.drain；主视频/人体不等它，但 Close 不能虚报已停。
                drain=getattr(provider,'drain',None)
                if drain is not None:await asyncio.shield(drain)
                if self.closed or state['closed'] or state['generation']!=value['generation']:return
                rows=[]
                for person,hat in zip(people,candidate.get('people',[])):
                    rows.append({'id':person['id'],'state':hat.get('state','Unknown'),
                                 'score':hat.get('score'),'reason':hat.get('reason','NoHeadEvidence')})
                state['auxResult']={'generation':value['generation'],'sourceTime':value['sourceTime'],
                                    'imageSha256':value['imageSha256'],'status':candidate.get('status','Unknown'),'people':rows}
            except Exception:
                # 模型旁路失败只让该分项未知；绝不撤销已经完成的人员定位或视频播放。
                state['auxResult']=None
        state['auxTask']=asyncio.create_task(review(),name='vision-realtime-helmet')

    @staticmethod
    def _attach_helmet(state,value):
        aux=state['auxResult']
        if aux and aux['generation']==value['generation'] and 0<=value['sourceTime']-aux['sourceTime']<=2.5:
            value['helmetReview']={k:aux[k] for k in ('sourceTime','imageSha256','status')}
            by_id={row['id']:row for row in aux['people']}
            for person in value['people']:
                row=by_id.get(person['id'])
                if row:person['helmetCandidate']={k:row[k] for k in ('state','score','reason')}|{'sourceTime':aux['sourceTime']}
        return value

    def _offer_identity(self,state,value,raw,grant,callback):
        if (callback is None or grant['protocol']!=PRIVATE_GRANT_PROTOCOL or not grant['identity']
                or not value['faces'] or self.monotonic()-state['identityAt']<2
                or state['identityTask'] and not state['identityTask'].done()):return
        state['identityAt']=self.monotonic()
        async def identify():
            try:
                result=await callback(raw,value['faces'])
                if not state['closed'] and state['generation']==value['generation']:
                    state['identityResult']={'generation':value['generation'],'time':value['sourceTime'],'matches':result}
            except Exception:state['identityResult']=None
        state['identityTask']=asyncio.create_task(identify(),name='vision-realtime-authorized-identity')

    @staticmethod
    def _attach_identity(state,value,grant):
        result=state['identityResult']
        if grant['protocol']!=PRIVATE_GRANT_PROTOCOL or not grant['identity'] or not result:return value
        if result['generation']!=value['generation'] or not 0<=value['sourceTime']-result['time']<=5:return value
        for face in value['faces']:
            match=next((x for x in result['matches'] if x['id']==face['id']),None)
            if match:face.update({k:match[k] for k in ('subjectId','subjectName','similarity')},identitySourceTime=result['time'])
        return value

    async def frame(self, grant, meta, raw, *, identify=None):
        need(not self.closed, 503, 'RealtimeClosing')
        need(isinstance(meta, dict) and set(meta) == {'generation','sequence','time','imageSha256'}
             and type(meta['generation']) is int and 1 <= meta['generation'] <= 10000
             and type(meta['sequence']) is int and 1 <= meta['sequence'] <= 100000
             and finite(meta['time'],0,1e9) and isinstance(meta['imageSha256'], str)
             and re.fullmatch('[a-f0-9]{64}',meta['imageSha256']),400,'RealtimeMetadataInvalid')
        need(isinstance(raw, bytes) and 1 <= len(raw) <= MAX_IMAGE_BYTES
             and hashlib.sha256(raw).hexdigest() == meta['imageSha256'],400,'RealtimeImageMismatch')
        state = self._state(grant)
        need(not state['closed'] and self.clock() < state['expires'],403,'RealtimeSessionExpired')
        digest = hashlib.sha256(json.dumps(meta, sort_keys=True).encode()+raw).hexdigest()
        if meta['sequence'] == state['sequence']:
            need(state['digest'] == digest,409,'RealtimeSequenceChanged')
            need(state['result'] is not None,409,'RealtimeResultUnknown')
            return json.loads(json.dumps(state['result']))
        need(meta['sequence'] > state['sequence'] and meta['generation'] >= state['generation'],409,'RealtimeSequenceRejected')
        need(state['frames'] < grant['maxFrames'],429,'RealtimeFrameBudget')
        now = self.monotonic()
        need(now-state['lastStart'] >= grant['minIntervalMs']/1000,429,'RealtimeRateLimited')
        # 全节点零排队、最多一路匿名算子；不创建等待锁的 JPEG 队列。
        need(not self.lock.locked() and now-self.last_started >= .18,429,'RealtimeBusy')
        async with self.lock:
            self.last_started = now
            self.active = grant['session']
            state['frames'] += 1
            state['lastStart'] = now
            state['sequence'],state['digest'],state['result'] = meta['sequence'],digest,None
            future = asyncio.get_running_loop().run_in_executor(self.pool,self._infer,state,raw,meta,grant)
            state['future'] = future
            cancelled = False
            try:
                # 请求取消不能释放仍在运行的 ONNX 槽，始终等实际 native 完成。
                while not future.done():
                    try:
                        await asyncio.shield(future)
                    except asyncio.CancelledError:
                        cancelled = True
                value = future.result()
                if cancelled:
                    raise asyncio.CancelledError()
                need(not state['closed'] and self.clock() < min(state['expires'],grant['expiresAtMs']/1000),403,'RealtimeGrantExpired')
                need(self.monotonic()-now <= 1.5,504,'RealtimeFrameDeadline')
                state.update(generation=meta['generation'],time=meta['time'],width=value['width'],height=value['height'],result=value)
                self._offer_helmet(state,value,raw)
                self._offer_identity(state,value,raw,grant,identify)
                self._offer_phone(state,value,raw)
                result=self._attach_helmet(state,json.loads(json.dumps(value)))
                result=self._attach_identity(state,result,grant)
                phone=state['phoneResult']
                if phone and phone['generation']==value['generation']:
                    result['phoneReview']=dict(phone)
                    if 0<=value['sourceTime']-phone['sourceTime']<=2.5:
                        for row in result['people']:
                            if row['id']==phone['id']:
                                for key in ('phoneUse','photographing'):
                                    if type(phone.get(key)) is bool:row[key]=phone[key]
                result.pop('phoneEvidence',None)
                state['result']=result
                return json.loads(json.dumps(result))
            finally:
                state['wall'] = self.monotonic()
                state['future'] = None
                self.active = None
                if state['closed']:
                    state['body'],state['face'],state['result'] = None,None,None

    async def close_session(self, grant):
        state = self._state(grant, create=True)
        state['closed'] = True
        pending=[x for x in (state['future'],state['auxTask'],state['identityTask']) if x is not None and not x.done()]
        if pending:
            try:
                await asyncio.wait_for(asyncio.shield(asyncio.gather(*pending,return_exceptions=True)),2)
            except (asyncio.TimeoutError, Exception):
                pass
        drained = all(x.done() for x in pending)
        if drained:
            state['body'],state['face'],state['result'] = None,None,None
        return {'closed':True,'nativeDrained':drained,'session':grant['session'],
                'externalBehaviorDrained':not self.phone_task or self.phone_task.done()}

    async def start(self):
        async def reap():
            while True:
                await asyncio.sleep(2)
                if not self.lock.locked():
                    now = self.monotonic()
                    for state in self.states.values():
                        if now-state['wall'] > 3:
                            state['body'],state['face'],state['result'] = None,None,None
                    for key,state in list(self.states.items()):
                        if self.clock() > state['expires']+120:
                            self.states.pop(key,None)
        self.reaper = asyncio.create_task(reap(), name='vision-realtime-reap')

    async def close(self):
        self.closed = True
        if self.reaper:
            self.reaper.cancel()
            await asyncio.gather(self.reaper,return_exceptions=True)
        async with self.lock:
            tasks=[s[key] for s in self.states.values() for key in ('auxTask','identityTask') if s[key] and not s[key].done()]
            if tasks:await asyncio.gather(*tasks,return_exceptions=True)
            if self.phone_task:await asyncio.gather(self.phone_task,return_exceptions=True)
            self.states.clear()
        self.pool.shutdown(wait=True,cancel_futures=True)
