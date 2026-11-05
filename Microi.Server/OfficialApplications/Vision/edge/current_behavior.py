"""当前原帧 -> 现有异步候选队列。与历史考勤隔离，不信任浏览器提交的检测框。"""
import base64,copy,hashlib,hmac,json,re,time
from behavior_jobs import BehaviorJobError

class CurrentBehavior:
    def __init__(self, config, jobs, frames):self.config,self.jobs,self.frames=config,jobs,frames

    def remember(self, owner, body, located):
        if not self.config.get('ollama') or body.get('behavior') is not True or located.get('valid') is not True or not located['people']:return None
        now=time.monotonic()
        for key in list(self.frames):
            if self.frames[key]['expires']<now:self.frames.pop(key,None)
        image=body['image']
        while self.frames and (len(self.frames)>=64 or sum(len(row['image']) for row in self.frames.values())+len(image)>24*1024**2):self.frames.pop(next(iter(self.frames)))
        identifier=located['frameId'];frame={'action':'CurrentFrame','owner':str(owner),'tenant':self.config['tenant'],'session':located['session'],'sequence':located['sequence'],'time':located['time'],'wallTimeMs':located['wallTimeMs'],'frameId':identifier,'imageSha256':located['imageSha256'],'model':located['model'],'modelSha256':located['modelSha256'],'valid':True,'width':located['width'],'height':located['height'],'detections':[{'label':'person',**copy.deepcopy(person)} for person in located['people']]+[{'label':'cell phone',**copy.deepcopy(phone)} for phone in located.get('phones',[])]}
        self.frames[identifier]={'owner':str(owner),'expires':now+110,'image':image,'currentFrame':frame}
        return identifier

    def submit(self, owner, body):
        if not isinstance(body,dict) or set(body)!={'reviewFrameId'} or not re.fullmatch(r'[a-f0-9]{32}',str(body.get('reviewFrameId',''))):raise BehaviorJobError(400,'当前行为原帧编号无效')
        row=self.frames.get(body['reviewFrameId'])
        if not row or row.get('owner')!=str(owner) or row.get('expires',0)<=time.monotonic() or not row.get('currentFrame'):raise BehaviorJobError(404,'当前原帧已过期或无权访问')
        frame=row['currentFrame'];width,height=frame['width'],frame['height']
        readable=any(person['label']=='person' and person['box']['w']*width>=80 and person['box']['h']*height>=134 for person in frame['detections'])
        if not readable:return {'status':'DetailInsufficient','kind':'CurrentFrame','session':frame['session'],'sequence':frame['sequence'],'sourceTime':frame['time']}
        original=json.dumps(frame,ensure_ascii=False,separators=(',',':'),allow_nan=False);signature=base64.b64encode(hmac.new(self.config['signing_key'].encode(),original.encode(),hashlib.sha256).digest()).decode()
        return self.jobs.submit(owner,{'observation':original,'signature':signature,'reviewFrameId':body['reviewFrameId']})
