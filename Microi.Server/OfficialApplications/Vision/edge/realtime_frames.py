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
from dataclasses import dataclass
from io import BytesIO
from types import SimpleNamespace, MappingProxyType
import base64

import cv2
import numpy as np
from PIL import Image

from vendor.bytetrack.byte_tracker import BYTETracker
from body_relative_faces import BodyRelativeFaces
from fov_person import ALGORITHM as FOV_ALGORITHM, MODEL_ARTIFACTS as FOV_MODEL_ARTIFACTS, attach_roi_hints, tracker_priors
from person_locations import decode_body_box, validate_body_y_scale
from realtime_profiles import artifacts_for, primary_for, source_profile, RECT_ALGORITHM, RECT_GLOBAL_SHA, HARDPOS_RECT_ALGORITHM
from low_frequency_phone_roi import SourcePhoneROI, AsyncSourcePhoneROI, project_current_phone_evidence
from current_phone_roi import S640_SHA256

GRANT_PROTOCOL = 'VisionRealtimeGrant/1'
PRIVATE_GRANT_PROTOCOL = 'VisionPrivateRealtimeGrant/1'
PROTOCOL = 'VisionRealtimeFrame/1'
ALGORITHM = 'YOLOX-S640+ByteTrack-body-face/3'
MAX_IMAGE_BYTES = 512*1024
MAX_RECORDS = 8
MAX_CLOSED_RECORDS = 64
MAX_PREVIOUS_IMAGE_BYTES = 1920*1080*3


def _readonly_metadata(value):
    if isinstance(value,dict):return MappingProxyType({k:_readonly_metadata(v) for k,v in value.items()})
    if isinstance(value,(list,tuple)):return tuple(_readonly_metadata(v) for v in value)
    return value


