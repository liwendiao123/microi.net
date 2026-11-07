"""Bounded, authenticated candidate review jobs; never grants validated status.

Only metadata and signed results are persisted. Source images remain in bounded
memory and are discarded on every terminal path. A hard restart fails pending
jobs explicitly rather than replaying stale images or inventing completion.
"""
import asyncio
import base64
import copy
from contextlib import closing
import hashlib
import hmac
import json
import math
from pathlib import Path
import re
import secrets
import sqlite3
import time

MODEL_ALIAS = 'microi-qwen3-vl:4b-instruct-hf'
LIGHT_MODEL_ALIAS = 'microi-internvl3:1b-instruct-hf'
LIGHT_MODEL_DIGEST = '6ed6a824388cb81c0c6a24494fbf12b34dfa01f515e754e0cd850efb6bc544bb'
ACTIVE = ('Queued', 'Running')
TERMINAL = ('Completed', 'Failed', 'Cancelled', 'Expired')


def registered_behavior_profile(config):
    """Operator-owned node configuration only. No request can select a profile."""
    model = config.get('behavior_model')
    if (not config.get('ollama') or model not in (MODEL_ALIAS, LIGHT_MODEL_ALIAS)
            or not re.fullmatch(r'[a-f0-9]{64}', str(config.get('behavior_digest', '')))
            or config.get('behavior_mode', 'candidate') not in ('candidate', 'validated')):
        raise ValueError('行为候选模型配置或固定摘要无效')
    if model == LIGHT_MODEL_ALIAS:
        gpu = config.get('behavior_gpu_layers')
        if (config.get('behavior_digest') != LIGHT_MODEL_DIGEST
                or config.get('behavior_mode', 'candidate') != 'candidate'
                or gpu is not None and (type(gpu) is not int or gpu != 0)):
            raise ValueError('轻量行为模型仅允许固定摘要、CPU和candidate模式')
        return 'internvl3-1b-phone-candidate'
    return 'qwen3-vl-4b'


class BehaviorJobError(ValueError):
    def __init__(self, status_code, message):
        super().__init__(message)
        self.status_code = status_code


