"""复用私有图库/身份原子；公开时间轴只携带最小身份关联，不携带模板或裁剪。"""
import asyncio
import math
from timeline_jobs import TimelineError


IDENTITY_MODEL='opencv-sface-2021dec'
GALLERY_MODEL='opencv-sface-2021dec-gallery-v1'


class TimelineFaces:
    def __init__(self,extract,backend,operational_error):
        self.extract,self.backend,self.operational_error=extract,backend,operational_error

    async def enrich(self,owner,obj,frame,image,context,blocking,infer_lock,cancelled):
        identity=dict(obj.identity_policy).get('enabled') is True
        capture=dict(obj.capture_policy).get('enabled') is True
        frame.update(captureStatus='NoEligibleFace' if capture else 'Disabled',samplesAdded=0)
        if identity:frame['identityModel']=IDENTITY_MODEL
        if capture:frame['galleryModel']=GALLERY_MODEL
        for detection in frame['detections']:
            # 关闭授权后不能从旧track/模型附带字段继承身份；图库对象也不能当作员工身份。
            for key in ('subjectId','subjectName','similarity','gallerySubjectId','gallerySubjectName','authorized'):
                detection.pop(key,None)
            detection.pop('identityQuality',None)
            if identity and detection.get('label')=='person':detection['identityQuality']='Unknown'
        if not (identity or capture) or frame['valid'] is not True:return
        async with infer_lock:
            if cancelled.is_set():raise asyncio.CancelledError()
            faces=await blocking(lambda:self.extract(image,frame['detections'],capture),cancelled)
        if cancelled.is_set():raise asyncio.CancelledError()
        if not faces:return
        if not isinstance(faces,list):raise TimelineError(502,'TimelinePrivateFacesInvalid')
        faces=faces[:8] # 与单次私有归档上限一致，其余目标保持Unknown，不扩大私有批量。
        indices={f.get('index') for f in faces if isinstance(f,dict)}
        if len(indices)!=len(faces) or any(type(i) is not int or not 0<=i<len(frame['detections']) or frame['detections'][i].get('label')!='person' for i in indices):
            raise TimelineError(502,'TimelinePrivateFacesInvalid')
        if identity:
            # MatchFaces无须裁剪图片，只有受保护的后端调用可接收特征；结果姓名由平台再次查权威表。
            matched=await self.backend(owner,context,{'action':'MatchFaces','consent':True,'faces':[{k:v for k,v in f.items() if k!='cropBase64'} for f in faces]})
            matches=self._matches(matched,indices)
            for i in indices:frame['detections'][i]['identityQuality']='QualifiedUnmatched'
            for item in matches:
                sid,score=item.get('subjectId'),item.get('similarity')
                if (item.get('identityQuality')!='Qualified' or not isinstance(sid,str) or not 0<len(sid)<=100
                        or type(score) not in (int,float) or not math.isfinite(score) or not .6<=score<=1):
                    raise TimelineError(502,'TimelineIdentityReceiptInvalid')
                frame['detections'][item['index']].update(subjectId=sid,similarity=score,identityQuality='Qualified')
        if cancelled.is_set():raise asyncio.CancelledError()
        if capture:
            payload={'action':'CaptureFaces','consent':True,'valid':True,'faces':faces,
                **{k:frame[k] for k in ('session','sequence','time','frameId','imageSha256','galleryModel')}}
            try:captured=await self.backend(owner,context,payload)
            except self.operational_error:
                # 只有可信runtime明确标记Operational才容错；未知、签名、权限与协议错误继续拒绝。
                frame['captureStatus']='Unavailable';return
            matches=self._matches(captured,indices)
            added=captured.get('samplesAdded')
            if type(added) is not int or not 0<=added<=1:raise TimelineError(502,'TimelineGalleryReceiptInvalid')
            for item in matches:
                sid=item.get('gallerySubjectId')
                if not isinstance(sid,str) or not 0<len(sid)<=100:raise TimelineError(502,'TimelineGalleryReceiptInvalid')
                frame['detections'][item['index']]['gallerySubjectId']=sid
            frame.update(captureStatus='Completed',samplesAdded=added)

    @staticmethod
    def _matches(value,indices):
        if not isinstance(value,dict) or '__backend' in value or not isinstance(value.get('Matches'),list) or len(value['Matches'])>8:
            raise TimelineError(502,'TimelinePrivateReceiptInvalid')
        seen=set()
        for item in value['Matches']:
            if not isinstance(item,dict) or type(item.get('index')) is not int or item['index'] not in indices or item['index'] in seen:
                raise TimelineError(502,'TimelinePrivateReceiptInvalid')
            seen.add(item['index'])
        return value['Matches']