@dataclass(frozen=True)
class _PhoneROIJob:
    """Private native observation boundary; never serialized or accepted over HTTP."""
    binding: object
    people: tuple
    raw: bytes
    pixels: np.ndarray
    scheduler: object
    reservation: object
    detector: object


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
    def __init__(self, config, people, faces, *, faces_with_people=None, helmet=None, phone=None, clock=time.time, monotonic=time.monotonic):
        self.config, self.people, self.faces = config, people, faces
        self.faces_with_people=faces_with_people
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
        # One native worker only. Current pixels are committed to an open state by the async owner.
        self._completed_pixels=None
        # HP07 changes only phone candidate delivery: one independent native slot, no queue.
        self.phone_native_pool=None
        self.phone_native_future=None  # Actual concurrent Future, never a cancellable asyncio wrapper.
        self.phone_native_task=None
        if self._uses_async_phone():
            self._enable_async_phone()

    def _uses_async_phone(self):
        return (getattr(self.people,'algorithm',None)==HARDPOS_RECT_ALGORITHM
                and getattr(self.people,'sha256',None)==primary_for(HARDPOS_RECT_ALGORITHM)
                and getattr(self.people,'model_artifacts',None)==artifacts_for(HARDPOS_RECT_ALGORITHM)
                and getattr(getattr(self.people,'fallback',None),'sha256',None)==S640_SHA256)

    def _enable_async_phone(self):
        fallback=getattr(self.people,'fallback',None)
        need(callable(getattr(fallback,'enable_single_flight',None)),502,'RealtimePhoneAdmissionUnavailable')
        # Same detector instance is already held by PERSON_LOCATIONS and Tracking services.
        # No proxy: sha/spec/model/session (including observation setters) remain unchanged.
        fallback.enable_single_flight()
        if self.phone_native_pool is None:
            self.phone_native_pool=ThreadPoolExecutor(max_workers=1,thread_name_prefix='vision-realtime-phone-s')

    @staticmethod
    def _phone_native_pending(state):
        return any(value is not None and not value.done()
                   for value in (state.get('phoneNativeFuture'),state.get('phoneNativeTask')))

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
             and value['maxFrames'] == 1200 and value['minIntervalMs'] == 200 and value['maxLongEdge'] in (1280,1920)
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
            if key != self.active and state['expires']+120 < now and not self._phone_native_pending(state):
                state['previousImage']=None
                self._clear_phone_roi(state,close=True)
                self._clear_face_parent(state)
                self.states.pop(key, None)
        key = grant['session']
        state = self.states.get(key)
        if state is None and create:
            # 已排空的关闭票据只保留重放拒绝标记，不能占掉8个实时租约名额。
            # 总缓存仍有硬上限；native尚未排空的关闭记录继续占实时名额。
            live=sum(not row['closed'] or any(task is not None and not task.done()
                     for task in (row['future'],row['auxTask'],row['identityTask'],row.get('phoneNativeFuture'),row.get('phoneNativeTask')))
                     for row in self.states.values())
            need(live < MAX_RECORDS and len(self.states) < MAX_RECORDS+MAX_CLOSED_RECORDS,
                 429, 'RealtimeSessionCapacity')
            state = {'actor': grant['actor'], 'source': grant['source'],'grantProtocol':grant['protocol'],
                     'identity':grant.get('identity',False),'owner':grant.get('owner'),
                     'expires': grant['sessionExpiresAtMs']/1000, 'closed': False,
                     'sequence': 0, 'generation': 0, 'time': -1, 'wall': -math.inf,
                     'frames': 0, 'body': None, 'face': None, 'faceParent': None, 'future': None,
                     'width': 0, 'height': 0, 'digest': None, 'result': None, 'lastStart': -math.inf,
                     'auxTask':None,'auxResult':None,'auxAt':-math.inf,
                     'identityTask':None,'identityResult':None,'identityAt':-math.inf,
                     'phoneAt':-math.inf,'phoneResult':None,'discoveryIndex':0,'previousImage':None,'phoneROI':None,
                     'phoneNativeFuture':None,'phoneNativeTask':None,
                     'phoneSResult':None,'phoneReviewEpoch':0}
            if source_profile(getattr(self.people,'algorithm',None)):
                scheduler=AsyncSourcePhoneROI if self._uses_async_phone() else SourcePhoneROI
                state['phoneROI']=scheduler({k:grant[k] for k in ('tenant','actor','session','source')})
            self.states[key] = state
        if state:
            need(state['actor'] == grant['actor'] and state['source'] == grant['source']
                 and state['grantProtocol']==grant['protocol'] and state['identity']==grant.get('identity',False) and state['owner']==grant.get('owner')
                 and abs(state['expires']-grant['sessionExpiresAtMs']/1000) < .001, 403, 'RealtimeScopeRejected')
        return state

    @staticmethod
    def _clear_face_parent(state):
        value=state.get('faceParent')
        if value is not None:value.close()
        state['faceParent']=None

    @staticmethod
    def _clear_phone_roi(state, *, close=False):
        value=state.get('phoneROI')
        if isinstance(value, AsyncSourcePhoneROI):
            # A seek or reset can keep the same generation. Invalidate pending review
            # publication without releasing a native or external behavior slot early.
            state['phoneReviewEpoch'] += 1
            state['phoneSResult'] = None
            state['phoneResult'] = None
        if value is not None:
            value.close() if close else value.clear()

    @staticmethod
    def _tracker(kind='body', *, score_fusion=True, weak_size_floor=False):
        if (kind not in ('body','face') or type(score_fusion) is not bool or type(weak_size_floor) is not bool
                or kind=='face' and (not score_fusion or weak_size_floor) or weak_size_floor and score_fusion):
            raise ValueError('Realtime tracker kind or association policy invalid')
        return BYTETracker(SimpleNamespace(track_thresh=.5, match_thresh=.8,
                           weak_match_thresh=.7 if kind=='body' else .5,
                           weak_relaxed_min_score=.2 if kind=='body' else 0,
                           track_buffer=30, mot20=not score_fusion, weak_size_floor=weak_size_floor), frame_rate=5)

    @staticmethod
    def _rows(tracker, detections, width, height, session, kind, *, body_y_scale=1., new_track_eligible=None):
        scale=validate_body_y_scale(body_y_scale)
        # 低检测帧率下，快走目标可能一帧移动一个身宽。仅关联搜索框扩宽；输出仍是
        # 本次真实检测的原框，不把搜索窗/预测/已丢失轨迹画成人，也不增加统计。
        original=np.asarray([[p['box']['x']*width,p['box']['y']*height,
                              (p['box']['x']+p['box']['w'])*width,(p['box']['y']+p['box']['h'])*height,p['score']]
                             for p in detections],dtype=float).reshape(-1,5)
        values=original.copy()
        if kind=='body' and len(values):
            half=(values[:,2]-values[:,0])*.5;values[:,0]-=half;values[:,2]+=half
            half_y=(values[:,3]-values[:,1])*(scale-1)/2;values[:,1]-=half_y;values[:,3]+=half_y
        elif kind=='face' and len(values):
            # 小脸一帧可移动接近自身宽度。只扩大关联搜索窗，输出仍还原原始脸检测，
            # 不延长丢失轨迹的显示，也不把搜索区当脸或用于身份模板。
            horizontal=(values[:,2]-values[:,0])*.25;vertical=(values[:,3]-values[:,1])*.25
            values[:,0]-=horizontal;values[:,2]+=horizontal
            values[:,1]-=vertical;values[:,3]+=vertical
        # 掩码与原始candidate索引对齐，只限制新轨激活；不改分数、搜索框或既有轨迹的关联资格。
        tracks = (tracker.update(values, (height, width), (height, width)) if new_track_eligible is None
                  else tracker.update(values, (height, width), (height, width), new_track_eligible=new_track_eligible))
        # 已有真实强检测不等于确认了稳定身份。立即显示本帧新目标，不能因两帧确认
        # 的IoU门而让快走者直到站定才出框；ID/行为仍只作Candidate。
        tracks=[track for track in tracker.tracked_stracks if track.frame_id==tracker.frame_id]
        # 上游调试历史不需要长期保留；当前 lost 集合在原生 update 中已移除 retired IDs。
        tracker.removed_stracks = tracker.removed_stracks[-64:]
        rows = []
        for track in tracks:
            display_box=None
            x1,y1,w,h=track.last_detection_tlwh.copy()
            if kind=='body' and scale==1.:x1+=w*.25;w*=.5
            elif kind=='body':
                display_box=decode_body_box((x1,y1,w,h),width,height,y_scale=scale)
                if display_box is None:continue
            elif kind=='face':x1+=w/6;y1+=h/6;w/=1.5;h/=1.5
            x2,y2=x1+w,y1+h
            track.is_activated=True
            x1, x2 = max(0, x1/width), min(1, x2/width)
            y1, y2 = max(0, y1/height), min(1, y2/height)
            if x2 <= x1 or y2 <= y1:
                continue
            rows.append({'id': hashlib.sha256((session+':'+kind+':'+str(track.track_id)).encode()).hexdigest()[:20],
                         'box': display_box if display_box is not None else {'x':float(x1),'y':float(y1),'w':float(x2-x1),'h':float(y2-y1)},
                         'score':float(track.score), 'evidenceKind': 'Detection' if track.tracklet_len == 0 else 'AssociatedDetection'})
        # 专项复核每次6人的算力预算不应截断真实检测人数；展示仍有30目标硬上限。
        return sorted(rows, key=lambda row: row['score'], reverse=True)[:30]

    def _infer(self, state, raw, meta, grant):
        started = self.monotonic()
        self._completed_pixels=None
        fov_profile=source_profile(getattr(self.people,'algorithm',None))
        profile_artifacts=artifacts_for(getattr(self.people,'algorithm',None))
        if fov_profile:
            need(getattr(self.people,'model_artifacts',None)==profile_artifacts
                 and self.people.sha256==primary_for(self.people.algorithm),502,'RealtimeModelArtifactsInvalid')
            need(getattr(self.people,'body_search_y_scale',None)==1.5,502,'RealtimeBodyAssociationInvalid')
        try:
            with Image.open(BytesIO(raw)) as probe:
                width, height = probe.size
                # 桌面保留1080p中真实脸/小目标像素；仍受签名尺寸与同一512KiB字节预算约束。
                edge=grant['maxLongEdge'];pixels=1920*1080 if edge==1920 else 1280*720
                need(probe.format == 'JPEG' and 16 <= width <= edge and 16 <= height <= edge
                     and width*height <= pixels, 400, 'RealtimeImageInvalid')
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
        source_reset=(state['generation'] != meta['generation'] or (width,height)!=(state['width'],state['height']))
        # 稀疏采样仍可关联本次真实弱检测；保留关联状态不等于输出丢失轨迹。
        # _rows只取当前frame_id，浏览器的1秒证据期限保持不变。
        reset = (source_reset or state['body'] is None
                 or gap <= 0 or gap > 3 or self.monotonic()-state['wall'] > 3
                 )
        if reset:
            self._clear_face_parent(state)
            # New Rect profile explicitly selects geometry-only body association. This changes the
            # effective first-stage gate; legacy832/Nano and every face tracker keep score fusion.
            geometry_body=(getattr(self.people,'algorithm',None) in {RECT_ALGORITHM,HARDPOS_RECT_ALGORITHM}
                and getattr(self.people,'sha256',None)==RECT_GLOBAL_SHA
                and getattr(self.people,'rect_policy_opt_in',False) is True
                and getattr(self.people,'body_score_fusion',True) is False)
            # 仅精确Hard07当前弱关联启用备用尺寸；数值门不改，但这确实改变有效关联几何。
            weak_size_floor=(geometry_body and getattr(self.people,'algorithm',None)==HARDPOS_RECT_ALGORITHM
                and getattr(self.people,'model_artifacts',None)==artifacts_for(HARDPOS_RECT_ALGORITHM))
            state['body'], state['face'] = self._tracker(score_fusion=not geometry_body,weak_size_floor=weak_size_floor), self._tracker('face')
            state['faceParent']=BodyRelativeFaces(
                lambda:self._tracker('face'),
                lambda tracker,rows,w,h,session:self._rows(tracker,rows,w,h,session,'face'),
                global_tracker=state['face'])
        previous_image=state['previousImage'] if fov_profile and not reset and usable else None
        if reset or not usable:
            state['previousImage']=None
            self._clear_phone_roi(state)
        if source_reset:
            # 慢采样只重建运动关联，不能把全画面扫描永远重置到第一块而漏掉其它位置。
            state['discoveryIndex']=0
        previous=[]
        if usable and hasattr(self.people,'track_objects'):
            if fov_profile:
                previous=tracker_priors(state['body'],width,height,width,height,body_y_scale=self.people.body_search_y_scale)
            else:
                for track in (state['body'].tracked_stracks+state['body'].lost_stracks)[:30]:
                    x1,y1,x2,y2=track.tlbr
                    center=(x1+x2)/2;half=(x2-x1)/4;x1,x2=center-half,center+half
                    previous.append({'x':float(x1/width),'y':float(y1/height),'w':float((x2-x1)/width),'h':float((y2-y1)/height)})
        # 身体定位使用固定1280预算；人脸/头盔继续读取原始1080像素。
        # 模型输出为归一化框，关联和回传仍在原图坐标系，不能二次缩放。
        body_image=image
        if max(width,height)>1280:
            scale=1280/max(width,height)
            body_image=cv2.resize(image,(round(width*scale),round(height*scale)),interpolation=cv2.INTER_AREA)
        if usable and getattr(self.people,'supports_discovery',False):
            # 每会话独立轮转全画面发现，不能让共享检测器把不同客户固定在不同象限。
            if fov_profile:
                objects=self.people.track_objects(body_image,previous,discovery_index=state['discoveryIndex'],
                                                 source_image=image,previous_image=previous_image)
            else:
                objects=self.people.track_objects(body_image,previous,discovery_index=state['discoveryIndex'])
            cursor=objects.get('nextDiscoveryIndex')
            if fov_profile:
                try:valid_cursor=self.people.validate_discovery_cursor(cursor,width,height)
                except (ValueError,TypeError):valid_cursor=False
                need(valid_cursor is True,502,'RealtimeDiscoveryInvalid')
            else:need(type(cursor) is int and 0<=cursor<8,502,'RealtimeDiscoveryInvalid')
            state['discoveryIndex']=cursor
        else:
            objects = (self.people.track_objects(body_image,previous) if hasattr(self.people,'track_objects')
                       else self.people.objects(body_image, track_candidates=True)) if usable else {'people': [],'trackCandidates': [],'phones': []}
        seed_mask=([row.get('seedEligible') for row in objects['trackCandidates']]
                   if getattr(self.people,'requires_seed_eligibility',False) else None)
        people_rows = self._rows(state['body'], objects['trackCandidates'], width, height, grant['session'], 'body',
                                 body_y_scale=self.people.body_search_y_scale if fov_profile else 1.,new_track_eligible=seed_mask)
        if fov_profile:attach_roi_hints(state['body'],objects,width,height,width,height,body_y_scale=self.people.body_search_y_scale)
        faces = (self.faces_with_people(image,people_rows,meta['sequence']) if self.faces_with_people is not None
                 else self.faces(image) if self.faces else []) if usable else []
        face_rows = state['faceParent'].update(faces,people_rows,width,height,grant['session'],meta['time'])
        if not usable:
            self._clear_face_parent(state)
            state['body'], state['face'] = None, None
            people_rows, face_rows = [], []
        for person in people_rows:
            person.update(phoneUse=None, photographing=None, helmet=None)
            box=person['box']
            phones=[phone for phone in objects['phones'] if phone['box']['w']*width>=10 and phone['box']['h']*height>=10
                    and box['x']<=phone['box']['x'] and box['y']<=phone['box']['y']
                    and phone['box']['x']+phone['box']['w']<=box['x']+box['w'] and phone['box']['y']+phone['box']['h']<=box['y']+box['h']]
            if phones:person['phoneCandidate']={'state':'PhoneVisible','score':max(p['score'] for p in phones),'sourceTime':meta['time']}
        phone_evidence=objects['phones'][:6]
        if fov_profile and usable:
            binding={**{k:grant[k] for k in ('tenant','actor','session','source')},
                     **meta,'width':width,'height':height}
            scheduler=state.get('phoneROI')
            # Legacy profiles retain synchronous 30-second S. HP07 defers S until acceptance.
            # 超过1秒则把余下原1.5秒deadline留给主结果，不在同帧追加旁路；不是硬抢占NN。
            roi=(scheduler.offer(image,people_rows,getattr(self.people,'fallback',None),binding,
                 body_binding=dict(binding),raw=raw,now=self.monotonic(),profile=self.people.algorithm,
                 allow_inference=self.monotonic()-started<=1.) if scheduler is not None
                 and self.people.algorithm!=HARDPOS_RECT_ALGORITHM else None)
            projection=project_current_phone_evidence(people_rows,{'binding':binding,'phones':objects['phones']},roi,binding)
            people_rows,phone_evidence=projection['people'],projection['phoneEvidence']
            if self.people.algorithm==HARDPOS_RECT_ALGORITHM:
                # S evidence is delivered only as an original-PTS review, never on later people.
                for person in people_rows:person.pop('phoneCandidate',None)
                phone_evidence=[]
        if fov_profile and usable:
            need(image.nbytes<=MAX_PREVIOUS_IMAGE_BYTES,502,'RealtimePreviousImageBudget')
            # This private single-worker slot is never placed into packet/state result/logs.
            # Close marks the state before awaiting native; only the async owner may retain it.
            self._completed_pixels=image
        packet={'protocol':PROTOCOL, 'session':grant['session'], 'source':grant['source'],
                'generation':meta['generation'], 'sequence':meta['sequence'], 'sourceTime':meta['time'],
                'imageSha256':meta['imageSha256'], 'width':width, 'height':height, 'valid':usable,
                'people':people_rows, 'faces':face_rows, 'personCountKnown':False,
                'algorithm':getattr(self.people,'algorithm',ALGORITHM),'model':self.people.model,'modelSha256':self.people.sha256,
                'elapsedMs':round((self.monotonic()-started)*1000,3), 'assurance':'Candidate',
                'accuracyValidated':False,'formalBehaviorCount':0,'reset':reset,'phoneEvidence':phone_evidence}
        if fov_profile:packet['modelArtifacts']=dict(profile_artifacts)
        return packet

    def _offer_native_phone(self,state,value,raw,image,grant,*,allow_inference):
        if not self._uses_async_phone():return
        scheduler=state.get('phoneROI')
        if not isinstance(scheduler,AsyncSourcePhoneROI):return
        binding={**{k:grant[k] for k in ('tenant','actor','session','source')},
                 'generation':value['generation'],'sequence':value['sequence'],'time':value['sourceTime'],
                 'width':value['width'],'height':value['height'],'imageSha256':value['imageSha256']}
        now=self.monotonic()
        # Always observe accepted frames, including invalid, cooldown and node-busy frames.
        if scheduler.observe(binding,now=now) is not None:return
        if (self.closed or state['closed'] or not value['valid'] or image is None
                or self.phone_native_future is not None and not self.phone_native_future.done()
                or self.phone_native_task is not None and not self.phone_native_task.done()):return
        if self.phone_native_pool is None:self._enable_async_phone()
        token,rejected=scheduler.reserve(value['people'],binding,now=now,
                                       profile=self.people.algorithm,allow_inference=allow_inference)
        if token is None:return
        review_epoch=state['phoneReviewEpoch']
        try:
            # At most one 512KiB immutable JPEG, 30 current rows and one 1920x1080 image.
            # Copy only an admitted snapshot; the S worker independently decodes and compares it.
            snapshot=image.copy();snapshot.setflags(write=False)
            job=_PhoneROIJob(_readonly_metadata(binding),_readonly_metadata(token['people']),raw,snapshot,
                             scheduler,token,self.people.fallback)
            future=self.phone_native_pool.submit(self._run_phone_roi,job)
        except Exception:
            scheduler.cancel_reservation(token)
            return
        self.phone_native_future=state['phoneNativeFuture']=future
        async def complete():
            wrapped=asyncio.wrap_future(future)
            cancelled=False
            try:
                while not future.done():
                    try:await asyncio.shield(wrapped)
                    except asyncio.CancelledError:cancelled=True
                roi=future.result()
                if (cancelled or self.closed or state['closed'] or state['generation']!=binding['generation']
                        or state['phoneReviewEpoch']!=review_epoch
                        or self.clock()>=min(state['expires'],grant['expiresAtMs']/1000)
                        or roi.get('binding')!=binding):return
                projected=project_current_phone_evidence(token['people'],{},roi,binding)
                selected=roi.get('selectedPersonId')
                if selected:
                    state['phoneSResult']={'status':'Unknown','reason':roi.get('reason','NoEligiblePhoneDetection'),
                        'sourceTime':binding['time'],'generation':binding['generation'],'id':selected,
                        '_epoch':review_epoch}
                # Private value is bound to the sampled original PTS/JPEG. No result/people mutation.
                private={**value,'people':projected['people'],'phoneEvidence':projected['phoneEvidence']}
                self._offer_phone(state,private,raw,review_epoch=review_epoch)
            finally:
                # Cancellation is never proof that native stopped; this branch runs after actual done.
                if future.done() and self.phone_native_future is future:self.phone_native_future=None
                if future.done() and state.get('phoneNativeFuture') is future:state['phoneNativeFuture']=None
        task=asyncio.create_task(complete(),name='vision-realtime-phone-s-complete')
        self.phone_native_task=state['phoneNativeTask']=task

    def _run_phone_roi(self,job):
        # A wrapper can bind this original job to thread-local NN observations. It must call
        # this original function, preserving JPEG decode/pixel checks and actual native work.
        return job.scheduler.run(job.reservation,job.pixels,job.detector,raw=job.raw,monotonic=self.monotonic)

    def _offer_phone(self,state,value,raw,*,review_epoch=None):
        if (self.phone is None or state['closed'] or self.monotonic()-state['phoneAt']<30
                or self.phone_task and not self.phone_task.done()
                or review_epoch is not None and state['phoneReviewEpoch']!=review_epoch):return
        person=next((row for row in value['people'] if row['score']>=.5 and row.get('phoneCandidate')),None)
        if person is None:return
        state['phoneAt']=self.monotonic()
        original={'sourceTime':value['sourceTime'],'generation':value['generation'],'id':person['id']}
        if review_epoch is not None:original['_epoch']=review_epoch
        state['phoneResult']={'status':'Running',**original}
        async def review():
            try:result=await self.phone(raw,person,value['phoneEvidence'])
            except Exception:result={'status':'Unknown','reason':'ProviderUnavailable'}
            if (not self.closed and not state['closed'] and state['generation']==value['generation']
                    and (review_epoch is None or state['phoneReviewEpoch']==review_epoch)):
                state['phoneResult']={**result,**original}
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
            succeeded = False
            try:
                # 请求取消不能释放仍在运行的 ONNX 槽，始终等实际 native 完成。
                while not future.done():
                    try:
                        await asyncio.shield(future)
                    except asyncio.CancelledError:
                        cancelled = True
                value = future.result()
                next_pixels=self._completed_pixels
                self._completed_pixels=None
                if cancelled:
                    raise asyncio.CancelledError()
                need(not state['closed'] and self.clock() < min(state['expires'],grant['expiresAtMs']/1000),403,'RealtimeGrantExpired')
                need(self.monotonic()-now <= 1.5,504,'RealtimeFrameDeadline')
                state.update(generation=meta['generation'],time=meta['time'],width=value['width'],height=value['height'],result=value)
                if source_profile(getattr(self.people,'algorithm',None)):
                    # No await between the open/grant checks and this state commit.
                    state['previousImage']=next_pixels if value['valid'] else None
                self._offer_helmet(state,value,raw)
                self._offer_identity(state,value,raw,grant,identify)
                if getattr(self.people,'algorithm',None)==HARDPOS_RECT_ALGORITHM:
                    self._offer_native_phone(state,value,raw,next_pixels,grant,
                                             allow_inference=self.monotonic()-now<=1.)
                else:self._offer_phone(state,value,raw)
                result=self._attach_helmet(state,json.loads(json.dumps(value)))
                result=self._attach_identity(state,result,grant)
                async_phone=self._uses_async_phone()
                phone=state['phoneResult']
                if async_phone:
                    # A same-epoch 1B result owns the review display. S never replaces it,
                    # and a historical review must not become a current person-row behavior.
                    phone=next((review for review in (phone,state['phoneSResult']) if review
                                and review['generation']==value['generation']
                                and review.get('_epoch')==state['phoneReviewEpoch']
                                and review['sourceTime']<=value['sourceTime']),None)
                if phone and phone['generation']==value['generation']:
                    result['phoneReview']={key:val for key,val in phone.items() if key!='_epoch'}
                    if not async_phone and 0<=value['sourceTime']-phone['sourceTime']<=2.5:
                        for row in result['people']:
                            if row['id']==phone['id']:
                                for key in ('phoneUse','photographing'):
                                    if type(phone.get(key)) is bool:row[key]=phone[key]
                result.pop('phoneEvidence',None)
                state['result']=result
                packet=json.loads(json.dumps(result))
                succeeded=True
                return packet
            finally:
                self._completed_pixels=None
                if not succeeded or state['closed'] or self.closed:
                    state['previousImage']=None
                    self._clear_phone_roi(state,close=state['closed'] or self.closed)
                state['wall'] = self.monotonic()
                state['future'] = None
                self.active = None
                if state['closed']:
                    self._clear_face_parent(state)
                    state['body'],state['face'],state['result'] = None,None,None

    async def close_session(self, grant):
        state = self._state(grant, create=True)
        state['closed'] = True
        state['previousImage']=None
        self._clear_phone_roi(state,close=True)
        pending=[x for x in (state['future'],state['auxTask'],state['identityTask'],state['phoneNativeTask']) if x is not None and not x.done()]
        native=state['phoneNativeFuture']
        if native is not None and not native.done():pending.append(asyncio.wrap_future(native))
        if pending:
            try:
                await asyncio.wait_for(asyncio.shield(asyncio.gather(*pending,return_exceptions=True)),2)
            except (asyncio.TimeoutError, Exception):
                pass
        drained = all(x.done() for x in pending) and (native is None or native.done())
        if drained:
            state['previousImage']=None
            if self.active==grant['session']:self._completed_pixels=None
            self._clear_face_parent(state)
            state['body'],state['face'],state['result'] = None,None,None
            state['future'],state['auxTask'],state['identityTask']=None,None,None
            state['auxResult'],state['identityResult'],state['phoneResult']=None,None,None
            state['phoneSResult']=None
            state['phoneROI']=None
            state['phoneNativeFuture']=state['phoneNativeTask']=None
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
                            self._clear_face_parent(state)
                            state['body'],state['face'],state['result'] = None,None,None
                            state['previousImage']=None
                            self._clear_phone_roi(state)
                    for key,state in list(self.states.items()):
                        if self.clock() > state['expires']+120 and not self._phone_native_pending(state):
                            state['previousImage']=None
                            self._clear_phone_roi(state,close=True)
                            self._clear_face_parent(state)
                            self.states.pop(key,None)
        self.reaper = asyncio.create_task(reap(), name='vision-realtime-reap')

    async def close(self):
        self.closed = True
        for state in self.states.values():
            state['closed']=True
            self._clear_phone_roi(state,close=True)
        if self.reaper:
            self.reaper.cancel()
            await asyncio.gather(self.reaper,return_exceptions=True)
        async with self.lock:
            # Preserve real native draining even if its completion Task was cancelled externally.
            native=self.phone_native_future
            if native is not None:
                wrapped=asyncio.wrap_future(native)
                while not native.done():
                    try:await asyncio.shield(wrapped)
                    except asyncio.CancelledError:pass
            if self.phone_native_task:await asyncio.gather(self.phone_native_task,return_exceptions=True)
            self.phone_native_future=self.phone_native_task=None
            tasks=[s[key] for s in self.states.values() for key in ('auxTask','identityTask') if s[key] and not s[key].done()]
            if tasks:await asyncio.gather(*tasks,return_exceptions=True)
            if self.phone_task:await asyncio.gather(self.phone_task,return_exceptions=True)
            self._completed_pixels=None
            for state in self.states.values():
                state['previousImage']=None
                self._clear_phone_roi(state,close=True)
            for state in self.states.values():self._clear_face_parent(state)
            self.states.clear()
        self.pool.shutdown(wait=True,cancel_futures=True)
        if self.phone_native_pool:self.phone_native_pool.shutdown(wait=True,cancel_futures=True)