class BehaviorJobs:
    def __init__(self, config, database, reviewer, frames, *, review_lock=None,
                 max_active=3, max_records=128, max_image_bytes=12 * 1024**2,
                 max_total_bytes=24 * 1024**2, ttl=600, timeout=300,
                 retention=300, clock=time.time):
        self.config, self.database = config, Path(database)
        self.reviewer, self.frames = reviewer, frames
        self.review_lock = review_lock or asyncio.Lock()
        self.max_active, self.max_records = max_active, max_records
        self.max_image_bytes, self.max_total_bytes = max_image_bytes, max_total_bytes
        self.ttl, self.timeout, self.retention, self.clock = ttl, timeout, retention, clock
        self._images = {}
        self._wake = asyncio.Event()
        self._worker = self._current = None
        self._current_id = None
        self._closing = False

    def _connection(self):
        connection = sqlite3.connect(self.database, timeout=2)
        connection.row_factory = sqlite3.Row
        return connection

    def _query(self, sql, args=()):
        with closing(self._connection()) as connection:
            return [dict(row) for row in connection.execute(sql, args).fetchall()]

    def _write(self, sql, args=()):
        with closing(self._connection()) as connection:
            with connection:
                connection.execute(sql, args)

    async def start(self):
        if self._worker is not None:
            return
        if self.database.is_symlink() or not self.database.parent.is_dir():
            raise ValueError('行为作业存储目录无效')
        self._write('''CREATE TABLE IF NOT EXISTS behavior_jobs(
            id TEXT PRIMARY KEY, owner TEXT NOT NULL, tenant TEXT NOT NULL,
            session TEXT NOT NULL, sequence INTEGER NOT NULL, source_time REAL NOT NULL,
            fingerprint TEXT NOT NULL, original TEXT NOT NULL, status TEXT NOT NULL,
            created REAL NOT NULL, expires REAL NOT NULL, finished REAL,
            model TEXT NOT NULL, digest TEXT NOT NULL, result TEXT, error TEXT)''')
        self._write("UPDATE behavior_jobs SET status='Failed',finished=?,error='NodeRestarted' WHERE status IN ('Queued','Running')", (self.clock(),))
        self._closing = False
        self._worker = asyncio.create_task(self._run(), name='vision-behavior-candidates')

    def _configured(self):
        try:
            registered_behavior_profile(self.config)
        except ValueError:
            raise BehaviorJobError(503, '行为候选模型尚未接通或配置不符合固定profile') from None

    def _row(self, owner, job_id):
        if not isinstance(job_id, str) or not re.fullmatch(r'[a-f0-9]{32}', job_id):
            raise BehaviorJobError(404, '行为作业不存在或无权访问')
        rows = self._query('SELECT * FROM behavior_jobs WHERE id=? AND owner=? AND tenant=?',
                           (job_id, str(owner), self.config['tenant']))
        if not rows:
            raise BehaviorJobError(404, '行为作业不存在或无权访问')
        return rows[0]

    def _public(self, row):
        value = {'id': row['id'], 'status': row['status'], 'session': row['session'],
                 'sequence': row['sequence'], 'sourceTime': row['source_time'],
                 'createdAt': round(row['created'] * 1000), 'expiresAt': round(row['expires'] * 1000),
                 'assurance': 'Candidate', 'validationStatus': 'Unvalidated',
                 'model': row['model'], 'modelDigest': row['digest']}
        original=json.loads(row['original'])
        if original.get('action')=='CurrentFrame':
            value.update(kind='CurrentFrame',sourceModel=original['model'],sourceFrameId=original['frameId'],sourceImageSha256=original['imageSha256'],originalObservationSha256=row['fingerprint'])
        if original.get('action')=='TimelineFrame':
            value.update({key:original[key] for key in ('assetId','objectId','sourceSha256','generation','rulesSha256')})
            value.update(sourceModel=original['model'],originalObservationSha256=row['fingerprint'])
        if row['finished'] is not None:
            value['completedAt'] = round(row['finished'] * 1000)
        if row['error']:
            value['errorCode'] = row['error']
        if row['status'] == 'Completed' and row['result']:
            value['result'] = json.loads(row['result'])
        return value

    def _finish(self, job_id, status, error=None, result=None):
        # A cancellation or expiry wins even if an HTTP/model callback returns late.
        self._write("UPDATE behavior_jobs SET status=?,finished=?,error=?,result=? WHERE id=? AND status IN ('Queued','Running')",
                    (status, self.clock(), error, result, job_id))
        self._images.pop(job_id, None)

    def _reap(self):
        now = self.clock()
        for row in self._query("SELECT id FROM behavior_jobs WHERE status IN ('Queued','Running') AND expires<=?", (now,)):
            self._finish(row['id'], 'Expired', 'DeadlineExceeded')
            if self._current_id == row['id'] and self._current:
                self._current.cancel()
        self._write('DELETE FROM behavior_jobs WHERE finished IS NOT NULL AND finished<?', (now - self.retention,))

    def submit(self, owner, body):
        if self._worker is None or self._closing:
            raise BehaviorJobError(503, '行为作业服务未启动')
        self._configured()
        self._reap()
        if not isinstance(body, dict):
            raise BehaviorJobError(400, '行为作业请求无效')
        if set(body).intersection(('model', 'options', 'behavior_model', 'behavior_digest',
                                   'behavior_gpu_layers', 'behavior_mode')):
            raise BehaviorJobError(400, '行为模型与资源选项仅允许节点运维配置')
        original = body.get('observation')
        if not isinstance(original, str) or len(original) > 100000:
            raise BehaviorJobError(400, '检测帧格式无效')
        expected = base64.b64encode(hmac.new(self.config['signing_key'].encode(), original.encode(), hashlib.sha256).digest()).decode()
        if not hmac.compare_digest(expected, str(body.get('signature', ''))):
            raise BehaviorJobError(400, '复核帧签名无效')
        try:
            frame = json.loads(original)
            stamp = frame.get('wallTimeMs')
            if (not isinstance(frame, dict) or frame.get('owner') != str(owner)
                    or frame.get('tenant') != self.config['tenant'] or frame.get('action') not in (None,'TimelineFrame','CurrentFrame')
                    or type(stamp) not in (int, float) or not math.isfinite(stamp)
                    or abs(self.clock() * 1000 - stamp) > 120000
                    or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', str(frame.get('session', '')))
                    or type(frame.get('sequence')) is not int or not 0 <= frame['sequence'] <= 2147483647
                    or type(frame.get('time')) not in (int, float) or not math.isfinite(frame['time']) or not 0 <= frame['time'] <= 1e9
                    or not isinstance(frame.get('detections'), list) or len(frame['detections']) > 100):
                raise ValueError()
            if frame.get('action')=='TimelineFrame':
                if (type(frame.get('generation')) is not int or not 1<=frame['generation']<=2**31-1
                        or not re.fullmatch(r'[a-f0-9]{32}',str(frame.get('assetId','')))
                        or not re.fullmatch(r'[A-Za-z0-9_-]{16,128}',str(frame.get('objectId','')))
                        or any(not re.fullmatch(r'[a-f0-9]{64}',str(frame.get(key,''))) for key in ('sourceSha256','rulesSha256','imageSha256'))
                        or not isinstance(frame.get('model'),str)
                        or type(frame.get('requestedTime')) not in (int,float)
                        or not -.0000005<=frame['time']-frame['requestedTime']<=.1500005):raise ValueError()
            if frame.get('action')=='CurrentFrame':
                if (not re.fullmatch(r'[a-f0-9]{32}',str(frame.get('frameId','')))
                        or any(not re.fullmatch(r'[a-f0-9]{64}',str(frame.get(key,''))) for key in ('imageSha256','modelSha256'))
                        or not isinstance(frame.get('model'),str) or not 1<=len(frame['model'])<=128
                        or any(type(frame.get(key)) is not int or not 16<=frame[key]<=1280 for key in ('width','height'))):raise ValueError()
        except (ValueError, TypeError, AttributeError):
            raise BehaviorJobError(400, '复核帧归属、时刻或内容无效') from None
        if frame.get('valid') is not True or not any(isinstance(item, dict) and item.get('label') == 'person' for item in frame['detections']):
            raise BehaviorJobError(422, '原帧没有有效人员证据，无需行为复核')
        fingerprint = hashlib.sha256(original.encode()).hexdigest()
        candidates = self._query('SELECT * FROM behavior_jobs WHERE owner=? AND tenant=? AND session=? AND sequence=? ORDER BY created DESC LIMIT 128',
                               (str(owner), self.config['tenant'], frame['session'], frame['sequence']))
        existing=[row for row in candidates if json.loads(row['original']).get('generation')==frame.get('generation')
                  and json.loads(row['original']).get('action')==frame.get('action')]
        if existing:
            if existing[0]['fingerprint'] != fingerprint:
                raise BehaviorJobError(409, '同一原始帧已提交不同内容')
            return self._public(existing[0])
        image = body.get('image')
        cached = self.frames.get(body.get('reviewFrameId')) if isinstance(body.get('reviewFrameId'), str) else None
        if cached and cached.get('owner') == str(owner) and cached.get('expires', 0) > time.monotonic():
            image = cached.get('image')
        if (not isinstance(image, str) or not image.isascii() or not 0 < len(image) <= self.max_image_bytes
                or frame.get('imageSha256') != hashlib.sha256(image.encode()).hexdigest()):
            raise BehaviorJobError(400, '复核图片与原帧不一致、已过期或超限')
        active = self._query("SELECT owner,session FROM behavior_jobs WHERE status IN ('Queued','Running')")
        if any(row['owner'] == str(owner) and row['session'] == frame['session'] for row in active):
            raise BehaviorJobError(429, '当前巡检已有行为候选作业，请等待或取消')
        if (len(active) >= self.max_active or sum(len(x) for x in self._images.values()) + len(image) > self.max_total_bytes
                or self._query('SELECT COUNT(*) AS total FROM behavior_jobs')[0]['total'] >= self.max_records):
            raise BehaviorJobError(429, '行为候选队列已满，请稍后重试')
        now, job_id = self.clock(), secrets.token_hex(16)
        self._write('INSERT INTO behavior_jobs(id,owner,tenant,session,sequence,source_time,fingerprint,original,status,created,expires,model,digest) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                    (job_id, str(owner), self.config['tenant'], frame['session'], frame['sequence'], frame['time'], fingerprint, original,
                     'Queued', now, now + self.ttl, self.config['behavior_model'], self.config['behavior_digest']))
        self._images[job_id] = image
        self._wake.set()
        return self._public(self._row(owner, job_id))

    def read(self, owner, job_id):
        self._reap()
        return self._public(self._row(owner, job_id))

    def cancel(self, owner, job_id):
        row = self._row(owner, job_id)
        if row['status'] in ACTIVE:
            self._finish(job_id, 'Cancelled', 'CancelledByOwner')
            if job_id == self._current_id and self._current:
                self._current.cancel()
        return self._public(self._row(owner, job_id))

    async def _review(self, row):
        frame = json.loads(row['original'])
        if (self.config.get('behavior_model') != row['model'] or self.config.get('behavior_digest') != row['digest']):
            raise BehaviorJobError(409, 'ModelChanged')
        async with self.review_lock:
            result = await self.reviewer(self._images[row['id']], {'detections': copy.deepcopy(frame['detections'])})
        if not isinstance(result, dict) or not isinstance(result.get('detections'), list):
            raise ValueError('InvalidModelResult')
        if result.get('behaviorDigest') != row['digest'] or result.get('behaviorModel') != row['model']:
            raise BehaviorJobError(503, 'ModelNotReady')
        if result.get('reviewedPeople',0)==0 and result.get('behaviorErrorCode'):
            raise BehaviorJobError(503,result['behaviorErrorCode'])
        completed = round(self.clock() * 1000)
        timeline=frame.get('action')=='TimelineFrame'
        current=frame.get('action')=='CurrentFrame'
        frame.update(action='ReviewTimeline' if timeline else 'ReviewCurrent' if current else 'Review', detections=result['detections'], sourceCapturedAt=frame['wallTimeMs'],
                     wallTimeMs=completed, completedAt=completed, behaviorAssurance='Candidate',
                     validationStatus='Unvalidated', behaviorJobId=row['id'], behaviorModel=row['model'], behaviorDigest=row['digest'])
        if timeline or current:frame['originalObservationSha256']=row['fingerprint']
        # No caller, model response, or config flag can upgrade this candidate endpoint.
        frame.pop('validationReceiptId', None)
        observation = json.dumps(frame, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
        packet = {'observation': observation,
                  'signature': base64.b64encode(hmac.new(self.config['signing_key'].encode(), observation.encode(), hashlib.sha256).digest()).decode(),
                  'behaviorModelReady': result.get('behaviorModelReady', True), 'behaviorError': result.get('behaviorError'),
                  'assurance': 'Candidate', 'validationStatus': 'Unvalidated'}
        raw = json.dumps(packet, ensure_ascii=False, allow_nan=False)
        if len(raw) > 150000:
            raise ValueError('ResultTooLarge')
        return raw

    async def _run(self):
        while not self._closing:
            self._reap()
            queued = self._query("SELECT * FROM behavior_jobs WHERE status='Queued' ORDER BY created,id LIMIT 1")
            if not queued:
                self._wake.clear()
                try:
                    await asyncio.wait_for(self._wake.wait(), 1)
                except asyncio.TimeoutError:
                    pass
                continue
            row = queued[0]
            if row['id'] not in self._images:
                self._finish(row['id'], 'Failed', 'SourceFrameUnavailable')
                continue
            self._write("UPDATE behavior_jobs SET status='Running' WHERE id=? AND status='Queued'", (row['id'],))
            self._current_id = row['id']
            self._current = asyncio.create_task(self._review(row))
            try:
                raw = await asyncio.wait_for(self._current, min(self.timeout, max(.001, row['expires'] - self.clock())))
                if self.clock() >= row['expires']:
                    self._finish(row['id'], 'Expired', 'DeadlineExceeded')
                else:
                    self._finish(row['id'], 'Completed', result=raw)
            except asyncio.TimeoutError:
                self._finish(row['id'], 'Expired', 'ReviewTimedOut')
            except asyncio.CancelledError:
                self._finish(row['id'], 'Cancelled', 'NodeStopped' if self._closing else 'CancelledByOwner')
                if self._closing:
                    break
            except BehaviorJobError as error:
                code=str(error)
                self._finish(row['id'], 'Failed', code if code in ('ModelChanged','ModelNotReady','ReviewTimedOut','ResponseInvalid') else 'ReviewFailed')
            except Exception:
                # Exception text may contain URLs, credentials or model output. Never expose it.
                self._finish(row['id'], 'Failed', 'ReviewFailed')
            finally:
                self._images.pop(row['id'], None)
                self._current = self._current_id = None

    async def close(self):
        self._closing = True
        for row in self._query("SELECT id FROM behavior_jobs WHERE status IN ('Queued','Running')"):
            self._finish(row['id'], 'Cancelled', 'NodeStopped')
        if self._current:
            self._current.cancel()
        if self._worker:
            self._wake.set()
            await self._worker
            self._worker = None
        self._images.clear()
