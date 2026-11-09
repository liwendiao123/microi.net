"""公开试用的独立短能力入口；不建立用户身份、不访问媒体/图库/业务存储。"""
import asyncio
import base64
import copy
import hashlib
import hmac
import io
import json
import math
import re
import secrets
import time
from fov_person import ALGORITHM as FOV_ALGORITHM, MODEL_ARTIFACTS as FOV_MODEL_ARTIFACTS
from realtime_profiles import artifacts_for

REQUEST_PROTOCOL = 'VisionPublicTrialRequest/1'
RESULT_PROTOCOL = 'VisionPublicTrialResult/1'
MAX_ENCODED = 4 * ((512 * 1024 + 2) // 3)
MAX_RECORDS = 64


class PublicTrialError(ValueError):
    def __init__(self, status, code):
        super().__init__(code)
        self.status = status


def need(value, status, code):
    if not value:
        raise PublicTrialError(status, code)


def finite(value, low, high):
    return type(value) in (int, float) and math.isfinite(value) and low <= value <= high


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('DuplicateKey')
        result[key] = value
    return result


class PublicTrialService:
    def __init__(self, config, *, people, helmet=None, reviewer=None,
                 review_lock=None, capabilities=None, version='', clock=time.time,
                 tracking=None, tracking_algorithm=None):
        self.config, self.people, self.helmet, self.reviewer = config, people, helmet, reviewer
        self.review_lock = review_lock or asyncio.Lock()
        self.capabilities = capabilities or (lambda: {})
        self.version, self.clock = version, clock
        self.jobs, self.requests, self.sessions = {}, {}, {}
        self.active = None
        self.closed = False
        self.tracking, self.tracking_algorithm = tracking, tracking_algorithm
        if tracking is not None and (not isinstance(tracking_algorithm, str) or not tracking_algorithm):
            raise ValueError('匿名跟随须绑定服务端实际算法')
        self.tracking_drops = {}

    @staticmethod
    def _owner(session):
        return 'public-trial-'+session

    async def _drop_tracking(self, session):
        if self.tracking is None:
            return
        pending = self.tracking_drops.get(session)
        if pending is None:
            async def drop():
                # 与普通跟随共用的锁保护可变人脸检测器及原生跟踪状态；不清其它owner。
                async with self.tracking.lock:
                    future = asyncio.get_running_loop().run_in_executor(
                        self.tracking.pool, self.tracking._drop, (self._owner(session), session))
                    while not future.done():
                        try: await asyncio.shield(future)
                        except asyncio.CancelledError: continue
                    future.result()
            pending = asyncio.create_task(drop(), name='vision-public-tracking-drain')
            self.tracking_drops[session] = pending
        try:
            while not pending.done():
                try: await asyncio.shield(pending)
                except asyncio.CancelledError: continue
            pending.result()
        finally:
            if pending.done() and self.tracking_drops.get(session) is pending:
                self.tracking_drops.pop(session, None)

    def _tracked(self, job, located):
        need(isinstance(located, dict) and located.get('protocol') == 'VisionTrackingFrame/1'
             and located.get('action') == 'TrackCurrentFrame' and located.get('displayOnly') is True
             and located.get('owner') == self._owner(job['session']) and located.get('tenant') == self.config['tenant']
             and located.get('algorithm') == self.tracking_algorithm
             and located.get('model') == self.tracking.model and located.get('modelSha256') == self.tracking.model_sha
             and all(located.get(k) == job[k] for k in ('session','source','generation','sequence'))
             and located.get('time') == job['time'] and located.get('imageSha256') == job['imageSha256']
             and type(located.get('valid')) is bool
             and all(type(located.get(k)) is bool for k in ('personCountKnown','faceCountKnown','requiresDetection','personAnchor','faceAnchor'))
             and all(type(located.get(k)) is int and 16<=located[k]<=640 for k in ('width','height'))
             and finite(located.get('elapsedMs'),0,1e9)
             and all(isinstance(located.get(k),str) and re.fullmatch('[A-Za-z]{1,80}',located[k]) for k in ('personReason','faceReason'))
             and type(located.get('phoneEvidenceAvailable')) is bool and isinstance(located.get('phones'),list)
             and len(located['phones'])<=30 and (located['phoneEvidenceAvailable'] or not located['phones']),
             502, 'TrialTrackingBindingInvalid')
        clean = {}
        for kind in ('people','faces'):
            need(isinstance(located.get(kind), list) and len(located[kind]) <= 6, 502, 'TrialTrackingResultInvalid')
            rows = []
            for row in located[kind]:
                box, anchor = row.get('box'), row.get('anchor')
                need(isinstance(box, dict) and set(box) == {'x','y','w','h'}
                     and all(finite(v,0,1) for v in box.values()) and box['w'] > 0 and box['h'] > 0
                     and box['x']+box['w'] <= 1.000001 and box['y']+box['h'] <= 1.000001
                     and isinstance(row.get('trackId'),str) and re.fullmatch('[a-f0-9]{20}',row['trackId'])
                     and row.get('evidenceKind') in ('Detection','Tracking') and isinstance(anchor,dict)
                     and finite(anchor.get('score'), .5 if kind=='people' else .9, 1),502,'TrialTrackingResultInvalid')
                rows.append({'trackId':row['trackId'],'box':dict(box),'score':anchor['score'],'evidenceKind':row['evidenceKind']})
            need(len({r['trackId'] for r in rows})==len(rows),502,'TrialTrackingResultInvalid')
            clean[kind] = rows
        need(located['valid'] or (not clean['people'] and not clean['faces'] and not located['personCountKnown'] and not located['faceCountKnown']),502,'TrialTrackingResultInvalid')
        def contains(body, face):
            return (body['x'] <= face['x']+face['w']/2 <= body['x']+body['w']
                    and body['y'] <= face['y']+face['h']/2 <= body['y']+body['h']*.75)
        people = []
        for person in clean['people']:
            candidates=[f for f in clean['faces'] if contains(person['box'],f['box'])]
            face=candidates[0] if len(candidates)==1 else None
            unique=face is not None and not any(other is not person and contains(other['box'],face['box']) for other in clean['people'])
            people.append({'id':person['trackId'],**person,'faceBox':dict(face['box']) if unique else None,
                           'helmet':None,'phoneUse':None,'photographing':None})
        return {**located,'people':people,'faces':clean['faces']}

    def _grant(self, body):
        need(isinstance(body, dict) and set(body) == {'request', 'signature'}, 400, 'TrialEnvelopeInvalid')
        raw, signature = body['request'], body['signature']
        need(isinstance(raw, str) and 1 <= len(raw.encode()) <= 768 * 1024
             and isinstance(signature, str) and re.fullmatch('[A-Za-z0-9+/]{43}=', signature), 400, 'TrialEnvelopeInvalid')
        key = self.config.get('signing_key', '')
        need(isinstance(key, str) and len(key) >= 32, 503, 'TrialSigningUnavailable')
        expected = base64.b64encode(hmac.new(key.encode(), (REQUEST_PROTOCOL+'\n'+raw).encode(), hashlib.sha256).digest()).decode()
        # 未验签的互联网正文不能先解析成深层 JSON 或触及推理资源。
        need(hmac.compare_digest(expected, signature), 403, 'TrialSignatureRejected')
        try:
            value = json.loads(raw, object_pairs_hook=unique)
        except (ValueError, TypeError, RecursionError):
            raise PublicTrialError(400, 'TrialGrantInvalid') from None
        need(isinstance(value, dict) and set(value) == {'protocol', 'action', 'tenant', 'session', 'requestId', 'issuedAtMs', 'expiresAtMs', 'payload'}, 400, 'TrialGrantInvalid')
        need(value['protocol'] == REQUEST_PROTOCOL and value['tenant'] == self.config['tenant'].lower(), 403, 'TrialScopeRejected')
        need(value['action'] in ('Capabilities', 'Frame', 'Read', 'Cancel', 'Close'), 403, 'TrialActionRejected')
        need(isinstance(value['session'], str) and re.fullmatch('[a-f0-9]{32}', value['session'])
             and isinstance(value['requestId'], str) and re.fullmatch('[a-f0-9]{32}', value['requestId']), 400, 'TrialIdentifierInvalid')
        now = self.clock()*1000
        need(type(value['issuedAtMs']) is int and type(value['expiresAtMs']) is int
             and now-30_000 <= value['issuedAtMs'] <= now+5_000
             and now < value['expiresAtMs'] <= value['issuedAtMs']+30_000, 403, 'TrialGrantExpired')
        need(isinstance(value['payload'], dict), 400, 'TrialPayloadInvalid')
        return value

    def _reply(self, grant, result):
        value = {'protocol': RESULT_PROTOCOL, 'tenant': self.config['tenant'].lower(),
                 'session': grant['session'], 'requestId': grant['requestId'],
                 'wallTimeMs': round(self.clock()*1000), 'result': result}
        raw = json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
        signature = base64.b64encode(hmac.new(self.config['signing_key'].encode(), (RESULT_PROTOCOL+'\n'+raw).encode(), hashlib.sha256).digest()).decode()
        return {'response': raw, 'signature': signature}

    async def _prune(self):
        now = self.clock()
        for session, state in list(self.sessions.items()):
            if state['expires'] <= now and not any(j['session']==session and not j['task'].done() for j in self.jobs.values()):
                await self._drop_tracking(session)
        self.requests = {k: v for k, v in self.requests.items() if v['expires'] > now}
        self.jobs = {k: v for k, v in self.jobs.items() if not v['task'].done() or v['expires'] > now}
        self.sessions = {k: v for k, v in self.sessions.items() if v['expires'] > now or any(j['session'] == k and not j['task'].done() for j in self.jobs.values())}

    def _public(self, job):
        if job['status'] == 'Running' and self.clock() > job['deadline']:
            job.update(status='Expired', cancelled=True)
        result = {'id': job['id'], 'status': job['status'], 'session': job['session'],
                  'sequence': job['sequence'], 'source': job['source'], 'generation': job['generation'],
                  'sourceTime': job['time'], 'imageSha256': job['imageSha256'],
                  'assurance': 'Candidate', 'accuracyValidated': False, 'formalBehaviorCount': 0,
                  'nativeDrained': job['task'].done()}
        if job.get('result') is not None and job['status'] == 'Completed':
            result['result'] = job['result']
        if job.get('error'):
            result['errorCode'] = job['error']
        return result

    async def handle(self, body):
        grant = self._grant(body)
        need(not self.closed, 503, 'TrialClosing')
        await self._prune()
        action, payload, session = grant['action'], grant['payload'], grant['session']
        if action == 'Capabilities':
            need(not payload, 400, 'TrialPayloadInvalid')
            caps = self.capabilities()
            keys = ('personLocationsReady', 'personLocationsModel', 'personLocationsModelSha256',
                    'realtimeFramesReady','realtimeFramesProtocol','realtimeFramesAlgorithm','realtimeFramesModelSha256','realtimeFramesMaxFps','realtimeFramesMaxLongEdge','realtimeFacePipeline',
                    'realtimePhoneCandidatePolicy','realtimePhoneNativeMaxInflight','realtimePhoneNativeQueueCapacity','realtimePhoneNativeMinIntervalMs',
                    'helmetCandidateReady', 'helmetCandidateProfile', 'helmetCandidateModelSha256',
                    'behaviorModelConfigured', 'behaviorProfile', 'behaviorModel', 'behaviorModelDigest',
                    'behaviorSupportedKinds', 'behaviorRequiresPhoneEvidence','behaviorProviderReady','behaviorProviderState', 'nodeVersion',
                    'publicTrialReady', 'publicTrialProtocol')
            result = {key: copy.deepcopy(caps[key]) for key in keys if key in caps}
            # 公有能力投影也须保留固定模型组合；未知扩展不得混入匿名返回。
            artifacts=caps.get('realtimeFramesModelArtifacts')
            expected=artifacts_for(caps.get('realtimeFramesAlgorithm'))
            if expected is not None:
                if isinstance(artifacts,dict) and artifacts==expected:
                    result['realtimeFramesModelArtifacts']=dict(expected)
                else:
                    result['realtimeFramesReady']=False
            result.update(anonymousTrial=True, accuracyValidated=False, maxLongEdge=640,
                          maxImageBytes=512*1024, minimumIntervalMs=2000,
                          identityEnabled=False, galleryEnabled=False, storageEnabled=False,
                          crossFrameTracking=self.tracking is not None, labelScope='CurrentFrameOnly',
                          trackingAlgorithm=self.tracking_algorithm, trackingExampleStepSeconds=.2, liveContinuity=False)
            return self._reply(grant, result)
        if action == 'Frame':
            need(set(payload) == {'sequence', 'time', 'source', 'generation', 'image'}, 400, 'TrialFrameInvalid')
            need(type(payload['sequence']) is int and 1 <= payload['sequence'] <= 1000
                 and type(payload['generation']) is int and 1 <= payload['generation'] <= 1000
                 and finite(payload['time'], 0, 1e9)
                 and isinstance(payload['source'], str) and re.fullmatch('[A-Za-z0-9_-]{1,80}', payload['source']), 400, 'TrialFrameInvalid')
            image = payload['image']
            need(isinstance(image, str) and image.isascii() and 1 <= len(image) <= MAX_ENCODED, 413, 'TrialImageTooLarge')
            try:
                raw = base64.b64decode(image, validate=True)
                need(len(raw) <= 512*1024, 413, 'TrialImageTooLarge')
                from PIL import Image
                with Image.open(io.BytesIO(raw)) as header:
                    need(header.format == 'JPEG' and 16 <= min(header.size) and max(header.size) <= 640
                         and header.width*header.height <= 640*640, 400, 'TrialImageInvalid')
            except PublicTrialError:
                raise
            except Exception:
                raise PublicTrialError(400, 'TrialImageInvalid') from None
            fingerprint = hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
            request_key = (session, grant['requestId'])
            previous = self.requests.get(request_key)
            if previous:
                need(previous['fingerprint'] == fingerprint, 409, 'TrialRequestChanged')
                return self._reply(grant, self._public(self.jobs[previous['job']]))
            need((self.active is None or self.active.done()) and not self.tracking_drops, 429, 'TrialNativeBusy')
            # 完成记录不保留原图；64条有限元数据可容纳单票据30帧，不增加native并发。
            need(len(self.jobs) < MAX_RECORDS and (session in self.sessions or len(self.sessions) < 64), 429, 'TrialCapacity')
            old = self.sessions.get(session)
            need(not old or not old.get('closed'), 409, 'TrialSessionClosed')
            if old:
                need(payload['sequence'] > old['sequence'] and self.clock()-old['last'] >= 2, 429, 'TrialCadenceRejected')
            now, identifier = self.clock(), secrets.token_hex(16)
            self.sessions[session] = {'sequence': payload['sequence'], 'last': now, 'expires': now+300,
                                      'closed': False, 'phoneReviews': old.get('phoneReviews', 0) if old else 0}
            job = {'id': identifier, 'session': session, 'sequence': payload['sequence'],
                   'generation': payload['generation'], 'source': payload['source'], 'time': payload['time'],
                   'imageSha256': hashlib.sha256(image.encode()).hexdigest(), 'image': image,
                   'status': 'Running', 'cancelled': False, 'expires': now+300, 'deadline': now+120}
            task = asyncio.create_task(self._work(job), name='vision-public-trial')
            job['task'] = task
            self.jobs[identifier], self.active = job, task
            self.requests[request_key] = {'fingerprint': fingerprint, 'job': identifier, 'expires': now+120}
            return self._reply(grant, self._public(job))
        if action == 'Close':
            need(not payload, 400, 'TrialPayloadInvalid')
            for job in self.jobs.values():
                if job['session'] == session and not job['task'].done():
                    job.update(cancelled=True, status='Cancelled')
            self.sessions.setdefault(session, {'expires': self.clock()+300})['closed'] = True
            if not any(j['session']==session and not j['task'].done() for j in self.jobs.values()):
                await self._drop_tracking(session)
            return self._reply(grant, {'closed': True, 'nativeDrained': not any(j['session'] == session and not j['task'].done() for j in self.jobs.values())})
        need(set(payload) == {'id'} and isinstance(payload['id'], str) and re.fullmatch('[a-f0-9]{32}', payload['id']), 400, 'TrialJobInvalid')
        job = self.jobs.get(payload['id'])
        need(job is not None and job['session'] == session, 404, 'TrialJobMissing')
        if action == 'Cancel':
            # 撤销发布不取消 native future；唯一槽由真实 worker finally 排空后释放。
            job.update(cancelled=True, status='Cancelled')
            if job['task'].done() and self.sessions.get(session,{}).get('sequence') == job['sequence']:
                await self._drop_tracking(session)
        return self._reply(grant, self._public(job))

    def _alive(self, job):
        if self.closed or job['cancelled'] or self.clock() > job['deadline']:
            if not job['cancelled']:
                job.update(status='Expired', cancelled=True)
            return False
        return True

    async def _work(self, job):
        try:
            # 同一事件循环中Frame刚返回就被取消/关闭时，worker尚未获得调度；
            # 先检查失效，避免用户已停止后反而启动第一项原生推理。
            if not self._alive(job):
                return
            need(self.people is not None, 503, 'TrialPersonUnavailable')
            if self.tracking is not None:
                located = await self.tracking.locate(self._owner(job['session']),
                    {key:job[key] for key in ('session','source','generation','sequence','time','image')})
                located = self._tracked(job,located)
            else:
                located = await self.people.locate(self._owner(job['session']),
                    {'session': job['session'], 'sequence': job['sequence'], 'time': job['time'], 'image': job['image']})
            if not self._alive(job):
                return
            people = located['people'] if self.tracking is not None else [{'id': 'P'+str(index+1), 'box': copy.deepcopy(row['box']), 'score': row['score'],
                       'helmet': None, 'phoneUse': None, 'photographing': None}
                      for index, row in enumerate(located['people'][:6])]
            result = {'width': located['width'], 'height': located['height'], 'valid': located['valid'],
                      'people': people, 'personModel': located['model'], 'personModelSha256': located['modelSha256'],
                      'helmetStatus': 'Unknown', 'phoneStatus': 'Unknown', 'phoneReason': 'NoPhoneEvidence'}
            if self.tracking is not None:
                rows=located['people']+located['faces']
                reasons=(located['personReason'],located['faceReason'])
                tracked=bool(rows and located['valid'] and any(r['evidenceKind']=='Tracking' for r in rows) and 'Tracking' in reasons)
                reanchored=bool(rows and located['valid'] and (located['personAnchor'] or located['faceAnchor'])
                                 and any(reason in ('DetectionAnchor','DetectionAnchorAnonymousIdsReset') for reason in reasons))
                continuity='Tracked' if tracked else 'Reanchored' if reanchored else 'Unknown'
                due=located.get('trackingDiagnostics',{}).get('anchorDueReason',{})
                reset=not due or any(reason in ('NewSession','FrameGap','SequenceGap','ShapeChange') for reason in due.values()) or 'DetectionAnchorAnonymousIdsReset' in reasons
                result.update(faces=located['faces'],personCountKnown=located['personCountKnown'],
                              faceCountKnown=located['faceCountKnown'],tracking={
                    'algorithm':located['algorithm'],'continuity':continuity,
                    'labelScope':'SessionFrameTracking' if continuity!='Unknown' and not reset else 'CurrentFrameOnly',
                    **{k:located[k] for k in ('personCountKnown','faceCountKnown','personReason','faceReason','requiresDetection','personAnchor','faceAnchor','elapsedMs')}})
                if not located.get('phoneEvidenceAvailable'):
                    result['phoneReason']='PhoneEvidenceUnavailable'
            if self.helmet is not None:
                # 复用专用CPU通道；不调用身份、图库，也不伪造普通跟随签名。
                import cv2
                import numpy as np
                def pixels():
                    return cv2.imdecode(np.frombuffer(base64.b64decode(job['image'], validate=True), np.uint8), cv2.IMREAD_COLOR)
                binding = {'session': job['session'], 'source': job['source'], 'generation': job['generation'],
                           'sequence': job['sequence'], 'time': job['time'], 'frameId': located['frameId'],
                           'width': located['width'], 'height': located['height'], 'imageSha256': located['imageSha256']}
                helmet = await self.helmet.evaluate(pixels, binding, people, valid=located['valid'], person_known=located.get('personCountKnown',True), sequence=job['sequence'])
                # 专用PPE超时可把原生future交给内部drain；未知回执不代表线程已停。
                # 匿名唯一槽一直持有到该drain实际结束，之后才准许下一stage/新job。
                drain = getattr(self.helmet, 'drain', None)
                while drain is not None and not drain.done():
                    try:
                        await asyncio.shield(drain)
                    except asyncio.CancelledError:
                        job.update(cancelled=True, status='Cancelled')
                    except Exception:
                        break
                if not self._alive(job):
                    return
                result['helmetStatus'] = helmet['status']
                for person, candidate in zip(people, helmet['people']):
                    person['helmetCandidate'] = {key: copy.deepcopy(candidate.get(key)) for key in ('state', 'reason', 'headBox', 'score')}
            # 1B只处理一个有原独立手机证据的真实人体；所有bool仍由既有reviewer原门决定。
            def evidence(person):
                box = person['box']
                return any(phone['score'] >= .3 and phone['box']['w']*located['width'] >= 10
                    and phone['box']['h']*located['height'] >= 10
                    and box['x'] <= phone['box']['x'] and box['y'] <= phone['box']['y']
                    and phone['box']['x']+phone['box']['w'] <= box['x']+box['w']
                    and phone['box']['y']+phone['box']['h'] <= box['y']+box['h'] for phone in located.get('phones', []))
            candidate = next((p for p in sorted(people, key=lambda p: p['box']['w']*p['box']['h'], reverse=True) if evidence(p)), None)
            caps = self.capabilities()
            if candidate and self.sessions[job['session']]['phoneReviews'] >= 1:
                result.update(phoneReason='TrialReviewLimitReached')
            elif candidate and self.reviewer and caps.get('behaviorProfile') == 'internvl3-1b-phone-candidate':
                if self.review_lock.locked():
                    result.update(phoneReason='ProviderBusy')
                else:
                    async with self.review_lock:
                        if not self._alive(job):
                            return
                        detected = {'detections': [{'label': 'person', 'box': copy.deepcopy(candidate['box']), 'score': candidate['score']}]
                                    + [{'label': 'cell phone', **copy.deepcopy(phone)} for phone in located.get('phones', [])]}
                        self.sessions[job['session']]['phoneReviews'] += 1
                        reviewed = await self.reviewer(job['image'], detected)
                    if not self._alive(job):
                        return
                    need(reviewed.get('behaviorModel') == self.config.get('behavior_model')
                         and reviewed.get('behaviorDigest') == self.config.get('behavior_digest'), 503, 'TrialModelChanged')
                    row = next((p for p in reviewed.get('detections', []) if p.get('label') == 'person'), {})
                    for key in ('phoneUse', 'photographing'):
                        candidate[key] = row.get(key) if type(row.get(key)) is bool and finite(row.get('behaviorScore'), .8, 1) else None
                    result.update(phoneStatus='Reviewed' if reviewed.get('reviewedPeople', 0) else 'Unknown',
                                  phoneReason=reviewed.get('behaviorErrorCode') or ('CandidateOnly' if reviewed.get('reviewedPeople', 0) else 'NotReviewed'))
            if self._alive(job):
                job.update(status='Completed', result=result)
        except asyncio.CancelledError:
            job.update(status='Cancelled', cancelled=True)
            raise
        except Exception as error:
            job.update(status='Failed', error=str(error) if isinstance(error, PublicTrialError) else 'TrialInferenceUnavailable')
        finally:
            job.pop('image', None)
            if job['status'] != 'Completed' or self.closed or self.sessions.get(job['session'],{}).get('closed'):
                await self._drop_tracking(job['session'])

    async def close(self):
        self.closed = True
        tasks = [job['task'] for job in self.jobs.values() if not job['task'].done()]
        for job in self.jobs.values():
            if not job['task'].done():
                job.update(cancelled=True, status='Cancelled')
        # 不因反复取消shutdown而释放仍在执行的原生模型；等待所有受管worker真正结束。
        while tasks and not all(task.done() for task in tasks):
            try:
                await asyncio.shield(asyncio.gather(*tasks, return_exceptions=True))
            except asyncio.CancelledError:
                continue
        for session in list(self.sessions):
            await self._drop_tracking(session)
        self.jobs.clear()
        self.requests.clear()
        self.sessions.clear()
