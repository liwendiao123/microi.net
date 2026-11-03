"""复用既有单并发队列；行为候选失败不得撤销已验收的人员时间轴帧。"""
import time
from behavior_jobs import BehaviorJobError


class TimelineBehavior:
    def __init__(self,jobs,*,clock=time.monotonic,cooldown=30):
        self.jobs,self.clock,self.cooldown=jobs,clock,cooldown
        self.recent={}

    def submit(self,owner,obj,frame,packet,image,enabled):
        policy=dict(obj.review_policy)
        if not enabled or not policy.get('enabled'):return {'status':'Disabled'}
        if frame.get('valid') is not True or not any(d.get('label')=='person' for d in frame['detections']):return {'status':'NotRequired'}
        try:jobs=self.jobs()
        except Exception:return {'status':'Unavailable','errorCode':'CandidateQueueUnavailable'}
        if jobs is None:return {'status':'Unavailable','errorCode':'CandidateServiceUnavailable'}
        key=(owner,frame['session']);now=self.clock()
        for old in list(self.recent):
            if now-self.recent[old]['at']>900:self.recent.pop(old,None)
        previous=self.recent.get(key)
        if previous:
            try:active=jobs.read(owner,previous['id'])
            except BehaviorJobError:active=None
            except Exception:return {'status':'Unavailable','errorCode':'CandidateQueueUnavailable'}
            if active and active['status'] in ('Queued','Running'):return {'status':'Busy','sourceTime':active['sourceTime']}
            if now-previous['at']<self.cooldown:return {'status':'Cooldown'}
        if len(self.recent)>=128:return {'status':'Unavailable','errorCode':'CandidateSchedulerFull'}
        try:
            job=jobs.submit(owner,{**packet,'image':image})
            self.recent[key]={'id':job['id'],'at':now}
            return {'status':job['status'],'job':job}
        except BehaviorJobError as error:
            return {'status':'Busy' if error.status_code==429 else 'Unavailable','errorCode':'CandidateQueueBusy' if error.status_code==429 else 'CandidateNotReady'}
        except Exception:
            return {'status':'Unavailable','errorCode':'CandidateQueueUnavailable'}
